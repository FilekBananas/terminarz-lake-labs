"""Tester losowy („fuzzer”) z trikami podobnymi do API jury.

    python tools/fuzz.py --count 200 --seed 1          # 200 losowych przypadków
    python tools/fuzz.py --count 50 --sizes 16,17,24   # tylko duże ligi

Każdy przypadek:
  * „podłożone rozwiązanie”: najpierw poprawny terminarz, potem warunki z niego wyprowadzone,
    więc rozwiązanie NA PEWNO istnieje – odpowiedź INFEASIBLE_PROVEN albo UNKNOWN to błąd;
  * triki API: losowe nazwy drużyn (polskie znaki, liczby jako napisy, spacje), losowe
    identyfikatory, pomieszana kolejność list i drużyn w parach, wybory telewizji wiosną;
  * co trzeci przypadek: losowe ciasne warunki (często bez rozwiązania) – wtedy sprawdzamy,
    że raport sprzeczności jest prawdziwy i nieredukowalny.
Program uruchamiamy jak jury (`python -m solver`, limit czasu z karty) i sprawdzamy wynik
walidatorem jury z pakietu. Błędne przypadki zapisujemy do fuzz_failures/ (dane + wynik + opis).
"""

from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "docs" / "pakiet_raw" / "pzpn2026"))
from validator.io import validate_files  # noqa: E402  walidator jury

from solver.api import solve_dict  # noqa: E402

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
    "Cracovia",
    "ŁKS",
    "Widzew",
    "Piast",
    "Ruch",
    "Korona",
    "Stal",
    "Motor",
    "Lechia",
    "Arka",
    "Warta",
    "Odra",
    "Znicz",
    "Resovia",
    "Stomil",
    "Miedź",
    "Termalica",
    "Puszcza",
    "Radomiak",
    "Chrobry",
    "1",
    "007",
    "FC Ąę",
    "Team 10",
    "x",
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


def rid(rnd, prefix):
    return f"{prefix}{rnd.randint(1, 999)}{rnd.choice('abcxyz')}"


def base_schedule(rnd, teams, legs, odd):
    """Poprawny terminarz do „podłożenia”: rozwiązanie luźnej ligi z kilkoma losowymi wyborami TV."""
    raw = {"teams": teams, "legs": legs, "allow_byes": odd}
    res = solve_dict(raw, time_limit=8, workers=2)
    assert res["status"] == "FEASIBLE", res
    return [(m["round"], m["home"], m["away"]) for m in res["matches"]]


