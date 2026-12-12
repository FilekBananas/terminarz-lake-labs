"""Wycofanie drużyn w trakcie sezonu (dodatek dla operatora): reguły sprawdzane niezależnie."""
import json
from pathlib import Path

import pytest

from solver.api import solve_dict
from solver.withdrawal import withdraw

PUBLIC = Path(__file__).parent / "data" / "public"


def _league(name):
    raw = json.loads((PUBLIC / name.split("_")[0] / f"{name}.input.json").read_text(encoding="utf-8"))
    res = solve_dict(raw, time_limit=5, workers=2)
    assert res["status"] == "FEASIBLE"
    return raw, res["matches"]


def _check(raw, orig, r, W, p):
    seen = set()
    for m in r["matches"]:
        for t in (m["home"], m["away"]):
            assert (m["round"], t) not in seen          # najwyżej jeden mecz w kolejce
            seen.add((m["round"], t))
        if m["round"] > p:
            assert m["home"] not in W and m["away"] not in W
    key = lambda ms: sorted((m["round"], m["home"], m["away"]) for m in ms if m["round"] <= p)
    assert key(orig) == key(r["matches"])               # rozegrane kolejki bez zmian
    left = sorted((m["home"], m["away"]) for m in orig if m["round"] > p and not {m["home"], m["away"]} & set(W))
    now = sorted((m["home"], m["away"]) for m in r["matches"] if m["round"] > p)
    assert left == now                                  # te same mecze, ci sami gospodarze
    ms = raw.get("max_streak", 3)
    for t in raw["teams"]:
        if t in W:
            continue
        v = {m["round"]: ("H" if m["home"] == t else "A") for m in r["matches"] if t in (m["home"], m["away"])}
        run, prev = 0, None
        for rr in range(1, max(v) + 1):
            cur = v.get(rr)
            run = run + 1 if cur and cur == prev else (1 if cur else 0)
            prev = cur
            assert run <= ms, (t, rr)


def test_one_team_rivals_just_pause():
    raw, orig = _league("L5_01")
    r = withdraw(raw, orig, ["Legia"], 5, time_limit=5, workers=2)
    assert r["status"] == "OPTIMAL" and r["changes"] == []
    _check(raw, orig, r, ["Legia"], 5)


@pytest.mark.parametrize("name,p", [("L5_01", 5), ("L1_01", 8)])
def test_two_teams_season_gets_shorter(name, p):
    raw, orig = _league(name)
    W = raw["teams"][:2]
    r = withdraw(raw, orig, W, p, time_limit=8, workers=2)
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    _check(raw, orig, r, W, p)
    assert r["pauses_after"] <= r["pauses_before"]
    assert r["last_round_after"] <= r["last_round_before"]


def test_bad_requests():
    raw, orig = _league("L5_01")
    assert withdraw(raw, orig, ["Nikt"], 3)["status"] == "BAD_REQUEST"
    assert withdraw(raw, orig, ["Legia"], 99)["status"] == "BAD_REQUEST"


def test_bonus_challenge_lech_withdraws_min_changes():
    """Wyzwanie dodatkowe organizatorów (K23_02, Lech wycofany po 10. kolejce): cel ≤ 11 zmian,
    wynik sprawdzany sprawdzarką z paczki organizatorów."""
    import importlib.util
    from solver.withdrawal import reschedule_min_changes
    bonus = Path(__file__).parent.parent / "docs" / "bonus"
    if not (bonus / "sprawdz.py").exists():
        pytest.skip("brak paczki bonus")
    spec = importlib.util.spec_from_file_location("sprawdz", bonus / "sprawdz.py")
    sprawdz = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sprawdz)
    data = json.loads((bonus / "bonus.input.json").read_text(encoding="utf-8"))
    res = reschedule_min_changes(data, [data["withdrawn"]], data["played_rounds"], time_limit=30, workers=2)
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    changes = sprawdz.check(data, {"status": "FEASIBLE", "matches": res["matches"]})
    assert changes == len(res["changes"]) and changes <= 11
