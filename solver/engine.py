"""Sterowanie rozwiązywaniem: fazy, limit czasu, zapis wyniku „w locie” i wyjaśnianie sprzeczności.

Przebieg dla jednego testu:
  1. Konstrukcja z tablic Bergera (`pattern.py`): w ułamku sekundy daje terminarz z minimalną
     liczbą przerw, jeśli da się go dopasować do warunków. Sprawdzony niezależnie (`check.py`)
     trafia od razu do pliku wyniku.
  2. Gdy żadna tablica nie pasuje, a oceniane są przerwy (jedna runda, 10–20 drużyn): pełny model
     z limitem przerw na drużynę (`_capped_stages`) – uogólnienie szkieletu, które szybko daje
     terminarze bliskie minimum i potrafi dowieść, że minimum to N przerw.
  3. Pełny model CP-SAT (`rules.py`) z podpowiedzią z poprzednich kroków poprawia wynik (mniej
     przerw, mniej zmian w K23) albo dowodzi, że terminarza nie ma.
  4. Przy sprzeczności: nieredukowalny zbiór kolidujących warunków (K19, K20).
Zmiana w trakcie sezonu (K23) zamiast kroku 1 ma naprawę lokalną (`_Repair`): wiele małych
modeli z kilkoma „wolnymi” kolejkami; pełny model liczy dopiero, gdy naprawa nic nie znalazła.

Bezpieczeństwo wyniku (karta: fałszywa sprzeczność kosztuje punkty):
- INFEASIBLE_PROVEN tylko po dowodzie CP-SAT dla warunków TWARDYCH. Warunki miękkie (K6–K8)
  próbujemy spełnić, ale jeśli przez nie model jest sprzeczny, liczymy jeszcze raz bez nich.
- Plik wyniku zmienia się tylko na lepszy i zawsze atomowo.
"""
from __future__ import annotations

import os
import random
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
        self.lower_bound = breaks_lower_bound(inst)   # może wzrosnąć po dowodzie (zob. _capped_stages)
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
        self.best = False          # znaleziono terminarz, którego nie da się poprawić

    def on_solution_callback(self) -> None:
        self.found = True
        season = self.lm.schedule(self.Value)
        self.inc.offer(season)
        if _provably_best(self.lm.inst, self.inc, season):
            self.best = True
            self.StopSearch()


def _changes(lm):
    """K23: liczba meczów poprzedniego terminarza (po rozegranych kolejkach), które w modelu
    mają inną kolejkę albo innego gospodarza."""
    inst, idx = lm.inst, lm.idx
    return sum(1 - lm.host_expr(idx[h], idx[a], r - 1)
               for r, h, a in inst.previous if r > inst.played_rounds)


def _objective(lm) -> None:
    inst = lm.inst
    terms = []
    if inst.in_season:
        # K23: jak najmniej meczów z inną kolejką albo innym gospodarzem niż poprzednio.
        terms.append((1000, _changes(lm)))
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


def _dirty_rounds(inst: Instance) -> tuple[set[int], set[int]]:
    """K23: kolejki jesienne (1-based, nierozegrane), w których poprzedni terminarz łamie warunki.

    Zwraca dwa zbiory: kolejki, w których trzeba zmienić PARY (wybór telewizji w innej kolejce,
    zakazany mecz, za mały odstęp dwóch meczów), oraz kolejki, w których wystarczy zmiana
    gospodarza (zamknięty stadion, nakaz gry u siebie, pary i grupy bezpieczeństwa, gospodarz
    wskazany przez telewizję, za długa seria)."""
    L, P = inst.rounds_per_leg, inst.played_rounds
    autumn = [(r, h, a) for r, h, a in inst.previous if r <= L]
    where = {frozenset((h, a)): r for r, h, a in autumn}
    venue = {}
    for r, h, a in autumn:
        venue[h, r], venue[a, r] = "H", "A"
    fold = lambda r: r - L if r > L else r  # noqa: E731  wiosna -> jesień
    side = lambda r: "H" if r <= L else "A"  # noqa: E731  gospodarz wiosną = gość jesienią
    pairs, hosts = set(), set()
    for p in inst.tv_picks:
        r, pair = fold(p["round"]), frozenset(p["teams"])
        if where.get(pair) != r:
            pairs |= {r, where.get(pair, r)}
        elif p["home"] is not None and venue.get((p["home"], r)) != side(p["round"]):
            hosts.add(r)
    for f in inst.forbidden_match:
        pairs |= {fold(r) for r in f["rounds"] if where.get(frozenset(f["teams"])) == fold(r)}
    occ = (0, L) if inst.legs == 2 else (0,)
    for sm in inst.separated_matches:
        r1, r2 = (where.get(frozenset(m)) for m in sm["matches"])
        if r1 and r2 and any(abs((r1 + o1) - (r2 + o2)) < sm["min_gap"] for o1 in occ for o2 in occ):
            pairs |= {r1, r2}
    for z in inst.home_forbidden:
        hosts |= {fold(r) for r in z["rounds"] if venue.get((z["team"], fold(r))) == side(r)}
    for z in inst.home_required:
        hosts |= {fold(r) for r in z["rounds"] if venue.get((z["team"], fold(r))) != side(r)}
    for sp in inst.security_pairs:
        a, b = sp["teams"]
        for v in ("H", "A") if inst.legs == 2 else ("H",):
            hosts |= {r for r in range(1, L + 1) if venue.get((a, r)) == venue.get((b, r)) == v}
    for g in inst.security_groups:
        for v in ("H", "A") if inst.legs == 2 else ("H",):
            hosts |= {r for r in range(1, L + 1)
                      if sum(venue.get((t, r)) == v for t in g["teams"]) > g["max_home"]}
    k = inst.max_streak
    for t in inst.teams:
        seq = [venue.get((t, r)) for r in range(1, L + 1)]
        if inst.legs == 2:
            seq += [{"H": "A", "A": "H"}.get(v) for v in seq]
        for r0 in range(len(seq) - k):
            win = seq[r0:r0 + k + 1]
            if win[0] is not None and len(set(win)) == 1:
                hosts |= {fold(r) for r in range(r0 + 1, r0 + k + 2)}
    return {r for r in pairs if r > P}, {r for r in hosts if r > P}


