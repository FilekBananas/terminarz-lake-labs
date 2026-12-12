"""Wyniki wszystkich testów jawnych z obrazu Dockera (warunki jak u jury) do folderu wyniki/.
Użycie: docker build -t terminarz . && python tools/wyniki_jawne.py"""

import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "docs/pakiet_raw/pzpn2026"))
from validator.io import validate_files  # noqa: E402  (walidator z pakietu organizatora)

OUT = ROOT / "wyniki"
OUT.mkdir(exist_ok=True)
rows = []
for inp in sorted((ROOT / "tests/data/public").glob("*/*.input.json")):
    name = inp.name.removesuffix(".input.json")
    d = Path(tempfile.mkdtemp())
    d.chmod(0o777)
    shutil.copy(inp, d / "data.json")
    (d / "data.json").chmod(0o644)
    t0 = time.monotonic()
    subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--cpus",
            "2",
            "--memory",
            "1g",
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
        ],
        capture_output=True,
        timeout=120,
    )
    secs = time.monotonic() - t0
    shutil.copy(d / "result.json", OUT / f"{name}.result.json")
    r = validate_files(str(inp), str(OUT / f"{name}.result.json"), str(inp.with_name(f"{name}.expected.json")))
    scores = ", ".join(f"{k}={v['score']:.2f}" for k, v in r["conditions"].items())
    status = json.loads((OUT / f"{name}.result.json").read_text())["status"]
    rows.append(
        f"| {name} | {status} | {r['verdict']} | {secs:.1f} s | {r['breaks'] if r['breaks'] is not None else '–'} | {scores or '–'} |"
    )
    print(rows[-1], flush=True)
    shutil.rmtree(d, ignore_errors=True)

(OUT / "README.md").write_text(
    "# Wyniki testów jawnych\n\n"
    "Wygenerowane z obrazu Dockera w warunkach jak u jury (2 rdzenie, 1 GB, bez sieci, system plików tylko do odczytu),\n"
    "sprawdzone walidatorem z pakietu organizatora. Odtworzenie: `docker build -t terminarz . && python tools/wyniki_jawne.py`.\n\n"
    "| Test | Status | Walidator | Czas (z uruchomieniem kontenera) | Przerwy | Ocena warunków |\n|---|---|---|---|---|---|\n"
    + "\n".join(rows)
    + "\n",
    encoding="utf-8",
)
print("zapisano", OUT)
