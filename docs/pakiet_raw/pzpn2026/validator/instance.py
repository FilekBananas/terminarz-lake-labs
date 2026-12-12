"""Wczytanie i sprawdzenie danych testu (plik .input.json).

Kazdy problem z danymi trafia do `Instance.problems`. Jesli lista nie jest pusta,
dane sa niepoprawne i jedyna poprawna odpowiedz programu to INVALID_INPUT.
Uwagi dla jury (np. nieznany kod w `scored`) trafiaja do `Instance.warnings`
i nie zmieniaja oczekiwanej odpowiedzi.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .catalog import CATALOG, MUTUALLY_EXCLUSIVE, RULE_CODES

DEFAULT_MAX_STREAK = 3
SUPPORTED_SCHEMA_VERSIONS = ("1.0",)

# Pola z identyfikatorami warunkow twardych (kolejnosc = kolejnosc w raportach).
HARD_ID_FIELDS = (
    "tv_picks",
    "security_pairs",
    "home_forbidden",
    "home_required",
    "forbidden_match",
    "separated_matches",
    "security_groups",
)


def is_int(x: Any) -> bool:
    """int, ale nie bool (w Pythonie True jest intem)."""
    return isinstance(x, int) and not isinstance(x, bool)


def is_name(x: Any) -> bool:
    return isinstance(x, str) and x != ""


@dataclass
class Instance:
    raw: Any
    problems: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    teams: list[str] = field(default_factory=list)
    legs: int = 1
    allow_byes: bool = False
    mode: str | None = None
    played_rounds: int = 0
    previous: set[tuple[int, str, str]] = field(default_factory=set)
    scored: list[str] = field(default_factory=list)
    max_streak: int = DEFAULT_MAX_STREAK
    max_breaks_per_team: int | None = None
    tv_picks: list[dict] = field(default_factory=list)
    security_pairs: list[dict] = field(default_factory=list)
    home_forbidden: list[dict] = field(default_factory=list)
    home_required: list[dict] = field(default_factory=list)
    forbidden_match: list[dict] = field(default_factory=list)
    separated_matches: list[dict] = field(default_factory=list)
    security_groups: list[dict] = field(default_factory=list)
    top_matches: list[tuple[str, str]] = field(default_factory=list)

    # ------------------------------------------------------------ wymiary ligi
    @property
    def valid(self) -> bool:
        return not self.problems

    @property
    def n(self) -> int:
        return len(self.teams)

    @property
    def has_byes(self) -> bool:
        return self.n % 2 == 1

    @property
    def rounds_per_leg(self) -> int:
        """N-1 kolejek przy parzystej liczbie druzyn, N przy pauzach."""
        return self.n if self.has_byes else self.n - 1

    @property
    def num_rounds(self) -> int:
        return self.legs * self.rounds_per_leg

    def condition_ids(self) -> list[str]:
        """Identyfikatory warunkow twardych testu (kandydaci do pola `conflict`)."""
        out = []
        for f in HARD_ID_FIELDS:
            out.extend(item["id"] for item in getattr(self, f))
        return out


# ---------------------------------------------------------------- parser
class _Parser:
    def __init__(self, raw: Any):
        self.inst = Instance(raw=raw)
        self.seen_ids: dict[str, str] = {}

    def problem(self, msg: str) -> None:
        self.inst.problems.append(msg)

    def warn(self, msg: str) -> None:
        self.inst.warnings.append(msg)

    # -- pomocnicze
    def team(self, x: Any, where: str) -> bool:
        if not is_name(x):
            self.problem(f"INPUT: {where}: team name must be a non-empty string, got {x!r}")
            return False
        if x not in self.team_set:
            self.problem(f"INPUT: {where}: unknown team {x!r}")
            return False
        return True

    def pair(self, x: Any, where: str) -> tuple[str, str] | None:
        if not isinstance(x, list) or len(x) != 2:
            self.problem(f"INPUT: {where}: expected a list of 2 teams, got {x!r}")
            return None
        if not (self.team(x[0], where) and self.team(x[1], where)):
            return None
        if x[0] == x[1]:
            self.problem(f"INPUT: {where}: a team cannot play itself ({x[0]!r})")
            return None
        return (x[0], x[1])

    def round_no(self, x: Any, where: str) -> bool:
        R = self.inst.num_rounds
        if not is_int(x) or not 1 <= x <= R:
            self.problem(f"INPUT: {where}: round must be an integer 1..{R}, got {x!r}")
            return False
        return True

    def rounds(self, x: Any, where: str) -> list[int] | None:
        if not isinstance(x, list) or not x:
            self.problem(f"INPUT: {where}: 'rounds' must be a non-empty list, got {x!r}")
            return None
        ok = all([self.round_no(r, where) for r in x])
        return sorted(set(x)) if ok else None

    def item_id(self, item: dict, where: str, field_name: str) -> str | None:
        i = item.get("id")
        if not is_name(i):
            self.problem(f"INPUT: {where}: 'id' must be a non-empty string, got {i!r}")
            return None
        if i in RULE_CODES:  # w polu `conflict` nie daloby sie go odroznic od kodu reguly
            self.problem(f"INPUT: {where}: id {i!r} is a rule code")
            return None
        if i in self.seen_ids:
            self.problem(f"INPUT: {where}: duplicate id {i!r} (also in {self.seen_ids[i]})")
            return None
        self.seen_ids[i] = field_name
        return i

    def id_list(self, data: dict, name: str, parse_item) -> list[dict]:
        """Lista obiektow z identyfikatorami; zwraca tylko poprawne pozycje."""
        if name not in data:
            return []
        lst = data[name]
        if not isinstance(lst, list):
            self.problem(f"INPUT: '{name}' must be a list")
            return []
        out = []
        for k, item in enumerate(lst):
            where = f"{name}[{k}]"
            if not isinstance(item, dict):
                self.problem(f"INPUT: {where}: expected an object, got {item!r}")
                continue
            i = self.item_id(item, where, name)
            parsed = parse_item(item, f"{name}[{i or k}]")
            if i is not None and parsed is not None:
                parsed["id"] = i
                out.append(parsed)
        return out

    # -- pozycje list
    def tv_pick(self, item: dict, where: str) -> dict | None:
        ok = self.round_no(item.get("round"), where)
        p = self.pair(item.get("teams"), where)
        home = item.get("home")
        if home is not None and p is not None and home not in p:
            self.problem(f"INPUT: {where}: home {home!r} is not one of {list(p)}")
            return None
        if not ok or p is None:
            return None
        return {"round": item["round"], "teams": p, "home": home}

    def security_pair(self, item: dict, where: str) -> dict | None:
        p = self.pair(item.get("teams"), where)
        return None if p is None else {"teams": p}

    def team_rounds(self, item: dict, where: str) -> dict | None:
        ok = self.team(item.get("team"), where)
        rs = self.rounds(item.get("rounds"), where)
        return {"team": item["team"], "rounds": rs} if ok and rs is not None else None

    def pair_rounds(self, item: dict, where: str) -> dict | None:
        p = self.pair(item.get("teams"), where)
        rs = self.rounds(item.get("rounds"), where)
        return {"teams": p, "rounds": rs} if p is not None and rs is not None else None

    def separated(self, item: dict, where: str) -> dict | None:
        ms = item.get("matches")
        gap = item.get("min_gap")
        if not isinstance(ms, list) or len(ms) != 2:
            self.problem(f"INPUT: {where}: 'matches' must be a list of 2 matches, got {ms!r}")
            return None
        pa, pb = self.pair(ms[0], where), self.pair(ms[1], where)
        if not is_int(gap) or gap < 1:
            self.problem(f"INPUT: {where}: 'min_gap' must be an integer >= 1, got {gap!r}")
            return None
        if pa is None or pb is None:
            return None
        if set(pa) == set(pb):
            self.problem(f"INPUT: {where}: both matches are the same pair {list(pa)}")
            return None
        return {"matches": (pa, pb), "min_gap": gap}

    def group(self, item: dict, where: str) -> dict | None:
        ts = item.get("teams")
        mh = item.get("max_home")
        if not isinstance(ts, list) or len(ts) < 3:  # karta K17: grupa 3 lub wiecej druzyn; pary to security_pairs
            self.problem(f"INPUT: {where}: 'teams' must be a list of at least 3 teams, got {ts!r}")
            return None
        if not all([self.team(t, where) for t in ts]):
            return None
        if len(set(ts)) != len(ts):
            self.problem(f"INPUT: {where}: repeated team in group {ts!r}")
            return None
        if not is_int(mh) or mh < 0:
            self.problem(f"INPUT: {where}: 'max_home' must be an integer >= 0, got {mh!r}")
            return None
        return {"teams": list(ts), "max_home": mh}

    # -- calosc
    def parse(self) -> Instance:
        inst, d = self.inst, self.inst.raw
        if not isinstance(d, dict):
            self.problem("INPUT: top level must be a JSON object")
            return inst

        sv = d.get("schema_version")
        if sv is not None and sv not in SUPPORTED_SCHEMA_VERSIONS:
            self.warn(f"schema_version {sv!r} not in {list(SUPPORTED_SCHEMA_VERSIONS)}")

        teams = d.get("teams")
        if not isinstance(teams, list) or len(teams) < 2:
            self.problem("INPUT: 'teams' must be a list of at least 2 team names")
            return inst
        bad = [t for t in teams if not is_name(t)]
        if bad:
            self.problem(f"INPUT: team names must be non-empty strings, got {bad!r}")
            return inst
        dup = sorted({t for t in teams if teams.count(t) > 1})
        if dup:
            self.problem(f"INPUT: duplicate team names {dup!r}")
            return inst
        inst.teams = list(teams)
        self.team_set = set(teams)

        legs = d.get("legs", 1)
        if not is_int(legs) or legs not in (1, 2):
            self.problem(f"INPUT: 'legs' must be 1 or 2, got {legs!r}")
            return inst
        inst.legs = legs

        ab = d.get("allow_byes", False)
        if not isinstance(ab, bool):
            self.problem(f"INPUT: 'allow_byes' must be true or false, got {ab!r}")
            return inst
        inst.allow_byes = ab
        if inst.n % 2 and not ab:
            self.problem(f"H1: odd number of teams ({inst.n}) without allow_byes")
            return inst

        mode = d.get("mode")
        if mode is not None and mode != "in_season":
            self.problem(f"INPUT: unknown mode {mode!r}")
        inst.mode = mode

        ms = d.get("max_streak", DEFAULT_MAX_STREAK)
        if not is_int(ms) or ms < 1:
            self.problem(f"INPUT: 'max_streak' must be an integer >= 1, got {ms!r}")
        else:
            inst.max_streak = ms

        if "max_breaks_per_team" in d:
            mb = d["max_breaks_per_team"]
            if not is_int(mb) or mb < 0:
                self.problem(f"INPUT: 'max_breaks_per_team' must be an integer >= 0, got {mb!r}")
            else:
                inst.max_breaks_per_team = mb

        inst.tv_picks = self.id_list(d, "tv_picks", self.tv_pick)
        inst.security_pairs = self.id_list(d, "security_pairs", self.security_pair)
        self.check_pairs_disjoint()
        inst.home_forbidden = self.id_list(d, "home_forbidden", self.team_rounds)
        inst.home_required = self.id_list(d, "home_required", self.team_rounds)
        inst.forbidden_match = self.id_list(d, "forbidden_match", self.pair_rounds)
        inst.separated_matches = self.id_list(d, "separated_matches", self.separated)
        inst.security_groups = self.id_list(d, "security_groups", self.group)

        if "top_matches" in d:
            tm = d["top_matches"]
            if not isinstance(tm, list):
                self.problem("INPUT: 'top_matches' must be a list of pairs")
            else:
                for k, x in enumerate(tm):
                    p = self.pair(x, f"top_matches[{k}]")
                    if p is not None:
                        inst.top_matches.append(p)

        self.parse_scored(d)
        if inst.valid and inst.mode == "in_season" and "K23" in inst.scored:
            self.parse_repair(d)
        elif "K23" in inst.scored:
            self.problem("K23: expected mode in_season")
        return inst

    def parse_repair(self, d: dict) -> None:
        # Reuse match parsing and check the old season before adding the new TV picks.
        from .checks import Schedule, check_h2, check_h3, check_h4, check_h5, check_h6
        from .result import parse_result

        inst = self.inst
        played = d.get("played_rounds")
        if inst.legs != 1 or not is_int(played) or not 1 <= played < inst.num_rounds:
            self.problem("K23: expected one leg and a non-empty played prefix with games remaining")
            return
        old = parse_result({"status": "FEASIBLE", "matches": d.get("previous_schedule")}, inst)
        if old.errors or not old.matches:
            self.problem("K23: invalid previous_schedule")
            return
        season = Schedule(inst, old.matches)
        if any(check(season) for check in (check_h2, check_h3, check_h4, check_h5, check_h6)):
            self.problem("K23: previous_schedule violates the original league rules")
            return
        inst.previous = set(old.matches)
        inst.played_rounds = played
        inst.tv_picks.extend(self.id_list(d, "new_tv_picks", self.tv_pick))

    def check_pairs_disjoint(self) -> None:
        """Karta: druzyna najwyzej w jednej parze bezpieczenstwa (trzy kluby z miasta to grupa, K17).

        To gwarancja jury co do danych, a nie blad, ktory program ma wykryc (jedynym bledem danych
        jest nieparzysta liczba druzyn), wiec zglaszamy ostrzezenie dla jury.
        """
        where: dict[str, list[str]] = {}
        for sp in self.inst.security_pairs:
            for t in sp["teams"]:
                where.setdefault(t, []).append(sp["id"])
        for t, ids in where.items():
            if len(ids) > 1:
                self.warn(f"team {t!r} is in {len(ids)} security pairs ({', '.join(ids)}); "
                          f"the card allows at most one")

    def parse_scored(self, d: dict) -> None:
        sc = d.get("scored", [])
        if not isinstance(sc, list) or not all(isinstance(c, str) for c in sc):
            self.warn(f"'scored' must be a list of condition codes, got {sc!r}")
            return
        for c in sc:
            if c not in CATALOG:
                self.warn(f"'scored' contains unknown condition code {c!r}")
        for a, b in MUTUALLY_EXCLUSIVE:
            if a in sc and b in sc:
                self.warn(f"'scored' contains both {a} and {b}, which exclude each other")
        self.inst.scored = [c for c in dict.fromkeys(sc)]
        # test musi miec to, co ocenia: inaczej warunek twardy dawalby punkty za sam poprawny terminarz
        inst = self.inst
        needs = {
            "K1": inst.legs == 2, "K4": inst.has_byes, "K9": inst.legs == 2, "K3": inst.n in (16, 20, 24),
            "L1": (inst.n, inst.legs) == (16, 1), "L2": (inst.n, inst.legs) == (16, 2),
            "L3": inst.n == 16 and {p["round"] for p in inst.tv_picks} == set(range(1, inst.num_rounds + 1)),
            "L4": inst.n == 16 and bool(inst.security_pairs) and bool(inst.security_groups),
            "L5": inst.n == 16, "K7": inst.max_breaks_per_team is not None, "K10": bool(inst.top_matches),
            "K13": bool(inst.home_forbidden), "K14": bool(inst.home_required), "K15": bool(inst.forbidden_match),
            "K16": bool(inst.separated_matches), "K17": bool(inst.security_groups), "K18": "max_streak" in d,
        }
        for c in self.inst.scored:
            if not needs.get(c, True):
                self.warn(f"'scored' contains {c}, but the test data do not exercise it")


def parse_instance(raw: Any) -> Instance:
    """Nigdy nie rzuca wyjatku dla danych JSON; problemy zapisuje w Instance.problems."""
    return _Parser(raw).parse()
