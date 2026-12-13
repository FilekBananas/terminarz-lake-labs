"""Rozwiązywanie w procesie (dla aplikacji operatora i testów): dane jako dict, wynik jako dict."""

from __future__ import annotations

import time

from .instance import Instance, InvalidInput, parse_instance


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
            if "~" in cid:
                return f"Hity w różnych kolejkach: {a} – {b} i {c} – {d}"
            return f"Odstęp: {a} – {b} i {c} – {d} co najmniej {it['min_gap']} kolejek"
    return cid


def _rounds(rs) -> str:
    return ", ".join(str(r) for r in rs)


def solve_dict(raw: dict, time_limit: float = 10.0, workers: int = 8) -> dict:
    """Rozwiązuje test i dokłada informacje dla operatora (opisy konfliktu, macierz dom–wyjazd)."""
    from .attractiveness import expand

    raw = expand(raw)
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
        _big_stadiums(raw, inst, res)
        res["home_away"] = home_away_matrix(inst, res["matches"])
    return res


def _big_stadiums(raw: dict, inst: Instance, res: dict) -> None:
    """Dodatek aplikacji: hity (pole spread_hits z big_stadium) na większych stadionach, w miarę możliwości."""
    from .attractiveness import prefer_big_stadiums
    from .output import count_breaks

    sh = raw.get("spread_hits")
    if not isinstance(sh, dict) or not sh.get("big_stadium"):
        return
    res["matches"], moved = prefer_big_stadiums(inst, raw, res["matches"], sh.get("matches") or [])
    res.setdefault("penalties", {})["breaks"] = count_breaks(
        inst, [(m["round"], m["home"], m["away"]) for m in res["matches"]]
    )
    res["big_stadium_moves"] = moved


def home_away_matrix(inst: Instance, matches: list[dict]) -> dict:
    """Dla każdej drużyny lista 'H'/'A'/'-' po kolejkach oraz liczba przerw."""
    grid = {t: ["-"] * inst.num_rounds for t in inst.teams}
    for m in matches:
        grid[m["home"]][m["round"] - 1] = "H"
        grid[m["away"]][m["round"] - 1] = "A"
    breaks = {t: sum(1 for r in range(1, inst.num_rounds) if v[r] != "-" and v[r] == v[r - 1]) for t, v in grid.items()}
    return {"grid": grid, "breaks": breaks}


# Funkcje dla operatora
REMOVABLE_FIELDS = ("tv_picks", "security_pairs")  # K21: usuwać można tylko te warunki


def repair_dict(raw: dict, time_limit: float = 10.0, workers: int = 8) -> dict:
    """Propozycja naprawy (K21): najmniej wyborów telewizji i par bezpieczeństwa do usunięcia,
    żeby terminarz istniał, razem z tym terminarzem."""
    from ortools.sat.python import cp_model

    from .attractiveness import expand
    from .output import feasible_result
    from .rules import build

    raw = expand(raw)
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
        matches = lm.schedule(s.Value)
        # „Usunięte” to tylko warunki, które ten terminarz naprawdę łamie. Gdy solver nie zdążył
        # dowieść minimum (optimal=False), mógł wyłączyć warunek, który i tak jest spełniony.
        broken = _broken(inst, matches)
        removed = [c for c in removable if c in broken]
        res = feasible_result(inst, matches)
        res.update(
            status="REPAIRED",
            remove=removed,
            optimal=st == cp_model.OPTIMAL,
            remove_details=[{"id": c, "text": describe(inst, c)} for c in removed],
        )
        res["home_away"] = home_away_matrix(inst, res["matches"])
        return res
    if st == cp_model.INFEASIBLE:
        return {
            "status": "NO_REPAIR",
            "reason": "Nawet bez wszystkich wyborów telewizji i par bezpieczeństwa terminarz nie istnieje: "
            "sprzeczne są inne warunki (zakazy, nakazy, grupy, odstępy albo limit serii).",
        }
    return {"status": "UNKNOWN", "reason": "Nie znaleziono naprawy w limicie czasu."}


