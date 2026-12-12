"""Zgodność z walidatorem jury: parser danych, sprawdzacz terminarzy i format wyniku.

Test różnicowy z ustalonym ziarnem. Losowe (także celowo zepsute) dane i terminarze trafiają
do naszego kodu i do walidatora jury z pakietu (`docs/pakiet_raw/pzpn2026/validator`);
werdykty muszą być takie same. Świadome różnice opisuje `KNOWN_TOLERANT` niżej.
"""

import copy
import json
import random
import subprocess
import sys

import pytest
from conftest import ROOT

PKG = ROOT / "docs" / "pakiet_raw" / "pzpn2026"
if not (PKG / "validator").is_dir():
    pytest.skip("brak pakietu jury z walidatorem", allow_module_level=True)
sys.path.insert(0, str(PKG))

from validator.checks import SOFT_CHECKS, Schedule  # noqa: E402
from validator.checks import hard_violations as jury_violations  # noqa: E402
from validator.instance import parse_instance as jury_parse  # noqa: E402
from validator.result import parse_result  # noqa: E402

from solver.check import hard_violations, soft_ok  # noqa: E402
from solver.instance import InvalidInput, parse_instance  # noqa: E402
from solver.output import feasible_result  # noqa: E402

# Nazwy jak z API jury: polskie znaki, liczby jako napisy, spacje, napisy równe kodom reguł
# i słowom JSON, znaki o nietypowej zamianie wielkości liter, „é” w dwóch zapisach Unicode.
NAMES = [
    "Legia",
    "Polonia",
    "Wisła",
    "Lech",
    "Raków",
    "Jagiellonia",
    "Pogoń",
    "Górnik",
    "Śląsk",
    "Zagłębie",
    "1",
    "007",
    "1.0",
    "FC Ąę",
    "Team 10",
    "x",
    "H1",
    "K23",
    "MIRROR",
    " a",
    "a ",
    "null",
    "true",
    "İ",
    "ß",
    "é",
    "é",
    "Cracovia",
    "ŁKS",
    "Widzew",
]
FIELDS = (
    "tv_picks",
    "security_pairs",
    "home_forbidden",
    "home_required",
    "forbidden_match",
    "separated_matches",
    "security_groups",
)
JUNK = [
    None,
    True,
    False,
    0,
    1,
    -1,
    2,
    3,
    1.0,
    2.5,
    "",
    "x",
    "1",
    [],
    {},
    [1],
    ["a", "b"],
    [[]],
    {"id": "q"},
    10**30,
    "H1",
    "K5",
    "in_season",
]
EXTRA_KEYS = [
    "mode",
    "played_rounds",
    "previous_schedule",
    "new_tv_picks",
    "max_breaks_per_team",
    "allow_byes",
    "legs",
    "tv_picks",
    "security_groups",
    "top_matches",
    "max_streak",
]

# Świadoma różnica w jedną stronę: nasz parser przyjmuje część danych, które walidator jury odrzuca
# (według karty jedynym błędem danych w testach jest nieparzysta liczba drużyn, a te przypadki
# przydają się w aplikacji operatora): nieznany `mode`, błędne `top_matches` (pole pomijamy),
# identyfikator równy kodowi z katalogu (np. "K5"), grupa bezpieczeństwa z 2 drużyn,
# `separated_matches` z dwa razy tą samą parą, `max_breaks_per_team: null`, K23 bez pełnych danych
# zmiany w sezonie. Dlatego testy niżej sprawdzają tylko kierunek „poprawne dla jury → poprawne dla nas”.


