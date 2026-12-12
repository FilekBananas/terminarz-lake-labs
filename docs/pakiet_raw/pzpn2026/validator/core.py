"""Werdykt dla jednego testu i ocena warunkow z pola `scored`.

validate(instance, result, expected=None) -> dict (raport)

Werdykt testu:
  PASS          - poprawny terminarz albo sluszny status INFEASIBLE_PROVEN / INVALID_INPUT
  FAIL          - zly status, zlamany warunek twardy, plik niezgodny z formatem, UNKNOWN
  UNVERIFIED    - INFEASIBLE_PROVEN, a nie podano pliku .expected.json (lekki walidator
                  nie ma solvera, wiec sam nie rozstrzygnie, czy terminarz istnieje)
  NOT_SUPPORTED - test korzysta z funkcji, ktorych ta wersja walidatora nie obsluguje

Ocena warunku (score): 1 = zaliczony, 0 = niezaliczony, ulamek = skala opt,
-1 = falszywa sprzecznosc, None = nie da sie ocenic bez solvera jury / pliku expected.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .catalog import CATALOG, RULE_CODES
from .checks import SOFT_CHECKS, Schedule, hard_violations
from .instance import Instance, is_int, parse_instance
from .result import Result, _short, cap_messages, parse_result, submission_summary

VERSION = "0.2.0"
PASS, FAIL, UNVERIFIED, NOT_SUPPORTED = "PASS", "FAIL", "UNVERIFIED", "NOT_SUPPORTED"


class ExpectedError(ValueError):
    """Bledny plik .expected.json (blad po stronie jury, nie uczestnika)."""


# ---------------------------------------------------------------- plik expected
@dataclass
class Expected:
    status: str
    breaks_baseline: int | None = None
    breaks_target: int | None = None
    breaks_target_proven: bool = False
    changes_baseline: int | None = None
    changes_target: int | None = None
    minimal_conflicts: list[frozenset] = field(default_factory=list)
    minimal_conflicts_complete: bool = False


def parse_expected(raw: Any) -> Expected:
    """Format jury. Rozumie tez starsze klucze z legacy (best_known_breaks, minimal_conflict)."""
    if not isinstance(raw, dict):
        raise ExpectedError("expected file: top level must be an object")
    st = raw.get("status")
    if st not in ("FEASIBLE", "INFEASIBLE_PROVEN", "INVALID_INPUT"):
        raise ExpectedError(f"expected file: bad status {st!r}")
    exp = Expected(status=st)
    if "changes" in raw:
        changes = raw["changes"]
        if not isinstance(changes, dict):
            raise ExpectedError("expected file: changes must be an object")
        exp.changes_baseline = _opt_int(changes, "baseline")
        exp.changes_target = _opt_int(changes, "target")
        if (exp.changes_target is None or exp.changes_baseline is None
                or not 0 <= exp.changes_target < exp.changes_baseline):
            raise ExpectedError("expected file: changes require 0 <= target < baseline")
    br = raw.get("breaks")
    if isinstance(br, dict):
        exp.breaks_baseline = _opt_int(br, "baseline")
        exp.breaks_target = _opt_int(br, "target")
        exp.breaks_target_proven = bool(br.get("target_proven", False))
    elif "best_known_breaks" in raw:  # legacy
        exp.breaks_target = _opt_int(raw, "best_known_breaks")
        exp.breaks_target_proven = bool(raw.get("best_known_proven", False))
    if "minimal_conflicts" in raw:
        if not isinstance(raw["minimal_conflicts"], list):
            raise ExpectedError("expected file: 'minimal_conflicts' must be a list of conflicts")
        exp.minimal_conflicts = [_id_set(c) for c in raw["minimal_conflicts"]]
        exp.minimal_conflicts_complete = bool(raw.get("minimal_conflicts_complete", False))
    elif raw.get("minimal_conflict"):  # legacy: jeden minimalny konflikt
        exp.minimal_conflicts = [_id_set(raw["minimal_conflict"])]
    return exp


def _opt_int(d: dict, key: str) -> int | None:
    v = d.get(key)
    if v is not None and not is_int(v):
        raise ExpectedError(f"expected file: {key!r} must be an integer")
    return v


def _id_set(c: Any) -> frozenset:
    if not isinstance(c, list) or not all(isinstance(x, str) for x in c):
        raise ExpectedError(f"expected file: conflict must be a list of ids, got {c!r}")
    return frozenset(c)


# ---------------------------------------------------------------- skala opt
def opt_score(value: int, baseline: int, target: int) -> float:
    """Nie gorzej niz cel -> 1, nie lepiej niz baseline -> 0, pomiedzy liniowo.

    Gdy baseline <= cel (baseline juz optymalny), skala jest zero-jedynkowa.
    """
    if value <= target:
        return 1.0
    if value >= baseline:
        return 0.0
    return (baseline - value) / (baseline - target)


# ---------------------------------------------------------------- walidacja
def validate(instance_raw: Any, result_raw: Any, expected_raw: Any = None,
             result_error: str | None = None, error_code: str = "FORMAT") -> dict:
    """`result_error` - powod braku wyniku (np. pusty plik, kod FORMAT; spoznienie w API, kod TIME);
    wtedy result_raw jest ignorowany, a test jest niezaliczony."""
    inst = parse_instance(instance_raw)
    exp = parse_expected(expected_raw) if expected_raw is not None else None
    res = Result.missing(result_error, error_code) if result_error else parse_result(result_raw, inst)
    rep = _Report(inst, res, exp)
    rep.run()
    return rep.as_dict()


class _Report:
    def __init__(self, inst: Instance, res: Result, exp: Expected | None):
        self.inst, self.res, self.exp = inst, res, exp
        self.verdict: str = FAIL
        self.summary = ""
        self.errors: list[str] = []
        self.warnings: list[str] = [f"JURY: {w}" for w in inst.warnings] + list(res.warnings)
        self.false_infeasible = False
        self.schedule: Schedule | None = None
        self.expected_status = exp.status if exp else None
        self.conditions: dict[str, dict] = {}

    # -- werdykt testu
    def run(self) -> None:
        inst, res, exp = self.inst, self.res, self.exp
        if not inst.valid:
            self.expected_status = "INVALID_INPUT"
            if exp and exp.status != "INVALID_INPUT":
                self.warnings.append(f"JURY: expected status {exp.status} but the input is invalid")
            self.errors.extend(res.errors)
            if res.status == "INVALID_INPUT":
                self._set(PASS, "input is invalid and the program reported INVALID_INPUT")
            else:
                self.errors.extend(inst.problems)
                self._set(FAIL, f"input is invalid; expected INVALID_INPUT, got {res.status}")
            self._score()
            return
        if inst.mode == "in_season" and not inst.previous:
            self._set(NOT_SUPPORTED, f"mode 'in_season' is not supported by validator {VERSION}")
            self._score()
            return
        if not res.format_ok:
            self.errors.extend(res.errors)
            self._set(FAIL, f"no result: {res.no_result}" if res.no_result
                      else "result file does not match the format (counts as no result)")
            self._score()
            return

        if res.status == "INVALID_INPUT":
            self._set(FAIL, "input is valid, but the program reported INVALID_INPUT")
        elif res.status == "UNKNOWN":
            self._set(FAIL, "program reported UNKNOWN")
        elif res.status == "INFEASIBLE_PROVEN":
            if exp is None:
                self._set(UNVERIFIED, "INFEASIBLE_PROVEN cannot be checked without the .expected.json file")
            elif exp.status == "INFEASIBLE_PROVEN":
                self._set(PASS, "test has no solution and the program proved it")
            else:
                self.false_infeasible = True
                self._set(FAIL, f"false infeasibility: the test has a solution (expected {exp.status})")
        else:  # FEASIBLE
            self._check_schedule()
        self._score()

    def _check_schedule(self) -> None:
        s = Schedule(self.inst, self.res.matches)
        self.schedule = s
        viol = hard_violations(s)
        if viol:
            self.errors.extend(cap_messages(viol))
            self._set(FAIL, f"schedule violates hard constraints ({len(viol)} violations)")
            return
        if self.exp and self.exp.status != "FEASIBLE":
            self.warnings.append(f"JURY: valid schedule found for a test marked {self.exp.status}")
        self._set(PASS, "valid schedule")
        self._check_penalties(s)

    def _check_penalties(self, s: Schedule) -> None:
        p = self.res.penalties
        if not p or "breaks" not in p:
            return
        mine = s.total_breaks()
        if not is_int(p["breaks"]):
            self.warnings.append(f"penalties.breaks should be an integer, got {_short(p['breaks'])}")
        elif p["breaks"] != mine:
            self.warnings.append(f"penalties.breaks = {_short(p['breaks'])}, validator counted {mine} "
                                 f"(the validator value is used)")

    def _set(self, verdict: str, summary: str) -> None:
        # summary trafia do bazy API: staly limit niezaleznie od tresci wyniku uczestnika
        self.verdict, self.summary = verdict, submission_summary(summary)

    # -- ocena warunkow
    def _score(self) -> None:
        for code in self.inst.scored:
            cond = CATALOG.get(code)
            if cond is None:
                self._cond(code, None, ["unknown condition code"])
            elif cond.kind == "jury":
                self._cond(code, None, ["scored by the jury, not by the validator"])
            elif not cond.supported:
                self._cond(code, None, [f"not supported by validator {VERSION}"])
            elif self.verdict == FAIL:
                self._cond(code, -1.0 if self.false_infeasible else 0.0, [self.summary])
            elif self.verdict != PASS:
                self._cond(code, None, [self.summary])
            elif cond.kind == "hard":
                self._cond(code, 1.0, [])
            elif cond.kind == "soft":
                self._score_soft(code)
            elif cond.kind == "opt":
                self._score_opt(code)
            elif cond.kind == "conflict":
                self._score_conflict(code)

    def _cond(self, code: str, score: float | None, details: list[str]) -> None:
        cond = CATALOG.get(code)
        self.conditions[code] = {
            "score": None if score is None else round(score, 4),
            "points": None if cond is None else cond.points,
            "details": cap_messages(details),
        }

    def _score_soft(self, code: str) -> None:
        if self.schedule is None or code not in SOFT_CHECKS:
            self._cond(code, 0.0, ["applies only to tests with a schedule"])
            return
        ok, details = SOFT_CHECKS[code](self.schedule)
        self._cond(code, 1.0 if ok else 0.0, details)

    def _score_opt(self, code: str) -> None:
        if code not in ("K3", "K5", "L5", "K23"):
            self._cond(code, None, [f"not supported by validator {VERSION}"])
            return
        if self.schedule is None:
            self._cond(code, 0.0, ["applies only to tests with a schedule"])
            return
        repair = code == "K23"
        unit = "changed matches" if repair else "breaks"
        value = len(self.inst.previous - set(self.schedule.matches)) if repair else self.schedule.total_breaks()
        exp = self.exp
        baseline = (exp.changes_baseline if repair else exp.breaks_baseline) if exp else None
        target = (exp.changes_target if repair else exp.breaks_target) if exp else None
        if baseline is None or target is None:
            self._cond(code, None, [f"{value} {unit}; baseline and target come from the .expected.json file"])
            return
        sc = opt_score(value, baseline, target)
        if code in ("K3", "K23"):
            if not 0 <= target < baseline:
                raise ExpectedError(f"{code}: require 0 <= target < baseline")
            sc = 0.2 + 0.8 * sc
        self._cond(code, sc, [f"{value} {unit}; baseline {baseline}, target {target}"])

    def _score_conflict(self, code: str) -> None:
        res, inst, exp = self.res, self.inst, self.exp
        if res.status != "INFEASIBLE_PROVEN":
            self._cond(code, 0.0, ["applies only to tests without a solution"])
            return
        if res.conflict is None:
            self._cond(code, 0.0, [res.conflict_error or "no 'conflict' field"])
            return
        ids = set(inst.condition_ids())
        unknown = [x for x in res.conflict if x not in ids and x not in RULE_CODES]
        if unknown:
            self._cond(code, 0.0, [f"unknown identifiers in conflict: {_short(unknown)}"])
            return
        c = frozenset(x for x in res.conflict if x in ids)
        mins = exp.minimal_conflicts if exp else []
        complete = bool(exp and exp.minimal_conflicts_complete)
        conflicting = any(m <= c for m in mins)
        if code == "K19":
            if len(c) >= len(ids):
                self._cond(code, 0.0, ["conflict lists all conditions of the test; it must be strictly smaller"])
            elif conflicting:
                self._cond(code, 1.0, [])
            elif complete:
                self._cond(code, 0.0, ["listed conditions do not conflict: a schedule satisfying them exists"])
            else:
                self._cond(code, None, ["needs the jury solver"])
            return
        # K20
        if c in mins:
            self._cond(code, 1.0, [])
        elif complete and conflicting:
            self._cond(code, 0.0, ["conflict is reducible: a listed condition can be removed "
                                   "and the rest still conflict"])
        elif complete:
            self._cond(code, 0.0, ["listed conditions do not conflict: a schedule satisfying them exists"])
        else:
            self._cond(code, None, ["needs the jury solver"])

    # -- wynik
    def as_dict(self) -> dict:
        s = self.schedule
        valid_schedule = s is not None and self.verdict == PASS
        return {
            "validator_version": VERSION,
            "verdict": self.verdict,
            "summary": self.summary,
            "expected_status": self.expected_status,
            "reported_status": self.res.status,
            "false_infeasible": self.false_infeasible,
            "errors": self.errors,
            "warnings": self.warnings,
            "breaks": s.total_breaks() if valid_schedule else None,
            "changed_matches": len(self.inst.previous - set(s.matches)) if valid_schedule and self.inst.previous else None,
            "breaks_per_team": s.breaks_per_team() if valid_schedule else None,
            "conditions": self.conditions,
        }
