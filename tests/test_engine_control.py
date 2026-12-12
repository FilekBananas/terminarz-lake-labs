"""Testy sterowania rozwiązywaniem: co i kiedy trafia do pliku wyniku, podział czasu, błędne dane.

Każdy test odtwarza błąd znaleziony w przeglądzie:
- lepszy terminarz czekał w pamięci do końca liczenia (program zatrzymany limitem czasu zostawiał gorszy);
- faza z warunkami miękkimi kończyła liczenie w połowie czasu, choć wynik dało się jeszcze poprawić;
- plik wyniku miał prawa 0600 (nieczytelny dla innego użytkownika niż ten z kontenera);
- uszkodzone dane kończyły program wyjątkiem bez pliku wyniku.
"""

import json
import os
import stat
import subprocess
import sys
import time

import pytest
from conftest import ROOT, public

from solver import engine
from solver.instance import parse_instance
from solver.output import Writer


class MemoryWriter:
    def __init__(self):
        self.results = []

    def write(self, result):
        self.results.append(result)


def _incumbent(writer):
    inst = parse_instance({"teams": ["A", "B", "C", "D"], "legs": 1})
    inc = engine.Incumbent(inst, writer, ())
    inc.quality = lambda matches: (0, -len(matches))  # krótsza lista = „lepszy” terminarz
    return inc


def test_better_schedule_reaches_file_without_waiting_for_end_of_search():
    w = MemoryWriter()
    inc = _incumbent(w)
    worse = [(1, "A", "B"), (1, "C", "D")]
    better = [(1, "A", "B")]
    assert inc.offer(worse)
    assert inc.offer(better)  # tuż po poprzednim zapisie: zapis odroczony
    deadline = time.monotonic() + 3.0
    while len(w.results) < 2 and time.monotonic() < deadline:
        time.sleep(0.02)
    assert len(w.results) == 2, "lepszy terminarz nie trafił do pliku bez końcowego flush()"
    assert len(w.results[-1]["matches"]) == 1


def test_file_never_goes_back_to_a_worse_schedule():
    w = MemoryWriter()
    inc = _incumbent(w)
    assert inc.offer([(1, "A", "B")])
    assert not inc.offer([(1, "A", "B"), (1, "C", "D")])
    time.sleep(2 * inc.WRITE_GAP)
    inc.flush()
    assert [len(r["matches"]) for r in w.results] == [1]


def test_failed_write_does_not_stop_search_and_is_retried():
    class Flaky(MemoryWriter):
        fail = True

        def write(self, result):
            if self.fail:
                raise OSError("disk full")
            super().write(result)

    w = Flaky()
    inc = _incumbent(w)
    assert inc.offer([(1, "A", "B")])  # zapis nieudany, bez wyjątku
    w.fail = False
    inc.flush()
    assert len(w.results) == 1


def test_soft_phase_keeps_improving_until_deadline():
    """L5 (jak najmniej przerw) razem z K6: po znalezieniu terminarza z K6 liczenie trwa do końca
    limitu, a nie kończy się w połowie."""
    raw, _ = public("L5_02")
    raw["scored"] = ["L5", "K6"]
    inst = parse_instance(raw)
    w = MemoryWriter()
    budget = 8.0
    t = time.monotonic()
    status = engine.solve(inst, w, t + budget, workers=2)
    used = time.monotonic() - t
    assert status == "FEASIBLE"
    assert used > 0.8 * budget, f"liczenie skończone po {used:.1f} s z {budget} s"
    assert used < budget + 2.0


def test_soft_phase_without_schedule_falls_back_to_hard_conditions():
    """K7 z limitem 0 przerw na drużynę jest nieosiągalne: wynik to poprawny terminarz, nie sprzeczność."""
    raw = {"teams": list("ABCDEFGH"), "legs": 1, "max_breaks_per_team": 0, "scored": ["K7"]}
    w = MemoryWriter()
    assert engine.solve(parse_instance(raw), w, time.monotonic() + 5.0, workers=2) == "FEASIBLE"
    assert w.results[-1]["status"] == "FEASIBLE"


@pytest.mark.skipif(os.name != "posix", reason="prawa pliku POSIX")
def test_result_file_is_readable_by_other_users(tmp_path):
    out = tmp_path / "new_dir" / "result.json"  # katalog wyniku tworzony w razie potrzeby
    Writer(str(out)).write({"status": "UNKNOWN"})
    assert stat.S_IMODE(out.stat().st_mode) & 0o044 == 0o044
    assert json.loads(out.read_text(encoding="utf-8")) == {"status": "UNKNOWN"}
    assert not list(out.parent.glob(".result-*"))


@pytest.mark.skipif(os.name != "posix" or os.geteuid() == 0, reason="wymaga katalogu bez prawa zapisu")
def test_result_written_when_directory_does_not_allow_new_files(tmp_path):
    d = tmp_path / "ro"
    d.mkdir()
    out = d / "result.json"
    out.write_text("{}", encoding="utf-8")
    d.chmod(0o555)
    try:
        Writer(str(out)).write({"status": "UNKNOWN"})
        assert json.loads(out.read_text(encoding="utf-8")) == {"status": "UNKNOWN"}
    finally:
        d.chmod(0o755)


@pytest.mark.parametrize(
    "raw",
    [
        {"teams": ["A", "B", "C", "D"], "tv_picks": [{"id": "T", "round": 1, "teams": [["A"], "B"]}]},
        {"teams": ["A", "B", "C", "D"], "home_forbidden": [{"id": "Z", "team": {"x": 1}, "rounds": [1]}]},
        [1, 2, 3],
    ],
)
def test_malformed_input_gives_invalid_input_not_a_crash(raw, tmp_path):
    inp, out = tmp_path / "in.json", tmp_path / "out.json"
    inp.write_text(json.dumps(raw), encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert proc.returncode == 0
    assert json.loads(out.read_text(encoding="utf-8"))["status"] == "INVALID_INPUT"


def test_truncated_input_file_gives_invalid_input(tmp_path):
    inp, out = tmp_path / "in.json", tmp_path / "out.json"
    inp.write_text('{"teams": ["A", "B"', encoding="utf-8")
    subprocess.run(
        [sys.executable, "-m", "solver", "--input", str(inp), "--output", str(out)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert json.loads(out.read_text(encoding="utf-8"))["status"] == "INVALID_INPUT"
