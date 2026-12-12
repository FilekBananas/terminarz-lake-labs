"""Asystent operatora: rozmowa po polsku, model językowy wywołuje funkcje aplikacji (narzędzia).

Model działa w chmurze przez OpenAI Responses API z narzędziami (function calling):
  OPENAI_API_KEY albo plik .openai_key w katalogu repozytorium,
  OPENAI_MODEL (domyślnie gpt-6.1-terra; na pokaz np. gpt-6.3-astra), OPENAI_BASE_URL.

Stan rozmowy (dane ligi i ostatni wynik) trzyma przeglądarka i przesyła go przy każdym pytaniu;
serwer zwraca odpowiedź, zmienione dane, nowy wynik i listę wykonanych akcji.
"""
from __future__ import annotations

import json
import os
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODEL = os.environ.get("OPENAI_MODEL", "gpt-6.1-terra")
ALLOWED_MODELS = {"gpt-6.1-terra", "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6-astra", "gpt-6.2-sol", "gpt-5.5"}
BASE_URL = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
MAX_TOOL_ROUNDS = 8

SYSTEM = """Jesteś asystentem operatora terminarza ligi piłkarskiej w PZPN. Odpowiadasz po polsku, krótko i konkretnie.
Masz narzędzia, które zmieniają dane ligi i przeliczają terminarz solverem. Zasady:
- Nigdy nie zmyślaj terminarza ani wyników: zawsze używaj narzędzi i opieraj się na ich odpowiedziach.
- Gdy operator prosi o zmianę (dodaj/usuń wybór telewizji, parę bezpieczeństwa, zakaz, nakaz), wykonaj ją narzędziem,
  a potem przelicz terminarz narzędziem `przelicz` i podaj wynik: czy się udało, ile przerw, ile meczów się zmieniło.
- Gdy terminarza nie da się ułożyć, wyjaśnij prostym językiem, które warunki się wykluczają, i zaproponuj naprawę
  (narzędzie `propozycja_naprawy`); naprawę stosuj dopiero po zgodzie operatora.
- Na pytania „gdzie / w której kolejce telewizja może dać mecz X–Y” używaj narzędzia `mozliwe_kolejki`.
- Działaj zdecydowanie: jeśli z kontekstu wynika, o co chodzi, wykonaj to i przelicz, zamiast dopytywać.
  „W tej kolejce / tam gdzie teraz” oznacza kolejkę, w której ten mecz jest w obecnym terminarzu
  (sprawdź narzędziem `gdzie_mecz`). Pytaj tylko, gdy naprawdę nie da się wybrać rozsądnej interpretacji.
- Zakaz meczu w kolejkach (np. „Wisła i Lech nie mogą grać w 1. kolejce”, „przenieś ich mecz gdzie indziej”)
  robisz narzędziem `dodaj_zakaz_meczu`; ustalenie meczu w konkretnej kolejce – `dodaj_wybor_tv`.
- Nazwy drużyn podawaj tak jak w danych ligi. Kolejki numeruj od 1.
- Pojęcia: przerwa = dwa kolejne mecze drużyny u siebie albo dwa na wyjeździe; para bezpieczeństwa = dwie drużyny,
  które nie mogą grać u siebie w tej samej kolejce; runda = jesień albo wiosna (rewanże)."""


# ====================================================================== definicje narzędzi
def _fn(name, desc, props=None, required=()):
    return {"type": "function", "function": {"name": name, "description": desc, "parameters": {
        "type": "object", "properties": props or {}, "required": list(required)}}}


TEAM = {"type": "string", "description": "nazwa drużyny"}
ROUND = {"type": "integer", "description": "numer kolejki (od 1)"}
ROUNDS = {"type": "array", "items": {"type": "integer"}, "description": "numery kolejek"}

