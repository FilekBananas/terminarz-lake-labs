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

from .referees import _norm, city_of, km

# Wartości startowe star power (0–100): szacunek siły marki z wielkości bazy kibiców i frekwencji,
# nowych stadionów, ostatnich sukcesów (mistrzostwa, puchary) i medialności. To nie są dane PZPN –
# operator nadpisuje je polem `star_power` (np. z oglądalności i sprzedaży biletów).
STAR_POWER: dict[str, int] = {
    "legia": 95,
    "lech": 90,
    "widzew": 80,
    "wisla": 78,
    "gornik": 75,
    "jagiellonia": 72,
    "pogon": 70,
    "rakow": 70,
    "slask": 68,
    "lechia": 65,
    "ruch": 65,
    "cracovia": 60,
    "motor": 60,
    "gks": 58,
    "korona": 55,
    "arka": 55,
    "wieczysta": 55,
    "lks": 52,
    "zaglebie": 50,
    "piast": 50,
    "polonia": 50,
    "radomiak": 48,
    "miedz": 45,
    "stal": 42,
    "odra": 40,
    "stomil": 40,
    "warta": 38,
    "termalica": 38,
    "puszcza": 35,
    "resovia": 35,
    "chrobry": 32,
    "znicz": 30,
}
# Przybliżona pojemność stadionów (tys. miejsc); dane mogą podać własne w polu `stadium_capacity`.
STADIUMS: dict[str, int] = {
    "slask": 45,
    "lech": 42,
    "lechia": 41,
    "wisla": 33,
    "legia": 31,
    "gornik": 31,
    "jagiellonia": 22,
    "pogon": 21,
    "widzew": 18,
    "lks": 18,
    "stomil": 17,
    "zaglebie": 16,
    "korona": 15,
    "cracovia": 15,
    "motor": 15,
    "gks": 15,
    "arka": 15,
    "odra": 12,
    "piast": 10,
    "ruch": 9,
    "radomiak": 8,
    "polonia": 7,
    "stal": 7,
    "miedz": 6,
    "rakow": 6,
    "warta": 5,
    "termalica": 5,
    "resovia": 3,
    "chrobry": 3,
    "puszcza": 2,
    "znicz": 2,
    "wieczysta": 1,
}
DEFAULT_STAR = 40
DERBY_KM = 55  # drużyny bliżej niż tyle km to derby (to samo miasto, aglomeracja, sąsiedzi)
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


# Rywalizacje spoza sąsiedztwa (przykładowe; dane mogą podać własne w polu `rivalries`).
RIVALRIES = [
    ("Legia", "Lech"),
    ("Legia", "Wisla"),
    ("Miedz", "Chrobry"),
    ("Slask", "Zaglebie"),
    ("Slask", "Miedz"),
    ("Pogon", "Chemik"),
]
RIVALRY_BONUS = 30
FORM_MAX = 20  # obie drużyny z 5 zwycięstwami z rzędu
TOP_BONUS, BOTTOM_BONUS = 30, 15


def _form_points(res: str) -> int:
    """Ostatnie wyniki („WWDLW” albo po polsku „ZZRPZ”): zwycięstwo 3, remis 1, porażka 0."""
    pts = {"W": 3, "Z": 3, "D": 1, "R": 1}
    return sum(pts.get(c, 0) for c in str(res).upper()[-5:])


def _is_rivalry(data: dict, a: str, b: str) -> bool:
    pairs = data.get("rivalries")
    pairs = RIVALRIES if pairs is None else pairs
    na, nb = _norm(a), _norm(b)
    for p in pairs:
        if isinstance(p, (list, tuple)) and len(p) == 2:
            x, y = _norm(p[0]), _norm(p[1])
            if {x, y} == {na, nb} or ({x, y} <= set(na.split()) | set(nb.split()) and x in na + " " + nb):
                return True
    return False


def factors(data: dict, a: str, b: str) -> list[dict]:
    """Przewidywana atrakcyjność meczu rozbita na czynniki (z rozmowy z PZPN):
    marka (star power), derby, rywalizacja, forma (seria wyników) i stawka w tabeli."""
    out = [{"name": "marka", "points": star_of(data, a) + star_of(data, b)}]
    derby = is_derby(data, a, b)
    if derby:
        out.append({"name": "derby", "points": DERBY_BONUS})
    elif _is_rivalry(data, a, b):
        out.append({"name": "rywalizacja", "points": RIVALRY_BONUS})
    form = data.get("form") or {}
    if a in form or b in form:
        pts = _form_points(form.get(a, "")) + _form_points(form.get(b, ""))
        if pts:
            out.append({"name": "forma", "points": round(FORM_MAX * pts / 30)})
    table = [t for t in (data.get("table") or []) if isinstance(t, str)]
    if a in table and b in table:
        ia, ib = table.index(a), table.index(b)
        if ia < 4 and ib < 4:
            out.append({"name": "mecz na szczycie", "points": TOP_BONUS})
        elif ia >= len(table) - 3 and ib >= len(table) - 3:
            out.append({"name": "mecz o utrzymanie", "points": BOTTOM_BONUS})
    return out


