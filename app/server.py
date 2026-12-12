"""Serwer aplikacji operatora terminarza (warunek K31).

Uruchomienie z katalogu repozytorium:

    .venv/bin/python -m app.server            # http://127.0.0.1:8080
    .venv/bin/python -m app.server --port 8080

Tylko biblioteka standardowa Pythona; solver wywołujemy w procesie przez `solver.api.solve_dict`.

Endpointy:
    GET  /                       interfejs (app/static/index.html)
    GET  /static/<plik>          pliki interfejsu (CSS, JS)
    GET  /api/examples           lista testów jawnych z pakietu
    GET  /api/examples/<nazwa>   dane jednego testu jawnego
    GET  /api/cities             znane miasta ze współrzędnymi (lista miast w obsadzie sędziów)
    POST /api/solve              dane testu (JSON) -> wynik solvera z dodatkami dla operatora
    POST /api/repair             propozycja naprawy sprzeczności (K21): najmniej warunków do usunięcia
    POST /api/tv-slots           {"data", "teams": [A, B]} -> kolejki, w których telewizja może wybrać mecz A–B
    POST /api/chat               {"messages", "data", "result", "settings"} -> asystent operatora (model w chmurze)
    POST /api/referees           {"data", "matches"} -> obsada sędziów: bez sędziów „u siebie”, najkrótsze dojazdy
    POST /api/attractiveness     {"data", "matches"?} -> hity (star power, derby) i ocena ich rozłożenia po kolejkach
    POST /api/withdraw           {"data", "matches", "withdrawn": [...], "played_rounds"} -> reszta sezonu po wycofaniu drużyn
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
STATIC_DIR = Path(__file__).resolve().parent / "static"
TESTS_DIR = ROOT / "docs" / "pakiet_raw" / "pzpn2026" / "tests"

if str(ROOT) not in sys.path:  # pozwala uruchomić serwer także spoza katalogu repozytorium
    sys.path.insert(0, str(ROOT))

DEFAULT_TIME_LIMIT = 10.0
MIN_TIME_LIMIT, MAX_TIME_LIMIT = 0.5, 300.0
MAX_BODY_BYTES = 16 * 1024 * 1024
# Warunki, przy których solver minimalizuje łączną liczbę przerw (solver/rules.py: BREAK_OBJECTIVES).
BREAK_OBJECTIVE_CODES = ("K3", "K5", "L5")
# Klucze sterujące aplikacją; usuwamy je z danych przed przekazaniem do solvera.
APP_OPTION_KEYS = ("time_limit", "minimize_breaks")

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
}

# Jedno liczenie naraz: solver i tak używa wszystkich wątków, a operator jest jeden.
_SOLVE_LOCK = threading.Lock()


# Testy jawne z pakietu
def list_examples() -> list[dict]:
    """Testy jawne: z pliku index.json pakietu, a gdy go brak, z plików *.input.json."""
    index = TESTS_DIR / "index.json"
    out: list[dict] = []
    if index.exists():
        for e in json.loads(index.read_text(encoding="utf-8")):
            out.append(
                {
                    "name": e["test"],
                    "condition": e.get("condition", ""),
                    "teams": e.get("teams"),
                    "legs": e.get("legs"),
                    "scored": e.get("scored", []),
                    "expected_status": e.get("status"),
                    "description": e.get("description", ""),
                    "path": e["input"],
                }
            )
    elif TESTS_DIR.exists():
        for p in sorted(TESTS_DIR.glob("*/*.input.json")):
            out.append(
                {
                    "name": p.name.removesuffix(".input.json"),
                    "condition": p.parent.name,
                    "path": str(p.relative_to(TESTS_DIR)),
                }
            )
    return out


def load_example(name: str) -> dict | None:
    for e in list_examples():
        if e["name"] == name:
            path = (TESTS_DIR / e["path"]).resolve()
            if TESTS_DIR.resolve() not in path.parents or not path.exists():
                return None
            return json.loads(path.read_text(encoding="utf-8"))
    return None


# Komunikaty błędów danych po polsku
FIELD_NAMES_PL = {
    "teams": "drużyny",
    "tv_picks": "wybory telewizji",
    "new_tv_picks": "nowe wybory telewizji",
    "security_pairs": "pary bezpieczeństwa",
    "security_groups": "grupy bezpieczeństwa",
    "home_forbidden": "zakazy gry u siebie",
    "home_required": "nakazy gry u siebie",
    "forbidden_match": "mecze zakazane",
    "separated_matches": "mecze rozdzielone",
    "previous_schedule": "poprzedni terminarz",
}


def _field(name: str) -> str:
    pl = FIELD_NAMES_PL.get(name)
    return f"„{name}” ({pl})" if pl else f"„{name}”"


# (wzorzec komunikatu parsera, funkcja dająca opis po polsku)
_REASON_PATTERNS: list[tuple[str, object]] = [
    (r"top level must be a JSON object", lambda m: "Dane testu muszą być obiektem JSON."),
    (
        r"'teams' must be a list of at least 2 non-empty team names",
        lambda m: "Pole „teams” musi być listą co najmniej 2 niepustych nazw drużyn.",
    ),
    (r"duplicate team names", lambda m: "Nazwy drużyn na liście „teams” powtarzają się."),
    (
        r"'legs' must be 1 or 2, got (.*)",
        lambda m: f"Pole „legs” (liczba rund) musi mieć wartość 1 albo 2, a ma {m[1]}.",
    ),
    (r"'allow_byes' must be true or false", lambda m: "Pole „allow_byes” musi mieć wartość true albo false."),
    (
        r"H1: odd number of teams \((\d+)\) without allow_byes",
        lambda m: f'H1: nieparzysta liczba drużyn ({m[1]}), a dane nie dopuszczają pauz (brak "allow_byes": true).',
    ),
    (
        r"'max_streak' must be an integer >= 1, got (.*)",
        lambda m: f"Pole „max_streak” musi być liczbą całkowitą co najmniej 1, a ma {m[1]}.",
    ),
    (
        r"'max_breaks_per_team' must be an integer >= 0",
        lambda m: "Pole „max_breaks_per_team” musi być liczbą całkowitą nieujemną.",
    ),
    (r"unknown team (.*)", lambda m: f"Nieznana drużyna {m[1]} (nie ma jej na liście „teams”)."),
    (
        r"expected a pair of two different teams, got (.*)",
        lambda m: f"Oczekiwano pary dwóch różnych drużyn, a jest {m[1]}.",
    ),
    (
        r"round must be an integer 1\.\.(\d+), got (.*)",
        lambda m: f"Numer kolejki musi być liczbą całkowitą od 1 do {m[1]}, a jest {m[2]}.",
    ),
    (r"'rounds' must be a non-empty list", lambda m: "Pole „rounds” musi być niepustą listą numerów kolejek."),
    (
        r"(\w+): every item needs a string 'id'",
        lambda m: f"{_field(m[1])}: każda pozycja musi mieć identyfikator „id” (napis).",
    ),
    (
        r"(\w+): bad or duplicate id (.*)",
        lambda m: f"{_field(m[1])}: niepoprawny albo powtórzony identyfikator {m[2]}.",
    ),
    (
        r"tv pick (.*): home (.*) is not one of the teams",
        lambda m: f"Wybór telewizji {m[1]}: gospodarz {m[2]} nie jest jedną z drużyn tego meczu.",
    ),
    (r"'(\w+)' must be a list", lambda m: f"Pole {_field(m[1])} musi być listą."),
    (
        r"separated_matches: 'matches' must hold 2 matches",
        lambda m: "Mecze rozdzielone: pole „matches” musi zawierać dokładnie 2 mecze.",
    ),
    (
        r"separated_matches: 'min_gap' must be an integer >= 1",
        lambda m: "Mecze rozdzielone: pole „min_gap” musi być liczbą całkowitą co najmniej 1.",
    ),
    (
        r"security_groups: bad 'teams'",
        lambda m: "Grupa bezpieczeństwa: pole „teams” musi zawierać co najmniej 2 różne drużyny.",
    ),
    (
        r"security_groups: 'max_home' must be an integer >= 0",
        lambda m: "Grupa bezpieczeństwa: pole „max_home” musi być liczbą całkowitą nieujemną.",
    ),
    (
        r"previous_schedule: every match must be an object",
        lambda m: "Poprzedni terminarz: każdy mecz musi być obiektem {round, home, away}.",
    ),
]


def reason_pl(reason: str) -> str:
    """Tłumaczy komunikat parsera danych na polski; nieznany komunikat zwraca bez zmian."""
    for pattern, render in _REASON_PATTERNS:
        m = re.fullmatch(pattern, reason)
        if m:
            return render(m)
    return reason


# Rozwiązywanie
class BadRequest(ValueError):
    """Zapytanie, którego nie da się przekazać solverowi (np. uszkodzony JSON)."""


def parse_solve_request(body: dict) -> tuple[dict, float, bool]:
    """Akceptuje dane testu z opcjonalnymi kluczami `time_limit` i `minimize_breaks`
    albo kopertę {"data": {...}, "time_limit": ..., "minimize_breaks": ...}."""
    if not isinstance(body, dict):
        raise BadRequest("Treść zapytania musi być obiektem JSON z danymi testu.")
    if isinstance(body.get("data"), dict) and "teams" not in body:
        data = dict(body["data"])
    else:
        data = {k: v for k, v in body.items() if k not in APP_OPTION_KEYS}
    try:
        tl = float(body.get("time_limit", DEFAULT_TIME_LIMIT))
    except (TypeError, ValueError):
        raise BadRequest("Limit czasu („time_limit”) musi być liczbą sekund.") from None
    if tl != tl:  # NaN
        raise BadRequest("Limit czasu („time_limit”) musi być liczbą sekund.")
    tl = min(MAX_TIME_LIMIT, max(MIN_TIME_LIMIT, tl))
    return data, tl, bool(body.get("minimize_breaks", False))


def _scored_with_breaks(raw: dict, minimize_breaks: bool) -> dict:
    """Przełącznik „Minimalizuj przerwy”: dopisuje K5 do `scored`, jeśli brak tam celu „przerwy”."""
    scored = raw.get("scored")
    scored = list(scored) if isinstance(scored, list) else []
    if minimize_breaks and not any(c in BREAK_OBJECTIVE_CODES for c in scored):
        raw["scored"] = scored + ["K5"]
    return raw


def _finish(res: dict, time_limit: float) -> dict:
    res["time_limit"] = time_limit
    if res.get("status") == "INVALID_INPUT":
        res["reason_pl"] = reason_pl(str(res.get("reason", "")))
    return res


def run_solver(data: dict, time_limit: float, minimize_breaks: bool, workers: int) -> dict:
    from solver.api import solve_dict  # import tutaj: błąd w solverze nie blokuje startu serwera

    raw = _scored_with_breaks(dict(data), minimize_breaks)
    with _SOLVE_LOCK:
        res = solve_dict(raw, time_limit=time_limit, workers=workers)
    res["minimize_breaks"] = minimize_breaks
    return _finish(res, time_limit)


def run_repair(data: dict, time_limit: float, workers: int) -> dict:
    """Propozycja naprawy (K21): najmniej wyborów telewizji i par bezpieczeństwa do usunięcia."""
    from solver.api import repair_dict

    with _SOLVE_LOCK:
        res = repair_dict(dict(data), time_limit=time_limit, workers=workers)
    return _finish(res, time_limit)


def parse_tv_slots_request(body) -> tuple[dict, list[str], float]:
    """Koperta {"data": {...}, "teams": [A, B], "time_limit": ...}."""
    if not isinstance(body, dict) or not isinstance(body.get("data"), dict):
        raise BadRequest('Wyślij kopertę {"data": {...}, "teams": [A, B]}.')
    teams = body.get("teams")
    if not isinstance(teams, list) or len(teams) != 2 or not all(isinstance(t, str) and t for t in teams):
        raise BadRequest("Pole „teams” musi zawierać dwie nazwy drużyn.")
    _, tl, _ = parse_solve_request({"data": body["data"], "time_limit": body.get("time_limit", 15)})
    return dict(body["data"]), list(teams), tl


def run_tv_slots(data: dict, teams: list[str], time_limit: float, workers: int) -> dict:
    """„Gdzie telewizja może wybrać mecz A–B?”: kolejki i gospodarze, przy których terminarz istnieje."""
    from solver.api import tv_slots_dict

    with _SOLVE_LOCK:
        res = tv_slots_dict(data, teams, time_limit=time_limit, workers=workers)
    return _finish(res, time_limit)


def run_referees(body, workers: int) -> dict:
    """Obsada sędziów do gotowego terminarza (dodatek z rozmowy z zespołem technicznym PZPN)."""
    from solver.referees import assign_referees

    if (
        not isinstance(body, dict)
        or not isinstance(body.get("data"), dict)
        or not isinstance(body.get("matches"), list)
    ):
        raise BadRequest('Wyślij kopertę {"data": {...}, "matches": [{round, home, away}, ...]}.')
    for m in body["matches"]:
        if not isinstance(m, dict) or not {"round", "home", "away"} <= set(m):
            raise BadRequest("Każdy mecz musi mieć pola round, home, away.")
    tl = body.get("time_limit", 5)
    tl = float(tl) if isinstance(tl, (int, float)) and not isinstance(tl, bool) and 0 < tl <= 60 else 5.0
    with _SOLVE_LOCK:
        return assign_referees(body["data"], body["matches"], time_limit=tl, workers=workers)


def run_attractiveness(body) -> dict:
    """Hity sezonu i ich rozłożenie w terminarzu; `matches` opcjonalne (sama lista hitów)."""
    from solver.attractiveness import analyze, top_matches

    if not isinstance(body, dict) or not isinstance(body.get("data"), dict):
        raise BadRequest('Wyślij kopertę {"data": {...}, "matches": [...]}.')
    data, matches = body["data"], body.get("matches")
    if isinstance(matches, list) and matches:
        return analyze(data, matches)
    return {"top": top_matches(data), "summary": "Najatrakcyjniejsze mecze sezonu (przed ułożeniem terminarza)."}


def run_withdraw(body, workers: int) -> dict:
    """Wycofanie drużyn w trakcie sezonu: odwołane mecze i przeliczona reszta sezonu."""
    from solver.withdrawal import withdraw

    if (
        not isinstance(body, dict)
        or not isinstance(body.get("data"), dict)
        or not isinstance(body.get("matches"), list)
        or not isinstance(body.get("withdrawn"), list)
    ):
        raise BadRequest('Wyślij kopertę {"data", "matches", "withdrawn": [...], "played_rounds"}.')
    p = body.get("played_rounds", 0)
    if not isinstance(p, int) or isinstance(p, bool):
        raise BadRequest("Pole played_rounds musi być liczbą całkowitą.")
    with _SOLVE_LOCK:
        return withdraw(
            body["data"], body["matches"], [str(w) for w in body["withdrawn"]], p, time_limit=10, workers=workers
        )


# HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "TerminarzPZPN/1.0"
    workers = 8  # ustawiane w main()

    # Odpowiedzi
    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status: int, payload) -> None:
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _error(self, status: int, message: str, **extra) -> None:
        self._json(status, {"error": message, **extra})

    def log_message(self, fmt: str, *args) -> None:  # krótszy log na stderr
        sys.stderr.write(f"[{time.strftime('%H:%M:%S')}] {self.address_string()} {fmt % args}\n")

    # GET
    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        path = unquote(urlparse(self.path).path)
        if path in ("/", "/index.html"):
            return self._static("index.html")
        if path.startswith("/static/"):
            return self._static(path[len("/static/") :])
        if path == "/api/examples":
            examples = [{k: v for k, v in e.items() if k != "path"} for e in list_examples()]
            return self._json(200, examples)
        if path.startswith("/api/examples/"):
            name = path[len("/api/examples/") :].removesuffix(".json")
            data = load_example(name)
            if data is None:
                return self._error(404, f"Nie ma testu jawnego o nazwie „{name}”.")
            return self._json(200, data)
        if path == "/api/cities":
            from solver.referees import CITIES

            return self._json(200, {"cities": CITIES})
        if path == "/api/health":
            return self._json(200, {"ok": True})
        self._error(404, f"Nie znaleziono: {path}")

    def _static(self, rel: str) -> None:
        target = (STATIC_DIR / rel).resolve()
        if STATIC_DIR.resolve() not in target.parents or not target.is_file():
            return self._error(404, f"Nie znaleziono pliku: {rel}")
        ctype = CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")
        self._send(200, target.read_bytes(), ctype)

    # POST
    def _read_json(self):
        """Treść zapytania jako JSON; przy błędzie wysyła odpowiedź 4xx i zwraca None."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            self._error(400, "Niepoprawny nagłówek Content-Length.")
            return None
        if length <= 0:
            self._error(400, "Puste zapytanie: wyślij dane testu w formacie JSON.")
            return None
        if length > MAX_BODY_BYTES:
            self._error(413, "Dane są za duże (limit 16 MB).")
            return None
        raw_body = self.rfile.read(length)
        try:
            return json.loads(raw_body.decode("utf-8"))
        except UnicodeDecodeError:
            self._error(400, "Dane muszą być zapisane w kodowaniu UTF-8.")
        except json.JSONDecodeError as e:
            self._error(400, f"Niepoprawny JSON: {e.msg} (wiersz {e.lineno}, kolumna {e.colno}).")
        return None

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        routes = {
            "/api/solve": self._post_solve,
            "/api/repair": self._post_repair,
            "/api/tv-slots": self._post_tv_slots,
            "/api/chat": self._post_chat,
            "/api/referees": lambda body: run_referees(body, self.workers),
            "/api/attractiveness": run_attractiveness,
            "/api/withdraw": lambda body: run_withdraw(body, self.workers),
        }
        handler = routes.get(path)
        if handler is None:
            return self._error(404, f"Nie znaleziono: {path}")
        body = self._read_json()
        if body is None:
            return None
        t0 = time.monotonic()
        try:
            res = handler(body)
        except BadRequest as e:
            return self._error(400, str(e))
        except Exception as e:  # błąd programu: czytelny komunikat dla operatora, ślad w logu serwera
            traceback.print_exc()
            return self._error(500, "Błąd solvera podczas liczenia.", detail=f"{type(e).__name__}: {e}")
        res["server_seconds"] = round(time.monotonic() - t0, 2)
        self._json(200, res)

    def _post_solve(self, body) -> dict:
        data, time_limit, minimize = parse_solve_request(body)
        return run_solver(data, time_limit, minimize, self.workers)

    def _post_repair(self, body) -> dict:
        data, time_limit, _ = parse_solve_request(body)
        return run_repair(data, time_limit, self.workers)

    def _post_tv_slots(self, body) -> dict:
        data, teams, time_limit = parse_tv_slots_request(body)
        return run_tv_slots(data, teams, time_limit, self.workers)

    def _post_chat(self, body) -> dict:
        from app.chat import ChatError, chat

        if (
            not isinstance(body, dict)
            or not isinstance(body.get("messages"), list)
            or not isinstance(body.get("data"), dict)
        ):
            raise BadRequest("Zapytanie czatu: {messages: [...], data: {...}, result?, settings?}.")
        try:
            with _SOLVE_LOCK:
                return chat(body["messages"], body["data"], body.get("result"), body.get("settings") or {})
        except ChatError as e:
            return {"reply": "", "error": str(e), "actions": [], "data": None, "result": None}


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Aplikacja operatora terminarza ligi (K31).")
    ap.add_argument("--host", default="127.0.0.1", help="adres nasłuchu (domyślnie 127.0.0.1)")
    ap.add_argument("--port", type=int, default=8080, help="port (domyślnie 8080)")
    ap.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 2), help="liczba wątków solvera CP-SAT")
    args = ap.parse_args(argv)
    Handler.workers = max(1, args.workers)
    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.daemon_threads = True
    print(f"Aplikacja operatora terminarza: http://{args.host}:{args.port}  (Ctrl+C kończy)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
