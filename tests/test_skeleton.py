"""Konstrukcja startowa: tablice Bergera, szkielet z limitem przerw na drużynę i wcześniejsze zakończenie.

Własności:
  1. Tablica Bergera to poprawny system każdy z każdym z N−2 przerwami (dolne ograniczenie).
  2. Szkielet uznany za gotowy terminarz spełnia wszystkie warunki twarde (także 2 rundy i pauzy).
  3. Dolne ograniczenie użyte do wcześniejszego zakończenia nigdy nie przekracza prawdziwego minimum:
     N−2 zawsze, a N wtedy, gdy model „najwyżej jedna przerwa na drużynę” jest sprzeczny.
  4. Program kończy wcześniej tylko wtedy, gdy wynik jest dowiedzionym minimum.
Przykład wykrytego błędu: podniesienie ograniczenia do N także przy warunkach miękkich w modelu
z limitem (sprzeczność mogła wynikać z K6) kończyło liczenie na terminarzu gorszym od minimum;
własność 3 zgłasza wtedy różnicę między ograniczeniem a minimum z pełnego modelu.
"""

import random
import time

import pytest
from conftest import TEAMS8, public, solve
from ortools.sat.python import cp_model

from solver.api import MemoryWriter
from solver.check import hard_violations
from solver.construct import circle_rounds
from solver.engine import (
    Incumbent,
    _capped_model,
    _capped_stages,
    _objective,
    _provably_best,
    _season,
    breaks_lower_bound,
)
from solver.instance import parse_instance
from solver.output import count_breaks
from solver.pattern import pattern_schedule
from solver.rules import build

TEAMS10 = TEAMS8 + ["Slask", "Zaglebie"]


@pytest.mark.parametrize("m", [2, 4, 6, 8, 10, 16, 18, 20, 24, 26])
def test_berger_table_is_round_robin_with_minimum_breaks(m):
    rounds = circle_rounds(m)
    assert len(rounds) == m - 1
    pairs = set()
    for games in rounds:
        assert sorted(t for g in games for t in g) == list(range(m))  # każdy gra raz w kolejce
        pairs |= {frozenset(g) for g in games}
    assert len(pairs) == m * (m - 1) // 2  # każda para dokładnie raz
    inst = parse_instance({"teams": [f"T{i}" for i in range(m)]})
    season = _season(inst, [(r, a, b) for r, games in enumerate(rounds) for a, b in games])
    assert not hard_violations(inst, season)
    assert count_breaks(inst, season) == max(0, m - 2) == breaks_lower_bound(inst)


@pytest.mark.parametrize(
    "name",
    [
        "base_01",
        "L5_01",
        "K1_01",
        "K1_02",
        "L2_01",
        "L2_02",
        "K4_01",
        "K16_01",
        "K16_02",
        "K17_02",
        "K13_01",
        "K14_01",
        "K15_01",
        "K18_01",
    ],
)
def test_strict_skeleton_is_valid_when_found(name):
    raw, _ = public(name)
    inst = parse_instance(raw)
    autumn = pattern_schedule(inst, time.monotonic() + 3.0, workers=2)
    if autumn is not None:
        assert hard_violations(inst, _season(inst, autumn)) == []


def test_strict_skeleton_respects_spring_conditions():
    """2 rundy: wybór telewizji i zakaz gry u siebie wiosną oraz odstęp liczony z rewanżami."""
    raw = {
        "teams": list(TEAMS8),
        "legs": 2,
        "tv_picks": [
            {"id": "TV1", "round": 9, "teams": ["Legia", "Lech"], "home": "Lech"},
            {"id": "TV2", "round": 3, "teams": ["Wisla", "Pogon"]},
        ],
        "home_forbidden": [{"id": "Z1", "team": "Rakow", "rounds": [8, 14]}],
        "separated_matches": [{"id": "R1", "matches": [["Legia", "Polonia"], ["Wisla", "Gornik"]], "min_gap": 3}],
    }
    inst = parse_instance(raw)
    autumn = pattern_schedule(inst, time.monotonic() + 5.0, workers=2)
    assert autumn is not None
    assert hard_violations(inst, _season(inst, autumn)) == []


def test_strict_skeleton_with_byes_and_two_legs():
    raw = {
        "teams": TEAMS8[:7],
        "legs": 2,
        "allow_byes": True,
        "tv_picks": [{"id": "TV1", "round": 10, "teams": ["Legia", "Lech"], "home": "Legia"}],
        "home_required": [{"id": "N1", "team": "Wisla", "rounds": [2, 12]}],
    }
    inst = parse_instance(raw)
    autumn = pattern_schedule(inst, time.monotonic() + 5.0, workers=2)
    assert autumn is not None
    assert hard_violations(inst, _season(inst, autumn)) == []


