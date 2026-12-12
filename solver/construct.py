"""Konstrukcja startowa: terminarz metodą kołową (tablice Bergera).

Daje poprawny system każdy z każdym z małą liczbą przerw. Nie uwzględnia wyborów telewizji
ani bezpieczeństwa, więc służy tylko jako podpowiedź (hint) dla CP-SAT, który go naprawia.
Przy nieparzystej liczbie drużyn dokładamy drużynę-widmo: mecz z nią to pauza.
"""
from __future__ import annotations

import random


def circle_rounds(m: int) -> list[list[tuple[int, int]]]:
    """m parzyste. Zwraca m-1 kolejek; w każdej m/2 par (gospodarz, gość) na pozycjach 0..m-1."""
    fixed = m - 1
    rounds = []
    for r in range(m - 1):
        games = []
        # para z drużyną stałą: na zmianę u siebie i na wyjeździe
        games.append((fixed, r) if r % 2 == 0 else (r, fixed))
        for k in range(1, m // 2):
            a, b = (r + k) % (m - 1), (r - k) % (m - 1)
            games.append((a, b) if k % 2 == 1 else (b, a))
        rounds.append(games)
    return rounds


def hint_schedule(inst, seed: int = 0):
    """Zwraca (mecze, pauzy): mecze jako (kolejka jesienna 0-based, gospodarz, gość)
    w indeksach drużyn, pauzy jako (kolejka, drużyna). Drużyna-widmo ma indeks n."""
    n = inst.n
    m = n + 1 if n % 2 else n
    rnd = random.Random(seed)
    slot_of = list(range(m))
    if seed:
        rnd.shuffle(slot_of)           # inne przypisanie drużyn do pozycji koła
    team_at = {s: t for t, s in enumerate(slot_of)}
    games, byes = [], []
    for r, rnd_games in enumerate(circle_rounds(m)):
        for a, b in rnd_games:
            i, j = team_at[a], team_at[b]
            if i < n and j < n:
                games.append((r, i, j))
            else:
                byes.append((r, i if i < n else j))
    return games, byes


def add_hint(lm, seed: int = 0) -> None:
    """Wpisuje terminarz kołowy jako podpowiedź do modelu CP-SAT."""
    games, byes = hint_schedule(lm.inst, seed)
    on = {(i, j, r) for r, i, j in games}  # klucze modelu: (gospodarz, gość, kolejka)
    for k, v in lm.x.items():
        lm.m.AddHint(v, 1 if k in on else 0)
    on_bye = {(i, r) for r, i in byes}
    for k, v in lm.bye.items():
        lm.m.AddHint(v, 1 if k in on_bye else 0)