def planted(rnd, n, legs):
    odd = n % 2 == 1
    teams = rnd.sample(NAMES, n) if n <= len(NAMES) else [f"T{i}" for i in range(n)]
    rnd.shuffle(teams)
    sched = base_schedule(rnd, teams, legs, odd)
    R = max(r for r, _, _ in sched)
    venue = {t: {} for t in teams}
    meet = {}
    for r, h, a in sched:
        venue[h][r], venue[a][r] = "H", "A"
        meet.setdefault(frozenset((h, a)), []).append(r)
    ids = set()

    def new_id(p):
        while True:
            i = rid(rnd, p)
            if i not in ids:
                ids.add(i)
                return i

    raw = {"schema_version": "1.0", "teams": teams, "legs": legs}
    if odd:
        raw["allow_byes"] = True
    picks = []
    for r, h, a in rnd.sample(sched, min(len(sched), rnd.randint(2, max(3, n)))):
        p = {"id": new_id("TV"), "round": r, "teams": rnd.sample([h, a], 2)}
        if rnd.random() < 0.5:
            p["home"] = h
        picks.append(p)
    raw["tv_picks"] = picks
    # pary bezpieczeństwa: drużyny, które nigdy nie są razem u siebie (każda w najwyżej jednej parze)
    free = teams[:]
    rnd.shuffle(free)
    pairs = []
    for a in free:
        for b in free:
            if a < b and all(not (venue[a].get(r) == venue[b].get(r) == "H") for r in range(1, R + 1)):
                if all(a not in p["teams"] and b not in p["teams"] for p in pairs) and len(pairs) < 3:
                    pairs.append({"id": new_id("B"), "teams": rnd.sample([a, b], 2)})
    raw["security_pairs"] = pairs
    if rnd.random() < 0.5:
        g = rnd.sample(teams, 3)
        raw["security_groups"] = [
            {
                "id": new_id("G"),
                "teams": g,
                "max_home": max(sum(venue[t].get(r) == "H" for t in g) for r in range(1, R + 1)),
            }
        ]
    if rnd.random() < 0.5:
        t = rnd.choice(teams)
        away = [r for r in range(1, R + 1) if venue[t].get(r) != "H"]
        raw["home_forbidden"] = [{"id": new_id("Z"), "team": t, "rounds": rnd.sample(away, min(3, len(away)))}]
    if rnd.random() < 0.4:
        t = rnd.choice(teams)
        home = [r for r in range(1, R + 1) if venue[t].get(r) == "H"]
        raw["home_required"] = [{"id": new_id("N"), "team": t, "rounds": rnd.sample(home, min(2, len(home)))}]
    if rnd.random() < 0.4:
        a, b = rnd.sample(teams, 2)
        notmeet = [r for r in range(1, R + 1) if r not in meet[frozenset((a, b))]]
        raw["forbidden_match"] = [
            {"id": new_id("M"), "teams": [a, b], "rounds": rnd.sample(notmeet, min(3, len(notmeet)))}
        ]
    if rnd.random() < 0.3:
        (a, b), (c, d) = rnd.sample(teams, 2), rnd.sample(teams, 2)
        if {a, b} != {c, d}:
            gap = min(abs(x - y) for x in meet[frozenset((a, b))] for y in meet[frozenset((c, d))])
            if gap >= 1:
                raw["separated_matches"] = [
                    {"id": new_id("R"), "matches": [[a, b], [c, d]], "min_gap": rnd.randint(1, gap)}
                ]
    # rzadkie warunki, zgodne z podłożonym terminarzem
    runs = {}
    for t in teams:
        best, cur, prev = 1, 0, None
        for r in range(1, R + 1):
            v = venue[t].get(r)
            cur = cur + 1 if (v and v == prev) else (1 if v else 0)
            prev = v
            best = max(best, cur)
        runs[t] = best
    if rnd.random() < 0.3:
        raw["max_streak"] = max(runs.values()) + rnd.randint(0, 1)
    if rnd.random() < 0.3 and "home_required" not in raw:
        t = rnd.choice(teams)
        home = [r for r in range(1, R + 1) if venue[t].get(r) == "H"]
        raw["home_required"] = [{"id": new_id("N"), "team": t, "rounds": rnd.sample(home, min(4, len(home)))}]
    if rnd.random() < 0.2 and n >= 8:
        g = rnd.sample(teams, 4)
        raw.setdefault("security_groups", []).append(
            {
                "id": new_id("G"),
                "teams": g,
                "max_home": max(sum(venue[t].get(r) == "H" for t in g) for r in range(1, R + 1)),
            }
        )
    if rnd.random() < 0.2:
        raw["top_matches"] = [rnd.sample(teams, 2)]  # pole spoza naszego zakresu: ma być pominięte
        raw["unknown_field"] = {"x": [1, 2, 3]}
    scored = []
    if n == 8:
        scored = rnd.sample(["K5", "K6", "K7", "K8", "K99"], rnd.randint(0, 3))
        if "K7" in scored:
            raw["max_breaks_per_team"] = rnd.randint(1, 3)
    elif n == 16:
        scored = rnd.sample(["L5", "L4" if raw.get("security_groups") else "L1"], 1)
    elif n in (20, 24):
        scored = ["K3"]
    elif odd:
        scored = ["K4"]
    raw["scored"] = scored
    for f in FIELDS:  # pomieszana kolejność list
        if f in raw:
            rnd.shuffle(raw[f])
    return raw, "FEASIBLE"


