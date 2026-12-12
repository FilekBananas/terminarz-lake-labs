"""Rozwiązywanie w procesie (dla aplikacji operatora i testów): dane jako dict, wynik jako dict."""
from __future__ import annotations

import time

from .instance import InvalidInput, Instance, parse_instance


class MemoryWriter:
    """Zamiast pliku trzyma ostatni zapisany wynik."""

    def __init__(self):
        self.result: dict = {"status": "UNKNOWN"}

    def write(self, result: dict) -> None:
        self.result = result


def describe(inst: Instance, cid: str) -> str:
    """Opis warunku po polsku, do raportu sprzeczności."""
    for field, it in inst.conditions():
        if it["id"] != cid:
            continue
        if field == "tv_picks":
            a, b = it["teams"]
            host = f", gospodarz {it['home']}" if it["home"] else ""
            return f"Telewizja: {a} – {b} w kolejce {it['round']}{host}"
        if field == "security_pairs":
            return f"Bezpieczeństwo: {' i '.join(it['teams'])} nie mogą grać u siebie w tej samej kolejce"
        if field == "security_groups":
            return f"Grupa bezpieczeństwa: z {', '.join(it['teams'])} najwyżej {it['max_home']} u siebie w kolejce"
        if field == "home_forbidden":
            return f"Zakaz gry u siebie: {it['team']} w kolejkach {_rounds(it['rounds'])}"
        if field == "home_required":
            return f"Nakaz gry u siebie: {it['team']} w kolejkach {_rounds(it['rounds'])}"
        if field == "forbidden_match":
            return f"Mecz zakazany: {' – '.join(it['teams'])} w kolejkach {_rounds(it['rounds'])}"
        if field == "separated_matches":
            (a, b), (c, d) = it["matches"]
            return f"Odstęp: {a} – {b} i {c} – {d} co najmniej {it['min_gap']} kolejek"
    return cid


def _rounds(rs) -> str:
    return ", ".join(str(r) for r in rs)


def solve_dict(raw: dict, time_limit: float = 10.0, workers: int = 8) -> dict:
    """Rozwiązuje test i dokłada informacje dla operatora (opisy konfliktu, macierz dom–wyjazd)."""
    try:
        inst = parse_instance(raw)
    except InvalidInput as e:
        return {"status": "INVALID_INPUT", "reason": str(e)}
    from .engine import solve
    w = MemoryWriter()
    t0 = time.monotonic()
    solve(inst, w, t0 + time_limit, workers=workers)
    res = dict(w.result)
    res["elapsed_seconds"] = round(time.monotonic() - t0, 2)
    if res["status"] == "INFEASIBLE_PROVEN":
        res["conflict_details"] = [{"id": c, "text": describe(inst, c)} for c in res.get("conflict", [])]
    if res["status"] == "FEASIBLE":
        res["home_away"] = home_away_matrix(inst, res["matches"])
    return res


def home_away_matrix(inst: Instance, matches: list[dict]) -> dict:
    """Dla każdej drużyny lista 'H'/'A'/'-' po kolejkach oraz liczba przerw."""
    grid = {t: ["-"] * inst.num_rounds for t in inst.teams}
    for m in matches:
        grid[m["home"]][m["round"] - 1] = "H"
        grid[m["away"]][m["round"] - 1] = "A"
    breaks = {t: sum(1 for r in range(1, inst.num_rounds) if v[r] != "-" and v[r] == v[r - 1])
              for t, v in grid.items()}
    return {"grid": grid, "breaks": breaks}


# ====================================================================== funkcje dla operatora
REMOVABLE_FIELDS = ("tv_picks", "security_pairs")  # K21: usuwać można tylko te warunki


