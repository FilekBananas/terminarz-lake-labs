"""Wycofanie drużyny w trakcie sezonu (dodatek dla operatora, poza oceną automatyczną).

Z rozmowy z zespołem technicznym PZPN:
- jedna drużyna wycofana: jej rywale w danej kolejce po prostu pauzują,
- dwie (i więcej): warto przeliczyć resztę sezonu, żeby nie było „pustych przebiegów” –
  drużyny, którym wypadł mecz, grają w tym czasie zaległe mecze, a sezon kończy się wcześniej,
- mecze, które już się odbyły, nie mogą się powtórzyć; rozegrane kolejki zostają bez zmian,

Przeliczenie (CP-SAT): każdy pozostały mecz (bez wycofanych drużyn) dostaje kolejkę z zakresu
po rozegranych; gospodarz zostaje ten sam; drużyna gra najwyżej raz w kolejce; wybory telewizji
zostają w swoich kolejkach; pary bezpieczeństwa (H5) i limit serii (H6) obowiązują dalej.
Cel: najpierw jak najkrótszy sezon (mniej pauz), potem jak najmniej przesuniętych meczów.
"""

from __future__ import annotations

import time

from ortools.sat.python import cp_model


def _pl(n: int, one: str, few: str, many: str) -> str:
    if n == 1:
        return f"{n} {one}"
    return f"{n} {few if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else many}"


def _pauses(teams, games, first, last):
    """Pauzy (drużyna nie gra) w kolejkach first..last."""
    playing = {}
    for r, h, a in games:
        playing.setdefault(r, set()).update((h, a))
    return sum(1 for r in range(first, last + 1) for t in teams if t not in playing.get(r, set()))


