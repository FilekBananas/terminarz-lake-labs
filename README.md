# Terminarz ligi – Lake Labs · Hackathon PZPN 2026, Challenge 1

Program układa terminarz ligi piłkarskiej zgodny z zasadami ligi, wyborami telewizji
i wymogami bezpieczeństwa, a gdy terminarza nie ma, dowodzi tego i wskazuje warunki,
które się wykluczają. Obsługuje zadanie bazowe i warunki katalogu: K1, K3–K8, K13–K20,
K23, L1, L2, L4, L5.

## Uruchomienie

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
./solve --input data.json --output result.json            # albo: python -m solver --input … --output …
```

Opcje: `--time-limit S` (domyślnie limit z karty: 10 s dla 8 drużyn, 20 s dla K3/K4/K23,
60 s dla pozostałych lig 16 drużyn), `--workers N` (wątki CP-SAT; domyślnie tyle, ile rdzeni
naprawdę dostaje program – limit cgroup w kontenerze, czyli 2 w ocenie jury – albo `SOLVER_WORKERS`).
Pomiar w kontenerze z 2 rdzeniami: 2 wątki dają wyraźnie lepsze wyniki niż 8.

Docker (obraz do oceny):

```bash
docker build -t terminarz .
docker run --rm --network none --cpus 2 --memory 1g --read-only -v "$PWD/io:/io" \
  terminarz --input /io/data.json --output /io/result.json
