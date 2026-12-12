"""Ślepy audyt jakości na LOSOWYCH ligach wszystkich rodzajów z optymalizacją.

Dla każdej ligi: wynik „jak u jury” (kontener: 2 rdzenie, 1 GB, limit z karty) kontra najlepszy
znany wynik (długie liczenie lokalnie). Luka pokazuje, gdzie limit czasu kosztuje punkty.
Zgłasza też błędy walidatora i przekroczenia limitu.

    python tools/quality_audit.py --per-kind 3 --long 90
"""
from __future__ import annotations

import argparse
import json
import random
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "docs/pakiet_raw/pzpn2026"))
from fuzz import card_limit, planted, planted_in_season  # noqa: E402
from validator.io import validate_files  # noqa: E402

KINDS = {  # rodzaj: (drużyny, rundy, scored)
    "K5": (8, 1, ["K5"]), "K5+K6": (8, 1, ["K5", "K6"]), "L5": (16, 1, ["L5"]),
    "K3-16": (16, 1, ["K3"]), "K3-20": (20, 1, ["K3"]), "K3-24x2": (24, 2, ["K3"]),
    "K3-20x2": (20, 2, ["K3"]), "K4-17x2": (17, 2, ["K4"]), "K23-16": (16, 1, None), "K23-25": (25, 1, None),
}


def make(kind: str, rnd):
    n, legs, scored = KINDS[kind]
    if scored is None:
        made = planted_in_season(rnd, n)
        return made[0] if made else None
    raw, _ = planted(rnd, n, legs)
    raw["scored"] = scored
    return raw


def measure(raw, outdir: Path):
    rep = validate_files(str(outdir / "data.json"), str(outdir / "result.json"), None)
    if rep["verdict"] != "PASS":
        return None, rep
    return (rep["changed_matches"] if raw.get("mode") == "in_season" else rep["breaks"]), rep


def run_docker(raw) -> tuple:
    d = Path(tempfile.mkdtemp()); d.chmod(0o777)
    (d / "data.json").write_text(json.dumps(raw, ensure_ascii=False)); (d / "data.json").chmod(0o644)
    t = time.time()
    try:
        subprocess.run(["docker", "run", "--rm", "--network", "none", "--cpus", "2", "--memory", "1g",
                        "--read-only", "--tmpfs", "/tmp:size=64m", "--user", "10000", "-v", f"{d}:/io",
                        "terminarz", "--input", "/io/data.json", "--output", "/io/result.json"],
                       capture_output=True, timeout=card_limit(raw) + 5)
    except subprocess.TimeoutExpired:
        pass
    dt = time.time() - t
    val, rep = measure(raw, d)
    shutil.rmtree(d, ignore_errors=True)
    return val, dt, rep


def run_long(raw, seconds: float):
    d = Path(tempfile.mkdtemp())
    (d / "data.json").write_text(json.dumps(raw, ensure_ascii=False))
    subprocess.run([sys.executable, "-m", "solver", "--input", str(d / "data.json"), "--output",
                    str(d / "result.json"), "--time-limit", str(seconds), "--workers", "8"],
                   cwd=ROOT, capture_output=True)
    val, _ = measure(raw, d)
    shutil.rmtree(d, ignore_errors=True)
    return val


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--per-kind", type=int, default=3)
    ap.add_argument("--long", type=float, default=90)
    ap.add_argument("--kinds", default=",".join(KINDS))
    ap.add_argument("--seed", type=int, default=5)
    args = ap.parse_args()
    summary = {}
    for kind in args.kinds.split(","):
        for k in range(args.per_kind):
            rnd = random.Random(args.seed * 1000 + k * 17 + hash(kind) % 997)
            raw = make(kind, rnd)
            if raw is None:
                continue
            val, dt, rep = run_docker(raw)
            limit = card_limit(raw)
            if val is None:
                print(f"{kind:8s} #{k} BŁĄD: {rep['verdict']} {rep['summary']} {rep['errors'][:2]}", flush=True)
                summary.setdefault(kind, []).append(("BŁĄD", None))
                continue
            best = run_long(raw, args.long) if "K4" not in kind else val
            best = min(v for v in (val, best) if v is not None)
            gap = val - best
            late = " ZA PÓŹNO" if dt > limit else ""
            print(f"{kind:8s} #{k} jury-like={val:4d} najlepszy={best:4d} luka={gap:3d} "
                  f"czas={dt:4.1f}/{limit:.0f}s{late}", flush=True)
            summary.setdefault(kind, []).append((gap, val))
    print("\nPODSUMOWANIE (luka = ile gorzej niż najlepszy znany wynik):")
    for kind, rows in summary.items():
        print(f"  {kind:8s} " + ", ".join(f"{g}" for g, _ in rows))


if __name__ == "__main__":
    main()
