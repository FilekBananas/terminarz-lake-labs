# Aplikacja operatora terminarza (K31)

Aplikacja webowa dla operatora PZPN: wczytanie danych ligi, edycja wyborów telewizji i par
bezpieczeństwa, przeliczenie terminarza, czytelny raport sprzeczności z propozycją naprawy,
widok terminarza i macierzy dom–wyjazd z porównaniem do poprzedniego wyniku, sezon wybranej
drużyny, podpowiedź „gdzie telewizja może wybrać mecz”, zmiana w trakcie sezonu oraz eksport do CSV.

Serwer korzysta wyłącznie z biblioteki standardowej Pythona (`http.server`) i wywołuje solver
w procesie (`solver.api`: `solve_dict`, `repair_dict`, `tv_slots_dict`). Interfejs to statyczne pliki HTML/CSS/JS bez zewnętrznych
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
| `POST /api/repair` | propozycja naprawy sprzeczności (K21), treść jak w `/api/solve`; wynik `REPAIRED` (`remove`, `remove_details`, `optimal`, `matches`, `home_away`) albo `NO_REPAIR` / `UNKNOWN` z `reason` |
| `POST /api/tv-slots` | `{"data": {...}, "teams": [A, B], "time_limit": 10}`; dla każdej kolejki i gospodarza: czy po dodaniu takiego wyboru telewizji terminarz nadal istnieje (`true` / `false` / `null`) |

Odpowiedź `POST /api/solve` to wynik solvera (`status`, `matches`, `penalties`, `home_away`,
`conflict`, `conflict_details`, `elapsed_seconds`) uzupełniony o `time_limit`, a przy
`INVALID_INPUT` także o `reason_pl` (powód po polsku). Uszkodzony JSON daje HTTP 400 z polem
`error`, błąd programu HTTP 500 z polami `error` i `detail`.

## Co jest w interfejsie

- **Panel „Dane”** (po lewej): wybór testu jawnego, wczytanie własnego pliku JSON (przycisk albo
  przeciągnięcie pliku), tabela wyborów telewizji (kolejka, drużyna A, drużyna B, opcjonalny
  gospodarz), tabela par bezpieczeństwa, lista pozostałych warunków z danych i surowy JSON do
  edycji. Tabele od razu sprawdzają dane (np. brak drużyny, drużyna z dwoma meczami TV w jednej
  kolejce). Na dole limit czasu (domyślnie 10 s), przełączniki „Zmieniaj jak najmniej”
  i „Minimalizuj przerwy” oraz przycisk **Przelicz terminarz** (skrót `Ctrl+Enter`).
- **„Zmieniaj jak najmniej”** (domyślnie włączone): przy kolejnym przeliczeniu tej samej ligi
  aplikacja wysyła do solvera kopię danych z `"mode": "in_season"`, poprzednim terminarzem jako
  `previous_schedule`, `played_rounds: 0` i `K23` w `scored`. Solver najpierw minimalizuje liczbę
  zmienionych meczów, a przy „Minimalizuj przerwy” potem przerwy. Nowe wybory telewizji zostają
  w `tv_picks`. Po dodaniu wyboru TV w `base_01` zmienia się zwykle 6–9 z 28 meczów
  (bez tego trybu około 23–25); w `L2_01` (240 meczów) około 14.
  Po starcie i po każdej zmianie przykładu aplikacja od razu przelicza terminarz.
- **„Możliwe kolejki”** (w panelu wyborów telewizji): po wybraniu dwóch drużyn siatka kolejek ×
  gospodarz pokazuje, gdzie telewizja może wybrać ich mecz (zielone: można, czerwone: terminarz
  by nie istniał, szare: nie rozstrzygnięto). Kliknięcie zielonego pola dodaje taki wybór
  i przelicza terminarz.
- **Kafelki wyniku**: status, liczba drużyn, kolejek i meczów (przy sprzeczności „—”), łączna
  liczba przerw, czas liczenia, a od drugiego wyniku tej samej ligi także **„Zmienione mecze”**.
