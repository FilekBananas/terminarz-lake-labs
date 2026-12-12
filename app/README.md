# Aplikacja operatora terminarza (K31)

Aplikacja webowa dla operatora PZPN: wczytanie danych ligi, edycja wyborów telewizji i par
bezpieczeństwa, przeliczenie terminarza, czytelny raport sprzeczności, widok terminarza
i macierzy dom–wyjazd oraz eksport do CSV.

Serwer korzysta wyłącznie z biblioteki standardowej Pythona (`http.server`) i wywołuje solver
w procesie (`solver.api.solve_dict`). Interfejs to statyczne pliki HTML/CSS/JS bez zewnętrznych
bibliotek i CDN-ów, więc aplikacja działa bez internetu.

## Uruchomienie

Z katalogu repozytorium (wymaga zależności solvera z `requirements.txt`, czyli OR-Tools):

```sh
.venv/bin/python -m app.server              # http://127.0.0.1:8080
.venv/bin/python -m app.server --port 8090  # inny port, gdy 8080 jest zajęty
```

Opcje: `--host` (domyślnie `127.0.0.1`), `--port` (domyślnie `8080`), `--workers`
(liczba wątków CP-SAT, domyślnie do 8). Serwer kończy `Ctrl+C`.

## Endpointy

| Metoda i ścieżka | Opis |
| --- | --- |
| `GET /` | interfejs operatora (`app/static/index.html`) |
| `GET /api/examples` | lista testów jawnych z `docs/pakiet_raw/pzpn2026/tests` (nazwa, warunek, liczba drużyn, oczekiwany status, opis) |
| `GET /api/examples/<nazwa>` | dane testu, np. `/api/examples/base_04` |
| `POST /api/solve` | dane testu w formacie z karty zadania (opcjonalnie z kluczami `time_limit` w sekundach i `minimize_breaks`) albo koperta `{"data": {...}, "time_limit": 10, "minimize_breaks": true}` |

Odpowiedź `POST /api/solve` to wynik solvera (`status`, `matches`, `penalties`, `home_away`,
`conflict`, `conflict_details`, `elapsed_seconds`) uzupełniony o `time_limit`, a przy
`INVALID_INPUT` także o `reason_pl` (powód po polsku). Uszkodzony JSON daje HTTP 400 z polem
`error`, błąd programu HTTP 500 z polami `error` i `detail`.

## Co jest w interfejsie

- **Panel „Dane”** (po lewej): wybór testu jawnego, wczytanie własnego pliku JSON (przycisk albo
  przeciągnięcie pliku), tabela wyborów telewizji (kolejka, drużyna A, drużyna B, opcjonalny
  gospodarz), tabela par bezpieczeństwa, lista pozostałych warunków z danych i surowy JSON do
  edycji. Tabele od razu sprawdzają dane (np. brak drużyny, drużyna z dwoma meczami TV w jednej
  kolejce). Na dole limit czasu (domyślnie 10 s), przełącznik „Minimalizuj przerwy” i przycisk
  **Przelicz terminarz** (skrót `Ctrl+Enter`).
- **Kafelki wyniku**: status, liczba drużyn, kolejek i meczów, łączna liczba przerw, czas liczenia.
- **Zakładka „Terminarz”**: karty „Kolejka N” z meczami gospodarz – gość, mecze z wyborów
  telewizji oznaczone etykietą TV, wyszukiwarka drużyny podświetla jej mecze.
- **Zakładka „Dom–wyjazd”**: macierz drużyny × kolejki (H zielone, A niebieskie, pauza „–”),
  przerwy jako obwiedzione komórki połączone czerwonym znacznikiem, liczba przerw na drużynę
  (sortowanie po kliknięciu nagłówka), przerwy w każdej kolejce i suma.
- **Zakładka „Raport”**: przy sprzeczności (otwiera się sama) komunikat „Tego terminarza nie da
  się ułożyć”, karty warunków z identyfikatorem i opisem po polsku, informacja o zbiorze
  nieredukowalnym i przyciski „Usuń i przelicz” oraz „Pokaż w danych”. Przy poprawnym terminarzu
  niezależna kontrola każdego warunku z danych i reguł ligi (H2, H3, H6, lustro, limit przerw).
