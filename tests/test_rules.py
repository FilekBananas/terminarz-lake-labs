"""Testy reguł: każda reguła osobno, na małej lidze.

Każdy test sprawdza, że terminarz spełnia regułę, a test sprzeczności – że bez tej reguły
nie da się „oszukać” wyniku. Przykład wykrytego błędu: z wyłączoną regułą bezpieczeństwa
(SOLVER_DISABLE_RULES=h5_security_pairs python -m pytest tests/test_rules.py) test
test_h5_security_pair_makes_test_infeasible zgłasza FEASIBLE zamiast INFEASIBLE_PROVEN.
"""

import pytest
from conftest import league, public, solve, violations


def test_h4_tv_pick_with_host():
    raw = league(tv_picks=[{"id": "TV1", "round": 3, "teams": ["Legia", "Wisla"], "home": "Wisla"}])
    res = solve(raw)
    assert res["status"] == "FEASIBLE"
    assert {"round": 3, "home": "Wisla", "away": "Legia"} in res["matches"]
    assert violations(raw, res) == []


def test_h5_security_pair_respected():
    raw = league(
        security_pairs=[{"id": "B1", "teams": ["Legia", "Polonia"]}],
        home_required=[{"id": "N1", "team": "Legia", "rounds": [1, 3, 5]}],
    )
    res = solve(raw)
    assert res["status"] == "FEASIBLE"
    assert violations(raw, res) == []


def test_h6_streak_limit_two():
    raw = league(max_streak=2)
    res = solve(raw)
    assert res["status"] == "FEASIBLE" and violations(raw, res) == []


@pytest.mark.parametrize(
    "name,rule_id",
    [
        ("K13_02", "home_forbidden"),
        ("K14_02", "home_required"),
        ("K15_02", "forbidden_match"),
        ("K16_02", "separated_matches"),
        ("K17_02", "security_groups"),
        ("K18_02", "max_streak"),
        ("K1_02", "mirror"),
    ],
)
def test_rule_makes_test_infeasible(name, rule_id):
    """Testy jawne, w których sprzeczność wynika z danej reguły."""
    raw, exp = public(name)
    res = solve(raw)
    assert exp["status"] == "INFEASIBLE_PROVEN"
    assert res["status"] == "INFEASIBLE_PROVEN", f"{name}: reguła {rule_id} nie działa"


def test_h5_security_pair_makes_test_infeasible():
    # Legia i Polonia muszą grać u siebie w 3. kolejce, a są parą bezpieczeństwa.
    raw = league(
        security_pairs=[{"id": "B1", "teams": ["Legia", "Polonia"]}],
        home_required=[{"id": "N1", "team": "Legia", "rounds": [3]}, {"id": "N2", "team": "Polonia", "rounds": [3]}],
    )
    res = solve(raw)
    assert res["status"] == "INFEASIBLE_PROVEN"
    assert set(res["conflict"]) == {"B1", "N1", "N2"}


@pytest.mark.parametrize("name", ["K13_01", "K14_01", "K15_01", "K16_01", "K17_01", "K18_01", "L4_01"])
def test_rule_respected_on_feasible_public_test(name):
    raw, _ = public(name)
    res = solve(raw)
    assert res["status"] == "FEASIBLE"
    assert violations(raw, res) == []


@pytest.mark.parametrize("name,code", [("K6_01", "K6"), ("K7_01", "K7"), ("K8_01", "K8")])
def test_soft_condition_met_when_scored(name, code):
    from solver.check import soft_ok
    from solver.instance import parse_instance

    raw, _ = public(name)
    res = solve(raw)
    inst = parse_instance(raw)
    assert soft_ok(inst, [(m["round"], m["home"], m["away"]) for m in res["matches"]], code)
