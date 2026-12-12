"""Uruchomienie: python -m validator --input data.json --output result.json [--expected x.expected.json] [--json]

Kody wyjscia: 0 PASS, 1 FAIL, 2 UNVERIFIED albo NOT_SUPPORTED, 3 blad danych testu lub uzycia.
"""
from __future__ import annotations

import argparse
import json
import sys

from .core import FAIL, PASS, VERSION, ExpectedError
from .io import JsonFileError, validate_files

EXIT = {PASS: 0, FAIL: 1}


def render(rep: dict) -> str:
    lines = [f"verdict: {rep['verdict']} - {rep['summary']}",
             f"status: reported {rep['reported_status']}, expected {rep['expected_status'] or '?'}"]
    if rep["breaks"] is not None:
        lines.append(f"breaks: {rep['breaks']}")
    if rep["changed_matches"] is not None:
        lines.append(f"changed matches: {rep['changed_matches']}")
    for title, key in (("errors", "errors"), ("warnings", "warnings")):
        if rep[key]:
            lines.append(f"{title}:")
            lines.extend(f"  {m}" for m in rep[key])
    if rep["conditions"]:
        lines.append("scored conditions:")
        for code, c in rep["conditions"].items():
            sc = "n/a" if c["score"] is None else f"{c['score']:g}"
            lines.append(f"  {code}: {sc}" + (f" - {c['details'][0]}" if c["details"] else ""))
            lines.extend(f"      {d}" for d in c["details"][1:])
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m validator", description=f"PZPN 2026 validator {VERSION}")
    ap.add_argument("--input", required=True, help="test data (.input.json)")
    ap.add_argument("--output", required=True, help="result written by the program")
    ap.add_argument("--expected", help="jury answer (.expected.json), needed for INFEASIBLE_PROVEN and opt scores")
    ap.add_argument("--json", action="store_true", help="print the full report as JSON")
    args = ap.parse_args(argv)
    try:
        sys.stdout.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass
    try:
        rep = validate_files(args.input, args.output, args.expected)
    except (JsonFileError, ExpectedError) as e:
        print(f"error in test files: {e}", file=sys.stderr)
        return 3
    except Exception as e:  # walidator nie moze sie wywrocic bez komunikatu
        print(f"internal validator error ({type(e).__name__}: {e}); please report it to the jury", file=sys.stderr)
        return 3
    print(json.dumps(rep, indent=2, ensure_ascii=False) if args.json else render(rep))
    return EXIT.get(rep["verdict"], 2)


if __name__ == "__main__":
    sys.exit(main())
