#!/usr/bin/env python3
"""Sprawdzanie programu w API jury.

    PZPN_API_KEY=... python api_run.py base K5 L1     # wybrane rodzaje testów
    PZPN_API_KEY=... python api_run.py all --repeat 3  # wszystkie rodzaje z GET /kinds
    PZPN_API_KEY=... python api_run.py status

Klucz można też zapisać w pliku .api_key (nie trafia do repozytorium).
"""

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

URL = os.environ.get("PZPN_API_URL", "https://hackathon-api.laczynaspilka.pl")
ROOT = Path(__file__).parent


def api_key() -> str:
    key = os.environ.get("PZPN_API_KEY")
    if not key and (ROOT / ".api_key").exists():
        key = (ROOT / ".api_key").read_text().strip()
    if not key:
        sys.exit("Brak klucza: ustaw PZPN_API_KEY albo zapisz go w pliku .api_key")
    return key


def call(path: str, method: str = "GET", body: bytes | None = None) -> dict:
    for attempt in range(8):
        req = urllib.request.Request(
            f"{URL}{path}",
            data=body,
            method=method,
            headers={"X-API-Key": api_key(), "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429:  # limit zapytań: czekamy tyle, ile każe serwer
                time.sleep(float(e.headers.get("Retry-After", 2)))
                continue
            raise SystemExit(f"HTTP {e.code} {path}: {e.read().decode('utf-8', 'replace')}") from e
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:  # sieć na sali bywa kapryśna
            print(f"      sieć: {e}; ponawiam", file=sys.stderr)
            time.sleep(2 + 2 * attempt)
    raise SystemExit("API nie odpowiada")


def run_once(kind: str, test: str | None = None) -> dict:
    q = {"kind": kind, **({"test": test} if test else {})}
    task = call(f"/task?{urllib.parse.urlencode(q)}")
    t0 = time.time()
    with tempfile.TemporaryDirectory() as d:
        inp, out = Path(d) / "data.json", Path(d) / "result.json"
        inp.write_text(json.dumps(task["data"], ensure_ascii=False), encoding="utf-8")
        ttl = float(task["ttl_seconds"])
        try:
            subprocess.run(
                [sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)],
                cwd=ROOT,
                timeout=max(1.0, ttl - 1.5),
                capture_output=True,
            )
        except subprocess.TimeoutExpired:
            pass
        body = out.read_bytes() if out.exists() else b""
    rep = call(f"/result?token={urllib.parse.quote(task['token'])}", "POST", body)
    conds = " ".join(f"{k}={v.get('score')}" for k, v in rep.get("conditions", {}).items())
    print(
        f"{kind:5s} {task['test']:12s} {rep['verdict']:5s} {time.time() - t0:5.1f}s "
        f"breaks={rep.get('breaks')} {conds} {rep.get('summary', '')}"
    )
    for e in rep.get("errors", [])[:5]:
        print("      ", e)
    return rep


def main(argv):
    if not argv or argv[0] == "status":
        print(json.dumps(call("/status"), indent=1, ensure_ascii=False))
        return
    repeat = 1
    if "--repeat" in argv:
        k = argv.index("--repeat")
        repeat = int(argv[k + 1])
        argv = argv[:k] + argv[k + 2 :]
    if argv and argv[0] == "sweep":  # każdy nazwany test z puli: <rodzaj>_p01..pNN
        kinds = call("/kinds")
        wanted = [a for a in argv[1:] if not a.startswith("--")] or list(kinds)
        done = {} if "--fresh" in sys.argv else call("/status").get("tests", {})  # --fresh: bez pomijania
        for _ in range(repeat):
            for kind in wanted:
                for i in range(1, kinds[kind] + 1):
                    name = f"{kind}_p{i:02d}"
                    best = done.get(name, {})
                    if best.get("passed") and all(v == 1.0 for v in best.get("best_scores", {}).values()):
                        continue  # ten test ma już komplet punktów
                    try:
                        run_once(kind, name)
                    except SystemExit as e:
                        print(f"{kind:5s} {name:12s} POMINIĘTY: {e}")
                    time.sleep(2.2)
    else:
        kinds = list(call("/kinds")) if argv == ["all"] else argv
        for _ in range(repeat):
            for kind in kinds:
                run_once(kind)
                time.sleep(2.2)  # średnio 1 zapytanie na sekundę
    st = call("/status")
    print(f"flaga: {st.get('flag')}  punkty: {st.get('points_preview')} (bez flagi: {st.get('points_without_flag')})")


if __name__ == "__main__":
    main(sys.argv[1:])
