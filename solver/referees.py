"""Obsada sędziów do gotowego terminarza (dodatek dla operatora, poza oceną automatyczną).

Ustalenia z zespołem technicznym PZPN (kolejność ważności):
  1. warunek twardy – sędzia nie prowadzi meczu drużyny ze swojego miasta,
  2. jak najkrótszy dojazd sędziów (miasto sędziego → stadion gospodarza),
  3. warunek miękki – sprawiedliwy rozkład meczów między sędziów.
Jeden sędzia (główny) na mecz; sędzia prowadzi najwyżej jeden mecz w kolejce.

Odległości liczymy w linii prostej (wzór haversine) między miastami z wbudowanej tabeli,
więc moduł działa bez internetu. Miasta drużyn można podać w danych (`team_cities`),
a kadrę sędziów w polu `referees` – inaczej używamy przykładowej kadry.
"""

from __future__ import annotations

import math
import time
import unicodedata

from ortools.sat.python import cp_model

# Współrzędne (szerokość, długość) – centra miast, wystarczające do porównywania dojazdów.
CITIES: dict[str, tuple[float, float]] = {
    "Warszawa": (52.2297, 21.0122),
    "Kraków": (50.0647, 19.9450),
    "Łódź": (51.7592, 19.4560),
    "Wrocław": (51.1079, 17.0385),
    "Poznań": (52.4064, 16.9252),
    "Gdańsk": (54.3520, 18.6466),
    "Gdynia": (54.5189, 18.5305),
    "Szczecin": (53.4285, 14.5528),
    "Bydgoszcz": (53.1235, 18.0084),
    "Toruń": (53.0138, 18.5984),
    "Lublin": (51.2465, 22.5684),
    "Białystok": (53.1325, 23.1688),
    "Katowice": (50.2649, 19.0238),
    "Chorzów": (50.2975, 18.9545),
    "Zabrze": (50.3249, 18.7857),
    "Gliwice": (50.2945, 18.6714),
    "Częstochowa": (50.8118, 19.1203),
    "Kielce": (50.8661, 20.6286),
    "Rzeszów": (50.0412, 21.9991),
    "Olsztyn": (53.7784, 20.4801),
    "Opole": (50.6751, 17.9213),
    "Zielona Góra": (51.9356, 15.5062),
    "Radom": (51.4027, 21.1471),
    "Legnica": (51.2070, 16.1619),
    "Lubin": (51.4000, 16.2015),
    "Głogów": (51.6631, 16.0845),
    "Mielec": (50.2873, 21.4239),
    "Niepołomice": (50.0397, 20.2185),
    "Nieciecza": (50.0319, 20.8789),
    "Pruszków": (52.1708, 20.8124),
    "Płock": (52.5468, 19.7064),
    "Bielsko-Biała": (49.8224, 19.0584),
    "Tarnów": (50.0121, 20.9858),
    "Koszalin": (54.1944, 16.1722),
    "Siedlce": (52.1676, 22.2902),
    "Suwałki": (54.1118, 22.9309),
    "Zgorzelec": (51.1500, 15.0083),
    "Police": (53.5521, 14.5715),
    "Nowy Sącz": (49.6218, 20.6972),
    "Elbląg": (54.1561, 19.4045),
    "Gorzów Wielkopolski": (52.7368, 15.2288),
    "Grodzisk Wielkopolski": (52.2276, 16.3654),
    "Sosnowiec": (50.2863, 19.1041),
    "Tychy": (50.1218, 18.9866),
    "Rybnik": (50.0971, 18.5418),
    "Łęczna": (51.3009, 22.8810),
    "Puławy": (51.4166, 21.9694),
    "Stalowa Wola": (50.5826, 22.0532),
    "Jastrzębie-Zdrój": (49.9550, 18.5916),
    "Kalisz": (51.7611, 18.0910),
    "Ostrołęka": (53.0841, 21.5753),
}