def _random_league(seed: int) -> dict:
    rnd = random.Random(seed)
    teams = list(TEAMS8)
    pairs = [(a, b) for i, a in enumerate(teams) for b in teams[i + 1 :]]
    picks = []
    for k, (a, b) in enumerate(rnd.sample(pairs, rnd.randint(3, 7))):
        pick = {"id": f"TV{k}", "round": rnd.randint(1, 7), "teams": [a, b]}
        if rnd.random() < 0.5:
            pick["home"] = rnd.choice([a, b])
        picks.append(pick)
    four = rnd.sample(teams, 4)
    return {
        "teams": teams,
        "tv_picks": picks,
        "scored": ["K5"],
        "security_pairs": [{"id": "B1", "teams": four[:2]}],
        "home_forbidden": [{"id": "Z1", "team": four[2], "rounds": rnd.sample(range(1, 8), 2)}],
    }


def _optimum(model):
    s = cp_model.CpSolver()
    s.parameters.num_workers = 2
    s.parameters.max_time_in_seconds = 30
    st = s.Solve(model)
    assert st in (cp_model.OPTIMAL, cp_model.INFEASIBLE)
    return round(s.ObjectiveValue()) if st == cp_model.OPTIMAL else None


@pytest.mark.parametrize("seed", range(8))
def test_lower_bounds_never_exceed_true_minimum(seed):
    inst = parse_instance(_random_league(seed))
    full = build(inst)
    _objective(full)
    best = _optimum(full.m)
    if best is None:
        return  # liga sprzeczna: nie ma czego ograniczać
    n = inst.n
    assert best >= breaks_lower_bound(inst) == n - 2
    assert best % 2 == 0  # parzystość, na której opiera się podniesienie ograniczenia
    capped = _optimum(_capped_model(inst, (), 1).m)
    if capped is None:
        assert best >= n  # sprzeczny limit 1 => minimum co najmniej N
    else:
        assert capped == best  # wynik z limitem 1 (N−2 albo N) jest minimum całego zadania


def test_capped_stage_proves_minimum_and_stops_early():
    """10 drużyn, dwie z nakazem gry u siebie w kolejkach 1–2: obie miałyby ten sam wzorzec z jedną
    przerwą, więc N−2 przerw jest wykluczone. Etap z limitem 1 to dowodzi (ograniczenie N),
    a po znalezieniu terminarza z N przerwami program kończy przed limitem czasu."""
    raw = {
        "teams": TEAMS10,
        "scored": ["K5"],
        "home_required": [
            {"id": "N1", "team": "Legia", "rounds": [1, 2]},
            {"id": "N2", "team": "Polonia", "rounds": [1, 2]},
        ],
    }
    inst = parse_instance(raw)
    assert _optimum(_capped_model(inst, (), 1).m) is None
    t = time.monotonic()
    res = solve(raw, time_limit=40.0)
    assert res["status"] == "FEASIBLE"
    assert res["penalties"]["breaks"] == inst.n
    assert time.monotonic() - t < 30.0


def test_capped_stage_keeps_bound_with_soft_conditions():
    """Sprzeczność modelu z limitem i warunkiem miękkim (K6) nie podnosi dolnego ograniczenia."""
    raw = {
        "teams": TEAMS10,
        "scored": ["K5", "K6"],
        "home_required": [{"id": "N1", "team": "Legia", "rounds": [1, 2]}],
    }  # przerwa na początku: K6 niespełnialne
    inst = parse_instance(raw)
    inc = Incumbent(inst, MemoryWriter(), ("K6",))
    done = _capped_stages(inst, inc, ("K6",), time.monotonic() + 6.0, 2)
    assert not done
    assert inc.lower_bound == inst.n - 2


def test_early_stop_only_for_proven_optimum():
    raw, _ = public("base_01")  # oceniane K5 i K6
    inst = parse_instance(raw)
    inc = Incumbent(inst, MemoryWriter(), ("K6",))
    autumn = [(r, a, b) for r, games in enumerate(circle_rounds(8)) for a, b in games]
    berger = _season(parse_instance({"teams": inst.teams}), autumn)
    assert count_breaks(inst, berger) == 6
    # tablica Bergera ma przerwy między kolejkami 1–2 lub 6–7, więc K6 nie jest spełnione
    assert not _provably_best(inst, inc, berger)
    assert _provably_best(inst, Incumbent(inst, MemoryWriter(), ()), berger)
    weak = Incumbent(inst, MemoryWriter(), ())
    weak.lower_bound = 4  # wynik powyżej ograniczenia: nie wolno kończyć
    assert not _provably_best(inst, weak, berger)
    two_legs = parse_instance({"teams": inst.teams, "legs": 2, "scored": ["K5"]})
    assert breaks_lower_bound(two_legs) == 0  # N−2 dotyczy tylko jednej rundy bez pauz
    assert breaks_lower_bound(parse_instance({"teams": inst.teams[:7], "allow_byes": True})) == 0
