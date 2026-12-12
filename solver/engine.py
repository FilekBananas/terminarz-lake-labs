"""Sterowanie rozwiązywaniem: fazy, limit czasu, zapis wyniku „w locie” i wyjaśnianie sprzeczności.

Przebieg dla jednego testu:
  1. Konstrukcja z tablic Bergera (`pattern.py`): w ułamku sekundy daje terminarz z minimalną
     liczbą przerw, jeśli da się go dopasować do warunków. Sprawdzony niezależnie (`check.py`)
     trafia od razu do pliku wyniku.
  2. Pełny model CP-SAT (`rules.py`) z podpowiedzią z kroku 1 poprawia wynik (mniej przerw,
     mniej zmian w K23) albo dowodzi, że terminarza nie ma.
  3. Przy sprzeczności: nieredukowalny zbiór kolidujących warunków (K19, K20).

Bezpieczeństwo wyniku (karta: fałszywa sprzeczność kosztuje punkty):
- INFEASIBLE_PROVEN tylko po dowodzie CP-SAT dla warunków TWARDYCH. Warunki miękkie (K6–K8)
  próbujemy spełnić, ale jeśli przez nie model jest sprzeczny, liczymy jeszcze raz bez nich.
- Plik wyniku zmienia się tylko na lepszy i zawsze atomowo.
"""
from __future__ import annotations

import os
import threading
import time

from ortools.sat.python import cp_model

from .check import hard_violations, soft_ok
from .construct import add_hint
from .instance import Instance
from .output import Writer, count_breaks, feasible_result
from .pattern import pattern_schedule
from .rules import BREAK_OBJECTIVES, SOFT, build


class Incumbent:
    """Najlepszy dotąd terminarz; do pliku trafia tylko poprawa."""

    WRITE_GAP = 0.2   # najmniejszy odstęp między zapisami pliku [s]

    def __init__(self, inst: Instance, writer: Writer, soft: tuple[str, ...]):
        self.inst, self.writer, self.soft = inst, writer, soft
        self.want_breaks = any(c in BREAK_OBJECTIVES for c in inst.scored)
        self.key = None
        self.matches = None
        self._pending = False
        self._last_write = 0.0
        self._lock = threading.RLock()
        self._timer = None

    def quality(self, matches) -> tuple:
        inst = self.inst
        soft = sum(soft_ok(inst, matches, c) for c in self.soft)
        cost = 0
        if inst.in_season:
            cost += 1000 * len(set(inst.previous) - set(matches))
        if self.want_breaks or inst.in_season:
            cost += count_breaks(inst, matches) if self.want_breaks else 0
        return soft, -cost

    def offer(self, matches) -> bool:
        key = self.quality(matches)
        with self._lock:
            if self.key is not None and key <= self.key:
                return False
            self.key, self.matches, self._pending = key, matches, True
            wait = self.WRITE_GAP - (time.monotonic() - self._last_write)
            if wait <= 0:
                self.flush()
            elif self._timer is None:
                # Przy szybkich poprawkach nie piszemy co milisekundę, ale lepszy terminarz nie może
                # czekać w pamięci do końca liczenia: program bywa zatrzymany limitem czasu,
                # a liczy się plik, który już istnieje.
                self._timer = threading.Timer(wait, self._late_flush)
                self._timer.daemon = True
                self._timer.start()
        return True

    def _late_flush(self) -> None:
        with self._lock:
            self._timer = None
            self.flush()

    def flush(self) -> None:
        with self._lock:
            if not self._pending:
                return
            try:
                self.writer.write(feasible_result(self.inst, self.matches))
            except OSError as e:   # chwilowy błąd zapisu nie przerywa liczenia; próba przy kolejnym flush
                _log(f"zapis wyniku nieudany: {e}")
                return
            self._pending = False
            self._last_write = time.monotonic()


class _Saver(cp_model.CpSolverSolutionCallback):
    def __init__(self, lm, inc: Incumbent):
        super().__init__()
        self.lm, self.inc = lm, inc
        self.found = False

    def on_solution_callback(self) -> None:
        self.found = True
        self.inc.offer(self.lm.schedule(self.Value))