def planted_in_season(rnd, n):
    """K23 z podłożonym rozwiązaniem: poprzedni terminarz S1 i drugi poprawny terminarz S2
    z tymi samymi rozegranymi kolejkami. Nowy wybór TV i zamknięcie stadionu bierzemy z S2,
    więc S2 jest rozwiązaniem, a |S1 − S2| to górne ograniczenie liczby potrzebnych zmian."""
    odd = n % 2 == 1
    teams = rnd.sample(NAMES, n) if n <= len(NAMES) else [f"T{i}" for i in range(n)]
    s1 = base_schedule(rnd, teams, 1, odd)
    played = 6
    R = max(r for r, _, _ in s1)
    # S2: te same rozegrane kolejki, a w reszcie losowo wymuszone kilka meczów w innych kolejkach
    later = [m for m in s1 if m[0] > played]
    picks = []
    for k, (_, h, a) in enumerate(rnd.sample(later, 3)):
        picks.append({"id": f"X{k}", "round": rnd.randint(played + 1, R), "teams": [h, a]})
    raw2 = {
        "teams": teams,
        "legs": 1,
        "allow_byes": odd,
        "mode": "in_season",
        "played_rounds": played,
        "previous_schedule": [{"round": r, "home": h, "away": a} for r, h, a in s1],
        "tv_picks": picks,
        "scored": [],
    }
    res2 = solve_dict(raw2, time_limit=10, workers=2)
    if res2["status"] != "FEASIBLE":
        return None
    s2 = [(m["round"], m["home"], m["away"]) for m in res2["matches"]]
    changed = [m for m in s2 if m not in set(s1)]
    if not changed:
        return None
    r, h, a = rnd.choice(changed)
    new_pick = {"id": "NTV1", "round": r, "teams": rnd.sample([h, a], 2), "home": h}
    venue2 = {(t, rr): v for rr, hh, aa in s2 for t, v in ((hh, "H"), (aa, "A"))}
    venue1 = {(t, rr): v for rr, hh, aa in s1 for t, v in ((hh, "H"), (aa, "A"))}
    cand = [
        (t, rr)
        for t in teams
        for rr in range(played + 1, R + 1)
        if venue1.get((t, rr)) == "H" and venue2.get((t, rr)) != "H"
    ]
    closures = []
    if cand:
        t, rr = rnd.choice(cand)
        closures = [{"id": "Z1", "team": t, "rounds": [rr]}]
    raw = {
        "schema_version": "1.0",
        "teams": teams,
        "legs": 1,
        "mode": "in_season",
        "played_rounds": played,
        "previous_schedule": [{"round": r, "home": h, "away": a} for r, h, a in s1],
        "tv_picks": [],
        "new_tv_picks": [new_pick],
        "home_forbidden": closures,
        "scored": ["K23"],
    }
    if odd:
        raw["allow_byes"] = True
    return raw, len(set(s1) - set(s2))


def tight(rnd, n, legs=1):
    """Losowe, ciasne warunki: często bez rozwiązania (dowód i raport sprzeczności w limicie)."""
    teams = rnd.sample(NAMES, n)
    odd = n % 2 == 1
    R = legs * (n if odd else n - 1)
    pairs = [(a, b) for i, a in enumerate(teams) for b in teams[i + 1 :]]
    picks = []
    for k, (a, b) in enumerate(rnd.sample(pairs, rnd.randint(max(4, n - 2), 2 * n - 2))):
        p = {"id": f"TV{k}", "round": rnd.randint(1, R), "teams": [a, b]}
        if rnd.random() < 0.6:
            p["home"] = rnd.choice([a, b])
        picks.append(p)
    s = rnd.sample(teams, 4)
    raw = {
        "teams": teams,
        "legs": legs,
        "tv_picks": picks,
        "security_pairs": [{"id": "B1", "teams": s[:2]}, {"id": "B2", "teams": s[2:]}],
        "scored": ["K19", "K20"] if n == 8 else [],
    }
    if odd:
        raw["allow_byes"] = True
    if rnd.random() < 0.3:
        raw["max_streak"] = 2
    return raw, None


