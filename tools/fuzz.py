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
from solver.api import solve_dict  # noqa: E402
from validator.io import validate_files  # noqa: E402  walidator jury

NAMES = ["Legia", "Polonia", "Wisła", "Lech", "Raków", "Jagiellonia", "Pogoń", "Górnik", "Śląsk", "Zagłębie",
         "Cracovia", "ŁKS", "Widzew", "Piast", "Ruch", "Korona", "Stal", "Motor", "Lechia", "Arka", "Warta",
         "Odra", "Znicz", "Resovia", "Stomil", "Miedź", "Termalica", "Puszcza", "Radomiak", "Chrobry",
         "1", "007", "FC Ąę", "Team 10", "x"]
FIELDS = ("tv_picks", "security_pairs", "home_forbidden", "home_required", "forbidden_match",
          "separated_matches", "security_groups")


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
        raw["security_groups"] = [{"id": new_id("G"), "teams": g,
                                   "max_home": max(sum(venue[t].get(r) == "H" for t in g) for r in range(1, R + 1))}]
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
        raw["forbidden_match"] = [{"id": new_id("M"), "teams": [a, b], "rounds": rnd.sample(notmeet, min(3, len(notmeet)))}]
    if rnd.random() < 0.3:
        (a, b), (c, d) = rnd.sample(teams, 2), rnd.sample(teams, 2)
        if {a, b} != {c, d}:
            gap = min(abs(x - y) for x in meet[frozenset((a, b))] for y in meet[frozenset((c, d))])
            if gap >= 1:
                raw["separated_matches"] = [{"id": new_id("R"), "matches": [[a, b], [c, d]],
                                             "min_gap": rnd.randint(1, gap)}]
    scored = []
    if n == 8:
        scored = rnd.sample(["K5", "K6", "K7", "K8"], rnd.randint(0, 2))
        if "K7" in scored:
            raw["max_breaks_per_team"] = rnd.randint(1, 3)
    elif n == 16:
        scored = rnd.sample(["L5", "L4" if raw.get("security_groups") else "L1"], 1)
    elif n in (20, 24):
        scored = ["K3"]
    elif odd:
        scored = ["K4"]
    raw["scored"] = scored
    for f in FIELDS:                         # pomieszana kolejność list
        if f in raw:
            rnd.shuffle(raw[f])
    return raw, "FEASIBLE"


def tight(rnd, n):
    """Losowe, ciasne warunki dla 8 drużyn: często bez rozwiązania."""
    teams = rnd.sample(NAMES, n)
    pairs = [(a, b) for i, a in enumerate(teams) for b in teams[i + 1:]]
    picks = []
    for k, (a, b) in enumerate(rnd.sample(pairs, rnd.randint(6, 14))):
        p = {"id": f"TV{k}", "round": rnd.randint(1, n - 1), "teams": [a, b]}
        if rnd.random() < 0.6:
            p["home"] = rnd.choice([a, b])
        picks.append(p)
    s = rnd.sample(teams, 4)
    return {"teams": teams, "legs": 1, "tv_picks": picks,
            "security_pairs": [{"id": "B1", "teams": s[:2]}, {"id": "B2", "teams": s[2:]}],
            "scored": ["K19", "K20"]}, None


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
        subprocess.run([sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)],
                       cwd=ROOT, capture_output=True, timeout=limit + 1)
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--count", type=int, default=60)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--sizes", default="8,8,8,9,16,16,17,20,24,25")
    args = ap.parse_args()
    sizes = [int(s) for s in args.sizes.split(",")]
    fail_dir = ROOT / "fuzz_failures"
    stats, n_fail = {}, 0
    for k in range(args.count):
        seed = args.seed * 100000 + k
        rnd = random.Random(seed)
        n = rnd.choice(sizes)
        if n == 8 and rnd.random() < 0.35:
            raw, expected = tight(rnd, 8)
            kind = "ciasny"
        else:
            legs = 2 if rnd.random() < 0.35 and n <= 25 else 1
            raw, expected = planted(rnd, n, legs)
            kind = f"podłożony {n}d/{legs}r"
        with tempfile.TemporaryDirectory() as d:
            inp, out, dt, limit = run_case(raw, Path(d))
            res = check(raw, expected, inp, out, dt, limit)
            problems, status = res if isinstance(res, tuple) else (res, None)
            stats[status] = stats.get(status, 0) + 1
            tag = "OK " if not problems else "BŁĄD"
            print(f"[{k:3d}] seed={seed} {kind:18s} {str(status):18s} {dt:5.1f}s {tag} {' | '.join(problems)}",
                  flush=True)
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