# Kluby → miasto (klucze bez polskich znaków, małymi literami).
CLUBS: dict[str, str] = {
    "arka": "Gdynia",
    "chrobry": "Głogów",
    "cracovia": "Kraków",
    "gornik": "Zabrze",
    "jagiellonia": "Białystok",
    "korona": "Kielce",
    "lks": "Łódź",
    "lech": "Poznań",
    "lechia": "Gdańsk",
    "legia": "Warszawa",
    "miedz": "Legnica",
    "motor": "Lublin",
    "odra": "Opole",
    "piast": "Gliwice",
    "pogon": "Szczecin",
    "polonia": "Warszawa",
    "puszcza": "Niepołomice",
    "radomiak": "Radom",
    "rakow": "Częstochowa",
    "resovia": "Rzeszów",
    "ruch": "Chorzów",
    "slask": "Wrocław",
    "stal": "Mielec",
    "stomil": "Olsztyn",
    "termalica": "Nieciecza",
    "warta": "Poznań",
    "widzew": "Łódź",
    "wisla": "Kraków",
    "zaglebie": "Lubin",
    "znicz": "Pruszków",
    "wieczysta": "Kraków",
    "gks": "Katowice",
    "zawisza": "Bydgoszcz",
    "chemik": "Police",
    "wigry": "Suwałki",
    "olimpia": "Elbląg",
    "sandecja": "Nowy Sącz",
    "podbeskidzie": "Bielsko-Biała",
}

# Przykładowa kadra: miasta sędziów rozłożone po kraju (najwięcej w dużych ośrodkach).
DEFAULT_REFEREE_CITIES = [
    "Warszawa",
    "Kraków",
    "Łódź",
    "Wrocław",
    "Poznań",
    "Gdańsk",
    "Katowice",
    "Lublin",
    "Szczecin",
    "Bydgoszcz",
    "Rzeszów",
    "Białystok",
    "Kielce",
    "Olsztyn",
    "Opole",
    "Częstochowa",
    "Warszawa",
    "Toruń",
    "Zielona Góra",
    "Radom",
    "Kraków",
    "Bielsko-Biała",
    "Płock",
    "Koszalin",
    "Siedlce",
    "Tarnów",
    "Gliwice",
    "Elbląg",
    "Gorzów Wielkopolski",
    "Nowy Sącz",
    "Łódź",
    "Suwałki",
    "Zgorzelec",
    "Wrocław",
    "Poznań",
    "Gdańsk",
    "Lublin",
    "Katowice",
    "Kalisz",
    "Ostrołęka",
]


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    return " ".join("".join(c if c.isalnum() else " " for c in s).split())


_CITY_BY_NORM = {_norm(c): c for c in CITIES}


def city_of(name: str) -> str | None:
    """Miasto po nazwie miasta albo drużyny („Legia”, „Pogoń Szczecin”, „Kraków”)."""
    n = _norm(name)
    if n in _CITY_BY_NORM:
        return _CITY_BY_NORM[n]
    words = n.split()
    for k in range(len(words), 0, -1):  # najpierw dłuższe nazwy miast („zielona gora”)
        for i in range(len(words) - k + 1):
            c = _CITY_BY_NORM.get(" ".join(words[i : i + k]))
            if c:
                return c
    for w in words:
        if w in CLUBS:
            return CLUBS[w]
    return None


def km(a: str, b: str) -> int:
    (la1, lo1), (la2, lo2) = CITIES[a], CITIES[b]
    p1, p2 = math.radians(la1), math.radians(la2)
    dp, dl = p2 - p1, math.radians(lo2 - lo1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * 6371 * math.asin(math.sqrt(h)))


def team_cities(data: dict) -> tuple[dict[str, str], list[str]]:
    """Miasto każdej drużyny: z pola `team_cities` w danych, inaczej z nazwy klubu."""
    given = data.get("team_cities") or {}
    out, missing = {}, []
    for t in data.get("teams", []):
        c = given.get(t)
        c = city_of(c) if c else city_of(t)
        if c:
            out[t] = c
        else:
            missing.append(t)
    return out, missing


