"""Reguły terminarza. Każda reguła to funkcja `(model) -> None`, która dodaje ograniczenia.

Dodanie nowej reguły: napisz funkcję i dopisz ją do STRUCTURE (zawsze obowiązuje),
CONDITIONS (warunek z identyfikatorem, który może brać udział w sprzeczności)
albo SOFT (warunek miękki, egzekwowany tylko gdy jest w polu `scored`).
"""
from __future__ import annotations

import os

from .model import LeagueModel


# ====================================================================== struktura ligi
def h2_one_match_per_round(lm: LeagueModel) -> None:
    """H2: każda drużyna gra raz w kolejce; przy pauzach dokładnie jedna drużyna pauzuje
    (pauza = mecz z drużyną-widmem, więc to zwykłe „raz w kolejce” dla N+1 drużyn)."""
    n, L, x, m, bye = lm.n, lm.L, lm.x, lm.m, lm.bye
    for r in range(L):
        for i in range(n):
            s = sum(x[i, j, r] + x[j, i, r] for j in range(n) if j != i)
            m.Add(s + (bye[i, r] if bye else 0) == 1)
        if bye:
            m.Add(sum(bye[i, r] for i in range(n)) == 1)


def h3_each_pair_once(lm: LeagueModel) -> None:
    """H3: w rundzie każda para gra dokładnie raz (wiosna to lustro, więc rewanż jest u drugiej drużyny);
    przy pauzach każda drużyna pauzuje dokładnie raz na rundę."""
    n, L, x, bye = lm.n, lm.L, lm.x, lm.bye
    for i in range(n):
        for j in range(i + 1, n):
            lm.m.Add(sum(x[i, j, r] + x[j, i, r] for r in range(L)) == 1)
        if bye:
            lm.m.Add(sum(bye[i, r] for r in range(L)) == 1)


def h6_max_streak(lm: LeagueModel) -> None:
    """H6 / K18: najwyżej `max_streak` meczów z rzędu u siebie albo na wyjeździe; pauza przerywa serię."""
    k = lm.inst.max_streak
    # Przy lustrze okna w całości wiosenne powtarzają jesienne (z zamienionymi H/A): pomijamy je.
    last = min(lm.R - k, lm.L) if lm.inst.mirrored else lm.R - k
    for i in range(lm.n):
        for r0 in range(last):
            win = range(r0, r0 + k + 1)
            lm.m.Add(sum(lm.home[i, r] for r in win) <= k)
            lm.m.Add(sum(lm.away(i, r) for r in win) <= k)


def in_season_fixed_rounds(lm: LeagueModel) -> None:
    """K23: rozegrane kolejki zostają dokładnie takie jak w poprzednim terminarzu."""
    inst = lm.inst
    if not inst.in_season:
        return
    for r, h, a in inst.previous:
        if r <= inst.played_rounds:
            lm.m.Add(lm.host_expr(lm.idx[h], lm.idx[a], r - 1) == 1)


STRUCTURE = [h2_one_match_per_round, h3_each_pair_once, h6_max_streak, in_season_fixed_rounds]


# ====================================================================== warunki z id
def h4_tv_picks(lm: LeagueModel) -> None:
    """H4: mecz wybrany przez telewizję w danej kolejce, u wskazanego gospodarza."""
    for p in lm.inst.tv_picks:
        a, b = (lm.idx[t] for t in p["teams"])
        r = p["round"] - 1
        lit = lm.guard(p["id"])
        if p["home"] is not None:
            h = lm.idx[p["home"]]
            lm.add(lm.host_expr(h, a + b - h, r) == 1, lit)
        else:
            lm.add(lm.meet_expr(a, b, r) == 1, lit)


def h5_security_pairs(lm: LeagueModel) -> None:
    """H5: para bezpieczeństwa nie jest gospodarzem w tej samej kolejce."""
    for sp in lm.inst.security_pairs:
        a, b = (lm.idx[t] for t in sp["teams"])
        lit = lm.guard(sp["id"])
        for r in range(lm.R):
            lm.add(lm.home[a, r] + lm.home[b, r] <= 1, lit)


def k17_security_groups(lm: LeagueModel) -> None:
    """K17: w grupie bezpieczeństwa najwyżej `max_home` gospodarzy w kolejce."""
    for g in lm.inst.security_groups:
        ids = [lm.idx[t] for t in g["teams"]]
        lit = lm.guard(g["id"])
        for r in range(lm.R):
            lm.add(sum(lm.home[i, r] for i in ids) <= g["max_home"], lit)


