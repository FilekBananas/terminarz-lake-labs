"""Wczytanie wyniku programu uczestnika (plik result.json).

Bledy w polach wymaganych (status, matches przy FEASIBLE) oznaczaja plik niezgodny
z formatem, czyli brak wyniku. Bledy w polach opcjonalnych (penalties, conflict, reason)
trafiaja do ostrzezen i odbieraja tylko punkty za warunki, ktorych dotycza.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .instance import Instance, is_int

STATUSES = ("FEASIBLE", "INFEASIBLE_PROVEN", "UNKNOWN", "INVALID_INPUT")
MAX_MESSAGES = 50
MAX_SUMMARY = 200


@dataclass
class Result:
    status: str | None = None
    matches: list[tuple[int, str, str]] | None = None
    penalties: dict | None = None
    conflict: list[str] | None = None
    conflict_error: str | None = None
    reason: str | None = None
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    no_result: str | None = None  # powod braku wyniku (nieczytelny plik, spoznienie)

    @property
    def format_ok(self) -> bool:
        return not self.errors

    @classmethod
    def missing(cls, reason: str, code: str = "FORMAT") -> "Result":
        """Brak uzytecznego wyniku, np. pusty plik (FORMAT) albo wynik po czasie (TIME)."""
        reason = truncate_message(reason, MAX_SUMMARY)
        return cls(errors=[f"{code}: {reason}"], no_result=reason)


def parse_result(raw: Any, inst: Instance) -> Result:
    """Nigdy nie rzuca wyjatku. `inst` sluzy do sprawdzenia nazw druzyn i numerow kolejek."""
    res = Result()
    if not isinstance(raw, dict):
        res.errors.append("FORMAT: top level must be a JSON object")
        return res
    st = raw.get("status")
    if st is None:
        res.errors.append("FORMAT: missing 'status'")
        return res
    if st not in STATUSES:
        res.errors.append(f"FORMAT: unknown status {_short(st)}; expected one of {list(STATUSES)}")
        return res
    res.status = st

    if st == "FEASIBLE" and inst.valid:
        _parse_matches(raw, inst, res)
        _parse_penalties(raw, res)
    elif st == "INFEASIBLE_PROVEN":
        _parse_conflict(raw, res)
    elif st == "INVALID_INPUT":
        reason = raw.get("reason")
        if not isinstance(reason, str) or not reason.strip():
            res.warnings.append("INVALID_INPUT without a 'reason' string")
        else:
            res.reason = reason
    return res


def _parse_matches(raw: dict, inst: Instance, res: Result) -> None:
    ms = raw.get("matches")
    if not isinstance(ms, list):
        res.errors.append("FORMAT: 'matches' must be a list for status FEASIBLE")
        return
    teams = set(inst.teams)
    R = inst.num_rounds
    limit = R * (inst.n // 2)  # tyle meczow ma sezon; bez tego sprawdzenia rosna kwadratowo (np. K16)
    if len(ms) > limit:
        res.errors.append(f"FORMAT: 'matches' has {len(ms)} entries; a season has {limit} matches")
        return
    out = []
    errors = []
    for k, m in enumerate(ms):
        where = f"matches[{k}]"
        if not isinstance(m, dict):
            errors.append(f"FORMAT: {where}: expected an object, got {_short(m)}")
            continue
        r, h, a = m.get("round"), m.get("home"), m.get("away")
        bad = False
        if not is_int(r):
            errors.append(f"FORMAT: {where}: 'round' must be an integer, got {_short(r)}")
            bad = True
        elif not 1 <= r <= R:
            errors.append(f"FORMAT: {where}: round {_short(r)} out of range 1..{R}")
            bad = True
        for key, t in (("home", h), ("away", a)):
            if not isinstance(t, str):
                errors.append(f"FORMAT: {where}: '{key}' must be a team name (string), got {_short(t)}")
                bad = True
            elif t not in teams:
                errors.append(f"FORMAT: {where}: unknown team {_short(t)} in '{key}'")
                bad = True
        if not bad and h == a:
            errors.append(f"FORMAT: {where}: team {_short(h)} plays itself")
            bad = True
        if not bad:
            out.append((r, h, a))
    if errors:
        res.errors.extend(cap_messages(errors))
        return
    res.matches = out


def _parse_penalties(raw: dict, res: Result) -> None:
    if "penalties" not in raw:
        return
    p = raw["penalties"]
    if not isinstance(p, dict):
        res.warnings.append("'penalties' should be an object; ignored")
        return
    res.penalties = p


def _parse_conflict(raw: dict, res: Result) -> None:
    if "conflict" not in raw:
        return
    c = raw["conflict"]
    if not isinstance(c, list) or not all(isinstance(x, str) for x in c):
        res.conflict_error = f"'conflict' must be a list of identifiers (strings), got {_short(c)}"
        res.warnings.append(res.conflict_error)
        return
    res.conflict = list(dict.fromkeys(c))


def _short(x: Any, limit: int = 60) -> str:
    if isinstance(x, (list, dict)):
        return f"<{type(x).__name__} with {len(x)} items>"
    if isinstance(x, int) and x.bit_length() > limit * 3:
        return "<large integer>"
    # Limit the input before escaping it. Escape sequences can multiply its length.
    if isinstance(x, str) and len(x) > limit:
        return repr(x[:limit])[:limit - 3] + "..."
    return truncate_message(repr(x), limit)


def truncate_message(message: str, limit: int) -> str:
    return message if len(message) <= limit else message[:limit - 3] + "..."


def submission_summary(message: str) -> str:
    data = truncate_message(message, MAX_SUMMARY).encode("utf-8", errors="backslashreplace")
    if len(data) > MAX_SUMMARY:
        return data[:MAX_SUMMARY - 3].decode("utf-8", errors="ignore") + "..."
    return data.decode("utf-8")


def cap_messages(msgs: list[str], limit: int = MAX_MESSAGES) -> list[str]:
    """Najwyzej `limit` komunikatow i informacja, ile pominieto."""
    return msgs if len(msgs) <= limit else msgs[:limit] + [f"... and {len(msgs) - limit} more"]