def match_value(data: dict, a: str, b: str) -> int:
    return sum(f["points"] for f in factors(data, a, b))


def top_matches(data: dict, count: int | None = None) -> list[dict]:
    """Najatrakcyjniejsze pary; domyślnie tyle, ile kolejek w rundzie (jeden hit na kolejkę)."""
    teams = list(data.get("teams", []))
    n = len(teams)
    if count is None:
        count = n if n % 2 else n - 1
    pairs = []
    for a, b in itertools.combinations(teams, 2):
        fs = factors(data, a, b)
        pairs.append(
            {"teams": [a, b], "value": sum(f["points"] for f in fs), "derby": is_derby(data, a, b), "factors": fs}
        )
    pairs.sort(key=lambda p: (-p["value"], p["teams"]))
    return pairs[: max(0, count)]


def spread_conditions(item: dict) -> list[dict]:
    """Rozpisanie `spread_hits` na warunki K16 (każda para hitów w innych kolejkach)."""
    ms = [list(m) for m in item.get("matches", []) if isinstance(m, (list, tuple)) and len(m) == 2]
    base = str(item.get("id") or "HITY")
    return [
        {"id": f"{base}~{i + 1}~{j + 1}", "matches": [ms[i], ms[j]], "min_gap": 1}
        for i, j in itertools.combinations(range(len(ms)), 2)
    ]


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
            fs = factors(data, m["home"], m["away"])
            v = sum(f["points"] for f in fs)
            ms.append(
                {
                    "home": m["home"],
                    "away": m["away"],
                    "value": v,
                    "factors": fs,
                    "derby": is_derby(data, m["home"], m["away"]),
                    "hit": frozenset((m["home"], m["away"])) in hit_keys,
                }
            )
        ms.sort(key=lambda x: -x["value"])
        per_round.append(
            {
                "round": r,
                "best": ms[0] if ms else None,
                "hits": sum(x["hit"] for x in ms),
                "value": sum(x["value"] for x in ms),
                "matches": ms,
            }
        )
    no_hit = [p["round"] for p in per_round if p["hits"] == 0]
    clash = [p["round"] for p in per_round if p["hits"] >= 2]
    n_hits = sum(p["hits"] for p in per_round)
    parts = [
        f"Przewidywane hity sezonu (marka, derby, rywalizacje, forma, tabela): {n_hits} meczów w {len(per_round)} kolejkach."
    ]
    if clash:
        parts.append(f"Dwa lub więcej hitów naraz w kolejkach: {', '.join(map(str, clash))} – konkurują o widza.")
    else:
        parts.append("Żadne dwa hity nie trafiły do tej samej kolejki.")
    if no_hit:
        parts.append(f"Kolejki bez hitu: {', '.join(map(str, no_hit))}.")
    else:
        parts.append("Każda kolejka ma swój hit.")
    return {
        "summary": " ".join(parts),
        "rounds": per_round,
        "top": tops,
        "clash_rounds": clash,
        "no_hit_rounds": no_hit,
        "star_power": {t: star_of(data, t) for t in data.get("teams", [])},
        "example_values": not data.get("star_power"),
    }


def capacity_of(data: dict, team: str) -> int:
    given = (data.get("stadium_capacity") or {}).get(team)
    if isinstance(given, (int, float)) and not isinstance(given, bool):
        return int(given)
    return next((STADIUMS[w] for w in _norm(team).split() if w in STADIUMS), 0)


def prefer_big_stadiums(inst, data: dict, matches: list[dict], hits: list[list[str]]) -> tuple[list[dict], list[dict]]:
    """Hity na większych stadionach, w miarę możliwości: gospodarz hitu z mniejszym stadionem zamienia się
    z gościem tylko wtedy, gdy terminarz nadal spełnia wszystkie twarde warunki (niezależny sprawdzacz)."""
    from .check import hard_violations

    keys = {frozenset(p) for p in hits if len(p) == 2}
    games = [(int(m["round"]), m["home"], m["away"]) for m in matches]
    moved = []
    for k, (r, h, a) in enumerate(games):
        if frozenset((h, a)) in keys and capacity_of(data, a) > capacity_of(data, h):
            trial = games[:k] + [(r, a, h)] + games[k + 1 :]
            if not hard_violations(inst, trial):
                games = trial
                moved.append({"round": r, "home": a, "away": h})
    return [{"round": r, "home": h, "away": a} for r, h, a in games], moved
