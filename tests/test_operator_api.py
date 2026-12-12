"""Funkcje dla operatora: propozycja naprawy (K21) i mapa możliwych kolejek dla wyboru telewizji.

Przykład wykrytego błędu: gdy naprawa wliczała do „usuniętych” warunki, których terminarz i tak
nie łamał, test_repair_is_minimal_and_valid zgłaszał 2 usunięcia zamiast 1.
"""

import itertools
import random

import pytest
from conftest import league, public, solve, violations

from solver.api import describe, home_away_matrix, repair_dict, solve_dict, tv_slots_dict
from solver.instance import parse_instance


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
    raw = league(
        home_forbidden=[{"id": "Z1", "team": "Legia", "rounds": [2]}],
        home_required=[{"id": "N1", "team": "Legia", "rounds": [2]}],
    )
    assert repair_dict(raw, time_limit=5, workers=2)["status"] == "NO_REPAIR"


def test_tv_slots_block_rounds_with_existing_picks():
    raw, _ = public("base_01")  # TV1: Legia–Wisla w 3., TV2: Lech–Rakow w 5.
    res = tv_slots_dict(raw, ["Legia", "Lech"], time_limit=10, workers=2)
    assert res["status"] == "OK"
    by_round = {row["round"]: row["home"] for row in res["rounds"]}
    assert by_round[3] == {"Legia": False, "Lech": False}
    assert by_round[5] == {"Legia": False, "Lech": False}
    for r in (1, 2, 4, 6, 7):
        added = dict(
            raw, tv_picks=raw["tv_picks"] + [{"id": "NEW", "round": r, "teams": ["Legia", "Lech"], "home": "Legia"}]
        )
        expected = "FEASIBLE" if by_round[r]["Legia"] else "INFEASIBLE_PROVEN"
        assert solve(added)["status"] == expected


# Testy właściwości (stałe ziarno)
# Werdykty porównujemy z niezależnym, bezpośrednim rozwiązaniem tych samych danych (solve_dict)
# i ze sprawdzeniem terminarza bez solvera (check.hard_violations).
TEAMS9 = ["Legia", "Polonia", "Wisla", "Lech", "Rakow", "Jagiellonia", "Pogon", "Gornik", "Widzew"]


def random_league(rng, n, legs, n_tv, n_pairs):
    """Losowa mała liga: wybory telewizji (połowa ze wskazanym gospodarzem), pary bezpieczeństwa,
    czasem zakaz albo nakaz gry u siebie. Nieparzysta liczba drużyn = liga z pauzami."""
    teams = TEAMS9[:n]
    rounds = legs * (n if n % 2 else n - 1)
    raw = {"teams": teams, "legs": legs, "tv_picks": [], "security_pairs": []}
    if n % 2:
        raw["allow_byes"] = True
    for k in range(n_tv):
        a, b = rng.sample(teams, 2)
        pick = {"id": f"TV{k + 1}", "round": rng.randint(1, rounds), "teams": [a, b]}
        if rng.random() < 0.5:
            pick["home"] = rng.choice([a, b])
        raw["tv_picks"].append(pick)
    raw["security_pairs"] = [{"id": f"B{k + 1}", "teams": rng.sample(teams, 2)} for k in range(n_pairs)]
    if rng.random() < 0.5:
        raw["home_forbidden"] = [{"id": "Z1", "team": rng.choice(teams), "rounds": rng.sample(range(1, rounds + 1), 2)}]
    if rng.random() < 0.3:
        raw["home_required"] = [{"id": "N1", "team": rng.choice(teams), "rounds": rng.sample(range(1, rounds + 1), 2)}]
    return raw


def _removable(raw):
    return [it["id"] for f in ("tv_picks", "security_pairs") for it in raw.get(f, [])]