def withdraw(
    data: dict,
    matches: list[dict],
    withdrawn: list[str],
    played_rounds: int,
    time_limit: float = 10.0,
    workers: int = 4,
) -> dict:
    t0 = time.monotonic()
    teams = list(data.get("teams", []))
    unknown = [w for w in withdrawn if w not in teams]
    if not withdrawn or unknown:
        return {"status": "BAD_REQUEST", "summary": f"Nie znam drużyny: {', '.join(unknown) or '(brak)'}."}
    games = sorted((int(m["round"]), m["home"], m["away"]) for m in matches)
    R = max(r for r, _, _ in games)
    p = int(played_rounds)
    if not 0 <= p < R:
        return {"status": "BAD_REQUEST", "summary": f"Rozegrane kolejki muszą być z zakresu 0–{R - 1}."}
    W = set(withdrawn)
    stay = [t for t in teams if t not in W]
    played = [g for g in games if g[0] <= p]
    future = [g for g in games if g[0] > p and g[1] not in W and g[2] not in W]
    cancelled = [g for g in games if g[0] > p and (g[1] in W or g[2] in W)]

    before_last = max((r for r, _, _ in future), default=p)
    pauses_before = _pauses(stay, future, p + 1, before_last)

    # Model przeliczenia
    rounds = list(range(p + 1, R + 1))
    md = cp_model.CpModel()
    y = {(k, r): md.NewBoolVar("") for k in range(len(future)) for r in rounds}
    for k in range(len(future)):
        md.AddExactlyOne([y[k, r] for r in rounds])
    for t in stay:
        ks = [k for k, (_, h, a) in enumerate(future) if t in (h, a)]
        for r in rounds:
            md.AddAtMostOne([y[k, r] for k in ks])
    # wybory telewizji zostają w swoich kolejkach (jeśli mecz nadal istnieje)
    tv = {
        frozenset(it["teams"]): it
        for it in (data.get("tv_picks") or []) + (data.get("new_tv_picks") or [])
        if isinstance(it, dict) and len(it.get("teams", [])) == 2
    }
    kept_tv = []
    for k, (r0, h, a) in enumerate(future):
        it = tv.get(frozenset((h, a)))
        if it and int(it.get("round", -1)) == r0:
            md.Add(y[k, r0] == 1)
            kept_tv.append(it.get("id"))
    # pary bezpieczeństwa: nie obie u siebie w tej samej kolejce
    for sp in data.get("security_pairs") or []:
        a, b = sp.get("teams", [None, None])[:2]
        if a in W or b in W:
            continue
        ka = [k for k, g in enumerate(future) if g[1] == a]
        kb = [k for k, g in enumerate(future) if g[1] == b]
        for r in rounds:
            if ka and kb:
                md.Add(sum(y[k, r] for k in ka) + sum(y[k, r] for k in kb) <= 1)
    # limit serii u siebie / na wyjeździe (pauza przerywa serię, okno ms+1 kolejek)
    ms = int(data.get("max_streak", 3) or 3)
    home_fixed = {(t, r): 0 for t in stay for r in range(1, p + 1)}
    away_fixed = dict(home_fixed)
    for r, h, a in played:
        if h in home_fixed:
            home_fixed[h, r] = 1
        if a in away_fixed:
            away_fixed[a, r] = 1
    for t in stay:
        kh = [k for k, g in enumerate(future) if g[1] == t]
        ka = [k for k, g in enumerate(future) if g[2] == t]
        for s in range(1, R - ms + 1):
            win = range(s, s + ms + 1)
            if max(win) <= p:
                continue
            for ks, fixed in ((kh, home_fixed), (ka, away_fixed)):
                md.Add(
                    sum(fixed.get((t, r), 0) for r in win if r <= p) + sum(y[k, r] for k in ks for r in win if r > p)
                    <= ms
                )
    # cel: najkrótszy sezon, potem najmniej przesunięć
    last = md.NewIntVar(p, R, "last")
    for (_, r), v in y.items():
        md.Add(last >= r).OnlyEnforceIf(v)
    moved = sum(1 - y[k, g[0]] for k, g in enumerate(future))
    md.Minimize(1000 * last + moved)
    for (k, r), v in y.items():
        md.AddHint(v, int(future[k][0] == r))

    sv = cp_model.CpSolver()
    sv.parameters.max_time_in_seconds = max(0.5, time_limit)
    sv.parameters.num_workers = max(1, workers)
    st = sv.Solve(md)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {
            "status": "INFEASIBLE",
            "summary": "Nie da się przeliczyć reszty sezonu przy obecnych warunkach – zostaje wariant z pauzami.",
        }

    new_future = []
    changes = []
    for k, (r0, h, a) in enumerate(future):
        r1 = next(r for r in rounds if sv.Value(y[k, r]))
        new_future.append((r1, h, a))
        if r1 != r0:
            changes.append({"home": h, "away": a, "from": r0, "to": r1})
    new_last = max((r for r, _, _ in new_future), default=p)
    pauses_after = _pauses(stay, new_future, p + 1, new_last)
    shorter = before_last - new_last

    names = " i ".join(withdrawn)
    parts = [f"Wycofanie po kolejce {p}: {names}. Odwołane mecze: {len(cancelled)}; kolejki 1–{p} bez zmian."]
    if len(withdrawn) == 1 and not changes:
        parts.append("Rywale wycofanej drużyny w jej terminach pauzują – reszta terminarza bez zmian.")
    else:
        parts.append(
            f"Bez przeliczenia drużyny miałyby {_pl(pauses_before, 'pauzę', 'pauzy', 'pauz')}. "
            f"Po przeliczeniu: {_pl(pauses_after, 'pauza', 'pauzy', 'pauz')}"
            + (f", sezon krótszy o {_pl(shorter, 'kolejkę', 'kolejki', 'kolejek')}" if shorter > 0 else "")
            + f", przesunięte mecze: {len(changes)}."
        )
    if kept_tv:
        parts.append(f"Wybory telewizji zostały w swoich kolejkach ({len(kept_tv)}).")

    schedule = [{"round": r, "home": h, "away": a} for r, h, a in sorted(played + new_future)]
    return {
        "status": "OPTIMAL" if st == cp_model.OPTIMAL else "FEASIBLE",
        "summary": " ".join(parts),
        "withdrawn": withdrawn,
        "played_rounds": p,
        "cancelled": [{"round": r, "home": h, "away": a} for r, h, a in cancelled],
        "changes": changes,
        "pauses_before": pauses_before,
        "pauses_after": pauses_after,
        "last_round_before": before_last,
        "last_round_after": new_last,
        "kept_tv": kept_tv,
        "matches": schedule,
        "seconds": round(time.monotonic() - t0, 2),
    }