class _Repair:
    """K23: naprawa lokalna (przeszukiwanie dużego sąsiedztwa na własnych zasadach).

    Sąsiedztwo to zbiór „wolnych” kolejek. Poza nim pary zostają takie jak w poprzednim
    terminarzu, ale gospodarza wolno zamienić w każdej nierozegranej kolejce – to jedna zmiana
    i często wystarcza na zamknięty stadion albo za długą serię. Taki model z kilkoma wolnymi
    kolejkami CP-SAT rozwiązuje do końca w ułamku sekundy (jeden wątek z silną relaksacją
    liniową), więc w limicie czasu mieści się kilkadziesiąt sąsiedztw; każdy wątek bada inne."""

    def __init__(self, inst: Instance, inc: Incumbent):
        self.inst, self.inc = inst, inc
        self.lm = build(inst)
        _objective(self.lm)
        self.changes = _changes(self.lm)
        idx = self.lm.idx
        self.L, self.P = inst.rounds_per_leg, inst.played_rounds
        self.prev = {(r - 1, idx[h], idx[a]) for r, h, a in inst.previous if r <= self.L}
        self.old_pairs = {(r, frozenset((i, j))) for r, i, j in self.prev}
        self.must, self.hosts = _dirty_rounds(inst)
        self.rounds = list(range(self.P + 1, self.L + 1))
        self.lock = threading.Lock()
        self.best = None      # najlepszy terminarz jesienny {(kolejka 0-based, gospodarz, gość)}
        self.cost = None      # liczba zmian w najlepszym
        self.core = set(self.must)  # kolejki, które muszą być wolne: naruszenia + już zmienione pary
        self.closed = set()   # zbiory wolnych kolejek zbadane do końca: nic lepszego tam nie ma
        self.proven = False   # zbadany do końca zbiór wszystkich kolejek: wynik jest optymalny
        self.tries = 0

    def attempt(self, free: set[int], limit: float):
        """Najlepszy terminarz z wolnymi kolejkami `free` (1-based), lepszy od dotychczasowego.
        Zwraca True (poprawa), False (dowód, że w tym sąsiedztwie nie ma lepszego) albo None (brak czasu)."""
        key = frozenset(free)
        with self.lock:
            if key in self.closed:
                return False
            cost = self.cost
            self.tries += 1
        lm, x = self.lm, self.lm.x
        m = lm.m.Clone()
        for r, i, j in self.prev:
            if r >= self.P and r + 1 not in free:
                m.Add(x[i, j, r] + x[j, i, r] == 1)
        for r, i, j in self.best or self.prev:
            m.AddHint(x[i, j, r], 1)
        if cost is not None:
            m.Add(self.changes <= cost - 1)
        s = cp_model.CpSolver()
        s.parameters.num_workers = 1
        s.parameters.linearization_level = 2
        s.parameters.cp_model_probing_level = 0
        s.parameters.max_time_in_seconds = max(0.05, limit)
        st = s.Solve(m)
        found = st in (cp_model.OPTIMAL, cp_model.FEASIBLE)
        with self.lock:
            if st in (cp_model.OPTIMAL, cp_model.INFEASIBLE):
                self.closed.add(key)
                self.proven |= key >= set(self.rounds)
            if found:
                value = int(s.Value(self.changes))
                if self.cost is None or value < self.cost:
                    self.cost = value
                    self.proven |= value == 0
                    self.best = {(r, i, j) for (i, j, r), v in x.items() if s.Value(v)}
                    moved = {r + 1 for r, i, j in self.best if (r, frozenset((i, j))) not in self.old_pairs}
                    self.core = self.must | moved
                    self.inc.offer(lm.schedule(s.Value))
                    _log(f"naprawa: wolne kolejki {sorted(free)} -> zmian {value}")
                    return True
        return False if st in (cp_model.OPTIMAL, cp_model.INFEASIBLE) else None

    def search(self, deadline: float, give_up: float, seed: int) -> None:
        """Pętla jednego wątku: rdzeń + k losowych kolejek; k rośnie, gdy sąsiedztwa rozwiązują się
        do końca, i maleje, gdy brakuje na nie czasu."""
        rnd = random.Random(seed)
        k, misses = 1, 0
        while not self.proven:
            left = deadline - time.monotonic()
            if left < 0.2 or (self.best is None and time.monotonic() > give_up):
                return
            with self.lock:
                core = set(self.core)
            rest = [r for r in self.rounds if r not in core]
            k = max(0, min(k, len(rest)))
            fresh = None
            for _ in range(20):
                cand = core | set(rnd.sample(rest, k))
                if frozenset(cand) not in self.closed:
                    fresh = cand
                    break
            if fresh is None:           # wszystko tej wielkości zbadane: większe sąsiedztwo
                if k >= len(rest):
                    return
                k += 1
                continue
            t0 = time.monotonic()
            res = self.attempt(fresh, min(left, 2.0))
            if res is None:
                k, misses = max(1, k - 1), 0
            elif res is False:
                misses += 1
                if self.best is None:       # nawet poprawnego terminarza brak: szybko poszerzamy
                    k = max(1, 2 * k)
                elif time.monotonic() - t0 < 0.6 and misses >= 2:
                    k, misses = k + 1, 0


