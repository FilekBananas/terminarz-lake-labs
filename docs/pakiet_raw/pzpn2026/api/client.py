"""Przykladowy klient API dla uczestnikow (tylko biblioteka standardowa Pythona 3.9+).

Pobiera test, uruchamia Wasz program, odsyla wynik i wypisuje werdykt:

    python client.py --url https://ADRES-API --key KLUCZ --kind base \\
        --solve "python solve.py --input {input} --output {output}"

{input} i {output} zostana zastapione sciezkami plikow tymczasowych. --repeat N powtarza cykl
(miedzy zapytaniami klient czeka, zeby nie przekroczyc limitu API).
"""
from __future__ import annotations

import argparse
import json
import shlex
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def call(url: str, key: str, method: str = "GET", body: bytes | None = None) -> dict:
    req = urllib.request.Request(url, data=body, method=method,
                                 headers={"X-API-Key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")
        raise SystemExit(f"HTTP {e.code}: {detail}") from None


def _quote(p: Path) -> str:
    return f'"{p}"' if sys.platform == "win32" else shlex.quote(str(p))


def run_once(args) -> dict:
    q = {"kind": args.kind, **({"test": args.test} if args.test else {})}
    task = call(f"{args.url}/task?{urllib.parse.urlencode(q)}", args.key)
    print(f"test {task['test']} ({task['kind']}), token valid {task['ttl_seconds']:g} s")
    with tempfile.TemporaryDirectory() as d:
        inp, out = Path(d) / "data.json", Path(d) / "result.json"
        inp.write_text(json.dumps(task["data"], ensure_ascii=False), encoding="utf-8")
        cmd = args.solve.format(input=_quote(inp), output=_quote(out))  # polecenie jak w terminalu
        ttl = task["ttl_seconds"]
        # Reserve one second for transfer on short tasks, five on the original 60 s tasks.
        budget = max(0.1, ttl - (1 if ttl <= 20 else 5))
        t0 = time.time()
        try:
            subprocess.run(cmd, shell=True, timeout=budget)
        except subprocess.TimeoutExpired:
            print("program did not finish in time")
        print(f"program finished in {time.time() - t0:.1f} s")
        body = out.read_bytes() if out.exists() else b""
    token = urllib.parse.quote(task["token"])
    rep = call(f"{args.url}/result?token={token}", args.key, "POST", body)
    print(f"{rep['verdict']}: {rep['summary']}")
    for e in rep["errors"][:20]:
        print("  " + e)
    for code, c in rep["conditions"].items():
        print(f"  {code}: {c['score']}")
    print(f"flag: {'yes' if rep['flag'] else 'no'}")
    return rep


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="client.py")
    ap.add_argument("--url", required=True)
    ap.add_argument("--key", required=True)
    ap.add_argument("--kind", default="base")
    ap.add_argument("--test", help="konkretny test z puli API, np. base_p03")
    ap.add_argument("--solve", required=True, help='np. "python solve.py --input {input} --output {output}"')
    ap.add_argument("--repeat", type=int, default=1)
    args = ap.parse_args(argv)
    for i in range(args.repeat):
        if i:
            time.sleep(2)
        run_once(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
