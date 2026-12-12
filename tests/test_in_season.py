"""Zmiana w trakcie sezonu (K23): rozegrane kolejki, wykrywanie naruszeń i liczba zmian.

Przykłady wykrytych błędów: wykrywanie naruszeń pomijało minimalny odstęp dwóch meczów
(separated_matches) i brało parę bezpieczeństwa grającą razem na wyjeździe za naruszenie;
naprawa w samych sąsiednich kolejkach dawała w K23_02 od 11 do 19 zmian zależnie od obciążenia
maszyny (optimum to 10).
"""

import time

import pytest
from conftest import public, solve, violations

from solver.engine import _dirty_rounds
from solver.instance import parse_instance

TEAMS9 = ["Legia", "Polonia", "Wisla", "Lech", "Rakow", "Jagiellonia", "Pogon", "Gornik", "Arka"]


def _matches(res) -> set:
    return {(m["round"], m["home"], m["away"]) for m in res["matches"]}


def _in_season(prev: set, teams, played=3, **extra) -> dict:
    raw = {
        "teams": list(teams),
        "legs": 1,
        "mode": "in_season",
        "played_rounds": played,
        "scored": ["K23"],
        "previous_schedule": [{"round": r, "home": h, "away": a} for r, h, a in sorted(prev)],
        **extra,
    }
    if len(teams) % 2:
        raw["allow_byes"] = True
    return raw


@pytest.fixture(scope="module")
def season9() -> set:
    """Poprawny terminarz 9 drużyn (z pauzami) jako poprzedni terminarz."""
    res = solve({"teams": TEAMS9, "legs": 1, "allow_byes": True})
    assert res["status"] == "FEASIBLE"
    return _matches(res)


def _home_game(prev, after_round, team=None):
    return next((r, h, a) for r, h, a in sorted(prev) if r > after_round and team in (None, h))


def test_unchanged_schedule_costs_nothing_and_ends_at_once(season9):
    t = time.monotonic()
    res = solve(_in_season(season9, TEAMS9), time_limit=10)
    assert _matches(res) == season9
    assert time.monotonic() - t < 5, "bez naruszeń nie ma czego szukać"


def test_closed_stadium_needs_one_host_swap(season9):
    r, h, a = _home_game(season9, 4)
    raw = _in_season(season9, TEAMS9, home_forbidden=[{"id": "Z1", "team": h, "rounds": [r]}])
    res = solve(raw, time_limit=10)
    assert res["status"] == "FEASIBLE" and not violations(raw, res)
    changed = season9 - _matches(res)
    assert len(changed) >= 1 and (r, h, a) in changed
    # zamiana gospodarza jednego meczu albo (gdy psuje serię) kilku: nigdy więcej niż zamiana kolejek
    assert len(changed) <= 3


def test_played_rounds_and_byes_stay_with_odd_league(season9):
    played = 4
    r, h, a = _home_game(season9, played)
    target = next(x for x in range(played + 1, 10) if x != r)
    raw = _in_season(
        season9, TEAMS9, played=played, new_tv_picks=[{"id": "TV9", "round": target, "teams": [a, h], "home": a}]
    )
    res = solve(raw, time_limit=10)
    assert res["status"] == "FEASIBLE" and not violations(raw, res)
    new = _matches(res)
    assert {m for m in new if m[0] <= played} == {m for m in season9 if m[0] <= played}
    assert (target, a, h) in new

    def byes(ms):
        return {(r, t) for r in range(1, played + 1) for t in TEAMS9 if not any(m[0] == r and t in m[1:] for m in ms)}

    assert byes(new) == byes(season9)


def test_change_in_played_round_is_infeasible(season9):
    r, h, a = sorted(season9)[0]
    raw = _in_season(season9, TEAMS9, home_forbidden=[{"id": "Z1", "team": h, "rounds": [r]}])
    assert solve(raw, time_limit=10)["status"] == "INFEASIBLE_PROVEN"