- **Porównanie z poprzednim wynikiem**: mecz zmieniony to ta sama para w innej kolejce albo
  u innego gospodarza. Zmienione mecze mają pomarańczową obwódkę i etykietę „zmiana”,
  a w macierzy zmienione komórki pomarańczowy róg. Przycisk **Ukryj zmiany** wyłącza podświetlenie.
- **Zakładka „Terminarz”**: karty „Kolejka N” z meczami gospodarz – gość, mecze z wyborów
  telewizji oznaczone etykietą TV, wyszukiwarka drużyny podświetla jej mecze.
- **Sezon drużyny**: kliknięcie nazwy drużyny (w terminarzu albo w macierzy) otwiera panel
  boczny: kolejka po kolejce rywal, dom/wyjazd, mecz TV, przerwy, a w podsumowaniu mecze
  u siebie i na wyjeździe, liczba przerw i najdłuższa seria. Strzałki zmieniają drużynę,
  `Esc` albo klik obok zamyka panel.
- **Zakładka „Dom–wyjazd”**: macierz drużyny × kolejki (H zielone, A niebieskie, pauza „–”),
  przerwy jako obwiedzione komórki połączone czerwonym znacznikiem, liczba przerw na drużynę
  (sortowanie po kliknięciu nagłówka), przerwy w każdej kolejce i suma.
- **Zakładka „Raport”**: przy sprzeczności (otwiera się sama) komunikat „Tego terminarza nie da
  się ułożyć”, karty warunków z identyfikatorem i opisem po polsku, informacja o zbiorze
  nieredukowalnym i przyciski „Usuń i przelicz” oraz „Pokaż w danych”, a pod spodem
  **propozycja naprawy** (K21): najmniejsza liczba wyborów telewizji i par bezpieczeństwa do
  usunięcia, znaczek „najmniejsza możliwa” i przycisk „Zastosuj naprawę”, który od razu pokazuje
  gotowy terminarz. Przy poprawnym terminarzu
  niezależna kontrola każdego warunku z danych i reguł ligi (H2, H3, H6, lustro, limit przerw).
- **Zmiana w sezonie…** (K23, jedna albo dwie rundy): operator wybiera liczbę rozegranych
  kolejek, opcjonalnie nowy wybór telewizji i zamknięcie stadionu. Aplikacja buduje dane
  w trybie `in_season` (obecny terminarz jako `previous_schedule`), a solver zmienia jak najmniej
  meczów. Rozegrane kolejki są zablokowane, zmienione mecze podświetlone. Przy dwóch rundach
  wiosna pozostaje lustrem jesieni, więc lustra rozegranych kolejek też są ustalone; okno
  proponuje tylko kolejki, które mogą się jeszcze zmienić.
- **Eksport** (menu „Eksport ▾” nad wynikiem): CSV terminarza (`kolejka;gospodarz;gość`), CSV macierzy dom–wyjazd z liczbą
  przerw oraz wynik JSON w formacie z karty. CSV ma separator średnik, kodowanie UTF-8 z BOM
  i końce linii CRLF, więc Excel poprawnie pokazuje polskie znaki.

## Scenariusz pokazu (10 minut)

Kolejne kroki zostały sprawdzone na teście `base_01`; pkt 1–4 to punkty oceny jury dla K31.

1. **Start.** Uruchom serwer i otwórz `http://127.0.0.1:8080`. Aplikacja wczytuje `base_01`
   (8 drużyn, wybory TV1 i TV2, para bezpieczeństwa B1) i od razu go przelicza: kafelek
   „Terminarz ułożony”, 6 przerw.
2. **Wybór telewizji i przeliczenie (pkt 1).** W „Wybory telewizji” kliknij **Dodaj**: kolejka 7,
   Lech – Legia, gospodarz Lech. **Przelicz terminarz** (przełącznik „Zmieniaj jak najmniej”
   włączony). Kolejka 7 ma mecz Lech – Legia z etykietą TV, a kafelek „Zmienione mecze” pokazuje
   tylko kilka zmian (w próbach 8 z 28, bez tego trybu 23); zmienione mecze mają pomarańczową
   obwódkę (**Ukryj zmiany** je wyłącza).
