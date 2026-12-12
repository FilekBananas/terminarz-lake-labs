"""Testy jawne w kontenerze z ograniczeniami jury (2 rdzenie, 1 GB, bez sieci, read-only, UID 10000).
Użycie: python run_docker_tests.py [filtr]   (najpierw: docker build -t terminarz .)"""

import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).parent
PKG = ROOT / "docs/pakiet_raw/pzpn2026"
sys.path.insert(0, str(PKG))
from validator.io import validate_files  # noqa: E402  (walidator z pakietu organizatora)

filt = sys.argv[1] if len(sys.argv) > 1 else ""
fails = 0
for inp in sorted((PKG / "tests").glob("*/*.input.json")):
    name = inp.name.replace(".input.json", "")
    if filt not in name:
        continue
    d = Path(tempfile.mkdtemp())
    d.chmod(0o777)
    shutil.copy(inp, d / "data.json")
    (d / "data.json").chmod(0o644)
    raw = json.loads(inp.read_text())
    limit = 20 if (set(raw.get("scored", [])) & {"K3", "K4", "K23"}) else (10 if len(raw["teams"]) <= 8 else 60)
    cmd = [
        "docker",
        "run",
        "--rm",
        "--network",
        "none",
        "--cpus",
        "2",
        "--memory",
        "1g",
        "--pids-limit",
        "128",
        "--read-only",
        "--tmpfs",
        "/tmp:size=64m",
        "--user",
        "10000",
        "-v",
        f"{d}:/io",
        "terminarz",
        "--input",
        "/io/data.json",
        "--output",
        "/io/result.json",
    ]
    t = time.time()
    try:
        subprocess.run(cmd, capture_output=True, timeout=limit + 1.5)
        dt = time.time() - t
    except subprocess.TimeoutExpired:
        dt = time.time() - t
    out = d / "result.json"
    rep = validate_files(str(inp), str(out), str(inp.with_name(name + ".expected.json")))
    conds = " ".join(f"{k}={v['score']}" for k, v in rep["conditions"].items())
    late = " LATE" if dt > limit else ""
    print(f"{name:10s} {rep['verdict']:5s} {dt:5.1f}s/{limit}s{late} breaks={rep['breaks']} {conds}", flush=True)
    if rep["verdict"] != "PASS" or late:
        fails += 1
    shutil.rmtree(d, ignore_errors=True)
print("FAILED:", fails)
