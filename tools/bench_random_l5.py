"""Ślepe porównanie konfiguracji na LOSOWYCH ligach 16 drużyn (L5), w kontenerze jury.
python tools/bench_random_l5.py --count 6 "base:" "par:SOLVER_PARITY=1" """
import json, random, shutil, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "docs/pakiet_raw/pzpn2026"))
from fuzz import planted  # noqa: E402
from validator.io import validate_files  # noqa: E402
count = int(sys.argv[sys.argv.index("--count") + 1]) if "--count" in sys.argv else 4
configs = [a for a in sys.argv[1:] if ":" in a]
totals = {c.split(":")[0]: 0 for c in configs}
for k in range(count):
    rnd = random.Random(900 + k)
    raw, _ = planted(rnd, 16, 1)
    raw["scored"] = ["L5"]
    row = []
    for cfg in configs:
        label, envs = cfg.split(":", 1)
        d = Path(tempfile.mkdtemp()); d.chmod(0o777)
        (d / "data.json").write_text(json.dumps(raw, ensure_ascii=False)); (d / "data.json").chmod(0o644)
        env = [x for e in envs.split(",") if e for x in ("-e", e)]
        subprocess.run(["docker", "run", "--rm", "--network", "none", "--cpus", "2", "--memory", "1g", "--read-only",
                        "--tmpfs", "/tmp:size=64m", "--user", "10000", *env, "-v", f"{d}:/io", "terminarz",
                        "--input", "/io/data.json", "--output", "/io/result.json"], capture_output=True, timeout=90)
        rep = validate_files(str(d / "data.json"), str(d / "result.json"), None)
        b = rep["breaks"] if rep["verdict"] == "PASS" else 999
        totals[label] += b
        row.append(f"{label}={b}")
        shutil.rmtree(d, ignore_errors=True)
    print(f"liga {k}: " + "  ".join(row), flush=True)
print("suma przerw:", totals)
