"""Diagnostyka wyniku: python -m solver.diagnose --input data.json --output result.json

Wypisuje status, naruszone warunki twarde (z kodem i identyfikatorem warunku), spełnienie
warunków miękkich z pola `scored`, liczbę przerw łącznie i na drużynę, a przy sprzeczności
opis każdego warunku z raportu. Kod wyjścia 1, gdy terminarz łamie warunek twardy.
"""

from __future__ import annotations

import argparse
import json
import sys

from .api import describe, home_away_matrix
from .check import hard_violations, soft_ok
from .instance import InvalidInput, parse_instance
from .rules import SOFT


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m solver.diagnose")
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True, help="plik wyniku programu")
    args = ap.parse_args(argv)
    raw = json.load(open(args.input, encoding="utf-8"))
    res = json.load(open(args.output, encoding="utf-8"))
    try:
        inst = parse_instance(raw)
    except InvalidInput as e:
        print(f"dane niepoprawne: {e}; oczekiwany status INVALID_INPUT, w wyniku {res.get('status')}")
        return 0 if res.get("status") == "INVALID_INPUT" else 1
    print(f"status: {res.get('status')}  drużyny: {inst.n}  rundy: {inst.legs}  kolejki: {inst.num_rounds}")
    if res.get("status") == "INFEASIBLE_PROVEN":
        for cid in res.get("conflict", []):
            print(f"  konflikt {cid}: {describe(inst, cid)}")
        return 0
    if res.get("status") != "FEASIBLE":
        return 0
    matches = [(m["round"], m["home"], m["away"]) for m in res["matches"]]
    viol = hard_violations(inst, matches)
    print(f"warunki twarde: {'OK' if not viol else f'{len(viol)} naruszeń'}")
    for v in viol[:50]:
        print("  " + v)
    for code in inst.scored:
        if code in SOFT:
            print(f"  {code}: {'spełniony' if soft_ok(inst, matches, code) else 'NIE spełniony'}")
    ha = home_away_matrix(inst, res["matches"])
    print(f"przerwy łącznie: {sum(ha['breaks'].values())}")
    w = max(len(t) for t in inst.teams)
    for t in inst.teams:
        print(f"  {t:<{w}} {''.join(ha['grid'][t])}  przerwy: {ha['breaks'][t]}")
    return 1 if viol else 0


if __name__ == "__main__":
    sys.exit(main())