@pytest.mark.parametrize("seed", [11, 12, 13, 14, 15, 16])
def test_repair_random_leagues_minimal_by_brute_force(seed):
    """Naprawa: terminarz spełnia wszystkie pozostałe warunki, a usunięcie dowolnego mniejszego
    zbioru (wszystkie podzbiory o rozmiarze k−1) nie wystarcza."""
    rng = random.Random(seed)
    raw = random_league(rng, rng.choice([6, 7, 8]), rng.choice([1, 2]), rng.randint(4, 7), rng.randint(0, 3))
    rep = repair_dict(raw, time_limit=10, workers=2)
    ids = _removable(raw)
    if rep["status"] == "NO_REPAIR":
        assert solve(_without(raw, set(ids)))["status"] == "INFEASIBLE_PROVEN"
        return
    assert rep["status"] == "REPAIRED" and rep["optimal"]
    k = len(rep["remove"])
    assert set(rep["remove"]) <= set(ids) and len(set(rep["remove"])) == k
    assert [d["id"] for d in rep["remove_details"]] == rep["remove"]
    assert (k == 0) == (solve(raw)["status"] == "FEASIBLE")
    fixed = _without(raw, set(rep["remove"]))
    assert violations(fixed, rep) == []
    assert solve(fixed)["status"] == "FEASIBLE"
    if k:
        for smaller in itertools.combinations(ids, k - 1):
            assert solve(_without(raw, set(smaller)))["status"] == "INFEASIBLE_PROVEN", smaller


def _broken_ids(raw, res):
    return {v.split("[")[1].split("]")[0] for v in violations(raw, res) if "[" in v}


@pytest.mark.parametrize("time_limit", [0.05, 0.3, 1.0])
def test_repair_under_time_pressure_reports_only_broken_conditions(time_limit):
    """Liga 16 drużyn i bardzo mało czasu: wynik może nie być minimalny (optimal=False), ale
    „usunięte” to dokładnie te warunki, które zwrócony terminarz łamie – nic ponad to."""
    raw, _ = public("L4_01")
    rep = repair_dict(raw, time_limit=time_limit, workers=2)
    assert rep["status"] in ("REPAIRED", "UNKNOWN")
    if rep["status"] == "REPAIRED":
        assert _broken_ids(raw, rep) == set(rep["remove"])
        assert violations(_without(raw, set(rep["remove"])), rep) == []
        assert rep["optimal"] or rep["remove"]  # bez usunięć wynik jest z definicji minimalny
        assert isinstance(rep["optimal"], bool)


def test_repair_keeps_non_removable_conditions():
    """Zakaz gry u siebie koliduje z wyborem telewizji: usunąć wolno tylko wybór telewizji."""
    raw = league(
        tv_picks=[{"id": "TV1", "round": 2, "teams": ["Legia", "Lech"], "home": "Legia"}],
        home_forbidden=[{"id": "Z1", "team": "Legia", "rounds": [2]}],
    )
    rep = repair_dict(raw, time_limit=5, workers=2)
    assert rep["status"] == "REPAIRED" and rep["remove"] == ["TV1"] and rep["optimal"]
    assert violations(_without(raw, {"TV1"}), rep) == []
    assert rep["home_away"]["grid"]["Legia"][1] == "A"


def test_repair_of_feasible_league_removes_nothing():
    raw, _ = public("base_01")
    rep = repair_dict(raw, time_limit=5, workers=2)
    assert rep["status"] == "REPAIRED" and rep["remove"] == [] and rep["optimal"]
    assert violations(raw, rep) == []


def test_repair_invalid_input():
    assert repair_dict({"teams": TEAMS9[:7], "legs": 1}, time_limit=2, workers=2)["status"] == "INVALID_INPUT"


