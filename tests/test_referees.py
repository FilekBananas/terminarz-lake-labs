"""Obsada sędziów (dodatek dla operatora): reguły twarde sprawdzane niezależnie od modelu."""

import json
from pathlib import Path

import pytest

from solver.api import solve_dict
from solver.referees import assign_referees, city_of, km, team_cities

PUBLIC = Path(__file__).parent / "data" / "public"


def _schedule(name):
    raw = json.loads((PUBLIC / name.split("_")[0] / f"{name}.input.json").read_text(encoding="utf-8"))
    res = solve_dict(raw, time_limit=5, workers=2)
    assert res["status"] == "FEASIBLE"
    return raw, res["matches"]


def test_city_lookup():
    assert city_of("Legia") == "Warszawa"
    assert city_of("Pogoń Szczecin") == "Szczecin"
    assert city_of("Zielona Góra") == "Zielona Góra"
    assert city_of("Nieznany Klub") is None
    assert km("Warszawa", "Warszawa") == 0
    assert 250 < km("Warszawa", "Kraków") < 270


@pytest.mark.parametrize("name", ["L5_01", "K4_01"])
def test_hard_rules_and_fair_load(name):
    raw, matches = _schedule(name)
    r = assign_referees(raw, matches, time_limit=5, workers=2)
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    tc = r["team_cities"]
    city = {x["id"]: x["city"] for x in r["referees"]}
    assert len(r["matches"]) == len(matches)
    seen = set()
    for m in r["matches"]:
        assert city[m["referee"]] not in (tc[m["home"]], tc[m["away"]])  # nie „u siebie”
        assert (m["round"], m["referee"]) not in seen  # 1 mecz w kolejce
        seen.add((m["round"], m["referee"]))
        assert m["km"] == km(city[m["referee"]], tc[m["home"]])
    loads = [x["matches"] for x in r["referees"]]
    assert max(loads) - min(loads) <= 3
    assert r["total_km"] == sum(m["km"] for m in r["matches"])
    assert r["baseline_km"] and r["total_km"] < r["baseline_km"]  # krócej niż obsada po kolei


def test_custom_referees_and_cities():
    raw = {
        "teams": ["Alfa", "Beta", "Gamma", "Delta"],
        "team_cities": {"Alfa": "Warszawa", "Beta": "Kraków", "Gamma": "Gdańsk", "Delta": "Wrocław"},
        "referees": [
            {"id": "R1", "city": "Warszawa"},
            {"id": "R2", "city": "Kraków"},
            {"id": "R3", "city": "Poznań"},
            {"id": "R4", "city": "Łódź"},
        ],
    }
    assert team_cities(raw)[1] == []
    res = solve_dict(raw, time_limit=5, workers=2)
    r = assign_referees(raw, res["matches"], time_limit=5, workers=2)
    assert r["status"] == "OPTIMAL" and not r["example_referees"]
    for m in r["matches"]:
        assert not (m["referee"] == "R1" and "Alfa" in (m["home"], m["away"]))
        assert not (m["referee"] == "R2" and "Beta" in (m["home"], m["away"]))


def test_missing_city_is_reported():
    raw = {"teams": ["Alfa", "Beta", "Gamma", "Delta"]}
    r = assign_referees(raw, [{"round": 1, "home": "Alfa", "away": "Beta"}])
    assert r["status"] == "MISSING_CITIES" and set(r["missing"]) == {"Alfa", "Beta", "Gamma", "Delta"}