def k13_home_forbidden(lm: LeagueModel) -> None:
    """K13: zakaz gry u siebie we wskazanych kolejkach."""
    for z in lm.inst.home_forbidden:
        i, lit = lm.idx[z["team"]], lm.guard(z["id"])
        for r in z["rounds"]:
            lm.add(lm.home[i, r - 1] == 0, lit)


def k14_home_required(lm: LeagueModel) -> None:
    """K14: nakaz gry u siebie we wskazanych kolejkach."""
    for z in lm.inst.home_required:
        i, lit = lm.idx[z["team"]], lm.guard(z["id"])
        for r in z["rounds"]:
            lm.add(lm.home[i, r - 1] == 1, lit)


def k15_forbidden_match(lm: LeagueModel) -> None:
    """K15: para nie gra ze sobą we wskazanych kolejkach."""
    for f in lm.inst.forbidden_match:
        a, b = (lm.idx[t] for t in f["teams"])
        lit = lm.guard(f["id"])
        for r in f["rounds"]:
            lm.add(lm.meet_expr(a, b, r - 1) == 0, lit)


def k16_separated_matches(lm: LeagueModel) -> None:
    """K16: wszystkie wystąpienia dwóch meczów (z rewanżami) oddalone o co najmniej `min_gap` kolejek."""
    L, x = lm.L, lm.x
    occ = [0, L] if lm.inst.legs == 2 else [0]
    for sm in lm.inst.separated_matches:
        (a, b), (c, d) = ((lm.idx[p], lm.idx[q]) for p, q in sm["matches"])
        gap, lit = sm["min_gap"], lm.guard(sm["id"])
        for r1 in range(L):
            for r2 in range(L):
                if any(abs((r1 + o1) - (r2 + o2)) < gap for o1 in occ for o2 in occ):
                    lm.add(x[a, b, r1] + x[b, a, r1] + x[c, d, r2] + x[d, c, r2] <= 1, lit)


CONDITIONS = [h4_tv_picks, h5_security_pairs, k17_security_groups, k13_home_forbidden,
              k14_home_required, k15_forbidden_match, k16_separated_matches]


# ====================================================================== warunki miękkie
def k6_mild_start_end(lm: LeagueModel) -> None:
    """K6: brak przerw między kolejkami 1–2 i między dwiema ostatnimi."""
    if lm.R < 2:  # sezon z jedną kolejką (2 drużyny, 1 runda) nie ma przerw
        return
    for i in range(lm.n):
        lm.m.Add(lm.brk[i, 1] == 0)
        lm.m.Add(lm.brk[i, lm.R - 1] == 0)


def k7_fair_breaks(lm: LeagueModel) -> None:
    """K7: żadna drużyna nie ma więcej przerw niż `max_breaks_per_team`."""
    limit = lm.inst.max_breaks_per_team
    if limit is None:
        return
    for i in range(lm.n):
        lm.m.Add(sum(lm.brk[i, r] for r in range(1, lm.R)) <= limit)


def k8_balance_halves(lm: LeagueModel) -> None:
    """K8: w każdej połowie każdej rundy różnica meczów dom–wyjazd najwyżej 1."""
    L, half = lm.L, lm.L // 2
    for leg in range(lm.inst.legs):
        for rounds in (range(leg * L, leg * L + half), range(leg * L + half, (leg + 1) * L)):
            for i in range(lm.n):
                diff = sum(lm.home[i, r] - lm.away(i, r) for r in rounds)
                lm.m.Add(diff <= 1)
                lm.m.Add(diff >= -1)


SOFT = {"K6": k6_mild_start_end, "K7": k7_fair_breaks, "K8": k8_balance_halves}

# Warunki optymalizacyjne: cel to jak najmniej przerw.
BREAK_OBJECTIVES = {"K3", "K5", "L5"}


def disabled_rules() -> set[str]:
    """Diagnostyka: SOLVER_DISABLE_RULES=h5_security_pairs,k13_home_forbidden wyłącza reguły.
    Służy do pokazania, że testy wykrywają brak reguły (nigdy nie ustawiać w ocenie)."""
    return {r.strip() for r in os.environ.get("SOLVER_DISABLE_RULES", "").split(",") if r.strip()}


def build(inst, *, guarded: bool = False, soft: tuple[str, ...] = ()) -> LeagueModel:
    lm = LeagueModel(inst, guarded=guarded)
    off = disabled_rules()
    for rule in STRUCTURE + CONDITIONS:
        if rule.__name__ not in off:
            rule(lm)
    for code in soft:
        if SOFT[code].__name__ not in off:
            SOFT[code](lm)
    return lm
