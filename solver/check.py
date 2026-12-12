"""Niezależne sprawdzenie terminarza (bez solvera): warunki twarde i miękkie.

Używane do weryfikacji rozwiązań z konstrukcji heurystycznej przed zapisem, w testach
i w diagnostyce. Komunikaty mają postać "<KOD> [<id>]: opis".
"""
from __future__ import annotations

from collections import defaultdict

from .instance import Instance


class Season:
    def __init__(self, inst: Instance, matches):
        self.inst, self.R, self.L = inst, inst.num_rounds, inst.rounds_per_leg
        self.matches = [(int(r), h, a) for r, h, a in matches]
        self.venue = {t: [None] * (self.R + 2) for t in inst.teams}
        self.count = defaultdict(int)
        self.meet = defaultdict(list)
        for r, h, a in self.matches:
            self.count[h, r] += 1
            self.count[a, r] += 1
            self.venue[h][r], self.venue[a][r] = "H", "A"
            self.meet[frozenset((h, a))].append(r)

    def breaks_of(self, t: str) -> list[int]:
        v = self.venue[t]
        return [r for r in range(2, self.R + 1) if v[r] is not None and v[r] == v[r - 1]]

    def total_breaks(self) -> int:
        return sum(len(self.breaks_of(t)) for t in self.inst.teams)


def hard_violations(inst: Instance, matches) -> list[str]:
    s = Season(inst, matches)
    out, teams, R = [], inst.teams, s.R
    for r in range(1, R + 1):                                     # H2
        idle = [t for t in teams if s.count[t, r] == 0]
        out += [f"H2: {t} plays {s.count[t, r]} times in round {r}" for t in teams if s.count[t, r] > 1]
        if len(idle) != (1 if inst.has_byes else 0):
            out.append(f"H2: {len(idle)} idle teams in round {r}")
    seen = defaultdict(int)                                       # H3 + lustro
    for r, h, a in s.matches:
        seen[(h, a) if inst.legs == 2 else frozenset((h, a))] += 1
    need = [(h, a) for h in teams for a in teams if h != a] if inst.legs == 2 else \
        [frozenset((h, a)) for i, h in enumerate(teams) for a in teams[i + 1:]]
    out += [f"H3: {sorted(k)} played {seen[k]} times" for k in need if seen[k] != 1]
    if inst.mirrored:
        by_round = defaultdict(set)
        for r, h, a in s.matches:
            by_round[r].add((h, a))
        for r in range(1, s.L + 1):
            if {(a, h) for h, a in by_round[r]} != by_round[r + s.L]:
                out.append(f"MIRROR: round {r + s.L} is not the mirror of round {r}")
    for p in inst.tv_picks:                                       # H4
        a, b = p["teams"]
        hit = [(h, x) for r, h, x in s.matches if r == p["round"] and {h, x} == {a, b}]
        if not hit or (p["home"] and all(h != p["home"] for h, _ in hit)):
            out.append(f"H4 [{p['id']}]: {a}-{b} not as required in round {p['round']}")
    for sp in inst.security_pairs:                                # H5
        a, b = sp["teams"]
        out += [f"H5 [{sp['id']}]: {a} and {b} both at home in round {r}"
                for r in range(1, R + 1) if s.venue[a][r] == s.venue[b][r] == "H"]
    k = inst.max_streak                                           # H6
    for t in teams:
        run, prev = 0, None
        for r in range(1, R + 1):
            v = s.venue[t][r]
            run = run + 1 if (v is not None and v == prev) else (1 if v else 0)
            prev = v
            if run > k:
                out.append(f"H6: {t} has more than {k} in a row up to round {r}")
                break
    for z in inst.home_forbidden:                                 # K13
        out += [f"K13 [{z['id']}]: {z['team']} at home in round {r}" for r in z["rounds"]
                if s.venue[z["team"]][r] == "H"]
    for z in inst.home_required:                                  # K14
        out += [f"K14 [{z['id']}]: {z['team']} not at home in round {r}" for r in z["rounds"]
                if s.venue[z["team"]][r] != "H"]
    for f in inst.forbidden_match:                                # K15
        out += [f"K15 [{f['id']}]: {'-'.join(f['teams'])} in round {r}" for r in f["rounds"]
                if r in s.meet[frozenset(f["teams"])]]
    for sm in inst.separated_matches:                             # K16
        (a, b), (c, d) = sm["matches"]
        for r1 in s.meet[frozenset((a, b))]:
            for r2 in s.meet[frozenset((c, d))]:
                if abs(r1 - r2) < sm["min_gap"]:
                    out.append(f"K16 [{sm['id']}]: rounds {r1} and {r2} closer than {sm['min_gap']}")
    for g in inst.security_groups:                                # K17
        for r in range(1, R + 1):
            if sum(s.venue[t][r] == "H" for t in g["teams"]) > g["max_home"]:
                out.append(f"K17 [{g['id']}]: too many hosts in round {r}")
    if inst.in_season:                                            # K23: rozegranych kolejek nie wolno zmieniać
        played = set(s.matches)
        out += [f"K23: played match changed in round {r}: {h}-{a}" for r, h, a in sorted(set(inst.previous))
                if r <= inst.played_rounds and (r, h, a) not in played]
    return out


def soft_ok(inst: Instance, matches, code: str) -> bool:
    s = Season(inst, matches)
    if code == "K6":
        return not any(r in (2, s.R) for t in inst.teams for r in s.breaks_of(t))
    if code == "K7":
        lim = inst.max_breaks_per_team
        return lim is not None and all(len(s.breaks_of(t)) <= lim for t in inst.teams)
    if code == "K8":
        half = s.L // 2
        for leg in range(inst.legs):
            for rs in (range(leg * s.L + 1, leg * s.L + half + 1), range(leg * s.L + half + 1, (leg + 1) * s.L + 1)):
                for t in inst.teams:
                    h = sum(s.venue[t][r] == "H" for r in rs)
                    a = sum(s.venue[t][r] == "A" for r in rs)
                    if abs(h - a) > 1:
                        return False
        return True
    return True
