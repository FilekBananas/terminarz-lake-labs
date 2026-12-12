"""Szybka konstrukcja terminarza z małą liczbą przerw: przypisanie drużyn do pozycji tablicy Bergera.

Tablica Bergera (metoda kołowa) to gotowy system każdy z każdym z minimalną liczbą przerw
(N-2 w jednej rundzie). Zamiast układać terminarz od zera szukamy tylko permutacji drużyn
na pozycjach tablicy (mały model: N×N zmiennych), która spełnia wybory telewizji, bezpieczeństwo
i pozostałe warunki twarde. Sprawdzamy kilka wariantów tablicy (odwrócona kolejność kolejek,
zamienieni gospodarze). Wynik służy jako pierwsze rozwiązanie i podpowiedź dla pełnego modelu.
"""
from __future__ import annotations

import time

from ortools.sat.python import cp_model

from .construct import circle_rounds


def _variant_table(m: int, reverse: bool, swap: bool):
    """opp[s][r], host[s][r] dla jednej rundy (r < m-1) w danym wariancie tablicy."""
    rounds = circle_rounds(m)
    if reverse:
        rounds = rounds[::-1]
    opp = [[None] * (m - 1) for _ in range(m)]
    host = [[0] * (m - 1) for _ in range(m)]
    for r, games in enumerate(rounds):
        for a, b in games:
            if swap:
                a, b = b, a
            opp[a][r], opp[b][r] = b, a
            host[a][r] = 1
    return opp, host


def _build(inst, opp, host, relax: bool = False):
    """relax=True: wybory TV, bezpieczeństwo i pozostałe warunki z identyfikatorem są miękkie
    (cel: spełnić jak najwięcej) – daje „prawie pasujący” szkielet o minimalnej liczbie przerw."""
    n, m = inst.n, (inst.n + 1 if inst.n % 2 else inst.n)
    L = m - 1
    R = inst.num_rounds
    D = m - 1 if inst.n % 2 else None          # drużyna-widmo zawsze na pozycji stałej
    idx = {t: k for k, t in enumerate(inst.teams)}
    mirrored = inst.legs == 2
    md = cp_model.CpModel()
    oks = []

    def ok_lit():
        """Literał „warunek spełniony” (w trybie miękkim) albo None (twardo)."""
        if not relax:
            return None
        v = md.NewBoolVar("")
        oks.append(v)
        return v

    def en(ct, ok):
        if ok is not None:
            ct.OnlyEnforceIf(ok)
        return ct

    slots = [s for s in range(m) if s != D]
    y = {(t, s): md.NewBoolVar(f"y{t}_{s}") for t in range(n) for s in slots}
    for t in range(n):
        md.AddExactlyOne(y[t, s] for s in slots)
    for s in slots:
        md.AddExactlyOne(y[t, s] for t in range(n))

    def r0f(r):                       # kolejka sezonu -> (kolejka tablicy, zamiana gospodarzy)
        return (r - L, True) if r >= L else (r, False)

    def home(t, r):
        r0, flip = r0f(r)
        return sum(y[t, s] * ((1 - host[s][r0]) if flip else host[s][r0])
                   for s in slots if opp[s][r0] != D)

    def plays(t, r):
        r0, _ = r0f(r)
        return 1 - sum(y[t, s] for s in slots if opp[s][r0] == D) if D is not None else 1

    meet_cache = {}

    def meet(a, b):
        """z[r0] = 1, gdy a i b grają ze sobą w kolejce jesiennej r0 (dokładnie raz)."""
        key = (min(a, b), max(a, b))
        if key not in meet_cache:
            z = [md.NewBoolVar("") for _ in range(L)]
            for r in range(L):
                for s in slots:
                    if opp[s][r] != D:
                        md.Add(z[r] >= y[a, s] + y[b, opp[s][r]] - 1)
            md.AddExactlyOne(z)
            meet_cache[key] = z
        return meet_cache[key]

    for p in inst.tv_picks:
        a, b = idx[p["teams"][0]], idx[p["teams"][1]]
        r0, flip = r0f(p["round"] - 1)
        ok = ok_lit()
        for s in slots:
            o = opp[s][r0]
            if o == D:
                en(md.Add(y[a, s] == 0), ok)
            else:
                en(md.AddBoolOr([y[a, s].Not(), y[b, o]]), ok)
        if p["home"] is not None:
            h = idx[p["home"]]
            for s in slots:
                is_host = host[s][r0] if not flip else 1 - host[s][r0]
                if opp[s][r0] == D or not is_host:
                    en(md.Add(y[h, s] == 0), ok)
    for sp in inst.security_pairs:
        a, b = (idx[t] for t in sp["teams"])
        ok = ok_lit()
        for r in range(R):
            en(md.Add(home(a, r) + home(b, r) <= 1), ok)
    for g in inst.security_groups:
        ids = [idx[t] for t in g["teams"]]
        ok = ok_lit()
        for r in range(R):
            en(md.Add(sum(home(t, r) for t in ids) <= g["max_home"]), ok)
    for z in inst.home_forbidden:
        ok = ok_lit()
        for r in z["rounds"]:
            en(md.Add(home(idx[z["team"]], r - 1) == 0), ok)
    for z in inst.home_required:
        ok = ok_lit()
        for r in z["rounds"]:
            en(md.Add(home(idx[z["team"]], r - 1) == 1), ok)
    for f in inst.forbidden_match:
        a, b = (idx[t] for t in f["teams"])
        z = meet(a, b)
        ok = ok_lit()
        for r in f["rounds"]:
            en(md.Add(z[r0f(r - 1)[0]] == 0), ok)
    occ = [0, L] if mirrored else [0]
    for sm in inst.separated_matches:
        (a, b), (c, d) = ((idx[p], idx[q]) for p, q in sm["matches"])
        z1, z2 = meet(a, b), meet(c, d)
        for r1 in range(L):
            for r2 in range(L):
                if any(abs((r1 + o1) - (r2 + o2)) < sm["min_gap"] for o1 in occ for o2 in occ):
                    md.Add(z1[r1] + z2[r2] <= 1)
    if relax:
        md.Maximize(sum(oks))
    k = inst.max_streak
    for t in range(n):
        for s0 in range(R - k):
            win = range(s0, s0 + k + 1)
            md.Add(sum(home(t, r) for r in win) <= k)
            md.Add(sum(plays(t, r) - home(t, r) for r in win) <= k)
    return md, y, slots, D


