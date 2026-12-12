"""Wykrywanie spadków wydajności: czas i jakość (przerwy, zmiany) względem zapisanego wzorca.

Wzorzec jest w tests/perf_baseline.json (wyniki z 2 wątkami, jak w kontenerze jury).
Test nie przechodzi, gdy program jest wolniejszy niż limit z karty albo daje wyraźnie
gorszy wynik niż wzorzec. Przykład wykrytego błędu: wyłączenie konstrukcji z tablic Bergera
podniosło liczbę przerw w L5_01 z 14 do 18 i czas do pełnego limitu.
Aktualizacja wzorca po świadomej zmianie: UPDATE_PERF_BASELINE=1 python -m pytest tests/test_performance.py
"""

import json
import os
import time

import pytest
from conftest import ROOT, public, solve

BASELINE = ROOT / "tests" / "perf_baseline.json"
CASES = {  # test: (limit z karty [s], tolerancja jakości)
    "base_01": (10, 0),
    "base_04": (10, 0),
    "K5_02": (10, 0),
    "L5_01": (60, 2),
    "K4_02": (20, 0),
    "K3_01": (20, 4),
}


def _baseline() -> dict:
    return json.loads(BASELINE.read_text()) if BASELINE.exists() else {}


@pytest.mark.parametrize("name", sorted(CASES))
def test_time_and_quality(name):
    limit, tol = CASES[name]
    raw, exp = public(name)
    budget = {10: 7.0, 20: 16.0, 60: 20.0}[limit]  # w teście krócej niż w ocenie, żeby nie czekać minutę
    t = time.monotonic()
    res = solve(raw, time_limit=budget)
    elapsed = time.monotonic() - t
    assert elapsed < limit, f"{name}: {elapsed:.1f}s > {limit}s"
    assert res["status"] == exp["status"]
    quality = res.get("penalties", {}).get("breaks")
    base = _baseline()
    if os.environ.get("UPDATE_PERF_BASELINE"):
        base[name] = {"breaks": quality, "seconds": round(elapsed, 2)}
        BASELINE.write_text(json.dumps(base, indent=1, sort_keys=True))
    elif name in base and quality is not None and base[name]["breaks"] is not None:
        assert quality <= base[name]["breaks"] + tol, f"{name}: {quality} przerw, wzorzec {base[name]['breaks']}"
