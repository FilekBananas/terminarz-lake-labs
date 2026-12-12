"""Uruchamia solver na wszystkich testach jawnych i sprawdza wyniki walidatorem jury.
Użycie: python run_public_tests.py [filtr] [--workers N]"""

import subprocess
import sys
import time
from pathlib import Path

PKG = Path(__file__).parent / "docs/pakiet_raw/pzpn2026"
sys.path.insert(0, str(PKG))
from validator.io import validate_files  # noqa: E402  (walidator z pakietu organizatora)

filt = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else ""
out_dir = Path(__file__).parent / "results"
out_dir.mkdir(exist_ok=True)
rows, total_fail = [], 0
for inp in sorted((PKG / "tests").glob("*/*.input.json")):
    name = inp.name.replace(".input.json", "")
    if filt not in name:
        continue
    exp = inp.with_name(name + ".expected.json")
    out = out_dir / f"{name}.result.json"
    t = time.time()
    subprocess.run(
        [sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)],
        cwd=Path(__file__).parent,
        capture_output=True,
    )
    dt = time.time() - t
    rep = validate_files(str(inp), str(out), str(exp))
    conds = " ".join(f"{k}={v['score']}" for k, v in rep["conditions"].items())
    extra = f"breaks={rep['breaks']}" if rep["breaks"] is not None else ""
    if rep["changed_matches"] is not None:
        extra += f" changes={rep['changed_matches']}"
    print(f"{name:10s} {rep['verdict']:6s} {dt:5.1f}s {rep['reported_status'] or '':18s} {extra:14s} {conds}")
    if rep["verdict"] != "PASS":
        total_fail += 1
        for e in rep["errors"][:5]:
            print("     ", e)
print("FAILED:", total_fail)
