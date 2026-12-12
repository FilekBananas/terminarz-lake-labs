"""Walidator Hackathonu PZPN 2026: lekki, w czystym Pythonie (bez solvera).

Ten sam kod sprawdza wyniki w API jury i u uczestnikow.

    python -m validator --input test.input.json --output result.json [--expected test.expected.json]
"""
from .core import FAIL, NOT_SUPPORTED, PASS, UNVERIFIED, VERSION, ExpectedError, opt_score, validate
from .io import JsonFileError, load_json, validate_files

__all__ = ["validate", "validate_files", "load_json", "opt_score", "JsonFileError", "ExpectedError",
           "VERSION", "PASS", "FAIL", "UNVERIFIED", "NOT_SUPPORTED"]