def _broken(inst: Instance, matches) -> set[str]:
    """Identyfikatory wyborów telewizji i par bezpieczeństwa, których terminarz nie spełnia."""
    host = {(r, h): a for r, h, a in matches}  # (kolejka, gospodarz) -> gość
    out = set()
    for p in inst.tv_picks:
        a, b = p["teams"]
        r = p["round"]
        ok = (
            host.get((r, a)) == b
            if p["home"] == a
            else host.get((r, b)) == a
            if p["home"] == b
            else host.get((r, a)) == b or host.get((r, b)) == a
        )
        if not ok:
            out.add(p["id"])
    for sp in inst.security_pairs:
        a, b = sp["teams"]
        if any((r, a) in host and (r, b) in host for r in range(1, inst.num_rounds + 1)):
            out.add(sp["id"])
    return out


def tv_slots_dict(raw: dict, teams: list[str], time_limit: float = 15.0, workers: int = 8) -> dict:
    """„Gdzie telewizja może wybrać mecz A–B?”: dla każdej kolejki i każdego gospodarza
    sprawdza, czy po dodaniu takiego wyboru terminarz nadal istnieje (przy obecnych warunkach)."""
    from ortools.sat.python import cp_model

    from .attractiveness import expand
    from .rules import build

    raw = expand(raw)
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
    # Wybór „A–B w kolejce r u gospodarza h” to jedna zmienna modelu. Przy lustrze kolejka wiosenna
    # u A i jesienna u B to ta sama zmienna, więc każdą sprawdzamy raz.
    var_of = {
        (r + 1, inst.teams[host]): lm.host_expr(host, guest, r)
        for r in range(lm.R)
        for host, guest in ((ia, ib), (ib, ia))
    }
    by_index = {v.Index(): v for v in var_of.values()}
    verdict: dict[int, bool] = {}

    def run(limit: float):
        s = cp_model.CpSolver()
        s.parameters.num_workers = workers
        s.parameters.max_time_in_seconds = limit
        st = s.Solve(lm.m)
        if st in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            # Każdy znaleziony terminarz rozstrzyga na „tak” te kolejki, w których para w nim gra,
            # i jest podpowiedzią dla następnych pytań.
            lm.m.ClearHints()
            for v in lm.x.values():
                lm.m.AddHint(v, s.Value(v))
            for v in lm.bye.values():
                lm.m.AddHint(v, s.Value(v))
            for k, v in by_index.items():
                if s.Value(v):
                    verdict[k] = True
        return st

    if run(max(0.1, min(5.0, deadline - time.monotonic()))) == cp_model.INFEASIBLE:
        return {"status": "BASE_INFEASIBLE", "reason": "Już obecne warunki się wykluczają; najpierw usuń sprzeczność."}
    # 1) Pytanie zbiorcze: „czy para może zagrać w którejkolwiek z nierozstrzygniętych kolejek?”.
    #    Odpowiedź „tak” rozstrzyga co najmniej jedną kolejkę, „nie” – wszystkie pozostałe naraz.
    while True:
        todo = [v for k, v in by_index.items() if k not in verdict]
        left = deadline - time.monotonic()
        if not todo or left < 0.05:
            break
        lm.m.Add(sum(todo) >= 1)  # kolejne zbiory są podzbiorami poprzednich, więc ograniczenia się nie gryzą
        st = run(max(0.05, min(5.0, left)))
        if st == cp_model.INFEASIBLE:
            verdict.update({v.Index(): False for v in todo})
        elif st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            break
    # 2) Gdy pytanie zbiorcze nie zmieściło się w czasie: pozostałe kolejki pojedynczo. Ograniczenia
    #    z kroku 1 zostają w modelu i są tu nieszkodliwe: gdy sprawdzana zmienna ma wartość 1,
    #    każde z nich jest spełnione (zawiera tę zmienną).
    for k, v in by_index.items():
        left = deadline - time.monotonic()
        if k in verdict or left < 0.05:
            continue
        lm.m.ClearAssumptions()
        lm.m.AddAssumptions([v])
        if run(max(0.05, min(2.0, left))) == cp_model.INFEASIBLE:
            verdict[k] = False
    slots = {}
    for (r, host), v in var_of.items():
        slots.setdefault(r, {})[host] = verdict.get(v.Index())
    rows = [{"round": r, "home": {a: slots[r][a], b: slots[r][b]}} for r in sorted(slots)]
    return {
        "status": "OK",
        "teams": [a, b],
        "rounds": rows,
        "legend": "true = można, false = nie da się, null = nie rozstrzygnięto w limicie czasu",
    }
