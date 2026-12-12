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
