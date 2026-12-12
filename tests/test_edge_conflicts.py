"""Przypadki brzegowe i sprzeczne.

Raport sprzeczności musi być prawdziwy (warunki naprawdę się wykluczają), mniejszy niż
lista wszystkich warunków (K19) i nieredukowalny (K20). Przykład wykrytego błędu: bez kroku
minimalizacji w explain_conflict raport dla K19_01 zawierał nadmiarowe wybory telewizji
i test_conflict_is_irreducible zgłaszał warunek, którego usunięcie nie daje terminarza.
"""
import pytest

from conftest import TEAMS8, league, public, solve


def without(raw: dict, cid: str) -> dict:
    out = dict(raw)
    for f in ("tv_picks", "security_pairs", "security_groups", "home_forbidden", "home_required",
              "forbidden_match", "separated_matches"):
        if f in out:
            out[f] = [it for it in out[f] if it["id"] != cid]
    return out


def only(raw: dict, ids: set) -> dict:
    out = dict(raw)
    for f in ("tv_picks", "security_pairs", "security_groups", "home_forbidden", "home_required",
              "forbidden_match", "separated_matches"):
        if f in out:
            out[f] = [it for it in out[f] if it["id"] in ids]
    return out


@pytest.mark.parametrize("name", ["base_04", "base_05", "K19_01", "K19_02", "K20_01", "K20_02", "L1_02"])
def test_conflict_is_irreducible(name):
    raw, exp = public(name)
    res = solve(raw, time_limit=8)
    assert res["status"] == "INFEASIBLE_PROVEN"
    conflict = set(res["conflict"])
    assert conflict, "pusty raport sprzeczności"
    assert solve(only(raw, conflict))["status"] == "INFEASIBLE_PROVEN", "wskazane warunki się nie wykluczają"
    for cid in conflict:
        assert solve(only(raw, conflict - {cid}))["status"] == "FEASIBLE", f"{cid} jest zbędny w raporcie"
    if exp.get("minimal_conflicts_complete"):
        assert frozenset(conflict) in {frozenset(c) for c in exp["minimal_conflicts"]}


def test_two_teams_league():
    res = solve({"teams": ["A", "B"], "legs": 2})
    assert res["status"] == "FEASIBLE" and len(res["matches"]) == 2


def test_streak_one_is_impossible_without_breaks():
    # max_streak = 1 oznacza brak przerw; przy 4 drużynach minimum to 2 przerwy.
    res = solve({"teams": ["A", "B", "C", "D"], "legs": 1, "max_streak": 1})
    assert res["status"] == "INFEASIBLE_PROVEN"


def test_odd_league_with_byes():
    res = solve({"teams": TEAMS8[:7], "legs": 1, "allow_byes": True})
    assert res["status"] == "FEASIBLE"
    assert len(res["matches"]) == 21


def test_spring_tv_pick_fixes_autumn_match():
    raw = {"teams": TEAMS8, "legs": 2,
           "tv_picks": [{"id": "TV1", "round": 10, "teams": ["Legia", "Wisla"], "home": "Legia"}]}
    res = solve(raw)
    assert {"round": 3, "home": "Wisla", "away": "Legia"} in res["matches"]


def test_unknown_fields_are_ignored():
    raw = league(schema_version="1.0", scored=["K99"], comment="pole spoza karty")
    assert solve(raw)["status"] == "FEASIBLE"


def test_invalid_input_reason():
    res = solve({"teams": ["A", "B", "C"]})
    assert res["status"] == "INVALID_INPUT"


def test_single_round_season_with_k6():
    # 2 drużyny i 1 runda to sezon z jedną kolejką: K6 nie ma czego ograniczać. Dawniej budowa
    # modelu z K6 kończyła się wyjątkiem (brak zmiennej przerwy) i wynikiem UNKNOWN zamiast dowodu.
    from solver.instance import parse_instance
    from solver.rules import build
    raw = {"teams": ["A", "B"], "legs": 1, "scored": ["K6"]}
    build(parse_instance(raw), soft=("K6",))
    assert solve(raw)["status"] == "FEASIBLE"
    raw["home_required"] = [{"id": "N1", "team": "A", "rounds": [1]}, {"id": "N2", "team": "B", "rounds": [1]}]
    res = solve(raw)
    assert res["status"] == "INFEASIBLE_PROVEN"
    assert set(res["conflict"]) == {"N1", "N2"}
