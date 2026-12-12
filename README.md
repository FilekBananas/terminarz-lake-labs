# Terminarz ligi – Lake Labs

**Hackathon PZPN Innovation Hub 2026 · Challenge 1**

Program układa terminarz ligi piłkarskiej zgodny z regulaminem, wyborami telewizji i wymogami
bezpieczeństwa, z najmniejszą liczbą przerw. Gdy terminarza nie ma, dowodzi tego i wskazuje
najmniejszy zbiór warunków, które się wykluczają. Do tego aplikacja dla operatora: wybory
telewizji, przeliczanie w trakcie sezonu, raport sprzeczności, obsada sędziów i hity kolejek.

Obsługiwane warunki: zadanie bazowe oraz K1, K3–K8, K13–K20, K23, L1, L2, L4, L5.

## Spis treści

- [Szybki start](#szybki-start)
- [Wejście i wyjście](#wejście-i-wyjście)
- [Jak to działa](#jak-to-działa)
- [Struktura kodu](#struktura-kodu)
- [Aplikacja operatora](#aplikacja-operatora)
- [Dodatki z rozmowy z PZPN](#dodatki-z-rozmowy-z-pzpn)
- [Testy](#testy)
- [Jak dodać regułę](#jak-dodać-regułę)
- [Diagnostyka, styl kodu, API jury](#diagnostyka-styl-kodu-api-jury)

## Szybki start

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
./solve --input data.json --output result.json        # albo: python -m solver --input … --output …
```

Obraz do oceny:

```bash
docker build -t terminarz .
docker run --rm --network none --cpus 2 --memory 1g --read-only -v "$PWD/io:/io" \
  terminarz --input /io/data.json --output /io/result.json
```

Opcje: `--time-limit S` (domyślnie limit z karty: 10 s dla 8 drużyn, 20 s dla K3, K4 i K23, 60 s dla
pozostałych lig 16 drużyn) i `--workers N` (domyślnie tyle wątków, ile rdzeni dostaje program;
w kontenerze jury: 2).

## Wejście i wyjście

Wejście: plik JSON w formacie karty zadania (drużyny, liczba rund, wybory telewizji, pary i grupy
bezpieczeństwa, zakazy i nakazy gry u siebie, oceniane warunki, dane zmiany w sezonie).

| Status | Kiedy | Co jeszcze w pliku |
| --- | --- | --- |
| `FEASIBLE` | terminarz istnieje | `matches` (kolejka, gospodarz, gość), `penalties.breaks` |
| `INFEASIBLE_PROVEN` | solver udowodnił, że terminarza nie ma | `conflict`: identyfikatory warunków, które się wykluczają |
| `INVALID_INPUT` | błędne dane, np. nieparzysta liczba drużyn bez pauz | `reason` |
| `UNKNOWN` | zapis startowy, na wypadek awarii | – |

`INFEASIBLE_PROVEN` pada tylko po dowodzie dla warunków twardych. Warunki miękkie (K6–K8) próbujemy
spełnić, ale gdy przez nie model jest sprzeczny, liczymy ponownie bez nich.

## Jak to działa

```mermaid
flowchart LR
    A[Dane JSON] --> B[Kontrola danych]
    B -->|błąd| X[INVALID_INPUT]
    B --> C[Tablice Bergera]
    C -->|pasują: minimum przerw| W[Wynik]
    C -->|nie pasują: podpowiedź| D[Limit przerw na drużynę]
    D --> E[Pełny model CP-SAT]
    E -->|każdy lepszy terminarz| W
    E -->|dowód sprzeczności| R[Raport: najmniejszy zbiór warunków]
```

1. **Tablice Bergera** (`solver/pattern.py`). Metoda kołowa daje system „każdy z każdym” z minimalną
   liczbą przerw (N−2 w rundzie). Mały model CP-SAT wybiera, który klub dostaje którą pozycję w tablicy,
   tak żeby spełnić wybory telewizji i pozostałe warunki. Gdy się uda, mamy optymalny terminarz
   w ułamku sekundy. Gdy nie, najlepsze przybliżenie jest podpowiedzią dla kolejnych kroków.
2. **Limit przerw na drużynę** (`engine._capped_stages`, jedna runda, 10–20 drużyn). Pełny model
   z warunkiem „każda drużyna ma najwyżej 1, potem 2, potem 3 przerwy”. Limit zawęża wzorce dom–wyjazd,
   więc dobre terminarze pojawiają się szybko. Sprzeczny limit 1 dowodzi, że minimum to co najmniej N przerw.
3. **Pełny model CP-SAT** (`solver/model.py`, `solver/rules.py`). Zmienne `x[i, j, r]` („i podejmuje j
   w kolejce r”) tylko dla jesieni; wiosna jest lustrem. Pauza w lidze nieparzystej to mecz z drużyną-widmem.
   Cel: najmniej przerw (K3, K5, L5) albo najmniej zmienionych meczów (K23).
4. **Zmiana w trakcie sezonu** (`engine._Repair`). Rozegrane kolejki są zamrożone. Wiele małych modeli,
   w których wolno ruszać tylko kilka kolejek, liczy się w ułamku sekundy; zbiory kolejek rosną aż do limitu
   czasu albo dowodu optymalności.
5. **Zapis w locie** (`solver/output.py`). Każdy lepszy terminarz trafia do pliku atomowo (plik tymczasowy
   i zmiana nazwy), więc przerwanie programu w dowolnej chwili zostawia kompletny najlepszy wynik.
6. **Raport sprzeczności** (`engine.explain_conflict`). Każdy warunek ma literał założenia. CP-SAT podaje
   zbiór warunków wystarczający do sprzeczności, a potem usuwamy kolejno zbędne. Wynik jest nieredukowalny:
   po usunięciu dowolnego warunku terminarz istnieje.

## Struktura kodu

| Plik | Odpowiedzialność |
| --- | --- |
| `solver/__main__.py` | wiersz poleceń, limit czasu, liczba wątków |
| `solver/instance.py` | wczytanie i kontrola danych |
| `solver/model.py` | zmienne CP-SAT i wyrażenia pomocnicze (gospodarz, pauza, przerwa) |
| `solver/rules.py` | reguły regulaminu, każda jako osobna funkcja |
| `solver/pattern.py`, `solver/construct.py` | tablice Bergera |
| `solver/engine.py` | etapy rozwiązywania, najlepszy wynik, raport sprzeczności |
| `solver/check.py` | niezależny sprawdzacz terminarza (bez solvera) |
| `solver/output.py` | format wyniku, zapis atomowy, liczenie przerw |
| `solver/api.py` | rozwiązywanie w procesie dla aplikacji: naprawa sprzeczności, mapa kolejek dla telewizji |
| `solver/referees.py` | obsada sędziów |
| `solver/attractiveness.py` | przewidywanie hitów i rozkładanie ich po kolejkach |
| `solver/withdrawal.py` | wycofanie drużyn w trakcie sezonu |
| `solver/diagnose.py` | diagnostyka pliku wyniku |
| `app/` | aplikacja operatora (serwer w bibliotece standardowej Pythona, interfejs bez frameworków) |
| `tests/` | testy automatyczne, `tools/` – tester losowy i narzędzia, `wyniki/` – wyniki testów jawnych |

## Aplikacja operatora

```bash
.venv/bin/python -m app.server        # http://127.0.0.1:8080
```

Wybory telewizji z mapą kolejek, w których mecz jest możliwy; przeliczenie „zmieniaj jak najmniej”;
raport sprzeczności z propozycją naprawy; terminarz i macierz dom–wyjazd; eksport CSV i danych;
obsada sędziów z mapą dojazdów; przewidywane hity kolejek; wycofanie drużyny; asystent, który
obsługuje te funkcje poleceniami po polsku. Szczegóły i scenariusz pokazu: [`app/README.md`](app/README.md).

## Dodatki z rozmowy z PZPN

Poza oceną automatyczną: program `solve` ich nie używa, a dodatkowe pola danych pomija. Każdy dodatek
zwraca też zdanie po polsku, co zrobił.

- **Obsada sędziów** (`POST /api/referees`). Jeden sędzia główny na mecz. Twardo: sędzia nie prowadzi
  meczu drużyny ze swojego miasta i ma najwyżej jeden mecz w kolejce. Cel: najkrótszy łączny dojazd
  (miasto sędziego → stadion, w linii prostej), przy obciążeniu w pasie średnia ±1. Kadra w polu `referees`,
  miasta drużyn w `team_cities`; domyślnie kadra przykładowa. Liga 18 drużyn, dwie rundy: o 60% mniej
  kilometrów niż przy obsadzie po kolei.
- **Przewidywanie hitów** (`POST /api/attractiveness`). Wartość meczu to suma czynników: marka obu klubów
  (`star_power`), derby (miasta bliżej niż 55 km), rywalizacja (`rivalries`), forma z ostatnich wyników (`form`)
  i stawka w tabeli (`table`). Hitów jest tyle, ile kolejek w rundzie. Pole `spread_hits` rozkłada je po różnych
  kolejkach przez warunki K16, więc solver to gwarantuje.
- **Wycofanie drużyny** (`POST /api/withdraw`). Jedna drużyna: rywale pauzują. Dwie i więcej: reszta sezonu
  jest przeliczana tak, żeby skończyła się jak najwcześniej, albo – w drugim trybie – przy najmniejszej liczbie
  zmienionych meczów. Wyzwanie dodatkowe organizatorów (K23_02, Lech wycofany po 10. kolejce, cel ≤ 11 zmian):
  **8 zmian, dowiedzione minimum** (`tools/bonus_withdraw.py`, paczka w `docs/bonus`).

## Testy

```bash
.venv/bin/pip install -r requirements-dev.txt
python -m pytest                      # wszystkie testy automatyczne
python run_public_tests.py            # testy jawne + walidator z pakietu organizatora
python run_docker_tests.py            # to samo w kontenerze z ograniczeniami jury
python tools/wyniki_jawne.py          # wyniki testów jawnych do folderu wyniki/
```

| Kategoria | Plik | Przykład wykrywanego błędu |
| --- | --- | --- |
| Reguły | `tests/test_rules.py` | bez reguły H5 para Legia–Polonia u siebie w 3. kolejce daje FEASIBLE zamiast sprzeczności |
| Cały program | `tests/test_program.py` | nieatomowy zapis zostawia pusty plik po przerwaniu programu |
| Brzegowe i sprzeczne | `tests/test_edge_conflicts.py` | raport sprzeczności z nadmiarowym warunkiem |
| Generatywne | `tests/test_properties.py` | błąd lustra wiosny daje powtórzony mecz (ziarna 0–24) |
| Wydajność | `tests/test_performance.py` | więcej przerw albo przekroczony limit czasu względem `tests/perf_baseline.json` |

Pokaz złapanego błędu: `SOLVER_DISABLE_RULES=h5_security_pairs python -m pytest tests/test_rules.py`
wyłącza regułę par bezpieczeństwa i testy od razu ją wykrywają.

**Tester losowy** (`tools/fuzz.py`) generuje ligi 8–25 drużyn tak jak API jury. W trybie „podłożonego
rozwiązania” najpierw układa poprawny terminarz, a potem wyprowadza z niego warunki, więc odpowiedź
`INFEASIBLE_PROVEN` jest błędem. Dla lig sprzecznych sprawdza, że raport jest prawdziwy i nieredukowalny.
Wyniki ocenia walidator z pakietu organizatora, a błędne przypadki trafiają do `fuzz_failures/`.
`tools/fuzz_service.sh start|stop|status` uruchamia go jako proces w tle; plik `FUZZ_STOP` wstrzymuje testy.

## Jak dodać regułę

1. Funkcja w `solver/rules.py`:

   ```python
   def k99_no_first_round_home(lm: LeagueModel) -> None:
       """K99: drużyny z listy `no_opening_home` nie grają u siebie w 1. kolejce."""
       for t in lm.inst.no_opening_home:
           lm.add(lm.home[lm.idx[t], 0] == 0, lm.guard(f"K99-{t}"))
   ```

   Gotowe wyrażenia: `lm.home[i, r]`, `lm.away(i, r)`, `lm.meet_expr(i, j, r)`, `lm.host_expr(i, j, r)`,
   `lm.brk[i, r]`. `lm.guard(id)` włącza warunek do raportu sprzeczności.
2. Dopisanie jej do `STRUCTURE` (zawsze), `CONDITIONS` (warunek z identyfikatorem) albo `SOFT` (warunek miękki).
3. Pole danych w `solver/instance.py`, sprawdzenie w `solver/check.py` i test w `tests/test_rules.py`.

## Diagnostyka, styl kodu, API jury

```bash
python -m solver.diagnose --input data.json --output result.json   # naruszenia, przerwy, macierz dom–wyjazd
.venv/bin/ruff check . && .venv/bin/ruff format --check .           # styl (konfiguracja w pyproject.toml)
PZPN_API_KEY=… python api_run.py all --repeat 3                     # testy z API jury
PZPN_API_KEY=… python api_run.py status
```

## Licencja

MIT – zob. [`LICENSE`](LICENSE). Zależności: OR-Tools (Apache 2.0).