def default_referees(per_round: int) -> list[dict]:
    """Przykładowa kadra: dwa razy więcej sędziów niż meczów w kolejce (ustalenie z PZPN)."""
    k = max(per_round + 2, 2 * per_round)
    return [{"id": f"S{i + 1:02d}", "city": DEFAULT_REFEREE_CITIES[i % len(DEFAULT_REFEREE_CITIES)]} for i in range(k)]


def _referees(data: dict, per_round: int) -> tuple[list[dict], bool, list[str]]:
    raw = data.get("referees")
    if not raw:
        return default_referees(per_round), True, []
    refs, bad = [], []
    for i, r in enumerate(raw):
        rid = str(r.get("id") or r.get("name") or f"S{i + 1:02d}")
        c = city_of(r.get("city", ""))
        if c:
            refs.append({"id": rid, "name": r.get("name") or rid, "city": c})
        else:
            bad.append(rid)
    return refs, False, bad


def _rotation(matches, refs, ok) -> dict[int, int]:
    """Przydział „po kolei” (bez patrzenia na odległość) – punkt odniesienia dla oszczędności."""
    out, K = {}, len(refs)
    by_round: dict[int, list[int]] = {}
    for m, (r, _h, _a) in enumerate(matches):
        by_round.setdefault(r, []).append(m)
    start = 0
    for r in sorted(by_round):
        used = set()
        for m in by_round[r]:
            for step in range(K):
                k = (start + step) % K
                if k not in used and (m, k) in ok:
                    out[m] = k
                    used.add(k)
                    start = k + 1
                    break
    return out


