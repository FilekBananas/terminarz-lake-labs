"""Bezpieczne wczytywanie plikow JSON i walidacja na plikach."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .core import VERSION, ExpectedError, validate
from .result import _short

MAX_JSON_DEPTH = 32


class JsonFileError(Exception):
    pass


def _reject_constant(name: str) -> Any:
    raise ValueError(f"{name} is not valid JSON")


def _no_duplicates(pairs: list) -> dict:
    out = dict(pairs)
    if len(out) != len(pairs):
        seen = set()
        dup = next(k for k, _ in pairs if k in seen or seen.add(k))
        raise ValueError(f"duplicate key {_short(dup)}")
    return out


def _check_json_depth(text: str, name: str) -> None:
    depth = 0
    quoted = escaped = False
    for ch in text:
        if quoted:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                quoted = False
        elif ch == '"':
            quoted = True
        elif ch in "[{":
            depth += 1
            if depth > MAX_JSON_DEPTH:
                raise JsonFileError(f"{name} is not valid JSON: nesting exceeds {MAX_JSON_DEPTH} levels")
        elif ch in "]}":
            # The decoder checks syntax. An unmatched close must not offset later openings.
            depth = max(0, depth - 1)


def parse_json_bytes(data: bytes, name: str = "result") -> Any:
    """JSON z bajtow (plik albo tresc zapytania API); problem -> JsonFileError z opisem."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise JsonFileError(f"{name} is not valid UTF-8 (byte {e.start})") from None
    if not text.strip():
        raise JsonFileError(f"{name} is empty")
    _check_json_depth(text, name)
    try:
        return json.loads(text, parse_constant=_reject_constant, object_pairs_hook=_no_duplicates)
    except json.JSONDecodeError as e:
        raise JsonFileError(f"{name} is not valid JSON: {e.msg} (line {e.lineno}, column {e.colno})") from None
    except (ValueError, RecursionError) as e:
        raise JsonFileError(f"{name} is not valid JSON: {e}") from None


def load_json(path: str | Path) -> Any:
    """Wczytuje JSON; kazdy problem zamienia na JsonFileError z czytelnym opisem."""
    p = Path(path)
    try:
        data = p.read_bytes()
    except FileNotFoundError:
        raise JsonFileError(f"file not found: {p}") from None
    except OSError as e:
        raise JsonFileError(f"cannot read {p}: {e.strerror or e}") from None
    return parse_json_bytes(data, p.name)


def validate_files(input_path: str | Path, output_path: str | Path,
                   expected_path: str | Path | None = None) -> dict:
    """Jak validate(), ale na plikach. Bledny plik wyniku = FAIL z komunikatem FORMAT.

    Bledny plik danych albo expected to blad jury: rzuca JsonFileError / ExpectedError.
    """
    instance = load_json(input_path)
    expected = load_json(expected_path) if expected_path else None
    try:
        result = load_json(output_path)
    except JsonFileError as e:
        return validate(instance, None, expected, result_error=str(e))
    return validate(instance, result, expected)


__all__ = ["load_json", "parse_json_bytes", "validate_files", "JsonFileError", "ExpectedError", "VERSION"]