def round_robin(teams, legs):
    """Poprawny terminarz metodą kołową: [(kolejka, gospodarz, gość)]."""
    ts = list(teams) + ([None] if len(teams) % 2 else [])
    n, out = len(ts), []
    for r in range(n - 1):
        for i in range(n // 2):
            a, b = ts[i], ts[n - 1 - i]
            if a is None or b is None:
                continue
            if (r + i) % 2 if i else r % 2:
                a, b = b, a
            out.append((r + 1, a, b))
        ts = [ts[0], ts[-1]] + ts[1:-1]
    if legs == 2:
        out += [(r + n - 1, a, h) for r, h, a in out]
    return out


def random_league(rnd):
    """Dane poprawne według walidatora jury, z losowo obecnymi polami opcjonalnymi."""
    n = rnd.choice([2, 3, 4, 5, 6, 7, 8, 8, 9, 10])
    teams = rnd.sample(NAMES, n)
    raw = {"teams": teams}
    legs = rnd.choice([1, 1, 2]) if rnd.random() < 0.8 else None
    if legs:
        raw["legs"] = legs
    legs = legs or 1
    if n % 2:
        raw["allow_byes"] = True
    elif rnd.random() < 0.2:
        raw["allow_byes"] = rnd.choice([True, False])
    R = legs * (n if n % 2 else n - 1)
    count = [0]

    def new_id(prefix):
        count[0] += 1
        return f"{prefix}{count[0]}"

    def pair():
        return rnd.sample(teams, 2)

    def rounds():
        return [rnd.randint(1, R) for _ in range(rnd.randint(1, 3))]

    def tv_pick():
        p = {"id": new_id("TV"), "round": rnd.randint(1, R), "teams": pair()}
        x = rnd.random()
        if x < 0.3:
            p["home"] = rnd.choice(p["teams"])
        elif x < 0.5:
            p["home"] = None
        return p

    if rnd.random() < 0.3 and legs == 1 and R >= 2:  # zmiana w sezonie (K23)
        raw.update(
            legs=1,
            mode="in_season",
            played_rounds=rnd.randint(1, R - 1),
            max_streak=99,
            previous_schedule=[{"round": r, "home": h, "away": a} for r, h, a in round_robin(teams, 1)],
            scored=["K23"],
        )
        if rnd.random() < 0.7:
            raw["new_tv_picks"] = [tv_pick() for _ in range(rnd.randint(0, 2))]
        if rnd.random() < 0.5:
            raw["home_forbidden"] = [{"id": new_id("Z"), "team": rnd.choice(teams), "rounds": rounds()}]
        return raw
    if rnd.random() < 0.8:
        raw["tv_picks"] = [tv_pick() for _ in range(rnd.randint(0, 3))]
    if rnd.random() < 0.6:
        raw["security_pairs"] = [{"id": new_id("B"), "teams": pair()} for _ in range(rnd.randint(0, 2))]
    if rnd.random() < 0.4:
        raw["home_forbidden"] = [{"id": new_id("Z"), "team": rnd.choice(teams), "rounds": rounds()}]
    if rnd.random() < 0.4:
        raw["home_required"] = [{"id": new_id("N"), "team": rnd.choice(teams), "rounds": rounds()}]
    if rnd.random() < 0.4:
        raw["forbidden_match"] = [{"id": new_id("M"), "teams": pair(), "rounds": rounds()}]
    if rnd.random() < 0.4 and n >= 3:
        a, b = pair(), pair()
        while set(a) == set(b):
            b = pair()
        raw["separated_matches"] = [{"id": new_id("S"), "matches": [a, b], "min_gap": rnd.randint(1, 3)}]
    if rnd.random() < 0.4 and n >= 3:
        raw["security_groups"] = [
            {"id": new_id("G"), "teams": rnd.sample(teams, rnd.randint(3, min(n, 5))), "max_home": rnd.randint(0, 3)}
        ]
    if rnd.random() < 0.3:
        raw["max_streak"] = rnd.randint(1, 5)
    if rnd.random() < 0.3:
        raw["max_breaks_per_team"] = rnd.randint(0, 4)
    if rnd.random() < 0.5:
        raw["scored"] = rnd.sample(
            ["K5", "K6", "K7", "K8", "K1", "K4", "K19", "K20", "K13", "K18", "ZZ"], rnd.randint(0, 4)
        )
    if rnd.random() < 0.2:
        raw["top_matches"] = [pair()]
    if rnd.random() < 0.2:
        raw["schema_version"] = rnd.choice(["1.0", "2.0", 1])
    if rnd.random() < 0.2:
        raw["unknown_field"] = {"a": [1, None]}
    return raw


def _paths(x, prefix=()):
    out = [prefix] if prefix else []
    if isinstance(x, dict):
        for k, v in x.items():
            out += _paths(v, prefix + (k,))
    elif isinstance(x, list):
        for i, v in enumerate(x):
            out += _paths(v, prefix + (i,))
    return out


def mutate(raw, rnd):
    """Jedna losowa zmiana: podmiana wartości na śmieci, usunięcie, powielenie, przetasowanie."""
    raw = copy.deepcopy(raw)
    path = rnd.choice(_paths(raw))
    cur = raw
    for k in path[:-1]:
        cur = cur[k]
    op = rnd.random()
    if op < 0.5:
        cur[path[-1]] = rnd.choice(JUNK + [t for t in NAMES[:3]])
    elif op < 0.7:
        del cur[path[-1]]
    elif op < 0.8 and isinstance(cur, list):
        cur.append(copy.deepcopy(cur[path[-1]]))
    elif op < 0.9 and isinstance(cur, list):
        rnd.shuffle(cur)
    else:
        raw[rnd.choice(EXTRA_KEYS)] = rnd.choice(JUNK)
    return raw


def ours(raw):
    """Nasz parser: (Instance, None) albo (None, powód). Inny wyjątek niż InvalidInput to błąd."""
    try:
        return parse_instance(copy.deepcopy(raw)), None
    except InvalidInput as e:
        return None, str(e)


def outside_jury_tests(raw):
    """Dane, których walidator jury nie potrafi ocenić (werdykt NOT_SUPPORTED) albo w których sam
    ignoruje całe pole: tryb zmiany w sezonie bez K23 w `scored` oraz `scored` z nie-napisami."""
    sc = raw.get("scored", [])
    if not isinstance(sc, list) or not all(isinstance(c, str) for c in sc):
        return True
    return raw.get("mode") == "in_season" and "K23" not in sc


def summary(inst):
    out = {f: json.dumps(getattr(inst, f), sort_keys=True, default=list) for f in FIELDS}
    out.update(
        teams=inst.teams,
        legs=inst.legs,
        allow_byes=inst.allow_byes,
        max_streak=inst.max_streak,
        max_breaks_per_team=inst.max_breaks_per_team,
        played_rounds=inst.played_rounds,
        previous=sorted(inst.previous),
        scored=inst.scored,
        num_rounds=inst.num_rounds,
    )
    return out


def codes(violations):
    """Zbiór '<KOD>' albo '<KOD> [id]' z komunikatów obu sprawdzaczy."""
    return {v.split(":")[0] for v in violations}


def spoil(sched, teams, R, rnd):
    """Terminarz po 0–3 losowych zmianach (zamiana gospodarza, inna kolejka, brak meczu, inny rywal…)."""
    s = list(sched)
    for _ in range(rnd.randint(0, 3)):
        if not s:
            break
        i = rnd.randrange(len(s))
        r, h, a = s[i]
        x = rnd.random()
        if x < 0.35:
            s[i] = (r, a, h)
        elif x < 0.6:
            s[i] = (rnd.randint(1, R), h, a)
        elif x < 0.7:
            s.pop(i)
        elif x < 0.8:
            k = rnd.randrange(len(s))
            s[i], s[k] = (s[k][0], h, a), (r, s[k][1], s[k][2])
        elif x < 0.9:
            r1, r2 = rnd.randint(1, R), rnd.randint(1, R)
            s = [((r2 if q == r1 else r1 if q == r2 else q), hh, aa) for q, hh, aa in s]
        else:
            s[i] = (r, h, rnd.choice([t for t in teams if t != h]))
    rnd.shuffle(s)
    return s


# Parser
def test_valid_data_is_parsed_like_the_jury_validator():
    rnd = random.Random(20261212)
    for _ in range(600):
        raw = random_league(rnd)
        jury = jury_parse(copy.deepcopy(raw))
        assert jury.valid, (raw, jury.problems)
        inst, why = ours(raw)
        assert inst is not None, f"INVALID_INPUT dla poprawnych danych: {why}\n{raw}"
        assert summary(inst) == summary(jury), raw


def test_broken_data_never_crashes_and_valid_data_is_never_rejected():
    rnd = random.Random(7)
    rejected_by_both = 0
    for _ in range(1500):
        raw = random_league(rnd)
        for _ in range(rnd.randint(1, 3)):
            raw = mutate(raw, rnd)
            jury = jury_parse(copy.deepcopy(raw))
            inst, why = ours(raw)  # każdy wyjątek poza InvalidInput oblewa test
            if jury.valid and not outside_jury_tests(raw):
                assert inst is not None, f"INVALID_INPUT dla danych poprawnych według jury: {why}\n{raw}"
                assert summary(inst) == summary(jury), raw
            rejected_by_both += inst is None and not jury.valid
    assert rejected_by_both > 300  # test naprawdę psuje dane


def test_odd_number_of_teams_is_the_same_error_for_both():
    for n in (3, 7, 9, 25):
        for extra in ({}, {"allow_byes": False}):
            raw = {"teams": [f"T{i}" for i in range(n)], "legs": 1, **extra}
            assert not jury_parse(raw).valid and ours(raw)[0] is None
        raw = {"teams": [f"T{i}" for i in range(n)], "allow_byes": True}
        assert jury_parse(raw).valid and ours(raw)[0] is not None


@pytest.mark.parametrize(
    "field, item",
    [
        ("tv_picks", {"id": "A", "round": 1, "teams": [["Legia"], "Lech"]}),
        ("tv_picks", {"id": "A", "round": 1, "teams": ["Legia", "Lech"], "home": {"x": 1}}),
        ("security_pairs", {"id": "A", "teams": ["Legia", {}]}),
        ("home_forbidden", {"id": "A", "team": ["Legia"], "rounds": [1]}),
        ("home_required", {"id": "A", "team": "Legia", "rounds": [[1]]}),
        ("security_groups", {"id": "A", "teams": ["Legia", "Lech", ["Wisla"]], "max_home": 1}),
        ("security_groups", {"id": "A", "teams": ["Legia", "Lech", {}], "max_home": 1}),
    ],
)
def test_nested_junk_instead_of_a_team_is_invalid_input_not_a_crash(field, item):
    raw = {"teams": ["Legia", "Lech", "Wisla", "Rakow"], field: [item]}
    assert not jury_parse(copy.deepcopy(raw)).valid
    inst, why = ours(raw)
    assert inst is None and why


def test_input_file_with_bom_is_read(tmp_path):
    """Walidator jury czyta pliki jako utf-8-sig; znacznik BOM nie może dawać INVALID_INPUT."""
    inp, out = tmp_path / "data.json", tmp_path / "result.json"
    raw = {"teams": ["Śląsk", "Łódź", "1", "007"], "legs": 1}
    inp.write_bytes(b"\xef\xbb\xbf" + json.dumps(raw, ensure_ascii=False).encode("utf-8"))
    subprocess.run(
        [
            sys.executable,
            "-m",
            "solver",
            "--input",
            str(inp),
            "--output",
            str(out),
            "--time-limit",
            "5",
            "--workers",
            "2",
        ],
        cwd=ROOT,
        check=True,
        capture_output=True,
    )
    res = json.loads(out.read_text(encoding="utf-8"))
    assert res["status"] == "FEASIBLE", res
    assert not parse_result(res, jury_parse(raw)).errors


# Sprawdzacz i wynik
def test_schedule_verdicts_and_output_format_match_the_jury_validator():
    rnd = random.Random(99)
    seen = {"ok": 0, "bad": 0}
    for _ in range(700):
        raw = random_league(rnd)
        jury, (inst, _) = jury_parse(copy.deepcopy(raw)), ours(raw)
        teams = list(inst.teams)
        rnd.shuffle(teams)
        base = sorted(jury.previous) if jury.previous and rnd.random() < 0.7 else round_robin(teams, inst.legs)
        for _ in range(4):
            sched = spoil(base, teams, inst.num_rounds, rnd)
            res = json.loads(json.dumps(feasible_result(inst, sched)))
            parsed = parse_result(res, jury)
            assert not parsed.errors and not parsed.warnings, (parsed.errors, parsed.warnings)
            assert all(type(m["round"]) is int and set(m) == {"round", "home", "away"} for m in res["matches"])
            season = Schedule(jury, parsed.matches)
            theirs, mine = jury_violations(season), hard_violations(inst, sched)
            assert bool(theirs) == bool(mine), (raw, sched, theirs, mine)
            if "H2" not in codes(theirs):  # przy złamanym H2 „u siebie/na wyjeździe” nie jest jednoznaczne
                assert codes(theirs) == codes(mine), (raw, sched, theirs, mine)
            seen["bad" if theirs else "ok"] += 1
            if theirs:
                continue
            assert res["penalties"] == {"breaks": season.total_breaks()}
            for code in ("K6", "K7", "K8"):
                if code == "K7" and inst.max_breaks_per_team is None:
                    continue
                assert SOFT_CHECKS[code](season)[0] == soft_ok(inst, sched, code), (code, raw, sched)
    assert seen["ok"] > 100 and seen["bad"] > 1000, seen


def test_changed_played_round_is_a_violation_in_season():
    """K23: mecz z rozegranej kolejki zagrany inaczej niż w poprzednim terminarzu to złamany warunek twardy."""
    teams = ["A", "B", "C", "D"]
    prev = round_robin(teams, 1)
    raw = {
        "teams": teams,
        "legs": 1,
        "mode": "in_season",
        "played_rounds": 1,
        "scored": ["K23"],
        "max_streak": 9,
        "previous_schedule": [{"round": r, "home": h, "away": a} for r, h, a in prev],
    }
    inst, jury = parse_instance(raw), jury_parse(copy.deepcopy(raw))
    assert jury.valid and not hard_violations(inst, prev)
    flip_played = [(r, a, h) if (r, h, a) == prev[0] else (r, h, a) for r, h, a in prev]
    flip_later = [(r, a, h) if (r, h, a) == prev[-1] else (r, h, a) for r, h, a in prev]
    assert codes(hard_violations(inst, flip_played)) == codes(jury_violations(Schedule(jury, flip_played))) == {"K23"}
    assert not hard_violations(inst, flip_later) and not jury_violations(Schedule(jury, flip_later))