def _games(opp, host, slots, D, team_at, m):
    out = []
    for sl in slots:
        for r in range(m - 1):
            o = opp[sl][r]
            if o != D and host[sl][r]:
                out.append((r, team_at[sl], team_at[o]))
    return out


def pattern_schedule(inst, deadline: float, workers: int = 2, relax: bool = False):
    """Terminarz jesienny [(kolejka 0-based, gospodarz, gość)] w indeksach drużyn albo None.

    relax=False: tylko szkielet spełniający wszystkie warunki (gotowe rozwiązanie).
    relax=True: szkielet łamiący jak najmniej warunków – tylko jako podpowiedź dla solvera."""
    if inst.in_season:
        return None
    m = inst.n + 1 if inst.n % 2 else inst.n
    best, best_ok = None, -1
    variants = [(rev, sw) for rev in (False, True) for sw in (False, True)]
    for k, (reverse, swap) in enumerate(variants):
        left = deadline - time.monotonic()
        if left < 0.2:
            break
        opp, host = _variant_table(m, reverse, swap)
        md, y, slots, D = _build(inst, opp, host, relax=relax)
        s = cp_model.CpSolver()
        s.parameters.num_workers = workers
        s.parameters.max_time_in_seconds = min(left / (len(variants) - k), 3.0) if relax else min(left, 3.0)
        st = s.Solve(md)
        if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            continue
        team_at = {sl: t for (t, sl), v in y.items() if s.Value(v)}
        games = _games(opp, host, slots, D, team_at, m)
        if not relax:
            return games
        if s.ObjectiveValue() > best_ok:
            best, best_ok = games, s.ObjectiveValue()
    return best
