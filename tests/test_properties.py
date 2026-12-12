"""Testy generatywne (własności) na losowych ligach. Ziarna są stałe: SEEDS = range(25).

Własności:
  1. FEASIBLE  => terminarz spełnia wszystkie warunki twarde (niezależny sprawdzacz).
  2. INFEASIBLE_PROVEN => wskazane warunki się wykluczają (bez pozostałych nadal sprzeczne).
  3. Program nie zwraca UNKNOWN dla ligi 8 drużyn.
Przykład wykrytego błędu: odwrócenie gospodarzy w lustrzanej rundzie (kolejka r+L)
dawało terminarze z dwoma meczami u tej samej drużyny; własność 1 zgłasza błąd H3/MIRROR.
Inne ziarno: PROPERTY_SEED_OFFSET=1000 python -m pytest tests/test_properties.py
"""

import os
import random

import pytest
from conftest import TEAMS8, solve, violations

OFFSET = int(os.environ.get("PROPERTY_SEED_OFFSET", "0"))
SEEDS = [OFFSET + s for s in range(25)]


def random_league(seed: int) -> dict:
    rnd = random.Random(seed)
    teams = list(TEAMS8)
    legs = rnd.choice([1, 1, 2])
    rounds = 7 * legs
    pairs = [(a, b) for i, a in enumerate(teams) for b in teams[i + 1 :]]
    picks = []
    for k, (a, b) in enumerate(rnd.sample(pairs, rnd.randint(2, 8))):
        pick = {"id": f"TV{k + 1}", "round": rnd.randint(1, rounds), "teams": [a, b]}
        if rnd.random() < 0.5:
            pick["home"] = rnd.choice([a, b])
        picks.append(pick)
    shuffled = rnd.sample(teams, 4)
    raw = {"teams": teams, "legs": legs, "tv_picks": picks, "security_pairs": [{"id": "B1", "teams": shuffled[:2]}]}
    if rnd.random() < 0.3:
        raw["home_forbidden"] = [{"id": "Z1", "team": shuffled[2], "rounds": [rnd.randint(1, rounds)]}]
    return raw


@pytest.mark.parametrize("seed", SEEDS)
def test_random_league_properties(seed):
    raw = random_league(seed)
    res = solve(raw)
    assert res["status"] in ("FEASIBLE", "INFEASIBLE_PROVEN"), f"seed {seed}: {res['status']}"
    if res["status"] == "FEASIBLE":
        assert violations(raw, res) == [], f"seed {seed}"
    else:
        ids = set(res["conflict"])
        kept = {
            f: [it for it in raw.get(f, []) if it["id"] in ids]
            for f in ("tv_picks", "security_pairs", "home_forbidden")
        }
        assert solve({**raw, **kept})["status"] == "INFEASIBLE_PROVEN", f"seed {seed}"