```

Aplikacja dla operatora (wprowadzanie wyborów telewizji, raport sprzeczności, macierz
dom–wyjazd, eksport CSV): zob. [`app/README.md`](app/README.md).

## Jak to działa

1. **Konstrukcja z tablic Bergera** (`solver/pattern.py`). Metoda kołowa daje system każdy
   z każdym z minimalną liczbą przerw (N−2 w rundzie). Mały model CP-SAT szuka tylko
   przypisania drużyn do pozycji tablicy (N×N zmiennych), które spełnia wybory telewizji,
   bezpieczeństwo i pozostałe warunki. Gdy się uda, w ułamku sekundy mamy terminarz
   o optymalnej liczbie przerw; po niezależnym sprawdzeniu (`solver/check.py`) trafia do pliku wyniku.
   Gdy żadna tablica nie pasuje, a oceniane są przerwy (jedna runda, 10–20 drużyn), liczymy pełny
   model z limitem przerw na drużynę: najpierw 1 (tablice Bergera to jego szczególny przypadek),
   potem 2 i 3 (`engine._capped_stages`). Limit zawęża wzorce dom–wyjazd, więc dobre terminarze
   pojawiają się dużo szybciej (K3_01: 18–22 przerwy zamiast 24–28; cel jury 26). Sprzeczny limit 1
   dowodzi, że minimum to co najmniej N przerw, co pozwala skończyć zaraz po znalezieniu takiego terminarza.
2. **Pełny model CP-SAT** (`solver/model.py`, `solver/rules.py`). Zmienne `x[i, j, r]`
   („i podejmuje j w kolejce r”) tylko dla rundy jesiennej; wiosna jest lustrem. Liga
   nieparzysta: pauza to mecz z drużyną-widmem, więc to zwykły system kołowy N+1 drużyn.
   Cel: najmniej przerw (K3, K5, L5) albo najmniej zmienionych meczów (K23). Podpowiedzią
   jest wynik kroku 1 albo poprzedni terminarz.
   Zmiana w trakcie sezonu (K23) zaczyna od naprawy lokalnej (`engine._Repair`): pary zostają
   jak w poprzednim terminarzu poza kilkoma „wolnymi” kolejkami, gospodarza wolno zamienić
   wszędzie. Takie małe modele rozwiązują się do końca w ułamku sekundy, więc każdy wątek bada
   kolejne zbiory kolejek (coraz większe), aż do limitu czasu albo dowodu optymalności.
3. **Zapis „w locie”** (`solver/output.py`, `solver/engine.py`). Każdy lepszy terminarz
   zapisujemy atomowo (plik tymczasowy + zmiana nazwy). Po upływie limitu w pliku jest najlepszy wynik.
4. **Sprzeczność** (`engine.explain_conflict`). Każdy warunek z identyfikatorem ma literał
   założenia; CP-SAT podaje zbiór warunków wystarczający do sprzeczności, a potem usuwamy
   kolejno zbędne warunki. Wynik jest nieredukowalny: po usunięciu dowolnego z nich terminarz istnieje.

Zasady bezpieczeństwa wyniku: `INFEASIBLE_PROVEN` tylko po dowodzie dla warunków twardych.
Warunki miękkie (K6–K8) próbujemy spełnić, ale jeśli przez nie model jest sprzeczny,
liczymy ponownie bez nich. `UNKNOWN` tylko gdy w limicie nie ma żadnego poprawnego terminarza.

## Struktura kodu

| Plik | Odpowiedzialność |
| --- | --- |
| `solver/__main__.py` | wiersz poleceń, limit czasu, błędy danych (`INVALID_INPUT`) |
| `solver/instance.py` | wczytanie i kontrola danych testu |
| `solver/model.py` | zmienne CP-SAT i wyrażenia pomocnicze (gospodarz, pauza, przerwa) |
| `solver/rules.py` | **reguły**: każda to osobna funkcja |
| `solver/pattern.py`, `solver/construct.py` | konstrukcja z tablic Bergera |
| `solver/engine.py` | fazy rozwiązywania, najlepszy wynik, wyjaśnianie sprzeczności |
| `solver/check.py` | niezależny sprawdzacz warunków (bez solvera) |
| `solver/output.py` | format wyniku, zapis atomowy, liczenie przerw |
| `solver/api.py` | rozwiązywanie w procesie dla aplikacji i testów, opisy warunków |
| `solver/diagnose.py` | diagnostyka pliku wyniku |
| `solver/referees.py` | dodatek: obsada sędziów (bez meczów „u siebie”, najkrótsze dojazdy) |
| `solver/attractiveness.py` | dodatek: star power, derby, hity rozłożone po kolejkach |
| `solver/withdrawal.py` | dodatek: wycofanie drużyn w trakcie sezonu |
| `app/` | aplikacja operatora |
| `tests/` | testy automatyczne |

## Dodatki z rozmowy z zespołem technicznym PZPN

Poza oceną automatyczną (program `solve` ich nie używa; dane mogą zawierać dodatkowe pola,
które solver pomija). Każdy dodatek zwraca też zdanie po polsku, co zrobił.

- **Obsada sędziów** (`POST /api/referees`): jeden sędzia główny na mecz.
  - Warunki twarde: sędzia nie prowadzi meczu drużyny ze swojego miasta; ma najwyżej jeden mecz w kolejce.
  - Cel: najkrótszy łączny dojazd (miasto sędziego → stadion, w linii prostej).
  - Sprawiedliwość: obciążenie w pasie średnia ±1.
  - Kadrę podaje pole `referees: [{id, city}]`, miasta drużyn `team_cities`; domyślnie przykładowa kadra (2× więcej sędziów niż meczów w kolejce).
  - Na testach jawnych dojazdy są o 40–55% krótsze niż przy obsadzie po kolei.
- **Atrakcyjność** (`POST /api/attractiveness`):
  - Wartość meczu to suma „star power” drużyn (pole `star_power`, domyślnie wartości przykładowe) plus premia za derby (miasta bliżej niż 55 km).
  - Hity sezonu to tyle najatrakcyjniejszych meczów, ile kolejek w rundzie.
  - Pole `spread_hits: {id, matches}` rozkłada hity po różnych kolejkach. Rozpisujemy je na warunki K16 (min. odstęp 1), więc solver to gwarantuje, a przy sprzeczności raport wskazuje kolidujące hity.
- **Wycofanie drużyny w trakcie sezonu** (`POST /api/withdraw`):
  - Jedna drużyna: rywale pauzują.
  - Dwie i więcej: reszta sezonu jest przeliczana (ten sam gospodarz, rozegrane kolejki i wybory TV bez zmian, pary bezpieczeństwa i limit serii obowiązują), żeby sezon skończył się jak najwcześniej przy najmniejszej liczbie przesunięć.

Beniaminek „u siebie na start” i „gorące daty” (np. derby śląskie na Barbórkę) zapisujemy
istniejącymi warunkami: nakaz gry u siebie (K14) i wybór telewizji w danej kolejce (H4).

## Jak dodać regułę

1. Napisz funkcję w `solver/rules.py`, np. zakaz meczów jednej drużyny w kolejce 1:

   ```python
   def k99_no_first_round_home(lm: LeagueModel) -> None:
       """K99: drużyny z listy `no_opening_home` nie grają u siebie w 1. kolejce."""
       for t in lm.inst.no_opening_home:          # pole dodane w instance.py (krok 3)
           lm.add(lm.home[lm.idx[t], 0] == 0, lm.guard(f"K99-{t}"))
   ```

   Model daje gotowe wyrażenia: `lm.home[i, r]`, `lm.away(i, r)`, `lm.meet_expr(i, j, r)`,
   `lm.host_expr(i, j, r)`, `lm.brk[i, r]`. `lm.guard(id)` sprawia, że warunek bierze udział
   w raporcie sprzeczności.
2. Dopisz ją do listy `STRUCTURE` (zawsze), `CONDITIONS` (warunek z identyfikatorem) albo
   słownika `SOFT` (warunek miękki z pola `scored`).
3. Dodaj pole danych w `solver/instance.py`, sprawdzenie w `solver/check.py` i test w `tests/test_rules.py`.

## Diagnostyka

```bash
python -m solver.diagnose --input data.json --output result.json   # naruszenia, przerwy, macierz H/A
SOLVER_DISABLE_RULES=h5_security_pairs python -m pytest tests/test_rules.py   # pokaz: testy wykrywają brak reguły
```

Na stderr program wypisuje status i czas działania.

## Testy

```bash
.venv/bin/pip install -r requirements-dev.txt
python -m pytest                     # wszystkie testy
python -m pytest tests/test_rules.py # jedna kategoria
python run_public_tests.py           # testy jawne + walidator jury z pakietu (docs/pakiet_raw)
python run_docker_tests.py           # to samo w kontenerze z ograniczeniami jury (2 rdzenie, 1 GB, bez sieci)
python tools/fuzz.py --count 200     # tester losowy: podłożone rozwiązania, triki API, sprzeczności
```

Tester losowy (`tools/fuzz.py`) generuje ligi 8–25 drużyn tak jak API jury (losowe nazwy z polskimi
znakami i liczbami, losowe identyfikatory, pomieszana kolejność list, wybory telewizji wiosną).
W trybie „podłożonego rozwiązania” najpierw układa poprawny terminarz, a potem wyprowadza z niego
warunki, więc wiadomo, że rozwiązanie istnieje: odpowiedź INFEASIBLE_PROVEN albo UNKNOWN jest błędem.
Dla lig sprzecznych sprawdza, że raport sprzeczności jest prawdziwy i nieredukowalny. Wyniki ocenia
walidator jury; błędne przypadki trafiają do `fuzz_failures/` (dane, wynik, opis problemu).

| Kategoria | Plik | Przykład wykrywanego błędu |
| --- | --- | --- |
| Testy reguł | `tests/test_rules.py` | bez reguły H5 test z parą Legia–Polonia u siebie w 3. kolejce daje FEASIBLE zamiast sprzeczności |
| Testy całego programu | `tests/test_program.py` | nieatomowy zapis zostawia pusty plik po przerwaniu programu |
| Brzegowe i sprzeczne | `tests/test_edge_conflicts.py` | raport sprzeczności z nadmiarowym warunkiem (nie jest nieredukowalny) |
| Generatywne (własności) | `tests/test_properties.py` | błąd lustra wiosny daje terminarz z powtórzonym meczem (ziarna 0–24) |
| Wydajność | `tests/test_performance.py` | spadek jakości (więcej przerw) albo przekroczenie limitu czasu względem `tests/perf_baseline.json` |

Tester losowy bez nadzoru: `tools/fuzz_service.sh start` uruchamia odłączony proces, który w pętli
sprawdza losowe ligi walidatorem jury. Log trafia do `fuzz_continuous.log`, błędne przypadki do `fuzz_failures/`,
a przy błędzie pojawia się powiadomienie macOS. Pozostałe polecenia: `status` i `stop`; plik `FUZZ_STOP` wstrzymuje testy.

## Styl kodu

Jeden styl w całym repozytorium (konfiguracja w `pyproject.toml`): formatowanie i lint narzędziem `ruff`.

```sh
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/ruff check . && .venv/bin/ruff format --check .
```

## Sprawdzanie w API jury

```bash
PZPN_API_KEY=… python api_run.py base          # wybrany rodzaj testu
PZPN_API_KEY=… python api_run.py all --repeat 3
PZPN_API_KEY=… python api_run.py status
```

## Licencja

MIT – zob. [`LICENSE`](LICENSE). Zależności: OR-Tools (Apache 2.0).