def _local_repair(inst: Instance, inc: Incumbent, deadline: float, give_up: float, workers: int):
    """K23: szuka terminarza najbliższego poprzedniemu, uwalniając po kilka kolejek (patrz `_Repair`).
    Liczy do `deadline`; jeśli do chwili `give_up` nie ma żadnego terminarza, oddaje sprawę pełnemu
    modelowi (możliwa sprzeczność). Zwraca najlepszy terminarz jesienny [(kolejka 0-based, gospodarz,
    gość)] w indeksach albo None oraz informację, czy dowiedziono, że lepszego nie ma."""
    rep = _Repair(inst, inc)
    rep.attempt(rep.must, min(3.0, deadline - time.monotonic()))
    threads = [threading.Thread(target=rep.search, args=(deadline, give_up, k), daemon=True)
               for k in range(max(1, min(workers, 8)))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    inc.flush()
    _log(f"naprawa: {rep.tries} sąsiedztw, zmian {rep.cost}" + (" (optymalnie)" if rep.proven else ""))
    return (sorted(rep.best) if rep.best is not None else None), rep.proven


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
    return count_breaks(inst, season) <= inc.lower_bound


def _autumn(inst: Instance, season) -> list[tuple[int, int, int]]:
    """Cały sezon w nazwach -> mecze jesienne (kolejka 0-based, gospodarz, gość) w indeksach."""
    idx = {t: k for k, t in enumerate(inst.teams)}
    return [(r - 1, idx[h], idx[a]) for r, h, a in season if r <= inst.rounds_per_leg]


CAP_TEAMS = range(10, 21)   # mniejsze ligi pełny model rozwiązuje do końca; w większych etap nie zdąża w limicie
CAP_ONE_TEAMS = 16          # do tylu drużyn opłaca się zacząć od limitu 1 (rozstrzyga się w 1–2 s)
CAP_NO_SOLUTION = 0.35      # część czasu, po której etap bez żadnego terminarza jest przerywany


def _capped_model(inst: Instance, soft, cap: int):
    """Pełny model z celem i dodatkowym limitem: każda drużyna ma najwyżej `cap` przerw."""
    lm = build(inst, soft=soft)
    _objective(lm)
    for i in range(lm.n):
        lm.m.Add(sum(lm.brk[i, r] for r in range(1, lm.R)) <= cap)
    return lm


def _capped_stages(inst: Instance, inc: Incumbent, soft, deadline: float, workers: int, seed=None) -> bool:
    """Szkielet uogólniony: pełny model z limitem przerw NA DRUŻYNĘ (kolejno 1, 2, 3).

    Terminarze z tablic Bergera to szczególny przypadek limitu 1 (każda drużyna ma najwyżej jedną
    przerwę). Limit bardzo zawęża wzorce dom–wyjazd, więc CP-SAT szybko dochodzi do terminarzy
    z małą liczbą przerw, także gdy żadna tablica Bergera nie pasuje do wyborów telewizji.
    Limit to tylko zawężenie: każdy znaleziony terminarz jest poprawny dla całego zadania,
    a brak terminarza w etapie niczego nie przesądza (dalej liczy pełny model).

    Jedna runda, parzysta liczba drużyn: terminarz z N−2 przerwami ma dokładnie jedną przerwę
    u N−2 drużyn, a łączna liczba przerw jest parzysta (w każdej kolejce gospodarzy jest N/2,
    więc przerw „dom–dom” jest tyle co „wyjazd–wyjazd”). Jeśli więc model z limitem 1 bez warunków
    miękkich jest sprzeczny, minimum wynosi co najmniej N – podnosimy dolne ograniczenie; jeśli
    jego optimum to N, jest to minimum całego zadania.

    `seed`: podpowiedź (szkielet łamiący najmniej warunków), dopóki nie ma własnego terminarza.
    Zwraca True, gdy najlepszy terminarz jest dowiedzionym minimum (koniec liczenia)."""
    assert inst.legs == 1 and not inst.has_byes and not inst.in_season
    for cap in ((1, 2, 3) if inst.n <= CAP_ONE_TEAMS else (2, 3)):
        if deadline - time.monotonic() < 1.0:
            break
        lm = _capped_model(inst, soft, cap)
        _hint(lm, _autumn(inst, inc.matches) if inc.matches is not None else seed)
        left = deadline - time.monotonic()
        solver = cp_model.CpSolver()
        solver.parameters.num_workers = workers
        # Limit 1 rozstrzyga się szybko albo wcale; limity 2 i 3 liczą do końca czasu, o ile dają terminarze.
        solver.parameters.max_time_in_seconds = max(0.2, min(0.15 * left, 6.0) if cap == 1 else left)
        cb = _Saver(lm, inc)
        watchdog = threading.Timer(CAP_NO_SOLUTION * left, lambda: cb.found or solver.StopSearch())
        watchdog.daemon = True
        watchdog.start()
        status = solver.Solve(lm.m, cb)
        watchdog.cancel()
        inc.flush()
        _log(f"limit {cap} przerw na drużynę: {solver.StatusName(status)}, "
             f"najlepszy wynik: {-inc.key[1] if inc.key else 'brak'}")
        if cb.best:
            return True
        if cap == 1 and not soft:
            if status == cp_model.INFEASIBLE:
                inc.lower_bound = max(inc.lower_bound, inst.n)
            elif status == cp_model.OPTIMAL:
                return True        # optimum z limitem 1 to N przerw, a N−2 też mieściłoby się w limicie 1
        if cap > 1 and status not in (cp_model.OPTIMAL, cp_model.INFEASIBLE):
            break                  # koniec czasu albo etap bez terminarza: wyższy limit nie pomoże
    return False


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
        # Naprawa lokalna dostaje cały czas; pełny model liczy dalej tylko wtedy, gdy naprawa nic
        # nie znalazła (wtedy trzeba rozstrzygnąć sprzeczność) albo gdy są jeszcze warunki miękkie.
        now = time.monotonic()
        more = bool(soft) or inc.want_breaks     # pełny model ma jeszcze co poprawiać
        seed, proven = _local_repair(inst, inc, now + (0.5 if more else 1.0) * (deadline - now),
                                     now + 0.35 * (deadline - now), workers)
        if seed is not None and not more and (proven or deadline - time.monotonic() < 1.0):
            return "FEASIBLE"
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
        if (inc.matches is None and inc.want_breaks and inst.legs == 1 and not inst.has_byes
                and inst.n in CAP_TEAMS and os.environ.get("SOLVER_NO_CAP") != "1"):
            if _capped_stages(inst, inc, soft, deadline, workers, seed):
                _log("dowiedzione minimum przerw: koniec bez dalszego liczenia")
                return "FEASIBLE"
            if inc.matches is not None:
                if deadline - time.monotonic() < 1.0:
                    return "FEASIBLE"      # etapy z limitem zużyły czas; wynik jest już zapisany
                seed = _autumn(inst, inc.matches)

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