TOOLS = [
    _fn("pokaz_dane", "Podsumowanie ligi: drużyny, liczba kolejek, wybory telewizji, pary bezpieczeństwa, inne warunki "
        "i ostatni wynik solvera."),
    _fn("dodaj_wybor_tv", "Dodaje wybór telewizji: mecz dwóch drużyn w danej kolejce, opcjonalnie u wskazanego gospodarza.",
        {"kolejka": ROUND, "druzyna_a": TEAM, "druzyna_b": TEAM,
         "gospodarz": {"type": "string", "description": "gospodarz (jedna z dwóch drużyn) albo pomiń"}},
        ["kolejka", "druzyna_a", "druzyna_b"]),
    _fn("usun_warunek", "Usuwa warunek po identyfikatorze (np. TV3, B1, Z2).",
        {"id": {"type": "string"}}, ["id"]),
    _fn("dodaj_pare_bezpieczenstwa", "Dodaje parę bezpieczeństwa: dwie drużyny nie grają u siebie w tej samej kolejce.",
        {"druzyna_a": TEAM, "druzyna_b": TEAM}, ["druzyna_a", "druzyna_b"]),
    _fn("dodaj_zakaz_gry_u_siebie", "Zakaz gry u siebie drużyny we wskazanych kolejkach (remont, zamknięty stadion).",
        {"druzyna": TEAM, "kolejki": ROUNDS}, ["druzyna", "kolejki"]),
    _fn("dodaj_nakaz_gry_u_siebie", "Nakaz gry u siebie drużyny we wskazanych kolejkach (mecz otwarcia, puchary).",
        {"druzyna": TEAM, "kolejki": ROUNDS}, ["druzyna", "kolejki"]),
    _fn("dodaj_zakaz_meczu", "Mecz dwóch drużyn NIE może się odbyć we wskazanych kolejkach (np. przeniesienie meczu gdzie indziej).",
        {"druzyna_a": TEAM, "druzyna_b": TEAM, "kolejki": ROUNDS}, ["druzyna_a", "druzyna_b", "kolejki"]),
    _fn("dodaj_mecze_rozdzielone", "Dwa mecze muszą być oddalone o co najmniej `min_odstep` kolejek.",
        {"mecz1_a": TEAM, "mecz1_b": TEAM, "mecz2_a": TEAM, "mecz2_b": TEAM,
         "min_odstep": {"type": "integer", "description": "minimalna różnica numerów kolejek (≥1)"}},
        ["mecz1_a", "mecz1_b", "mecz2_a", "mecz2_b", "min_odstep"]),
    _fn("dodaj_grupe_bezpieczenstwa", "Grupa drużyn z jednego miasta/regionu: w kolejce najwyżej `max_gospodarzy` z nich gra u siebie.",
        {"druzyny": {"type": "array", "items": TEAM}, "max_gospodarzy": {"type": "integer"}},
        ["druzyny", "max_gospodarzy"]),
    _fn("ustaw_max_serie", "Najdłuższa dozwolona seria meczów z rzędu u siebie albo na wyjeździe (domyślnie 3).",
        {"max_seria": {"type": "integer"}}, ["max_seria"]),
    _fn("ustaw_rundy", "Liczba rund: 1 (każdy z każdym raz) albo 2 (mecz i rewanż, wiosna lustrem jesieni).",
        {"rundy": {"type": "integer", "enum": [1, 2]}}, ["rundy"]),
    _fn("dodaj_druzyne", "Dodaje drużynę do ligi.", {"nazwa": {"type": "string"}}, ["nazwa"]),
    _fn("usun_druzyne", "Usuwa drużynę z ligi razem z jej warunkami.", {"druzyna": TEAM}, ["druzyna"]),
    _fn("zmien_nazwe_druzyny", "Zmienia nazwę drużyny we wszystkich danych.",
        {"druzyna": TEAM, "nowa_nazwa": {"type": "string"}}, ["druzyna", "nowa_nazwa"]),
    _fn("gdzie_mecz", "W której kolejce i u kogo jest mecz dwóch drużyn w obecnym terminarzu.",
        {"druzyna_a": TEAM, "druzyna_b": TEAM}, ["druzyna_a", "druzyna_b"]),
    _fn("przelicz", "Przelicza terminarz solverem z obecnymi warunkami. Domyślnie zachowuje jak najwięcej meczów "
        "z poprzedniego terminarza i minimalizuje przerwy. `rozegrane_kolejki` blokuje pierwsze N kolejek "
        "(zmiana w trakcie sezonu).",
        {"minimalizuj_przerwy": {"type": "boolean"}, "zmieniaj_jak_najmniej": {"type": "boolean"},
         "rozegrane_kolejki": {"type": "integer", "description": "liczba rozegranych kolejek, które się nie zmieniają"}}),
    _fn("propozycja_naprawy", "Gdy terminarza nie da się ułożyć: najmniejsza liczba wyborów telewizji i par "
        "bezpieczeństwa do usunięcia, żeby terminarz istniał (nic nie zmienia w danych)."),
    _fn("zastosuj_naprawe", "Usuwa wskazane warunki i przelicza terminarz (po zgodzie operatora).",
        {"ids": {"type": "array", "items": {"type": "string"}}}, ["ids"]),
    _fn("mozliwe_kolejki", "Dla meczu dwóch drużyn sprawdza każdą kolejkę i gospodarza: czy po dodaniu takiego wyboru "
        "telewizji terminarz nadal istnieje.", {"druzyna_a": TEAM, "druzyna_b": TEAM}, ["druzyna_a", "druzyna_b"]),
    _fn("terminarz_druzyny", "Mecze jednej drużyny w ostatnim terminarzu: kolejka, rywal, dom/wyjazd, przerwy.",
        {"druzyna": TEAM}, ["druzyna"]),
    _fn("mecze_kolejki", "Mecze w danej kolejce ostatniego terminarza.", {"kolejka": ROUND}, ["kolejka"]),
]


