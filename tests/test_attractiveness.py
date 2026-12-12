"""Atrakcyjność meczów (dodatek dla operatora): hity rozłożone po kolejkach dzięki warunkom K16."""

import json
from pathlib import Path

from solver.api import solve_dict
from solver.attractiveness import analyze, expand, is_derby, match_value, spread_conditions, star_of, top_matches

PUBLIC = Path(__file__).parent / "data" / "public"


def test_values_and_derby():
    d = {"teams": ["Legia", "Lech", "Gornik", "Ruch"]}
    assert star_of(d, "Legia") > star_of(d, "Ruch")
    assert star_of({"star_power": {"Ruch": 99}}, "Ruch") == 99
    assert is_derby(d, "Gornik", "Ruch") and not is_derby(d, "Legia", "Lech")
    assert match_value(d, "Gornik", "Ruch") > star_of(d, "Gornik") + star_of(d, "Ruch")


def test_expand_keeps_original_and_writes_k16():
    raw = {
        "teams": ["A", "B", "C", "D"],
        "spread_hits": {"id": "HITY", "matches": [["A", "B"], ["C", "D"], ["A", "C"]]},
    }
    out = expand(raw)
    assert "separated_matches" not in raw
    assert len(out["separated_matches"]) == 3 and all(s["min_gap"] == 1 for s in out["separated_matches"])
    assert spread_conditions({"matches": [["A", "B"]]}) == []


def test_spread_hits_gives_one_hit_per_round():
    raw = json.loads((PUBLIC / "L5" / "L5_01.input.json").read_text(encoding="utf-8"))
    tops = top_matches(raw)
    assert len(tops) == 15
    raw["spread_hits"] = {"id": "HITY", "matches": [p["teams"] for p in tops]}
    res = solve_dict(raw, time_limit=8, workers=2)
    assert res["status"] == "FEASIBLE"
    a = analyze(raw, res["matches"])
    assert a["clash_rounds"] == [] and a["no_hit_rounds"] == []


def test_conflict_names_the_hits():
    # 4 drużyny = 3 kolejki; 4 hity nie zmieszczą się w różnych kolejkach -> sprzeczność z opisem
    raw = {
        "teams": ["A", "B", "C", "D"],
        "spread_hits": {"id": "HITY", "matches": [["A", "B"], ["C", "D"], ["A", "C"], ["B", "D"]]},
    }
    res = solve_dict(raw, time_limit=5, workers=2)
    assert res["status"] == "INFEASIBLE_PROVEN"
    assert all(d["text"].startswith("Hity w różnych kolejkach") for d in res["conflict_details"])
