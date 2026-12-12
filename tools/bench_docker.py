"""Porównanie konfiguracji solvera w kontenerze z ograniczeniami jury (2 rdzenie, 1 GB).
python tools/bench_docker.py K3_02,L5_02,K23_02 "base:" "inter:SOLVER_INTERLEAVE=1" "par:SOLVER_PARITY=1" "w4:SOLVER_WORKERS=4" --reps 2"""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "docs/pakiet_raw/pzpn2026"))
from validator.io import validate_files
names = sys.argv[1].split(",")
reps = int(sys.argv[sys.argv.index("--reps") + 1]) if "--reps" in sys.argv else 1
configs = [a for a in sys.argv[2:] if ":" in a]
T = ROOT / "tests/data/public"
for rep in range(reps):
    for name in names:
        inp = T / name.rsplit("_", 1)[0] / f"{name}.input.json"
        for cfg in configs:
            label, envs = cfg.split(":", 1)
            d = Path(tempfile.mkdtemp()); d.chmod(0o777)
            shutil.copy(inp, d / "data.json"); (d / "data.json").chmod(0o644)
            env = [x for e in envs.split(",") if e for x in ("-e", e)]
            subprocess.run(["docker", "run", "--rm", "--network", "none", "--cpus", "2", "--memory", "1g",
                            "--read-only", "--tmpfs", "/tmp:size=64m", "--user", "10000", *env,
                            "-v", f"{d}:/io", "terminarz", "--input", "/io/data.json", "--output", "/io/result.json"],
                           capture_output=True, timeout=90)
            r = validate_files(str(inp), str(d / "result.json"), str(inp.with_name(name + ".expected.json")))
            sc = {k: v["score"] for k, v in r["conditions"].items()}
            print(f"rep{rep} {name:7s} {label:6s} {r['verdict']} breaks={r['breaks']} changes={r['changed_matches']} {sc}", flush=True)
            shutil.rmtree(d, ignore_errors=True)