# ====================================================================== stan i wykonanie narzędzi
def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.replace("ł", "l").replace("Ł", "L"))
    return "".join(c for c in s if not unicodedata.combining(c)).lower().strip()


class ChatState:
    def __init__(self, data: dict, result: dict | None, settings: dict):
        self.data = json.loads(json.dumps(data))
        self.result = result
        self.prev_ok = result if (result or {}).get("status") == "FEASIBLE" else None
        self.settings = settings
        self.actions: list[str] = []
        self.changed_data = False
        self.new_result = False
        self.ui: list[dict] = []  # polecenia dla interfejsu: co pokazać / podświetlić

    # -- pomocnicze
    def team(self, name: str) -> str:
        teams = self.data.get("teams", [])
        if name in teams:
            return name
        n = _norm(name)
        hits = [t for t in teams if _norm(t) == n] or [t for t in teams if n and (n in _norm(t) or _norm(t) in n)]
        if len(hits) == 1:
            return hits[0]
        raise ValueError(f"Nie znam drużyny „{name}”. Drużyny: {', '.join(teams)}")

    def new_id(self, prefix: str) -> str:
        used = {it.get("id") for f in ("tv_picks", "security_pairs", "home_forbidden", "home_required",
                                       "forbidden_match", "separated_matches", "security_groups", "new_tv_picks")
                for it in self.data.get(f, []) or []}
        k = 1
        while f"{prefix}{k}" in used:
            k += 1
        return f"{prefix}{k}"

    def _set(self, msg: str):
        self.changed_data = True
        self.actions.append(msg)

    # -- narzędzia
    def pokaz_dane(self):
        d = self.data
        n, legs = len(d.get("teams", [])), d.get("legs", 1)
        out = {"druzyny": d.get("teams"), "rundy": legs, "kolejki": legs * (n if n % 2 else n - 1),
               "wybory_tv": d.get("tv_picks", []), "pary_bezpieczenstwa": d.get("security_pairs", []),
               "inne": {f: d[f] for f in ("home_forbidden", "home_required", "forbidden_match", "separated_matches",
                                          "security_groups", "max_streak") if d.get(f)}}
        r = self.result or {}
        if r:
            out["ostatni_wynik"] = {"status": r.get("status"), "przerwy": (r.get("penalties") or {}).get("breaks"),
                                    "konflikt": r.get("conflict_details")}
        return out

    def dodaj_wybor_tv(self, kolejka, druzyna_a, druzyna_b, gospodarz=None):
        a, b = self.team(druzyna_a), self.team(druzyna_b)
        pick = {"id": self.new_id("TV"), "round": int(kolejka), "teams": [a, b]}
        if gospodarz:
            h = self.team(gospodarz)
            if h not in (a, b):
                raise ValueError("Gospodarz musi być jedną z dwóch drużyn meczu.")
            pick["home"] = h
        self.data.setdefault("tv_picks", []).append(pick)
        self.ui.append({"type": "highlight", "id": pick["id"]})
        self._set(f"Dodano {pick['id']}: {a} – {b} w kolejce {kolejka}" + (f" (u {pick['home']})" if gospodarz else ""))
        return {"ok": True, "id": pick["id"]}

    def usun_warunek(self, id):
        for f in ("tv_picks", "security_pairs", "home_forbidden", "home_required", "forbidden_match",
                  "separated_matches", "security_groups"):
            items = self.data.get(f, []) or []
            if any(it.get("id") == id for it in items):
                self.data[f] = [it for it in items if it.get("id") != id]
                self._set(f"Usunięto warunek {id}")
                return {"ok": True}
        raise ValueError(f"Nie ma warunku o identyfikatorze {id}.")

    def dodaj_pare_bezpieczenstwa(self, druzyna_a, druzyna_b):
        a, b = self.team(druzyna_a), self.team(druzyna_b)
        it = {"id": self.new_id("B"), "teams": [a, b]}
        self.data.setdefault("security_pairs", []).append(it)
        self.ui.append({"type": "highlight", "id": it["id"]})
        self._set(f"Dodano parę bezpieczeństwa {it['id']}: {a} ↔ {b}")
        return {"ok": True, "id": it["id"]}

    def _team_rounds(self, field, prefix, label, druzyna, kolejki):
        t = self.team(druzyna)
        it = {"id": self.new_id(prefix), "team": t, "rounds": sorted({int(r) for r in kolejki})}
        self.data.setdefault(field, []).append(it)
        self.ui.append({"type": "highlight", "id": it["id"]})
        self._set(f"Dodano {label} {it['id']}: {t}, kolejki {', '.join(map(str, it['rounds']))}")
        return {"ok": True, "id": it["id"]}

    def dodaj_zakaz_gry_u_siebie(self, druzyna, kolejki):
        return self._team_rounds("home_forbidden", "Z", "zakaz gry u siebie", druzyna, kolejki)

    def dodaj_nakaz_gry_u_siebie(self, druzyna, kolejki):
        return self._team_rounds("home_required", "N", "nakaz gry u siebie", druzyna, kolejki)

    def dodaj_zakaz_meczu(self, druzyna_a, druzyna_b, kolejki):
        a, b = self.team(druzyna_a), self.team(druzyna_b)
        it = {"id": self.new_id("M"), "teams": [a, b], "rounds": sorted({int(r) for r in kolejki})}
        self.data.setdefault("forbidden_match", []).append(it)
        self.ui.append({"type": "highlight", "id": it["id"]})
        self._set(f"Dodano zakaz meczu {it['id']}: {a} – {b} nie w kolejkach {', '.join(map(str, it['rounds']))}")
        return {"ok": True, "id": it["id"]}

    def dodaj_mecze_rozdzielone(self, mecz1_a, mecz1_b, mecz2_a, mecz2_b, min_odstep):
        m1 = [self.team(mecz1_a), self.team(mecz1_b)]
        m2 = [self.team(mecz2_a), self.team(mecz2_b)]
        it = {"id": self.new_id("R"), "matches": [m1, m2], "min_gap": max(1, int(min_odstep))}
        self.data.setdefault("separated_matches", []).append(it)
        self.ui.append({"type": "highlight", "id": it["id"]})
        self._set(f"Dodano odstęp {it['id']}: {' – '.join(m1)} i {' – '.join(m2)} co najmniej {it['min_gap']} kolejek")
        return {"ok": True, "id": it["id"]}

    def dodaj_grupe_bezpieczenstwa(self, druzyny, max_gospodarzy):
        ts = [self.team(t) for t in druzyny]
        it = {"id": self.new_id("G"), "teams": ts, "max_home": int(max_gospodarzy)}
        self.data.setdefault("security_groups", []).append(it)
        self.ui.append({"type": "highlight", "id": it["id"]})
        self._set(f"Dodano grupę {it['id']}: {', '.join(ts)} – najwyżej {it['max_home']} u siebie w kolejce")
        return {"ok": True, "id": it["id"]}

    def ustaw_max_serie(self, max_seria):
        self.data["max_streak"] = max(1, int(max_seria))
        self._set(f"Najdłuższa seria: {self.data['max_streak']}")
        return {"ok": True}

    def ustaw_rundy(self, rundy):
        self.data["legs"] = 2 if int(rundy) == 2 else 1
        self.prev_ok = None  # inna liczba kolejek: poprzedni terminarz nie pasuje
        self._set(f"Liczba rund: {self.data['legs']}")
        return {"ok": True}

    def dodaj_druzyne(self, nazwa):
        nazwa = nazwa.strip()
        if not nazwa or nazwa in self.data.get("teams", []):
            raise ValueError("Podaj nową, niepowtarzającą się nazwę drużyny.")
        self.data.setdefault("teams", []).append(nazwa)
        if len(self.data["teams"]) % 2:
            self.data["allow_byes"] = True
        self.prev_ok = None
        self._set(f"Dodano drużynę {nazwa}")
        return {"ok": True, "druzyn": len(self.data["teams"])}

    def usun_druzyne(self, druzyna):
        t = self.team(druzyna)
        self.data["teams"] = [x for x in self.data["teams"] if x != t]

        def uses(it):
            vals = [it.get("team")] + list(it.get("teams", [])) + [x for m in it.get("matches", []) for x in m]
            return t in vals
        for f in ("tv_picks", "security_pairs", "home_forbidden", "home_required", "forbidden_match",
                  "separated_matches", "security_groups"):
            if self.data.get(f):
                self.data[f] = [it for it in self.data[f] if not uses(it)]
        self.data["allow_byes"] = len(self.data["teams"]) % 2 == 1
        self.prev_ok = None
        self._set(f"Usunięto drużynę {t} (z jej warunkami)")
        return {"ok": True, "druzyn": len(self.data["teams"])}

    def zmien_nazwe_druzyny(self, druzyna, nowa_nazwa):
        t, new = self.team(druzyna), nowa_nazwa.strip()
        if not new or new in self.data["teams"]:
            raise ValueError("Nowa nazwa jest pusta albo już zajęta.")

        def ren(x):
            if isinstance(x, str):
                return new if x == t else x
            if isinstance(x, list):
                return [ren(v) for v in x]
            if isinstance(x, dict):
                return {k: (v if k == "id" else ren(v)) for k, v in x.items()}
            return x
        self.data = ren(self.data)
        if self.result:
            self.result = ren(self.result)
        if self.prev_ok:
            self.prev_ok = ren(self.prev_ok)
        self._set(f"Zmieniono nazwę: {t} → {new}")
        return {"ok": True}

    def gdzie_mecz(self, druzyna_a, druzyna_b):
        a, b = self.team(druzyna_a), self.team(druzyna_b)
        hits = [m for m in self._need_result() if {m["home"], m["away"]} == {a, b}]
        if hits:
            self.ui.append({"type": "show_round", "round": hits[0]["round"]})
        return [{"kolejka": m["round"], "gospodarz": m["home"]} for m in hits]

    def przelicz(self, minimalizuj_przerwy=None, zmieniaj_jak_najmniej=None, rozegrane_kolejki=None):
        from solver.api import solve_dict
        minimize = self.settings.get("minimize_breaks", True) if minimalizuj_przerwy is None else minimalizuj_przerwy
        stable = self.settings.get("keep_changes", True) if zmieniaj_jak_najmniej is None else zmieniaj_jak_najmniej
        raw = {k: v for k, v in self.data.items() if k not in ("mode", "previous_schedule", "played_rounds")}
        scored = [c for c in raw.get("scored", []) if c not in ("K23",)]
        if minimize and not any(c in ("K3", "K5", "L5") for c in scored):
            scored.append("K5")
        prev = self.prev_ok
        if prev and (stable or rozegrane_kolejki):
            raw.update(mode="in_season", previous_schedule=prev["matches"], played_rounds=int(rozegrane_kolejki or 0))
            scored.append("K23")
        raw["scored"] = scored
        res = solve_dict(raw, time_limit=float(self.settings.get("time_limit", 10)), workers=8)
        res["home_away"] = res.get("home_away")
        self.result, self.new_result = res, True
        out = {"status": res["status"], "czas_s": res.get("elapsed_seconds")}
        if res["status"] == "FEASIBLE":
            out["przerwy"] = (res.get("penalties") or {}).get("breaks")
            if prev:
                old = {(m["round"], m["home"], m["away"]) for m in prev["matches"]}
                out["zmienione_mecze"] = sum(1 for m in res["matches"] if (m["round"], m["home"], m["away"]) not in old)
                out["wszystkie_mecze"] = len(res["matches"])
            self.prev_ok = res
        elif res["status"] == "INFEASIBLE_PROVEN":
            out["konflikt"] = res.get("conflict_details")
            self.ui.append({"type": "open_tab", "tab": "report"})
        else:
            out["powod"] = res.get("reason")
        self.actions.append(f"Przeliczono terminarz: {res['status']}")
        return out

    def propozycja_naprawy(self):
        from solver.api import repair_dict
        r = repair_dict(self.data, time_limit=float(self.settings.get("time_limit", 10)), workers=8)
        self.ui.append({"type": "open_tab", "tab": "report"})
        return {"status": r["status"], "usun": r.get("remove_details"), "najmniejsza": r.get("optimal"),
                "powod": r.get("reason")}

    def zastosuj_naprawe(self, ids):
        for cid in ids:
            self.usun_warunek(cid)
        return self.przelicz()

    def mozliwe_kolejki(self, druzyna_a, druzyna_b):
        from solver.api import tv_slots_dict
        a, b = self.team(druzyna_a), self.team(druzyna_b)
        r = tv_slots_dict(self.data, [a, b], time_limit=15, workers=8)
        if r["status"] != "OK":
            return r
        self.ui.append({"type": "show_slots", "teams": [a, b], "slots": r["rounds"]})
        return {"mecz": f"{a} – {b}",
                f"u_{a}": [x["round"] for x in r["rounds"] if x["home"][a]],
                f"u_{b}": [x["round"] for x in r["rounds"] if x["home"][b]],
                "niemozliwe": [x["round"] for x in r["rounds"] if not x["home"][a] and not x["home"][b]]}

    def _need_result(self):
        if not self.result or self.result.get("status") != "FEASIBLE":
            raise ValueError("Brak ułożonego terminarza – najpierw przelicz.")
        return self.result["matches"]

    def terminarz_druzyny(self, druzyna):
        t = self.team(druzyna)
        self.ui.append({"type": "open_team", "team": t})
        rows, prev = [], None
        for m in sorted(self._need_result(), key=lambda m: m["round"]):
            if t in (m["home"], m["away"]):
                v = "dom" if m["home"] == t else "wyjazd"
                rows.append({"kolejka": m["round"], "rywal": m["away"] if v == "dom" else m["home"], "gdzie": v,
                             "przerwa": v == prev})
                prev = v
        return {"druzyna": t, "mecze": rows, "przerwy": sum(r["przerwa"] for r in rows)}

    def mecze_kolejki(self, kolejka):
        self.ui.append({"type": "show_round", "round": int(kolejka)})
        return [f"{m['home']} – {m['away']}" for m in self._need_result() if m["round"] == int(kolejka)]


