"""Terminarz i sprawdzanie warunkow.

Komunikaty maja format "<KOD> [<id>]: <opis po angielsku>", np.
"H5 [B1]: Legia and Polonia both at home in round 4". Identyfikator w nawiasie
pojawia sie tylko przy warunkach, ktore go maja.
"""
from __future__ import annotations

from collections import defaultdict

from .instance import Instance

HOME, AWAY = "H", "A"


def msg(code: str, ident: str | None, text: str) -> str:
    return f"{code} [{ident}]: {text}" if ident else f"{code}: {text}"


class Schedule:
    """Terminarz w wygodnej postaci. Zaklada poprawny format meczow (parse_result)."""

    def __init__(self, inst: Instance, matches: list[tuple[int, str, str]]):
        self.inst = inst
        self.R = inst.num_rounds
        self.L = inst.rounds_per_leg
        self.matches = matches
        self.by_round: dict[int, list[tuple[str, str]]] = {r: [] for r in range(1, self.R + 1)}
        self.venue = {t: [None] * (self.R + 1) for t in inst.teams}  # indeks 1..R
        self.meet: dict[frozenset, list[int]] = defaultdict(list)
        for r, h, a in matches:
            self.by_round[r].append((h, a))
            self.meet[frozenset((h, a))].append(r)
            if self.venue[h][r] is None:
                self.venue[h][r] = HOME
            if self.venue[a][r] is None:
                self.venue[a][r] = AWAY

    def meets_in(self, a: str, b: str, r: int) -> list[tuple[str, str]]:
        return [(h, x) for h, x in self.by_round[r] if {h, x} == {a, b}]

    def breaks_of(self, t: str) -> list[int]:
        """Kolejki r, w ktorych druzyna t ma przerwe miedzy r-1 i r. Pauza przerywa serie."""
        v = self.venue[t]
        return [r for r in range(2, self.R + 1) if v[r] is not None and v[r] == v[r - 1]]

    def breaks_per_team(self) -> dict[str, int]:
        return {t: len(self.breaks_of(t)) for t in self.inst.teams}

    def total_breaks(self) -> int:
        return sum(self.breaks_per_team().values())

    def runs(self, t: str) -> list[tuple[str, int, int]]:
        """Serie (miejsce, od, do) druzyny t; pauza konczy serie."""
        v, out, start = self.venue[t], [], None
        for r in range(1, self.R + 2):
            cur = v[r] if r <= self.R else None
            if start is not None and (cur is None or cur != v[start]):
                out.append((v[start], start, r - 1))
                start = None
            if cur is not None and start is None:
                start = r
        return out


# ================================================================ warunki twarde
def check_h2(s: Schedule) -> list[str]:
    out = []
    byes = s.inst.has_byes
    for r in range(1, s.R + 1):
        count = defaultdict(int)
        for h, a in s.by_round[r]:
            count[h] += 1
            count[a] += 1
        idle = [t for t in s.inst.teams if count[t] == 0]
        for t in s.inst.teams:
            if count[t] > 1:
                out.append(msg("H2", None, f"{t} plays {count[t]} times in round {r}"))
        if not byes:
            out.extend(msg("H2", None, f"{t} does not play in round {r}") for t in idle)
        elif len(idle) != 1:
            out.append(msg("H2", None, f"{len(idle)} teams pause in round {r} ({', '.join(idle) or 'none'}); "
                                       f"exactly one must pause"))
    return out


def check_h3(s: Schedule) -> list[str]:
    out = []
    teams = s.inst.teams
    if s.inst.legs == 1:
        for i, a in enumerate(teams):
            for b in teams[i + 1:]:
                rs = sorted(s.meet.get(frozenset((a, b)), []))
                if not rs:
                    out.append(msg("H3", None, f"{a}-{b} is never played"))
                elif len(rs) > 1:
                    out.append(msg("H3", None, f"{a}-{b} is played {len(rs)} times (rounds {_join(rs)})"))
        return out
    played = defaultdict(list)
    for r, h, a in s.matches:
        played[h, a].append(r)
    for h in teams:
        for a in teams:
            if h == a:
                continue
            rs = sorted(played.get((h, a), []))
            if not rs:
                out.append(msg("H3", None, f"{h}-{a} ({h} at home) is never played"))
            elif len(rs) > 1:
                out.append(msg("H3", None, f"{h}-{a} ({h} at home) is played {len(rs)} times (rounds {_join(rs)})"))
    return out