- **Eksport**: CSV terminarza (`kolejka;gospodarz;gość`), CSV macierzy dom–wyjazd z liczbą
  przerw oraz wynik JSON w formacie z karty. CSV ma separator średnik, kodowanie UTF-8 z BOM
  i końce linii CRLF, więc Excel poprawnie pokazuje polskie znaki.

## Scenariusz pokazu (10 minut)

1. **Start.** Uruchom serwer i otwórz `http://127.0.0.1:8080`. Wczytuje się test `base_01`
   (8 drużyn, wybory TV1 i TV2, para bezpieczeństwa B1). Kliknij **Przelicz terminarz**:
   w ułamku sekundy pojawia się terminarz i kafelek „Terminarz ułożony” z liczbą przerw.
2. **Wybór telewizji i przeliczenie (jury, pkt 1).** W tabeli „Wybory telewizji” kliknij
   **Dodaj**, ustaw kolejkę 7, drużyny Legia i Lech, gospodarz Lech. Kliknij **Przelicz
   terminarz**. W zakładce „Terminarz” kolejka 7 ma mecz Lech – Legia z etykietą TV. Wpisz
   „Legia” w wyszukiwarkę: mecze Legii są podświetlone.
3. **Macierz dom–wyjazd (jury, pkt 3).** Otwórz zakładkę **Dom–wyjazd**: H/A dla każdej drużyny
   i kolejki, przerwy zaznaczone czerwonym połączeniem, liczba przerw na drużynę i łącznie.
   Kliknij nagłówek „Przerwy”, aby posortować drużyny. W zakładce **Raport** pokaż kontrolę
   wszystkich warunków.
4. **Eksport (jury, pkt 4).** Kliknij **CSV terminarza** i **CSV macierzy**, otwórz pliki
   w Excelu (średniki, polskie znaki).
5. **Sprzeczność na żywo (jury, pkt 2).** Dodaj dwa wybory w kolejce 2: Legia – Lech
   z gospodarzem Legia oraz Polonia – Rakow z gospodarzem Polonia (Legia i Polonia są parą
   bezpieczeństwa B1). Przelicz: otwiera się **Raport** z komunikatem „Tego terminarza nie da
   się ułożyć” i trzema kartami (dwa wybory telewizji i para B1) z opisem po polsku. Zbiór jest
   nieredukowalny: wystarczy usunąć dowolny z nich.
6. **Naprawa jednym kliknięciem.** Przy jednym z warunków kliknij **Usuń i przelicz**: terminarz
   znowu istnieje. Przycisk **Przywróć i przelicz** cofa zmianę.
7. **Testy z pakietu (opcjonalnie).** Wybierz `base_04` (łamigłówka z wyborami telewizji, raport
   wskazuje TV1, TV3, TV4, TV5) albo `L2_01` (16 drużyn, dwie rundy z lustrem, 30 kolejek).
   W surowym JSON wpisz 7 drużyn, aby pokazać czytelny komunikat o błędnych danych.

## Ograniczenia

- Solver liczy jedno zadanie naraz (kolejne zapytanie czeka na zakończenie poprzedniego).
- Przy minimalizacji przerw w dużych ligach solver wykorzystuje cały limit czasu; dla 8 drużyn
  wynik jest zwykle po ułamku sekundy.
- Raport sprzeczności pokazuje zbiór wskazany przez solver. Solver zmniejsza go do zbioru
  nieredukowalnego, o ile wystarczy limitu czasu (przy bardzo dużych ligach i krótkim limicie
  zbiór może nie być minimalny). Gdy solver nie wskaże żadnych warunków, aplikacja mówi to wprost.
- Warunki inne niż wybory telewizji i pary bezpieczeństwa (zakazy, nakazy, mecze zakazane
  i rozdzielone, grupy) można usuwać z listy, a zmieniać w surowym JSON.