# ====================================================================== pętla rozmowy
def _api_key() -> str | None:
    key = os.environ.get("OPENAI_API_KEY")
    if not key and (ROOT / ".openai_key").exists():
        key = (ROOT / ".openai_key").read_text().strip()
    return key or None


class ChatError(RuntimeError):
    pass


TOOLS_RESPONSES = [{"type": "function", **t["function"]} for t in TOOLS]


def _create(model: str, items: list[dict], previous_id: str | None) -> dict:
    """Jedno wywołanie Responses API; przy kontynuacji przekazujemy tylko wyniki narzędzi."""
    key = _api_key()
    if not key:
        raise ChatError("Brak klucza OpenAI: ustaw OPENAI_API_KEY albo zapisz klucz w pliku .openai_key.")
    body = {"model": model, "instructions": SYSTEM, "input": items, "tools": TOOLS_RESPONSES}
    if previous_id:
        body["previous_response_id"] = previous_id
    req = urllib.request.Request(f"{BASE_URL}/responses", data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")
        if e.code == 429 and "credit" in detail.lower():
            raise ChatError("Brak środków na koncie OpenAI – doładuj saldo w panelu Billing.") from None
        if e.code == 401:
            raise ChatError("Klucz OpenAI jest nieprawidłowy.") from None
        try:
            msg = json.loads(detail)["error"]["message"]
        except (ValueError, KeyError, TypeError):
            msg = detail[:200]
        raise ChatError(f"Błąd API modelu ({e.code}): {msg}") from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise ChatError(f"Brak połączenia z modelem: {e}") from None


def _text(resp: dict) -> str:
    out = []
    for item in resp.get("output", []):
        if item.get("type") == "message":
            out += [c.get("text", "") for c in item.get("content", []) if c.get("type") == "output_text"]
    return "\n".join(t for t in out if t).strip()


def chat(history: list[dict], data: dict, result: dict | None, settings: dict | None = None) -> dict:
    """history: [{"role": "user"|"assistant", "content": str}, ...] – ostatnia wiadomość to pytanie operatora."""
    state = ChatState(data, result, settings or {})
    model = (settings or {}).get("model") if (settings or {}).get("model") in ALLOWED_MODELS else MODEL
    items = [{"role": m["role"], "content": str(m.get("content", ""))} for m in history
             if m.get("role") in ("user", "assistant") and m.get("content")][-20:]
    names = {t["function"]["name"] for t in TOOLS}
    resp = _create(model, items, None)
    reply = ""
    for _ in range(MAX_TOOL_ROUNDS):
        calls = [o for o in resp.get("output", []) if o.get("type") == "function_call"]
        if not calls:
            reply = _text(resp)
            break
        outputs = []
        for call in calls:
            name = call.get("name")
            try:
                args = json.loads(call.get("arguments") or "{}")
                if name not in names:
                    raise ValueError(f"nieznane narzędzie {name}")
                out = getattr(state, name)(**args)
            except Exception as e:  # błąd narzędzia wraca do modelu jako treść, model może poprawić wywołanie
                out = {"blad": str(e)}
            outputs.append({"type": "function_call_output", "call_id": call["call_id"],
                            "output": json.dumps(out, ensure_ascii=False, default=str)[:12000]})
        resp = _create(model, outputs, resp.get("id"))
    else:
        reply = "Przerwałem po zbyt wielu krokach – spróbuj zadać pytanie prościej."
    return {"reply": reply, "actions": state.actions, "ui": state.ui,
            "data": state.data if state.changed_data else None,
            "result": state.result if state.new_result else None, "model": model}