def repair_dict(raw: dict, time_limit: float = 10.0, workers: int = 8) -> dict:
    """Propozycja naprawy (K21): najmniej wyborów telewizji i par bezpieczeństwa do usunięcia,
    żeby terminarz istniał, razem z tym terminarzem."""
    from ortools.sat.python import cp_model

    from .output import feasible_result
    from .rules import build
    try:
        inst = parse_instance(raw)
    except InvalidInput as e:
        return {"status": "INVALID_INPUT", "reason": str(e)}
    lm = build(inst, guarded=True)
    removable = [it["id"] for f in REMOVABLE_FIELDS for it in getattr(inst, f) if it["id"] in lm.guards]
    for cid, lit in lm.guards.items():
        if cid not in removable:
            lm.m.Add(lit == 1)
    lm.m.Minimize(sum(1 - lm.guards[c] for c in removable))
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = time_limit
    s.parameters.num_workers = workers
    st = s.Solve(lm.m)
    if st in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        removed = [c for c in removable if not s.Value(lm.guards[c])]
        res = feasible_result(inst, lm.schedule(s.Value))
        res.update(status="REPAIRED", remove=removed, optimal=st == cp_model.OPTIMAL,
                   remove_details=[{"id": c, "text": describe(inst, c)} for c in removed])
        res["home_away"] = home_away_matrix(inst, res["matches"])
        return res
    if st == cp_model.INFEASIBLE:
        return {"status": "NO_REPAIR",
                "reason": "Nawet bez wszystkich wyborów telewizji i par bezpieczeństwa terminarz nie istnieje: "
                          "sprzeczne są inne warunki (zakazy, nakazy, grupy, odstępy albo limit serii)."}
    return {"status": "UNKNOWN", "reason": "Nie znaleziono naprawy w limicie czasu."}


def tv_slots_dict(raw: dict, teams: list[str], time_limit: float = 15.0, workers: int = 8) -> dict:
    """„Gdzie telewizja może wybrać mecz A–B?”: dla każdej kolejki i każdego gospodarza
    sprawdza, czy po dodaniu takiego wyboru terminarz nadal istnieje (przy obecnych warunkach)."""
    from ortools.sat.python import cp_model

    from .rules import build
    try:
        inst = parse_instance(raw)
    except InvalidInput as e:
        return {"status": "INVALID_INPUT", "reason": str(e)}
    a, b = teams
    if a not in inst.teams or b not in inst.teams or a == b:
        return {"status": "INVALID_INPUT", "reason": "wybierz dwie różne drużyny z ligi"}
    deadline = time.monotonic() + time_limit
    lm = build(inst)
    ia, ib = lm.idx[a], lm.idx[b]
    cand = {}
    for r in range(lm.R):
        for host, guest in ((ia, ib), (ib, ia)):
            lit = lm.m.NewBoolVar(f"slot{r}_{host}")
            lm.m.Add(lm.host_expr(host, guest, r) == 1).OnlyEnforceIf(lit)
            cand[r + 1, inst.teams[host]] = lit
    s = cp_model.CpSolver()
    s.parameters.num_workers = workers
    s.parameters.max_time_in_seconds = max(0.1, min(5.0, deadline - time.monotonic()))
    if s.Solve(lm.m) == cp_model.INFEASIBLE:
        return {"status": "BASE_INFEASIBLE", "reason": "Już obecne warunki się wykluczają; najpierw usuń sprzeczność."}
    slots = {}
    for (r, host), lit in cand.items():
        left = deadline - time.monotonic()
        if left < 0.05:
            slots.setdefault(r, {})[host] = None
            continue
        lm.m.ClearAssumptions()
        lm.m.AddAssumptions([lit])
        t = cp_model.CpSolver()
        t.parameters.num_workers = workers
        t.parameters.max_time_in_seconds = max(0.05, min(2.0, left))
        st = t.Solve(lm.m)
        slots.setdefault(r, {})[host] = (True if st in (cp_model.OPTIMAL, cp_model.FEASIBLE)
                                         else False if st == cp_model.INFEASIBLE else None)
    rows = [{"round": r, "home": {a: slots[r][a], b: slots[r][b]}} for r in sorted(slots)]
    return {"status": "OK", "teams": [a, b], "rounds": rows,
            "legend": "true = można, false = nie da się, null = nie rozstrzygnięto w limicie czasu"}