@pytest.mark.parametrize("seed", [21, 22, 23, 24, 25])
def test_tv_slots_random_leagues_match_direct_solve(seed):
    """Każdy werdykt mapy kolejek = wynik bezpośredniego rozwiązania po dodaniu takiego wyboru
    (ligi 6–8 drużyn, 1 i 2 rundy, z pauzami)."""
    rng = random.Random(seed)
    n, legs = rng.choice([6, 7, 8]), rng.choice([1, 2])
    raw = random_league(rng, n, legs, rng.randint(0, 4), rng.randint(0, 2))
    a, b = rng.sample(raw["teams"], 2)
    res = tv_slots_dict(raw, [a, b], time_limit=30, workers=2)
    base = solve(raw)["status"]
    if res["status"] == "BASE_INFEASIBLE":
        assert base == "INFEASIBLE_PROVEN"
        return
    assert res["status"] == "OK" and base == "FEASIBLE" and res["teams"] == [a, b]
    rounds = legs * (n if n % 2 else n - 1)
    assert [row["round"] for row in res["rounds"]] == list(range(1, rounds + 1))
    possible = 0
    for row in res["rounds"]:
        assert set(row["home"]) == {a, b}
        for host in (a, b):
            verdict = row["home"][host]
            assert verdict is not None, "mała liga musi się rozstrzygnąć w limicie"
            possible += verdict
            if rng.random() < 0.4:  # próbka: każdy werdykt sprawdzany z prawdopodobieństwem 40%
                added = dict(
                    raw,
                    tv_picks=raw["tv_picks"] + [{"id": "NEW", "round": row["round"], "teams": [a, b], "home": host}],
                )
                assert solve(added)["status"] == ("FEASIBLE" if verdict else "INFEASIBLE_PROVEN"), (row, host)
    assert possible >= legs  # liga ma terminarz, więc para gdzieś gra


def test_tv_slots_mirror_rounds_agree():
    """2 rundy: kolejka wiosenna odwraca gospodarza, więc „wiosna u A” = „jesień u B”."""
    raw = dict(
        league(
            tv_picks=[
                {"id": "TV1", "round": 2, "teams": ["Legia", "Wisla"]},
                {"id": "TV2", "round": 11, "teams": ["Lech", "Polonia"], "home": "Lech"},
            ],
            security_pairs=[{"id": "B1", "teams": ["Legia", "Polonia"]}],
            home_forbidden=[{"id": "Z1", "team": "Lech", "rounds": [3, 9]}],
        ),
        legs=2,
    )
    res = tv_slots_dict(raw, ["Legia", "Lech"], time_limit=20, workers=2)
    assert res["status"] == "OK" and len(res["rounds"]) == 14
    by_round = {row["round"]: row["home"] for row in res["rounds"]}
    for r in range(1, 8):
        assert by_round[r]["Legia"] is by_round[r + 7]["Lech"] is not None
        assert by_round[r]["Lech"] is by_round[r + 7]["Legia"] is not None
    # Zakaz gry u siebie Lecha w 3. i 9. kolejce; kolejki 2 i 9 (lustro 2.) zajęte przez TV1,
    # kolejki 4 i 11 przez TV2 (Lech gra wtedy z Polonią).
    assert by_round[3]["Lech"] is False and by_round[9]["Lech"] is False
    for r in (2, 9, 4, 11):
        assert by_round[r] == {"Legia": False, "Lech": False}
    assert any(v for row in by_round.values() for v in row.values())


def test_tv_slots_out_of_time_gives_none_never_a_guess():
    """Liga 25 drużyn i ułamek sekundy: brak rozstrzygnięcia to null, a nie „nie da się”."""
    raw, _ = public("K4_02")
    a, b = raw["teams"][0], raw["teams"][3]
    res = tv_slots_dict(raw, [a, b], time_limit=0.2, workers=2)
    assert res["status"] == "OK"
    values = [v for row in res["rounds"] for v in row["home"].values()]
    assert len(values) == 2 * len(res["rounds"]) and None in values
    assert all(v is None or v is True for v in values)  # „false” wymaga dowodu, na który nie było czasu


def test_tv_slots_base_infeasible_and_bad_teams():
    raw, _ = public("base_04")
    assert tv_slots_dict(raw, ["Legia", "Lech"], time_limit=10, workers=2)["status"] == "BASE_INFEASIBLE"
    ok, _ = public("base_01")
    assert tv_slots_dict(ok, ["Legia", "Legia"], time_limit=2, workers=2)["status"] == "INVALID_INPUT"
    assert tv_slots_dict(ok, ["Legia", "Nieznana"], time_limit=2, workers=2)["status"] == "INVALID_INPUT"


