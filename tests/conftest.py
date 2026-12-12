"""Wspólne narzędzia testów. Uruchomienie wszystkich testów: python -m pytest -q"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "tests" / "data" / "public"
sys.path.insert(0, str(ROOT))

from solver.api import solve_dict  # noqa: E402
from solver.check import hard_violations  # noqa: E402
from solver.instance import parse_instance  # noqa: E402

TEAMS8 = ["Legia", "Polonia", "Wisla", "Lech", "Rakow", "Jagiellonia", "Pogon", "Gornik"]


def league(**extra) -> dict:
    """Liga 8 drużyn, 1 runda, z dodatkowymi polami testu."""
    return {"teams": list(TEAMS8), "legs": 1, **extra}


def solve(raw: dict, time_limit: float = 5.0) -> dict:
    return solve_dict(raw, time_limit=time_limit, workers=2)


def violations(raw: dict, res: dict) -> list[str]:
    inst = parse_instance(raw)
    return hard_violations(inst, [(m["round"], m["home"], m["away"]) for m in res["matches"]])


def public(name: str) -> tuple[dict, dict]:
    """Dane i odpowiedź jury testu jawnego, np. public('K13_02')."""
    kind = name.rsplit("_", 1)[0]
    d = PUBLIC / kind
    return (
        json.loads((d / f"{name}.input.json").read_text(encoding="utf-8")),
        json.loads((d / f"{name}.expected.json").read_text(encoding="utf-8")),
    )
