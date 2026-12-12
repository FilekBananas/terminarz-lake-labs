"""Testy integracyjne całego programu: polecenie `python -m solver` na testach jawnych.

Sprawdzamy status z odpowiedzią jury, poprawność terminarza i format pliku wyniku.
Przykład wykrytego błędu: gdy zapis wyniku nie był atomowy, przerwany program zostawiał
pusty plik; test_result_file_is_valid_json_even_when_cut wykrywa taki plik.
"""
import json
import subprocess
import sys

import pytest

from conftest import PUBLIC, ROOT, public, violations

BASE_AND_SMALL = sorted(p.name.replace(".input.json", "")
                        for p in PUBLIC.glob("*/*.input.json")
                        if p.parent.name in {"base", "K1", "K5", "K6", "K7", "K8", "K13", "K14",
                                             "K15", "K16", "K17", "K18", "K19", "K20", "L1", "L2", "L4"})


def run_cli(inp, out, *extra):
    return subprocess.run([sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out), *extra],
                          cwd=ROOT, capture_output=True, text=True, timeout=120)


@pytest.mark.parametrize("name", BASE_AND_SMALL)
def test_public_test_status_and_schedule(name, tmp_path):
    raw, exp = public(name)
    inp = tmp_path / "in.json"
    inp.write_text(json.dumps(raw), encoding="utf-8")
    out = tmp_path / "out.json"
    run_cli(inp, out)
    res = json.loads(out.read_text(encoding="utf-8"))
    assert res["status"] == exp["status"]
    if res["status"] == "FEASIBLE":
        assert violations(raw, res) == []
        assert all(isinstance(m["round"], int) for m in res["matches"])


def test_invalid_input_odd_teams(tmp_path):
    inp = tmp_path / "in.json"
    inp.write_text(json.dumps({"teams": ["A", "B", "C"], "legs": 1}), encoding="utf-8")
    out = tmp_path / "out.json"
    run_cli(inp, out)
    res = json.loads(out.read_text(encoding="utf-8"))
    assert res["status"] == "INVALID_INPUT" and "odd" in res["reason"]


def test_result_file_is_valid_json_even_when_cut(tmp_path):
    """Program przerwany limitem czasu zostawia kompletny plik (zapis atomowy)."""
    raw, _ = public("K3_02")
    inp = tmp_path / "in.json"
    inp.write_text(json.dumps(raw), encoding="utf-8")
    out = tmp_path / "out.json"
    proc = subprocess.Popen([sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)], cwd=ROOT)
    try:
        proc.wait(timeout=6)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
    res = json.loads(out.read_text(encoding="utf-8"))
    assert res["status"] in ("FEASIBLE", "UNKNOWN")
    assert not list(tmp_path.glob(".result-*"))