def check_mirror(s: Schedule) -> list[str]:
    if s.inst.legs != 2 or s.inst.mode == "in_season":
        return []
    out = []
    L = s.L
    for r in range(1, L + 1):
        autumn, spring = set(s.by_round[r]), set(s.by_round[r + L])
        for h, a in sorted(autumn):
            if (a, h) not in spring:
                out.append(msg("MIRROR", None, f"round {r + L} must contain {a}-{h} (mirror of {h}-{a} in round {r})"))
        for h, a in sorted(spring):
            if (a, h) not in autumn:
                out.append(msg("MIRROR", None, f"round {r + L} contains {h}-{a}, but round {r} lacks {a}-{h}"))
    return out


def check_h4(s: Schedule) -> list[str]:
    out = []
    for p in s.inst.tv_picks:
        a, b = p["teams"]
        r = p["round"]
        hit = s.meets_in(a, b, r)
        if not hit:
            out.append(msg("H4", p["id"], f"{a}-{b} is not played in round {r}"))
        elif p["home"] and all(h != p["home"] for h, _ in hit):
            out.append(msg("H4", p["id"], f"{a}-{b} in round {r} is hosted by {hit[0][0]}, required host {p['home']}"))
    return out


def check_h5(s: Schedule) -> list[str]:
    out = []
    for sp in s.inst.security_pairs:
        a, b = sp["teams"]
        for r in range(1, s.R + 1):
            if s.venue[a][r] == HOME and s.venue[b][r] == HOME:
                out.append(msg("H5", sp["id"], f"{a} and {b} both at home in round {r}"))
    return out


def check_h6(s: Schedule) -> list[str]:
    out = []
    limit = s.inst.max_streak
    for t in s.inst.teams:
        for v, a, b in s.runs(t):
            if b - a + 1 > limit:
                where = "home" if v == HOME else "away"
                out.append(msg("H6", None, f"{t} plays {b - a + 1} {where} matches in a row "
                                           f"(rounds {a}-{b}); limit {limit}"))
    return out


def check_k13(s: Schedule) -> list[str]:
    out = []
    for z in s.inst.home_forbidden:
        for r in z["rounds"]:
            if s.venue[z["team"]][r] == HOME:
                out.append(msg("K13", z["id"], f"{z['team']} plays at home in round {r} (forbidden)"))
    return out


def check_k14(s: Schedule) -> list[str]:
    out = []
    for z in s.inst.home_required:
        for r in z["rounds"]:
            if s.venue[z["team"]][r] != HOME:
                out.append(msg("K14", z["id"], f"{z['team']} does not play at home in round {r} (required)"))
    return out


def check_k15(s: Schedule) -> list[str]:
    out = []
    for f in s.inst.forbidden_match:
        a, b = f["teams"]
        for r in f["rounds"]:
            if s.meets_in(a, b, r):
                out.append(msg("K15", f["id"], f"{a}-{b} is played in round {r} (forbidden)"))
    return out


def check_k16(s: Schedule) -> list[str]:
    out = []
    for sm in s.inst.separated_matches:
        (a, b), (c, d) = sm["matches"]
        gap = sm["min_gap"]
        # zbiory kolejek, a nie listy wystapien: powtorzone mecze (blad H3) nie mnoza porownan
        for r1 in sorted(set(s.meet.get(frozenset((a, b)), []))):
            for r2 in sorted(set(s.meet.get(frozenset((c, d)), []))):
                if abs(r1 - r2) < gap:
                    out.append(msg("K16", sm["id"], f"{a}-{b} (round {r1}) and {c}-{d} (round {r2}) are "
                                                    f"{abs(r1 - r2)} rounds apart; min_gap {gap}"))
    return out


