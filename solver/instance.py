"""Wczytanie danych testu do struktury `Instance`.

Format danych opisuje karta zadania (sekcja „Dane wejściowe i wynik”). Jedyny błąd danych,
jaki występuje w testach, to nieparzysta liczba drużyn bez `allow_byes`; wtedy rzucamy
`InvalidInput`, a program zwraca INVALID_INPUT. Pozostałe kontrole chronią przed
oczywiście uszkodzonymi danymi.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

DEFAULT_MAX_STREAK = 3

# Pola z identyfikatorami warunków twardych, które można „usunąć” (K19–K21).
CONDITION_FIELDS = (
    "tv_picks",
    "security_pairs",
    "home_forbidden",
    "home_required",
    "forbidden_match",
    "separated_matches",
    "security_groups",
)
RULE_CODES = {"H1", "H2", "H3", "H4", "H5", "H6", "MIRROR"}


class InvalidInput(ValueError):
    """Dane testu są niepoprawne; odpowiedź programu to INVALID_INPUT z polem `reason`."""


@dataclass
class Instance:
    teams: list[str]
    legs: int = 1
    allow_byes: bool = False
    max_streak: int = DEFAULT_MAX_STREAK
    max_breaks_per_team: int | None = None
    scored: list[str] = field(default_factory=list)
    mode: str | None = None
    played_rounds: int = 0
    previous: list[tuple[int, str, str]] = field(default_factory=list)  # (kolejka, gospodarz, gość)
    tv_picks: list[dict] = field(default_factory=list)
    security_pairs: list[dict] = field(default_factory=list)
    home_forbidden: list[dict] = field(default_factory=list)
    home_required: list[dict] = field(default_factory=list)
    forbidden_match: list[dict] = field(default_factory=list)
    separated_matches: list[dict] = field(default_factory=list)
    security_groups: list[dict] = field(default_factory=list)

    # ---------------------------------------------------------------- wymiary ligi
    @property
    def n(self) -> int:
        return len(self.teams)

    @property
    def has_byes(self) -> bool:
        return self.n % 2 == 1

    @property
    def rounds_per_leg(self) -> int:
        """N-1 kolejek przy parzystej liczbie drużyn, N przy pauzach."""
        return self.n if self.has_byes else self.n - 1

    @property
    def num_rounds(self) -> int:
        return self.legs * self.rounds_per_leg

    @property
    def in_season(self) -> bool:
        return self.mode == "in_season" and bool(self.previous)

    @property
    def mirrored(self) -> bool:
        """Wiosna jest lustrem jesieni (K1, L2, K3/K4 z rewanżami); nie w trybie zmiany w sezonie."""
        return self.legs == 2 and not self.in_season

    def conditions(self) -> list[tuple[str, dict]]:
        """Wszystkie warunki z identyfikatorem: (nazwa pola, pozycja)."""
        return [(f, item) for f in CONDITION_FIELDS for item in getattr(self, f)]


# ==================================================================== parser
def _is_int(x: Any) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def parse_instance(raw: Any) -> Instance:
    if not isinstance(raw, dict):
        raise InvalidInput("top level must be a JSON object")
    teams = raw.get("teams")
    if not isinstance(teams, list) or len(teams) < 2 or not all(isinstance(t, str) and t for t in teams):
        raise InvalidInput("'teams' must be a list of at least 2 non-empty team names")
    if len(set(teams)) != len(teams):
        raise InvalidInput("duplicate team names")
    legs = raw.get("legs", 1)
    if not _is_int(legs) or legs not in (1, 2):
        raise InvalidInput(f"'legs' must be 1 or 2, got {legs!r}")
    allow_byes = raw.get("allow_byes", False)
    if not isinstance(allow_byes, bool):
        raise InvalidInput("'allow_byes' must be true or false")
    if len(teams) % 2 == 1 and not allow_byes:
        raise InvalidInput(f"H1: odd number of teams ({len(teams)}) without allow_byes")

    inst = Instance(teams=list(teams), legs=legs, allow_byes=allow_byes)
    ms = raw.get("max_streak", DEFAULT_MAX_STREAK)
    if not _is_int(ms) or ms < 1:
        raise InvalidInput(f"'max_streak' must be an integer >= 1, got {ms!r}")
    inst.max_streak = ms
    mb = raw.get("max_breaks_per_team")
    if mb is not None:
        if not _is_int(mb) or mb < 0:
            raise InvalidInput("'max_breaks_per_team' must be an integer >= 0")
        inst.max_breaks_per_team = mb
    sc = raw.get("scored", [])
    inst.scored = list(dict.fromkeys(c for c in sc if isinstance(c, str))) if isinstance(sc, list) else []

    p = _Parser(inst)
    inst.tv_picks = p.items(raw, "tv_picks", p.tv_pick)
    inst.security_pairs = p.items(raw, "security_pairs", p.pair_item)
    inst.home_forbidden = p.items(raw, "home_forbidden", p.team_rounds)
    inst.home_required = p.items(raw, "home_required", p.team_rounds)
    inst.forbidden_match = p.items(raw, "forbidden_match", p.pair_rounds)
    inst.separated_matches = p.items(raw, "separated_matches", p.separated)
    inst.security_groups = p.items(raw, "security_groups", p.group)

    if raw.get("mode") == "in_season":
        inst.mode = "in_season"
        played = raw.get("played_rounds")
        prev = raw.get("previous_schedule")
        if _is_int(played) and isinstance(prev, list) and prev:
            inst.played_rounds = played
            inst.previous = [p.match(m) for m in prev]
        # Nowe wybory telewizji obowiązują łącznie ze starymi.
        inst.tv_picks += p.items(raw, "new_tv_picks", p.tv_pick)
    return inst


class _Parser:
    def __init__(self, inst: Instance):
        self.inst = inst
        self.team_set = set(inst.teams)
        self.ids: set[str] = set()

    def team(self, t: Any) -> str:
        if not isinstance(t, str) or t not in self.team_set:   # nie-napis (np. lista) nie jest nazwą drużyny
            raise InvalidInput(f"unknown team {t!r}")
        return t

    def pair(self, x: Any) -> tuple[str, str]:
        if not isinstance(x, list) or len(x) != 2 or x[0] == x[1]:
            raise InvalidInput(f"expected a pair of two different teams, got {x!r}")
        return self.team(x[0]), self.team(x[1])

    def round_no(self, r: Any) -> int:
        if not _is_int(r) or not 1 <= r <= self.inst.num_rounds:
            raise InvalidInput(f"round must be an integer 1..{self.inst.num_rounds}, got {r!r}")
        return r

    def rounds(self, rs: Any) -> list[int]:
        if not isinstance(rs, list) or not rs:
            raise InvalidInput("'rounds' must be a non-empty list")
        return sorted({self.round_no(r) for r in rs})

    def items(self, raw: dict, name: str, parse_item) -> list[dict]:
        lst = raw.get(name, [])
        if not isinstance(lst, list):
            raise InvalidInput(f"'{name}' must be a list")
        out = []
        for item in lst:
            if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
                raise InvalidInput(f"{name}: every item needs a string 'id'")
            if item["id"] in self.ids or item["id"] in RULE_CODES:
                raise InvalidInput(f"{name}: bad or duplicate id {item['id']!r}")
            self.ids.add(item["id"])
            parsed = parse_item(item)
            parsed["id"] = item["id"]
            out.append(parsed)
        return out

    def tv_pick(self, it: dict) -> dict:
        a, b = self.pair(it.get("teams"))
        home = it.get("home")
        if home is not None and home not in (a, b):
            raise InvalidInput(f"tv pick {it['id']}: home {home!r} is not one of the teams")
        return {"round": self.round_no(it.get("round")), "teams": (a, b), "home": home}

    def pair_item(self, it: dict) -> dict:
        return {"teams": self.pair(it.get("teams"))}

    def team_rounds(self, it: dict) -> dict:
        return {"team": self.team(it.get("team")), "rounds": self.rounds(it.get("rounds"))}

    def pair_rounds(self, it: dict) -> dict:
        return {"teams": self.pair(it.get("teams")), "rounds": self.rounds(it.get("rounds"))}

    def separated(self, it: dict) -> dict:
        ms = it.get("matches")
        if not isinstance(ms, list) or len(ms) != 2:
            raise InvalidInput("separated_matches: 'matches' must hold 2 matches")
        gap = it.get("min_gap")
        if not _is_int(gap) or gap < 1:
            raise InvalidInput("separated_matches: 'min_gap' must be an integer >= 1")
        return {"matches": (self.pair(ms[0]), self.pair(ms[1])), "min_gap": gap}

    def group(self, it: dict) -> dict:
        ts = it.get("teams")
        mh = it.get("max_home")
        if not isinstance(ts, list) or len(ts) < 2:
            raise InvalidInput("security_groups: bad 'teams'")
        ts = [self.team(t) for t in ts]
        if len(set(ts)) != len(ts):
            raise InvalidInput("security_groups: bad 'teams'")
        if not _is_int(mh) or mh < 0:
            raise InvalidInput("security_groups: 'max_home' must be an integer >= 0")
        return {"teams": ts, "max_home": mh}

    def match(self, m: Any) -> tuple[int, str, str]:
        if not isinstance(m, dict):
            raise InvalidInput("previous_schedule: every match must be an object")
        return self.round_no(m.get("round")), self.team(m.get("home")), self.team(m.get("away"))