def reschedule_min_changes(
    data: dict, withdrawn: list[str], played_rounds: int, time_limit: float = 60.0, workers: int = 8
) -> dict:
    """Wycofanie drużyn w trakcie sezonu z celem „jak najmniej zmian” (wariant K23).

    Punkt odniesienia: `previous_schedule` z danych. Kolejki 1..played_rounds bez zmian; przyszłe mecze
    wycofanych drużyn odwołane; każdy pozostały mecz może zmienić kolejkę i/lub gospodarza (jedna zmiana
    na parę). Obowiązują wszystkie warunki z danych: wybory TV (stare i nowe), zakazy i nakazy gry u siebie,
    mecze zakazane, pary i grupy bezpieczeństwa, mecze rozdzielone i limit serii (pauza przerywa serię)."""
    t0 = time.monotonic()
    W, p = set(withdrawn), int(played_rounds)
    prev = sorted((int(g["round"]), g["home"], g["away"]) for g in data.get("previous_schedule") or [])
    if not prev:
        return {"status": "BAD_REQUEST", "summary": "Brak poprzedniego terminarza (previous_schedule)."}
    R = max(r for r, _, _ in prev)
    teams = list(data["teams"])
    fixed = [g for g in prev if g[0] <= p]
    future = [g for g in prev if g[0] > p and not ({g[1], g[2]} & W)]
    cancelled = [g for g in prev if g[0] > p and ({g[1], g[2]} & W)]
    rounds = list(range(p + 1, R + 1))
    md = cp_model.CpModel()
    # x[k, r, f]: mecz k w kolejce r; f=0 – gospodarz jak dawniej, f=1 – zamieniony
    x = {(k, r, f): md.NewBoolVar("") for k in range(len(future)) for r in rounds for f in (0, 1)}
    for k in range(len(future)):
        md.AddExactlyOne([x[k, r, f] for r in rounds for f in (0, 1)])

    def host_vars(team, r):
        out = []
        for k, (_, h, a) in enumerate(future):
            if h == team:
                out.append(x[k, r, 0])
            elif a == team:
                out.append(x[k, r, 1])
        return out

    def away_vars(team, r):
        out = []
        for k, (_, h, a) in enumerate(future):
            if a == team:
                out.append(x[k, r, 0])
            elif h == team:
                out.append(x[k, r, 1])
        return out

    stay = [t for t in teams if t not in W]
    for t in stay:
        for r in rounds:
            md.AddAtMostOne(host_vars(t, r) + away_vars(t, r))
    key = {frozenset((h, a)): k for k, (_, h, a) in enumerate(future)}
    fixed_round = {frozenset((h, a)): r for r, h, a in fixed}
    for it in (data.get("tv_picks") or []) + (data.get("new_tv_picks") or []):
        pk = frozenset(it["teams"])
        if pk in key:
            k = key[pk]
            _, h, _ = future[k]
            for r in rounds:
                for f in (0, 1):
                    host = h if f == 0 else future[k][2]
                    if r != it["round"] or (it.get("home") and host != it["home"]):
                        md.Add(x[k, r, f] == 0)
    for it in data.get("home_forbidden") or []:
        for r in it["rounds"]:
            if r > p and it["team"] not in W:
                for v in host_vars(it["team"], r):
                    md.Add(v == 0)
    for it in data.get("home_required") or []:
        for r in it["rounds"]:
            if r > p and it["team"] not in W:
                md.Add(sum(host_vars(it["team"], r)) == 1)
    for it in data.get("forbidden_match") or []:
        pk = frozenset(it["teams"])
        if pk in key:
            for r in it["rounds"]:
                if r > p:
                    md.Add(x[key[pk], r, 0] + x[key[pk], r, 1] == 0)
    for it in (data.get("security_pairs") or []) + (data.get("security_groups") or []):
        cap = it.get("max_home", 1)
        for r in rounds:
            md.Add(sum(v for t in it["teams"] if t not in W for v in host_vars(t, r)) <= cap)

    def round_expr(pair):
        pk = frozenset(pair)
        if pk in key:
            k = key[pk]
            return sum(r * (x[k, r, 0] + x[k, r, 1]) for r in rounds)
        return fixed_round.get(pk)

    for it in data.get("separated_matches") or []:
        a, b = (round_expr(m) for m in it["matches"])
        if a is None or b is None:
            continue
        sel = md.NewBoolVar("")
        md.Add(a - b >= it["min_gap"]).OnlyEnforceIf(sel)
        md.Add(b - a >= it["min_gap"]).OnlyEnforceIf(sel.Not())
    ms = int(data.get("max_streak", 3) or 3)
    fh = {(t, r): 0 for t in stay for r in range(1, p + 1)}
    fa = dict(fh)
    for r, h, a in fixed:
        if h in fh:
            fh[h, r] = 1
        if a in fa:
            fa[a, r] = 1
    for t in stay:
        for s in range(1, R - ms + 1):
            win = range(s, s + ms + 1)
            if max(win) <= p:
                continue
            md.Add(
                sum(fh.get((t, r), 0) for r in win if r <= p) + sum(v for r in win if r > p for v in host_vars(t, r))
                <= ms
            )
            md.Add(
                sum(fa.get((t, r), 0) for r in win if r <= p) + sum(v for r in win if r > p for v in away_vars(t, r))
                <= ms
            )
    changes = sum(1 - x[k, g[0], 0] for k, g in enumerate(future))
    md.Minimize(changes)
    for (k, r, f), v in x.items():
        md.AddHint(v, int(f == 0 and future[k][0] == r))
    sv = cp_model.CpSolver()
    sv.parameters.max_time_in_seconds = max(1.0, time_limit)
    sv.parameters.num_workers = max(1, workers)
    st = sv.Solve(md)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {
            "status": "INFEASIBLE" if st == cp_model.INFEASIBLE else "UNKNOWN",
            "summary": "Nie znaleziono terminarza przy tych warunkach.",
        }
    out, moved = [], []
    for k, (r0, h, a) in enumerate(future):
        r1, f1 = next((r, f) for r in rounds for f in (0, 1) if sv.Value(x[k, r, f]))
        hh, aa = (h, a) if f1 == 0 else (a, h)
        out.append((r1, hh, aa))
        if (r1, f1) != (r0, 0):
            moved.append({"home": hh, "away": aa, "from_round": r0, "to_round": r1, "host_changed": f1 == 1})
    n = len(moved)
    proven = st == cp_model.OPTIMAL
    summary = (
        f"Wycofanie po kolejce {p}: {' i '.join(withdrawn)}. Odwołane mecze: {len(cancelled)}; kolejki 1–{p} bez zmian. "
        f"Reszta sezonu spełnia wszystkie warunki przy {n} zmienionych meczach"
        + (" – to dowiedzione minimum." if proven else ".")
    )
    return {
        "status": "OPTIMAL" if proven else "FEASIBLE",
        "summary": summary,
        "changes": moved,
        "cancelled": [{"round": r, "home": h, "away": a} for r, h, a in cancelled],
        "matches": [{"round": r, "home": h, "away": a} for r, h, a in sorted(fixed + out)],
        "seconds": round(time.monotonic() - t0, 2),
    }