def check_k17(s: Schedule) -> list[str]:
    out = []
    for g in s.inst.security_groups:
        for r in range(1, s.R + 1):
            hosts = [t for t in g["teams"] if s.venue[t][r] == HOME]
            if len(hosts) > g["max_home"]:
                out.append(msg("K17", g["id"], f"{len(hosts)} teams of the group at home in round {r} "
                                               f"({', '.join(hosts)}); max_home {g['max_home']}"))
    return out


# Kolejnosc ma znaczenie tylko dla czytelnosci raportu.
HARD_CHECKS = [check_h2, check_h3, check_mirror, check_h4, check_h5, check_h6,
               check_k13, check_k14, check_k15, check_k16, check_k17]


def hard_violations(s: Schedule) -> list[str]:
    out = []
    for check in HARD_CHECKS:
        out.extend(check(s))
    if s.inst.previous:
        for r, home, away in sorted(s.inst.previous - set(s.matches)):
            if r <= s.inst.played_rounds:
                out.append(msg("K23", None, f"played match changed in round {r}: {home}-{away}"))
    return out


# ================================================================ warunki miekkie
# Kazda funkcja zwraca (spelniony?, lista komunikatow o naruszeniach).
def soft_k6(s: Schedule) -> tuple[bool, list[str]]:
    out = []
    for t in s.inst.teams:
        for r in s.breaks_of(t):
            if r == 2 or r == s.R:
                out.append(msg("K6", None, f"{t} has a break between rounds {r - 1} and {r}"))
    return not out, out


def soft_k7(s: Schedule) -> tuple[bool, list[str]]:
    limit = s.inst.max_breaks_per_team
    if limit is None:
        return False, [msg("K7", None, "test data lack 'max_breaks_per_team'")]
    out = [msg("K7", None, f"{t} has {k} breaks; limit {limit}")
           for t, k in s.breaks_per_team().items() if k > limit]
    return not out, out


def soft_k8(s: Schedule) -> tuple[bool, list[str]]:
    out = []
    L = s.L
    half = L // 2
    for leg in range(s.inst.legs):
        first = range(leg * L + 1, leg * L + half + 1)
        second = range(leg * L + half + 1, (leg + 1) * L + 1)
        for name, rounds in (("first", first), ("second", second)):
            for t in s.inst.teams:
                h = sum(1 for r in rounds if s.venue[t][r] == HOME)
                a = sum(1 for r in rounds if s.venue[t][r] == AWAY)
                if abs(h - a) > 1:
                    out.append(msg("K8", None, f"{t} has {h} home and {a} away matches in the {name} half "
                                               f"of leg {leg + 1} (rounds {rounds[0]}-{rounds[-1]})"))
    return not out, out


def soft_k9(s: Schedule) -> tuple[bool, list[str]]:
    if s.inst.legs != 2:
        return False, [msg("K9", None, "K9 applies only to 2 legs")]
    r = s.L + 1
    out = [msg("K9", None, f"{t} has a break between rounds {r - 1} and {r}")
           for t in s.inst.teams if r in s.breaks_of(t)]
    return not out, out


def soft_k10(s: Schedule) -> tuple[bool, list[str]]:
    out = []
    for r in range(1, s.R + 1):
        top = [f"{a}-{b}" for a, b in s.inst.top_matches if s.meets_in(a, b, r)]
        if len(top) > 1:
            out.append(msg("K10", None, f"{len(top)} top matches in round {r}: {', '.join(top)}"))
    return not out, out


SOFT_CHECKS = {"K6": soft_k6, "K7": soft_k7, "K8": soft_k8, "K9": soft_k9, "K10": soft_k10}


def _join(rs: list[int]) -> str:
    return ", ".join(str(r) for r in rs)