def metamorphic(raw: dict, rnd) -> dict:
    """Ta sama liga: inne nazwy drużyn i identyfikatory, pomieszane listy i pary."""
    teams = raw["teams"]
    new_names = [
        f"{rnd.choice(['FC', 'KS', 'MKS', 'Zagłębie', 'Ł'])} {k}{rnd.choice('ąęśćź')}" for k in range(len(teams))
    ]
    ren = dict(zip(teams, new_names))
    ids = {}

    def nid(old):
        ids.setdefault(old, f"I{len(ids)}{rnd.choice('xyz')}")
        return ids[old]

    def tr(x):
        if isinstance(x, str):
            return ren.get(x, x)
        if isinstance(x, list):
            return [tr(v) for v in x]
        if isinstance(x, dict):
            return {k: (nid(v) if k == "id" else tr(v)) for k, v in x.items()}
        return x

    out = {k: tr(v) for k, v in raw.items()}
    out["teams"] = rnd.sample(out["teams"], len(out["teams"]))
    for f in FIELDS:
        if f in out:
            rnd.shuffle(out[f])
            for it in out[f]:
                if "teams" in it and len(it["teams"]) == 2 and rnd.random() < 0.5:
                    it["teams"] = it["teams"][::-1]
    return out


def card_limit(raw) -> float:
    sc = set(raw.get("scored", []))
    if sc & {"K3", "K4", "K23"}:
        return 20.0
    return 10.0 if len(raw["teams"]) <= 8 else 60.0


def run_case(raw, workdir: Path):
    inp, out = workdir / "data.json", workdir / "result.json"
    inp.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    limit = card_limit(raw)
    t = time.time()
    try:
        subprocess.run(
            [sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)],
            cwd=ROOT,
            capture_output=True,
            timeout=limit + 1,
        )
    except subprocess.TimeoutExpired:
        pass
    return inp, out, time.time() - t, limit


def only(raw, ids):
    return {**raw, **{f: [it for it in raw.get(f, []) if it["id"] in ids] for f in FIELDS if f in raw}}


def check(raw, expected, inp, out, dt, limit):
    problems = []
    if dt > limit:
        problems.append(f"za wolno: {dt:.1f}s > {limit}s")
    if not out.exists():
        return problems + ["brak pliku wyniku"]
    rep = validate_files(str(inp), str(out), None)
    status = rep["reported_status"]
    if expected == "INVALID_INPUT":
        return (
            problems if status == "INVALID_INPUT" else problems + [f"oczekiwano INVALID_INPUT, jest {status}"]
        ), status
    if expected == "FEASIBLE" and status != "FEASIBLE":
        problems.append(f"FAŁSZYWY STATUS {status}: test ma rozwiązanie (podłożone)")
    if status == "FEASIBLE" and rep["verdict"] != "PASS":
        problems.append("terminarz łamie warunki: " + "; ".join(rep["errors"][:5]))
    if status in ("UNKNOWN", None):
        problems.append(f"status {status}")
    if status == "INFEASIBLE_PROVEN":
        conflict = set(json.loads(out.read_text(encoding="utf-8")).get("conflict", []))
        if not conflict:
            problems.append("pusty raport sprzeczności")
        elif solve_dict(only(raw, conflict), time_limit=5, workers=2)["status"] != "INFEASIBLE_PROVEN":
            problems.append(f"raport {sorted(conflict)} nie jest sprzeczny")
        else:
            for c in conflict:
                if solve_dict(only(raw, conflict - {c}), time_limit=5, workers=2)["status"] != "FEASIBLE":
                    problems.append(f"raport redukowalny: {c} zbędny")
                    break
    return problems, status