3. **Gdzie telewizja może wybrać mecz?** Kliknij **Możliwe kolejki**, wybierz Legia i Lech,
   **Sprawdź**: w kolejkach 3 i 5 meczu nie da się ustawić (czerwone pola), w pozostałych tak.
   Kliknięcie zielonego pola dodaje wybór i przelicza terminarz.
4. **Macierz dom–wyjazd (pkt 3).** Zakładka **Dom–wyjazd**: H/A, przerwy jako czerwone
   połączenia, liczba przerw na drużynę i łącznie, sortowanie po kliknięciu „Przerwy”. Kliknij
   nazwę drużyny, np. Legia: panel „Sezon drużyny” z rywalami, przerwami i najdłuższą serią.
5. **Eksport (pkt 4).** Menu **Eksport ▾** → **CSV terminarza** i **CSV macierzy dom–wyjazd**
   otwierają się w Excelu (średniki, polskie znaki).
6. **Sprzeczność na żywo (pkt 2).** Dodaj dwa wybory w kolejce 2: Legia – Rakow z gospodarzem
   Legia oraz Polonia – Gornik z gospodarzem Polonia (Legia i Polonia są parą bezpieczeństwa B1).
   Przelicz: otwiera się **Raport** „Tego terminarza nie da się ułożyć” z trzema kartami
   (dwa wybory telewizji i para B1, opisy po polsku, zbiór nieredukowalny).
7. **Propozycja naprawy (K21).** W raporcie kliknij **Znajdź najmniejszą naprawę**: „Wystarczy
   usunąć 1 warunek” ze znaczkiem „najmniejsza możliwa”. **Zastosuj naprawę** od razu pokazuje
   terminarz; **Przywróć i przelicz** cofa zmianę.
8. **Zmiana w trakcie sezonu (K23).** Kliknij **Zmiana w sezonie…**: rozegrane kolejki 1–3,
   nowy wybór telewizji w kolejce 5 Legia – Gornik u Gornika, zamknięcie stadionu Wisły
   w kolejkach 6 i 7. **Przelicz zmianę**: kolejki 1–3 są zablokowane, solver zmienia tylko kilka
   meczów (kafelek „Zmienione mecze”, pomarańczowe obwódki).
9. **Opcjonalnie.** `L2_01` (16 drużyn, dwie rundy, 30 kolejek): nowy wybór telewizji
   i przeliczenie zmieniają kilkanaście z 240 meczów, a lustro zostaje zachowane; „Zmiana
   w sezonie…” z rozegranymi kolejkami 1–10 blokuje też ich lustra 16–25. Także `base_04`
   (łamigłówka z wyborami telewizji) albo 7 drużyn w surowym JSON (komunikat o błędnych danych).

## Ograniczenia

- Solver liczy jedno zadanie naraz (kolejne zapytanie czeka na zakończenie poprzedniego).
- Przy minimalizacji przerw w dużych ligach solver wykorzystuje cały limit czasu; dla 8 drużyn
  wynik jest zwykle po ułamku sekundy.
- Raport sprzeczności pokazuje zbiór wskazany przez solver. Solver zmniejsza go do zbioru
  nieredukowalnego, o ile wystarczy limitu czasu (przy bardzo dużych ligach i krótkim limicie
  zbiór może nie być minimalny). Gdy solver nie wskaże żadnych warunków, aplikacja mówi to wprost.
- Bez „Zmieniaj jak najmniej” przeliczenie nie ogranicza zmian względem poprzedniego wyniku
  (zmienia się zwykle większość meczów). Przy włączonym przełączniku przerw może być nieco
  więcej niż przy przeliczeniu od zera, bo pierwszeństwo ma mała liczba zmian.
- Terminarz z „Zastosuj naprawę” pochodzi wprost z propozycji naprawy (bez minimalizacji przerw);
  aplikacja proponuje wtedy jedno kliknięcie „Przelicz”, aby zmniejszyć liczbę przerw.
- Warunki inne niż wybory telewizji i pary bezpieczeństwa (zakazy, nakazy, mecze zakazane
  i rozdzielone, grupy) można usuwać z listy, a zmieniać w surowym JSON.
