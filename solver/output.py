"""Wynik programu: format JSON z karty zadania i bezpieczny (atomowy) zapis pliku."""

from __future__ import annotations

import json
import os
import tempfile

from .instance import Instance


class Writer:
    """Zapis atomowy: plik tymczasowy w katalogu wyniku, potem zmiana nazwy.
    Dzięki temu w chwili przerwania programu plik wyniku jest zawsze kompletny.

    Plik dostaje prawa 0644: `mkstemp` tworzy pliki 0600, a wynik zapisany w kontenerze
    (UID 10000) czyta potem inny użytkownik. Gdy pliku tymczasowego nie da się utworzyć
    (np. katalog bez prawa tworzenia plików, ale z zapisywalnym plikiem wyniku), piszemy wprost."""

    def __init__(self, path: str):
        self.path = os.path.abspath(path)
        self.dir = os.path.dirname(self.path) or "."

    def write(self, result: dict) -> None:
        data = json.dumps(result, ensure_ascii=False)
        try:
            os.makedirs(self.dir, exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=self.dir, prefix=".result-", suffix=".tmp")
        except OSError:
            with open(self.path, "w", encoding="utf-8") as f:  # ostateczność: zapis nieatomowy
                f.write(data)
            return
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(data)
                try:
                    os.fchmod(f.fileno(), 0o644)
                except (AttributeError, OSError):
                    pass
            os.replace(tmp, self.path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise


def count_breaks(inst: Instance, matches) -> int:
    """Liczba przerw (dwa kolejne mecze u siebie albo dwa na wyjeździe); pauza przerywa serię."""
    venue = {t: [None] * (inst.num_rounds + 1) for t in inst.teams}
    for r, h, a in matches:
        venue[h][r] = "H"
        venue[a][r] = "A"
    return sum(
        1
        for t in inst.teams
        for r in range(2, inst.num_rounds + 1)
        if venue[t][r] is not None and venue[t][r] == venue[t][r - 1]
    )


def feasible_result(inst: Instance, matches) -> dict:
    return {
        "status": "FEASIBLE",
        "matches": [{"round": int(r), "home": h, "away": a} for r, h, a in matches],
        "penalties": {"breaks": count_breaks(inst, matches)},
    }
