"""Katalog warunkow punktowanych: kod -> (typ oceny, punkty, opis).

Typy oceny:
  hard     - dodatkowy warunek twardy albo wariant ligi; zaliczony, gdy test jest zaliczony
  soft     - warunek miekki; zaliczony, gdy terminarz jest poprawny i spelnia warunek
  opt      - skala miedzy baseline a celem z pliku .expected.json
  conflict - jakosc pola `conflict` w tescie bez rozwiazania (K19, K20)
  jury     - ocena jury (nigdy w `scored`)

`supported=False` oznacza, ze ta wersja walidatora nie umie jeszcze ocenic warunku.
Numeracje warunkow trzymamy tylko tutaj (karta: "numeracje uporzadkujemy przed publikacja").
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Condition:
    code: str
    kind: str
    points: int
    title: str
    supported: bool = True


_ROWS = [
    # skala i struktura
    ("K1", "hard", 10, "2 legs, mirrored spring"),
    ("K3", "opt", 15, "fewest breaks within the large-league time limit"),
    ("K4", "hard", 10, "odd number of teams with byes"),
    # liga 16 druzyn
    ("L1", "hard", 10, "16 teams, 1 leg"),
    ("L2", "hard", 10, "16 teams, 2 legs"),
    ("L3", "hard", 10, "TV pick in every round"),
    ("L4", "hard", 10, "security in several cities: pairs and a group"),
    ("L5", "opt", 15, "fewest breaks in the league test"),
    ("L6", "opt", 20, "league test with everything, breaks then wishes", False),
    # jakosc terminarza
    ("K5", "opt", 10, "fewest breaks"),
    ("K6", "soft", 5, "no breaks between rounds 1-2 and the last two rounds"),
    ("K7", "soft", 10, "no team over max_breaks_per_team"),
    ("K8", "soft", 5, "home/away balance in each half of each leg"),
    ("K9", "soft", 5, "no breaks between the legs"),
    ("K10", "soft", 10, "at most one top match per round"),
    ("K11", "opt", 10, "most club wishes met", False),
    ("K12", "soft", 5, "promoted team starts at home vs bottom half", False),
    # dodatkowe warunki twarde
    ("K13", "hard", 5, "home_forbidden"),
    ("K14", "hard", 5, "home_required"),
    ("K15", "hard", 5, "forbidden_match"),
    ("K16", "hard", 10, "separated_matches"),
    ("K17", "hard", 10, "security_groups"),
    ("K18", "hard", 10, "max_streak"),
    # sprzecznosc
    ("K19", "conflict", 10, "conflict is a real, strictly smaller conflicting set"),
    ("K20", "conflict", 15, "conflict is irreducible"),
    ("K21", "opt", 20, "repair with fewest removed conditions", False),
    # zmiany w sezonie
    ("K22", "hard", 10, "new TV pick in season", False),
    ("K23", "opt", 15, "stadium closure and new TV pick, fewest changed matches"),
    ("K24", "hard", 10, "team withdrawal", False),
    ("K25", "opt", 15, "team withdrawal, fewest rounds then changes", False),
    ("K26", "hard", 10, "swap rounds or move a match", False),
    # dodatki
    ("K27", "hard", 10, "referee assignment", False),
    ("K28", "soft", 10, "balanced referee assignment", False),
    ("K29", "hard", 10, "kickoff times", False),
    ("K30", "soft", 5, "three schedule variants", False),
    # produkt
    ("K31", "jury", 20, "operator application"),
    ("K32", "jury", 20, "code and documentation"),
    ("K33", "jury", 15, "automated tests"),
]

CATALOG: dict[str, Condition] = {c: Condition(c, k, p, t, *rest) for c, k, p, t, *rest in _ROWS}

MUTUALLY_EXCLUSIVE = [("K5", "K9")]

# Kody regul, ktore program moze wpisac do `conflict` obok identyfikatorow warunkow.
# Traktujemy je jako zawsze obecne: nie da sie ich usunac i nie licza sie do porownania
# "zbior scisle mniejszy". Dopuszczamy tez kody z katalogu (np. K18 dla max_streak).
RULE_CODES = {"H1", "H2", "H3", "H4", "H5", "H6", "MIRROR"} | set(CATALOG)

TOTAL_POINTS = sum(c.points for c in CATALOG.values())
assert TOTAL_POINTS == 410, TOTAL_POINTS

STAGE_TWO = frozenset({"K3", "K4", "K23"})
STAGE_TWO_SECONDS = 20
