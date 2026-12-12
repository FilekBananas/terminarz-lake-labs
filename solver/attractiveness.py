"""Atrakcyjność meczów (dodatek dla operatora, poza oceną automatyczną).

Z rozmowy z PZPN: mecze mają różny potencjał komercyjny (Legia–Lech > Wieczysta–Radomiak),
derby regionalne „grzeją” mimo mniejszych marek, a dwóch hitów nie wstawia się w ten sam termin.
Każda drużyna ma „star power” (siła marki; dane mogą go nadpisać polem `star_power`),
wartość meczu = suma star power + premia za derby. Hity to mecze o najwyższej wartości.

Rozłożenie hitów po kolejkach zapisujemy w danych jako jedną pozycję `spread_hits`
({"id", "matches": [[A, B], ...]}); przed liczeniem rozpisujemy ją na warunki z katalogu
(K16, mecze rozdzielone o min. 1 kolejkę = różne kolejki), więc solver je gwarantuje.
"""
from __future__ import annotations

import itertools

from .referees import _norm, CLUBS, city_of, km

# Przykładowe wartości (popularność marek, frekwencja) – do podmiany przez operatora.
STAR_POWER: dict[str, int] = {
    "legia": 90, "lech": 85, "wisla": 75, "widzew": 75, "gornik": 70, "slask": 70, "jagiellonia": 70,
    "rakow": 70, "lechia": 65, "pogon": 65, "ruch": 65, "cracovia": 60, "zaglebie": 55, "piast": 55,
    "korona": 55, "motor": 55, "arka": 55, "wieczysta": 50, "radomiak": 50, "polonia": 50, "lks": 45,
    "stal": 45, "miedz": 45, "gks": 50, "puszcza": 40, "termalica": 40, "warta": 40, "odra": 40,
    "resovia": 40, "stomil": 40, "chrobry": 35, "znicz": 35,
}
DEFAULT_STAR = 40
DERBY_KM = 75          # drużyny bliżej niż tyle km to derby regionalne
DERBY_BONUS = 40


def star_of(data: dict, team: str) -> int:
    given = (data.get("star_power") or {}).get(team)
    if isinstance(given, (int, float)) and not isinstance(given, bool):
        return int(given)
    for w in _norm(team).split():
        if w in STAR_POWER:
            return STAR_POWER[w]
    return DEFAULT_STAR


def _city(data: dict, team: str) -> str | None:
    c = (data.get("team_cities") or {}).get(team)
    return city_of(c) if c else city_of(team)


def is_derby(data: dict, a: str, b: str) -> bool:
    ca, cb = _city(data, a), _city(data, b)
    return bool(ca and cb and km(ca, cb) <= DERBY_KM)


def match_value(data: dict, a: str, b: str) -> int:
    return star_of(data, a) + star_of(data, b) + (DERBY_BONUS if is_derby(data, a, b) else 0)


def top_matches(data: dict, count: int | None = None) -> list[dict]:
    """Najatrakcyjniejsze pary; domyślnie tyle, ile kolejek w rundzie (jeden hit na kolejkę)."""
    teams = list(data.get("teams", []))
    n = len(teams)
    if count is None:
        count = n if n % 2 else n - 1
    pairs = [{"teams": [a, b], "value": match_value(data, a, b), "derby": is_derby(data, a, b)}
             for a, b in itertools.combinations(teams, 2)]
    pairs.sort(key=lambda p: (-p["value"], p["teams"]))
    return pairs[:max(0, count)]


def spread_conditions(item: dict) -> list[dict]:
    """Rozpisanie `spread_hits` na warunki K16 (każda para hitów w innych kolejkach)."""
    ms = [list(m) for m in item.get("matches", []) if isinstance(m, (list, tuple)) and len(m) == 2]
    base = str(item.get("id") or "HITY")
    return [{"id": f"{base}~{i + 1}~{j + 1}", "matches": [ms[i], ms[j]], "min_gap": 1}
            for i, j in itertools.combinations(range(len(ms)), 2)]


def expand(raw: dict) -> dict:
    """Dane z rozszerzeniami aplikacji → dane w formacie karty (kopia; oryginał bez zmian)."""
    items = raw.get("spread_hits")
    if not items:
        return raw
    if isinstance(items, dict):
        items = [items]
    out = dict(raw)
    out["separated_matches"] = list(raw.get("separated_matches") or [])
    for it in items:
        if isinstance(it, dict):
            out["separated_matches"] += spread_conditions(it)
    return out


def base_id(cid: str) -> str:
    """Id warunku pokazywane operatorowi (`HITY~3~7` → `HITY`)."""
    return cid.split("~", 1)[0]


def analyze(data: dict, matches: list[dict]) -> dict:
    """Ocena terminarza: hit w każdej kolejce? Czy hity się nie zderzają?"""
    rounds: dict[int, list[dict]] = {}
    for m in matches:
        rounds.setdefault(int(m["round"]), []).append(m)
    tops = top_matches(data)
    hit_keys = {frozenset(p["teams"]) for p in tops}
    per_round = []
    for r in sorted(rounds):
        ms = []
        for m in rounds[r]:
            v = match_value(data, m["home"], m["away"])
            ms.append({"home": m["home"], "away": m["away"], "value": v,
                       "derby": is_derby(data, m["home"], m["away"]),
                       "hit": frozenset((m["home"], m["away"])) in hit_keys})
        ms.sort(key=lambda x: -x["value"])
        per_round.append({"round": r, "best": ms[0] if ms else None, "hits": sum(x["hit"] for x in ms),
                          "value": sum(x["value"] for x in ms), "matches": ms})
    no_hit = [p["round"] for p in per_round if p["hits"] == 0]
    clash = [p["round"] for p in per_round if p["hits"] >= 2]
    n_hits = sum(p["hits"] for p in per_round)
    parts = [f"Hity sezonu (najwyższy star power i derby): {n_hits} meczów w {len(per_round)} kolejkach."]
    if clash:
        parts.append(f"Dwa lub więcej hitów naraz w kolejkach: {', '.join(map(str, clash))} – konkurują o widza.")
    else:
        parts.append("Żadne dwa hity nie trafiły do tej samej kolejki.")
    if no_hit:
        parts.append(f"Kolejki bez hitu: {', '.join(map(str, no_hit))}.")
    else:
        parts.append("Każda kolejka ma swój hit.")
    return {"summary": " ".join(parts), "rounds": per_round, "top": tops, "clash_rounds": clash,
            "no_hit_rounds": no_hit,
            "star_power": {t: star_of(data, t) for t in data.get("teams", [])},
            "example_values": not data.get("star_power")}