def main_k23(args):
    """Tryb K23: liczba zmienionych meczów względem górnego ograniczenia z podłożonego rozwiązania."""
    worse = 0
    for k in range(args.count):
        seed = args.seed * 100000 + k
        rnd = random.Random(seed)
        n = rnd.choice([16, 25])
        made = planted_in_season(rnd, n)
        if made is None:
            continue
        raw, bound = made
        with tempfile.TemporaryDirectory() as d:
            inp, out, dt, limit = run_case(raw, Path(d))
            rep = validate_files(str(inp), str(out), None)
            ch = rep["changed_matches"]
            tag = "OK " if rep["verdict"] == "PASS" and ch is not None and ch <= bound else "GORZEJ"
            if tag != "OK ":
                worse += 1
                fail_dir = ROOT / "fuzz_failures"
                fail_dir.mkdir(exist_ok=True)
                (fail_dir / f"k23_{seed}.input.json").write_text(json.dumps(raw, ensure_ascii=False, indent=1))
            print(
                f"[{k:3d}] seed={seed} K23 {n}d  {rep['verdict']}  zmian={ch}  podłożone={bound}  {dt:4.1f}s {tag}",
                flush=True,
            )
    print(f"\nK23: przypadków {args.count}, gorzej niż podłożone: {worse}")
    return 1 if worse else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--count", type=int, default=60)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--sizes", default="8,8,8,9,16,16,17,20,24,25")
    ap.add_argument("--k23", action="store_true", help="tryb zmiany w sezonie (K23) z podłożonym rozwiązaniem")
    args = ap.parse_args()
    if args.k23:
        return main_k23(args)
    sizes = [int(s) for s in args.sizes.split(",")]
    fail_dir = ROOT / "fuzz_failures"
    stats, n_fail = {}, 0
    for k in range(args.count):
        seed = args.seed * 100000 + k
        rnd = random.Random(seed)
        n = rnd.choice(sizes)
        u = rnd.random()
        twin = None
        if u < 0.20:
            raw, expected = tight(rnd, 8)
            kind = "ciasny 8d"
        elif u < 0.28:
            nn, legs = rnd.choice([(16, 1), (8, 2), (9, 1), (17, 2), (16, 2)])
            raw, expected = tight(rnd, nn, legs)
            kind = f"ciasny {nn}d/{legs}r"
        elif u < 0.32:
            nn = rnd.choice([3, 5, 7, 9])
            raw, expected = {"teams": rnd.sample(NAMES, nn), "legs": rnd.choice([1, 2])}, "INVALID_INPUT"
            kind = f"błędne dane {nn}d"
        elif u < 0.36:
            nn = rnd.choice([2, 4])
            raw, expected = {"teams": rnd.sample(NAMES, nn), "legs": rnd.choice([1, 2])}, None
            kind = f"mini {nn}d"
        else:
            legs = 2 if rnd.random() < 0.35 and n <= 25 else 1
            raw, expected = planted(rnd, n, legs)
            kind = f"podłożony {n}d/{legs}r"
            if rnd.random() < 0.25:
                twin = metamorphic(raw, rnd)
        with tempfile.TemporaryDirectory() as d:
            inp, out, dt, limit = run_case(raw, Path(d))
            res = check(raw, expected, inp, out, dt, limit)
            problems, status = res if isinstance(res, tuple) else (res, None)
            if twin is not None:  # test metamorficzny: ta sama liga pod innymi nazwami
                inp2, out2, dt2, limit2 = run_case(twin, Path(d))
                res2 = check(twin, expected, inp2, out2, dt2, limit2)
                p2, st2 = res2 if isinstance(res2, tuple) else (res2, None)
                problems += [f"bliźniak: {x}" for x in p2]
                if st2 != status:
                    problems.append(f"METAMORFICZNY: status {status} vs {st2} po zmianie nazw")
                kind += " +bliźniak"
            stats[status] = stats.get(status, 0) + 1
            tag = "OK " if not problems else "BŁĄD"
            print(
                f"[{k:3d}] seed={seed} {kind:18s} {str(status):18s} {dt:5.1f}s {tag} {' | '.join(problems)}", flush=True
            )
            if problems:
                n_fail += 1
                fail_dir.mkdir(exist_ok=True)
                (fail_dir / f"case_{seed}.input.json").write_text(json.dumps(raw, ensure_ascii=False, indent=1))
                if out.exists():
                    (fail_dir / f"case_{seed}.result.json").write_text(out.read_text(encoding="utf-8"))
                (fail_dir / f"case_{seed}.problems.txt").write_text("\n".join(problems))
    print(f"\nprzypadków: {args.count}, błędów: {n_fail}, statusy: {stats}")
    return 1 if n_fail else 0


if __name__ == "__main__":
    sys.exit(main())