def test_dirty_rounds_cover_every_kind_of_condition(season9):
    P = 3
    late = sorted(m for m in season9 if m[0] > P)
    (r1, h1, a1), (r2, h2, a2) = late[0], late[-1]
    homes = {}
    for r, h, _a in late:
        homes.setdefault(r, []).append(h)
    r3 = max(homes)

    def dirty(**extra):
        return _dirty_rounds(parse_instance(_in_season(season9, TEAMS9, played=P, **extra)))

    assert dirty() == (set(), set())
    # pary: telewizja w innej kolejce, mecz zakazany, za mały odstęp
    assert dirty(new_tv_picks=[{"id": "T", "round": r2, "teams": [h1, a1]}])[0] == {r1, r2}
    assert dirty(forbidden_match=[{"id": "F", "teams": [a1, h1], "rounds": [r1]}])[0] == {r1}
    gap = abs(r2 - r1) + 1
    assert dirty(separated_matches=[{"id": "S", "matches": [[h1, a1], [h2, a2]], "min_gap": gap}])[0] == {r1, r2}
    assert dirty(separated_matches=[{"id": "S", "matches": [[h1, a1], [h2, a2]], "min_gap": gap - 1}]) == (set(), set())
    # gospodarze: telewizja z innym gospodarzem, zamknięty stadion, nakaz, para i grupa bezpieczeństwa
    assert dirty(new_tv_picks=[{"id": "T", "round": r1, "teams": [h1, a1], "home": a1}]) == (set(), {r1})
    assert dirty(home_forbidden=[{"id": "Z", "team": h1, "rounds": [r1]}]) == (set(), {r1})
    assert dirty(home_required=[{"id": "N", "team": a1, "rounds": [r1]}]) == (set(), {r1})
    for i, x in enumerate(TEAMS9):  # para: tylko kolejki, w których obie drużyny są gospodarzami
        for y in TEAMS9[i + 1 :]:
            both = {r for r, hs in homes.items() if x in hs and y in hs}
            assert dirty(security_pairs=[{"id": "B", "teams": [x, y]}]) == (set(), both)
    assert r3 in dirty(security_groups=[{"id": "G", "teams": homes[r3][:3], "max_home": 2}])[1]
    # naruszenia w rozegranych kolejkach nie są do naprawienia
    r0, h0, _ = sorted(season9)[0]
    assert dirty(home_forbidden=[{"id": "Z", "team": h0, "rounds": [r0]}]) == (set(), set())
    # za długa seria (limit ostrzejszy niż w poprzednim terminarzu)
    inst = parse_instance({**_in_season(season9, TEAMS9, played=P), "max_streak": 1})
    venue = {(t, r): v for r, h, a in season9 for t, v in ((h, "H"), (a, "A"))}
    doubled = {
        r
        for t in TEAMS9
        for r in range(2, 10)
        if venue.get((t, r)) is not None and venue.get((t, r)) == venue.get((t, r - 1))
    }
    assert {r for r in doubled if r > P} <= _dirty_rounds(inst)[1]


def test_two_legs_in_season_keeps_mirror():
    teams = TEAMS9[:8]
    first = solve({"teams": teams, "legs": 2})
    prev = _matches(first)
    r, h, a = _home_game(prev, 3)
    raw = _in_season(prev, teams, played=2, home_forbidden=[{"id": "Z1", "team": h, "rounds": [r]}])
    raw["legs"] = 2
    res = solve(raw, time_limit=10)
    assert res["status"] == "FEASIBLE" and not violations(raw, res)
    new = _matches(res)
    assert {m for m in new if m[0] <= 2} == {m for m in prev if m[0] <= 2}
    assert all((rr + 7, aa, hh) in new for rr, hh, aa in new if rr <= 7)


@pytest.mark.parametrize("name,limit", [("K23_01", 21), ("K23_02", 11)])
def test_public_k23_reaches_target(name, limit):
    """K23_01: 21 zmian to dowiedzione optimum; K23_02: cel jury 13, optimum 10."""
    raw, exp = public(name)
    assert exp["changes"]["target"] >= limit
    t = time.monotonic()
    res = solve(raw, time_limit=10)
    assert time.monotonic() - t < 12
    assert res["status"] == "FEASIBLE" and not violations(raw, res)
    new = _matches(res)
    prev = {(m["round"], m["home"], m["away"]) for m in raw["previous_schedule"]}
    assert {m for m in new if m[0] <= 6} == {m for m in prev if m[0] <= 6}
    assert len(prev - new) <= limit