def test_solve_dict_extras_for_operator():
    """Sprzeczność: opis każdego warunku z konfliktu; terminarz: macierz dom–wyjazd zgodna z meczami."""
    raw, _ = public("base_04")
    res = solve_dict(raw, time_limit=5, workers=2)
    assert res["status"] == "INFEASIBLE_PROVEN"
    assert [d["id"] for d in res["conflict_details"]] == res["conflict"]
    assert all(d["text"] and d["text"] != d["id"] for d in res["conflict_details"] if d["id"].startswith(("TV", "B")))
    assert solve_dict({"teams": TEAMS9[:7]}, time_limit=2, workers=2)["status"] == "INVALID_INPUT"


@pytest.mark.parametrize("n,legs", [(8, 2), (9, 1), (7, 2)])
def test_home_away_matrix_matches_schedule_and_break_count(n, legs):
    """Macierz: H/A dokładnie jak w meczach, '-' w pauzie; suma przerw = pole penalties.breaks
    (pauza przerywa serię i nie jest przerwą)."""
    raw = {
        "teams": TEAMS9[:n],
        "legs": legs,
        "allow_byes": bool(n % 2),
        "scored": ["K5"],
        "tv_picks": [{"id": "TV1", "round": 2, "teams": TEAMS9[:2], "home": TEAMS9[1]}],
    }
    res = solve(raw)
    assert res["status"] == "FEASIBLE"
    grid, breaks = res["home_away"]["grid"], res["home_away"]["breaks"]
    rounds = legs * (n if n % 2 else n - 1)
    expected = {t: ["-"] * rounds for t in raw["teams"]}
    for m in res["matches"]:
        expected[m["home"]][m["round"] - 1] = "H"
        expected[m["away"]][m["round"] - 1] = "A"
    assert grid == expected
    assert all(row.count("-") == (legs if n % 2 else 0) for row in grid.values())
    assert sum(breaks.values()) == res["penalties"]["breaks"]
    assert home_away_matrix(parse_instance(raw), res["matches"]) == res["home_away"]


def test_home_away_matrix_bye_is_not_a_break():
    inst = parse_instance({"teams": ["A", "B", "C"], "allow_byes": True})
    matches = [
        {"round": 1, "home": "A", "away": "B"},
        {"round": 2, "home": "B", "away": "C"},
        {"round": 3, "home": "A", "away": "C"},
    ]
    out = home_away_matrix(inst, matches)
    assert out["grid"] == {"A": ["H", "-", "H"], "B": ["A", "H", "-"], "C": ["-", "A", "A"]}
    assert out["breaks"] == {"A": 0, "B": 0, "C": 1}


def test_describe_every_condition_kind():
    inst = parse_instance(
        league(
            tv_picks=[
                {"id": "TV1", "round": 3, "teams": ["Legia", "Wisla"]},
                {"id": "TV2", "round": 5, "teams": ["Lech", "Rakow"], "home": "Rakow"},
            ],
            security_pairs=[{"id": "B1", "teams": ["Legia", "Polonia"]}],
            security_groups=[{"id": "G1", "teams": ["Legia", "Polonia", "Wisla"], "max_home": 2}],
            home_forbidden=[{"id": "Z1", "team": "Lech", "rounds": [4, 2]}],
            home_required=[{"id": "N1", "team": "Pogon", "rounds": [1]}],
            forbidden_match=[{"id": "F1", "teams": ["Legia", "Lech"], "rounds": [7]}],
            separated_matches=[{"id": "S1", "matches": [["Legia", "Lech"], ["Wisla", "Pogon"]], "min_gap": 2}],
        )
    )
    text = {cid: describe(inst, cid) for cid in ("TV1", "TV2", "B1", "G1", "Z1", "N1", "F1", "S1")}
    assert text["TV1"] == "Telewizja: Legia – Wisla w kolejce 3"
    assert text["TV2"] == "Telewizja: Lech – Rakow w kolejce 5, gospodarz Rakow"
    assert "Legia i Polonia" in text["B1"] and "najwyżej 2" in text["G1"]
    assert text["Z1"].endswith("Lech w kolejkach 2, 4") and text["N1"].endswith("Pogon w kolejkach 1")
    assert "Legia – Lech" in text["F1"] and "co najmniej 2" in text["S1"]
    assert describe(inst, "H6") == "H6"  # kod reguły nie ma opisu warunku
