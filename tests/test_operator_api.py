"""Funkcje dla operatora: propozycja naprawy (K21) i mapa możliwych kolejek dla wyboru telewizji.

Przykład wykrytego błędu: gdy naprawa wliczała do „usuniętych” warunki, których terminarz i tak
nie łamał, test_repair_is_minimal_and_valid zgłaszał 2 usunięcia zamiast 1.
"""
from conftest import league, public, solve, violations
from solver.api import repair_dict, tv_slots_dict


def _without(raw, ids):
    out = dict(raw)
    for f in ("tv_picks", "security_pairs"):
        out[f] = [it for it in raw.get(f, []) if it["id"] not in ids]
    return out


def test_repair_is_minimal_and_valid():
    raw, _ = public("base_04")
    rep = repair_dict(raw, time_limit=5, workers=2)
    assert rep["status"] == "REPAIRED" and rep["optimal"]
    assert len(rep["remove"]) == 1
    fixed = _without(raw, set(rep["remove"]))
    assert violations(fixed, rep) == []
    assert solve(fixed)["status"] == "FEASIBLE"


def test_repair_when_only_other_conditions_conflict():
    # Sprzeczność bez wyborów TV i par: Legia ma zakaz i nakaz gry u siebie w tej samej kolejce.
    raw = league(home_forbidden=[{"id": "Z1", "team": "Legia", "rounds": [2]}],
                 home_required=[{"id": "N1", "team": "Legia", "rounds": [2]}])
    assert repair_dict(raw, time_limit=5, workers=2)["status"] == "NO_REPAIR"


def test_tv_slots_block_rounds_with_existing_picks():
    raw, _ = public("base_01")  # TV1: Legia–Wisla w 3., TV2: Lech–Rakow w 5.
    res = tv_slots_dict(raw, ["Legia", "Lech"], time_limit=10, workers=2)
    assert res["status"] == "OK"
    by_round = {row["round"]: row["home"] for row in res["rounds"]}
    assert by_round[3] == {"Legia": False, "Lech": False}
    assert by_round[5] == {"Legia": False, "Lech": False}
    for r in (1, 2, 4, 6, 7):
        added = dict(raw, tv_picks=raw["tv_picks"] + [{"id": "NEW", "round": r, "teams": ["Legia", "Lech"],
                                                        "home": "Legia"}])
        expected = "FEASIBLE" if by_round[r]["Legia"] else "INFEASIBLE_PROVEN"
        assert solve(added)["status"] == expected
