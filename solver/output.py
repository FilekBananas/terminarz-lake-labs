"""Wynik programu: format JSON z karty zadania i bezpieczny (atomowy) zapis pliku."""
from __future__ import annotations

import json
import os
import tempfile

from .instance import Instance


class Writer:
    """Zapis atomowy: plik tymczasowy w katalogu wyniku, potem zmiana nazwy.
    Dzięki temu w chwili przerwania programu plik wyniku jest zawsze kompletny."""

    def __init__(self, path: str):
        self.path = os.path.abspath(path)
        self.dir = os.path.dirname(self.path) or "."

    def write(self, result: dict) -> None:
        fd, tmp = tempfile.mkstemp(dir=self.dir, prefix=".result-", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(result, f, ensure_ascii=False)
            os.replace(tmp, self.path)
        except BaseException:
            if os.path.exists(tmp):
                os.unlink(tmp)
            raise


def count_breaks(inst: Instance, matches) -> int:
    """Liczba przerw (dwa kolejne mecze u siebie albo dwa na wyjeździe); pauza przerywa serię."""
    venue = {t: [None] * (inst.num_rounds + 1) for t in inst.teams}
    for r, h, a in matches:
        venue[h][r] = "H"
        venue[a][r] = "A"
    return sum(1 for t in inst.teams for r in range(2, inst.num_rounds + 1)
               if venue[t][r] is not None and venue[t][r] == venue[t][r - 1])


def feasible_result(inst: Instance, matches) -> dict:
    return {
        "status": "FEASIBLE",
        "matches": [{"round": int(r), "home": h, "away": a} for r, h, a in matches],
        "penalties": {"breaks": count_breaks(inst, matches)},
    }