def assign_referees(data: dict, matches: list[dict], time_limit: float = 5.0, workers: int = 4) -> dict:
    """matches: [{"round", "home", "away"}, ...] z wyniku solvera."""
    t0 = time.monotonic()
    tc, missing = team_cities(data)
    if missing:
        return {
            "status": "MISSING_CITIES",
            "missing": missing,
            "summary": "Nie znam miasta drużyn: " + ", ".join(missing) + ". Podaj je w polu team_cities.",
        }
    games = sorted(((int(m["round"]), m["home"], m["away"]) for m in matches))
    if not games:
        return {"status": "NO_SCHEDULE", "summary": "Najpierw ułóż terminarz."}
    per_round = max(sum(1 for g in games if g[0] == r) for r in {g[0] for g in games})
    refs, example, bad = _referees(data, per_round)
    if len(refs) < per_round:
        return {
            "status": "TOO_FEW_REFEREES",
            "summary": f"Za mało sędziów: {len(refs)} na {per_round} meczów w kolejce.",
        }

    K, T = len(refs), len(games)
    dist = {(m, k): km(refs[k]["city"], tc[h]) for m, (_r, h, _a) in enumerate(games) for k in range(K)}
    ok = {(m, k) for m, (_r, h, a) in enumerate(games) for k in range(K) if refs[k]["city"] not in (tc[h], tc[a])}

    md = cp_model.CpModel()
    x = {mk: md.NewBoolVar("") for mk in ok}
    for m in range(T):
        md.AddExactlyOne([x[m, k] for k in range(K) if (m, k) in ok])
    rounds: dict[int, list[int]] = {}
    for m, (r, _h, _a) in enumerate(games):
        rounds.setdefault(r, []).append(m)
    for ms in rounds.values():
        for k in range(K):
            v = [x[m, k] for m in ms if (m, k) in ok]
            if len(v) > 1:
                md.AddAtMostOne(v)
    load = [sum(x[m, k] for m in range(T) if (m, k) in ok) for k in range(K)]
    hi = -(-T // K) + 1  # sprawiedliwość: obciążenie w pasie średnia ± 1
    lo = max(0, T // K - 1)
    lo_v, hi_v = md.NewIntVar(0, T, "lo"), md.NewIntVar(0, T, "hi")
    for k in range(K):
        md.Add(load[k] <= hi)
        md.Add(load[k] >= lo)
        md.Add(lo_v <= load[k])
        md.Add(hi_v >= load[k])
    total = sum(dist[mk] * x[mk] for mk in ok)
    md.Minimize(total + 60 * (hi_v - lo_v))

    rot = _rotation(games, refs, ok)
    if len(rot) == T:
        for mk, v in x.items():
            md.AddHint(v, int(rot.get(mk[0]) == mk[1]))
    sv = cp_model.CpSolver()
    sv.parameters.max_time_in_seconds = max(0.5, time_limit)
    sv.parameters.num_workers = max(1, workers)
    st = sv.Solve(md)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {
            "status": "INFEASIBLE",
            "summary": "Nie da się obsadzić meczów przy tej kadrze (za mało sędziów spoza miast drużyn).",
        }

    pick = {m: k for (m, k), v in x.items() if sv.Value(v)}
    per_match, loads, kms = [], [0] * K, [0] * K
    for m, (r, h, a) in enumerate(games):
        k = pick[m]
        loads[k] += 1
        kms[k] += dist[m, k]
        per_match.append(
            {
                "round": r,
                "home": h,
                "away": a,
                "referee": refs[k]["id"],
                "referee_city": refs[k]["city"],
                "venue": tc[h],
                "km": dist[m, k],
            }
        )
    total_km = sum(p["km"] for p in per_match)
    base_km = sum(dist[m, k] for m, k in rot.items()) if len(rot) == T else None
    used = [k for k in range(K) if loads[k]]
    lo_l, hi_l = min(loads), max(loads)
    saving = round(100 * (1 - total_km / base_km)) if base_km else None

    def n(v):
        return f"{v:,}".replace(",", "\u00a0")

    summary = (
        f"Obsadziłem wszystkie mecze sezonu ({n(T)}) sędziami z kadry {K} osób"
        f"{' (przykładowej)' if example else ''}. Żaden sędzia nie prowadzi meczu drużyny ze swojego miasta "
        f"i nikt nie ma dwóch meczów w jednej kolejce. Łączny dojazd: {n(total_km)} km w linii prostej, "
        f"średnio {round(total_km / T)} km na mecz"
    )
    if saving is not None:
        summary += f" – o {saving}% mniej niż przy obsadzie po kolei ({n(base_km)} km)"
    summary += f". Każdy sędzia ma od {lo_l} do {hi_l} meczów."

    return {
        "status": "OPTIMAL" if st == cp_model.OPTIMAL else "FEASIBLE",
        "summary": summary,
        "example_referees": example,
        "ignored_referees": bad,
        "total_km": total_km,
        "baseline_km": base_km,
        "saving_pct": saving,
        "avg_km": round(total_km / T, 1),
        "load_min": lo_l,
        "load_max": hi_l,
        "referees": [
            {
                "id": refs[k]["id"],
                "city": refs[k]["city"],
                "matches": loads[k],
                "km": kms[k],
                "avg_km": round(kms[k] / loads[k]) if loads[k] else 0,
            }
            for k in range(K)
        ],
        "matches": per_match,
        "team_cities": tc,
        "coords": {c: CITIES[c] for c in sorted(set(tc.values()) | {r["city"] for r in refs})},
        "rules": [
            "Sędzia nie prowadzi meczu drużyny ze swojego miasta (twardo).",
            "Najwyżej jeden mecz na sędziego w kolejce (twardo).",
            f"Od {lo} do {hi} meczów na sędziego w sezonie (sprawiedliwość).",
            "Cel: najkrótszy łączny dojazd sędziów, przy remisie równiejsze obciążenie.",
        ],
        "used_referees": len(used),
        "seconds": round(time.monotonic() - t0, 2),
    }