def _objective(lm) -> None:
    inst = lm.inst
    terms = []
    if inst.in_season:
        # K23: jak najmniej meczów z inną kolejką albo innym gospodarzem niż poprzednio.
        idx = lm.idx
        changes = sum(1 - lm.host_expr(idx[h], idx[a], r - 1)
                      for r, h, a in inst.previous if r > inst.played_rounds)
        terms.append((1000, changes))
    if any(c in BREAK_OBJECTIVES for c in inst.scored):
        terms.append((1, lm.total_breaks()))
        if os.environ.get("SOLVER_LB") == "1":
            lm.m.Add(lm.total_breaks() >= breaks_lower_bound(inst))
        if os.environ.get("SOLVER_PARITY") == "1" and not inst.has_byes:
            # W każdej kolejce gospodarzy jest N/2, więc przerw „dom-dom” jest tyle samo co
            # „wyjazd-wyjazd”: liczba przerw między dwiema kolejkami jest parzysta.
            for r in range(1, lm.R):
                k = lm.m.NewIntVar(0, lm.n // 2, f"par{r}")
                lm.m.Add(sum(lm.brk[i, r] for i in range(lm.n)) == 2 * k)
    if terms:
        lm.m.Minimize(sum(w * t for w, t in terms) if len(terms) > 1 else terms[0][1])


def _hint(lm, seed) -> None:
    """Podpowiedź: rozwiązanie z konstrukcji, poprzedni terminarz (K23) albo tablica Bergera."""
    inst, idx = lm.inst, lm.idx
    if seed is not None:
        on = {(i, j, r) for r, i, j in seed}
    elif inst.in_season:
        on = {(idx[h], idx[a], r - 1) for r, h, a in inst.previous if r <= lm.L}
    else:
        add_hint(lm)
        return
    for k, v in lm.x.items():
        lm.m.AddHint(v, 1 if k in on else 0)
    if lm.bye:
        playing = {(i, r) for (i, j, r) in on} | {(j, r) for (i, j, r) in on}
        for (i, r), v in lm.bye.items():
            lm.m.AddHint(v, 0 if (i, r) in playing else 1)


def _season(inst: Instance, autumn) -> list[tuple[int, str, str]]:
    """Mecze jesienne w indeksach -> cały sezon (z lustrem) w nazwach drużyn."""
    T, L = inst.teams, inst.rounds_per_leg
    out = [(r + 1, T[i], T[j]) for r, i, j in autumn]
    if inst.mirrored:
        out += [(r + 1 + L, T[j], T[i]) for r, i, j in autumn]
    return sorted(out)


def _dirty_rounds(inst: Instance) -> set[int]:
    """K23: kolejki jesienne (1-based, nierozegrane), w których poprzedni terminarz łamie nowe warunki."""
    L, P = inst.rounds_per_leg, inst.played_rounds
    autumn = [(r, h, a) for r, h, a in inst.previous if r <= L]
    where = {frozenset((h, a)): r for r, h, a in autumn}
    venue = {}
    for r, h, a in autumn:
        venue[h, r], venue[a, r] = "H", "A"
    fold = lambda r: r - L if r > L else r  # noqa: E731  wiosna -> jesień
    dirty = set()
    for p in inst.tv_picks:
        r, pair = fold(p["round"]), frozenset(p["teams"])
        ok = where.get(pair) == r and (p["home"] is None or venue.get((p["home"], r)) == ("H" if p["round"] <= L else "A"))
        if not ok:
            dirty |= {r, where.get(pair, r)}
    for z in inst.home_forbidden:
        dirty |= {fold(r) for r in z["rounds"] if venue.get((z["team"], fold(r))) == ("H" if r <= L else "A")}
    for z in inst.home_required:
        dirty |= {fold(r) for r in z["rounds"] if venue.get((z["team"], fold(r))) != ("H" if r <= L else "A")}
    for f in inst.forbidden_match:
        dirty |= {fold(r) for r in f["rounds"] if where.get(frozenset(f["teams"])) == fold(r)}
    for sp in inst.security_pairs:
        a, b = sp["teams"]
        dirty |= {r for r in range(1, L + 1) if venue.get((a, r)) == venue.get((b, r)) == "H"}
    for g in inst.security_groups:
        dirty |= {r for r in range(1, L + 1) if sum(venue.get((t, r)) == "H" for t in g["teams"]) > g["max_home"]}
    return {r for r in dirty if r > P}


def _local_repair(inst: Instance, inc: Incumbent, deadline: float, workers: int):
    """K23: naprawa w małym sąsiedztwie. Kolejki spoza sąsiedztwa zostają jak w poprzednim
    terminarzu; sąsiedztwo rośnie (±0, ±1, ±2, ±4 kolejki wokół problemów), dopóki starcza czasu.
    Mały model rozwiązuje się szybko i z natury zmienia mało meczów. Zwraca najlepszy
    terminarz jesienny [(kolejka 0-based, gospodarz, gość)] w indeksach albo None."""
    L, P = inst.rounds_per_leg, inst.played_rounds
    dirty = _dirty_rounds(inst)
    if not dirty:
        return None
    best = None
    for spread in (0, 1, 2, 4):
        left = deadline - time.monotonic()
        if left < 1.0:
            break
        free = {r for d in dirty for r in range(d - spread, d + spread + 1) if P < r <= L}
        lm = build(inst)
        _objective(lm)
        _hint(lm, best)
        idx = lm.idx
        for r, h, a in inst.previous:
            if P < r <= L and r not in free:
                lm.m.Add(lm.x[idx[h], idx[a], r - 1] == 1)
        s = cp_model.CpSolver()
        s.parameters.num_workers = workers
        s.parameters.max_time_in_seconds = max(0.2, min(left * 0.25, 4.0))
        cb = _Saver(lm, inc)
        st = s.Solve(lm.m, cb)
        inc.flush()
        if cb.found:
            best = [(r, i, j) for (i, j, r), v in lm.x.items() if s.Value(v)]
        if st == cp_model.OPTIMAL and len(free) >= L - P:
            break
    return best


def _log(msg: str) -> None:
    import sys
    print(msg, file=sys.stderr)


def breaks_lower_bound(inst: Instance) -> int:
    """Dolne ograniczenie liczby przerw: jedna runda, parzysta liczba drużyn – N−2 (twierdzenie
    o terminarzach kołowych: najwyżej dwie drużyny mogą nie mieć przerwy). W innych wariantach 0."""
    if inst.legs == 1 and not inst.has_byes:
        return max(0, inst.n - 2)
    return 0


def _provably_best(inst: Instance, inc: Incumbent, season) -> bool:
    """Czy dalsze liczenie nic nie da: warunki miękkie spełnione i (gdy oceniane są przerwy)
    liczba przerw równa dolnemu ograniczeniu; bez celu optymalizacji każdy poprawny terminarz jest końcowy."""
    if inst.in_season or not all(soft_ok(inst, season, c) for c in inc.soft):
        return False
    if not inc.want_breaks:
        return True
    return count_breaks(inst, season) <= breaks_lower_bound(inst)


def solve(inst: Instance, writer: Writer, deadline: float, workers: int = 8) -> str:
    soft = tuple(c for c in inst.scored if c in SOFT)
    inc = Incumbent(inst, writer, soft)
    try:
        return _solve(inst, writer, deadline, workers, soft, inc)
    finally:
        inc.flush()   # także przy wyjątku: najlepszy znaleziony terminarz trafia do pliku


def _solve(inst: Instance, writer: Writer, deadline: float, workers: int, soft, inc: Incumbent) -> str:
    seed = None
    if inst.in_season:
        seed = _local_repair(inst, inc, time.monotonic() + 0.5 * (deadline - time.monotonic()), workers)
    else:
        budget = min(3.0, 0.15 * (deadline - time.monotonic()))
        seed = pattern_schedule(inst, time.monotonic() + budget, workers=min(2, workers))
        if seed is not None:
            season = _season(inst, seed)
            if not hard_violations(inst, season):
                inc.offer(season)
                inc.flush()
                if _provably_best(inst, inc, season):
                    _log("szkielet z tablic Bergera jest optymalny: koniec bez dalszego liczenia")
                    return "FEASIBLE"
            else:
                seed = None
        if seed is None and inc.want_breaks and os.environ.get("SOLVER_NO_RELAX") != "1":
            # Brak idealnego szkieletu: szkielet łamiący jak najmniej warunków jako podpowiedź.
            budget = min(3.0, 0.08 * (deadline - time.monotonic()))
            seed = pattern_schedule(inst, time.monotonic() + budget, workers=min(2, workers), relax=True)

    phases = [soft, ()] if soft else [()]
    for k, s in enumerate(phases):
        lm = build(inst, soft=s)
        _objective(lm)
        _hint(lm, seed)
        solver = cp_model.CpSolver()
        left = deadline - time.monotonic()
        solver.parameters.max_time_in_seconds = max(0.05, left)
        solver.parameters.num_workers = workers
        if os.environ.get("SOLVER_INTERLEAVE") == "1":
            solver.parameters.interleave_search = True
        if os.environ.get("SOLVER_LINEARIZATION"):
            solver.parameters.linearization_level = int(os.environ["SOLVER_LINEARIZATION"])
        cb = _Saver(lm, inc)
        guard = None
        if k == 0 and len(phases) > 1:
            # Faza z warunkami miękkimi: jeśli do połowy czasu nie ma w niej żadnego terminarza,
            # przerywamy ją i liczymy bez warunków miękkich. Jeśli terminarz jest, poprawiamy go
            # do końca limitu (wcześniej faza kończyła się w połowie czasu także wtedy).
            guard = threading.Timer(max(0.05, left * 0.5), _stop_if_empty, (solver, cb))
            guard.daemon = True
            guard.start()
        try:
            status = solver.Solve(lm.m, cb)
        finally:
            if guard is not None:
                guard.cancel()
        inc.flush()
        if inc.matches is not None and (cb.found or not s):
            return "FEASIBLE"
        if status == cp_model.INFEASIBLE and not s:
            writer.write({"status": "INFEASIBLE_PROVEN", "conflict": []})
            conflict = explain_conflict(inst, deadline, workers)
            writer.write({"status": "INFEASIBLE_PROVEN", "conflict": conflict})
            return "INFEASIBLE_PROVEN"
        # sprzeczność albo brak czasu z warunkami miękkimi: próbujemy bez nich
    if inc.matches is not None:
        return "FEASIBLE"
    writer.write({"status": "UNKNOWN"})
    return "UNKNOWN"


def _stop_if_empty(solver, cb: _Saver) -> None:
    if not cb.found:
        solver.StopSearch()


def explain_conflict(inst: Instance, deadline: float, workers: int) -> list[str]:
    """Nieredukowalny zbiór warunków, które razem są sprzeczne (K19, K20).

    1) CP-SAT z założeniami podaje zbiór warunków wystarczający do sprzeczności.
    2) Usuwamy po kolei każdy warunek; jeśli bez niego nadal jest sprzecznie, wyrzucamy go.
       Warunek, bez którego terminarz istnieje, jest konieczny. Na końcu zostaje zbiór,
       z którego nie da się nic usunąć (gdy starczy czasu).
    """
    lm = build(inst, guarded=True)
    lits = lm.guards
    if not lits:
        return []
    m = lm.m
    m.AddAssumptions(list(lits.values()))
    s = cp_model.CpSolver()
    s.parameters.num_workers = 1  # rdzeń z założeń wymaga jednego wątku
    s.parameters.max_time_in_seconds = max(0.05, (deadline - time.monotonic()) * 0.5)
    if s.Solve(m) != cp_model.INFEASIBLE:
        return []
    core_idx = set(s.SufficientAssumptionsForInfeasibility())
    keep = [cid for cid, lit in lits.items() if lit.Index() in core_idx]

    for cid in list(keep):
        left = deadline - time.monotonic()
        if left < 0.05:
            break
        trial = [c for c in keep if c != cid]
        m.ClearAssumptions()
        m.AddAssumptions([lits[c] for c in trial])
        t = cp_model.CpSolver()
        t.parameters.num_workers = 1  # CP-SAT z założeniami i tak liczy jednym wątkiem
        t.parameters.max_time_in_seconds = max(0.05, min(left, 5.0))
        if t.Solve(m) == cp_model.INFEASIBLE:
            keep = trial
    return keep
