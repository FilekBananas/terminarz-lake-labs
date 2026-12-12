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
| `POST /api/referees` | `{"data", "matches"}` → obsada sędziów: `summary`, `total_km`, `baseline_km`, `saving_pct`, `matches` (sędzia i km przy każdym meczu), `referees`, `coords` |
| `POST /api/attractiveness` | `{"data", "matches"?}` → przewidywane hity: `summary`, `top` (z rozbiciem na czynniki), `rounds`, `clash_rounds`, `no_hit_rounds` |
| `POST /api/withdraw` | `{"data", "matches", "withdrawn", "played_rounds"}` → reszta sezonu po wycofaniu drużyn: `summary`, `changes`, `cancelled`, `pauses_before`, `pauses_after`, `matches` |
| `GET /api/cities` | znane miasta ze współrzędnymi (lista wyboru w zakładce Sędziowie) |
| `POST /api/chat` | asystent: `{"messages": [...], "data": {...}, "result": {...} albo null, "settings": {"time_limit", "minimize_breaks", "keep_changes"}}` → `{"reply", "actions", "data", "result", "ui", "model"}` albo `error` (szczegóły w sekcji „Asystent”) |

Odpowiedź `POST /api/solve` to wynik solvera (`status`, `matches`, `penalties`, `home_away`,
`conflict`, `conflict_details`, `elapsed_seconds`) uzupełniony o `time_limit`, a przy
`INVALID_INPUT` także o `reason_pl` (powód po polsku). Uszkodzony JSON daje HTTP 400 z polem
`error`, błąd programu HTTP 500 z polami `error` i `detail`.

## Co jest w interfejsie

Zasada: na pierwszy rzut oka widać ligę, listę wyborów telewizji, przycisk **Przelicz terminarz**
i terminarz. Wyjaśnienia pojęć są w podpowiedziach „?”, rzadziej używane funkcje w zwiniętych
sekcjach, oknach i menu.

- **Pasek u góry**: tytuł; wybór ligi jako lista z wyszukiwarką („Szukaj testu…”), grupami
  warunków i kropką statusu (zielona: z rozwiązaniem, czerwona: bez), obsługiwana też klawiaturą
  (strzałki, Enter, Esc); opis testu w podpowiedzi „?”; ikona **wczytaj plik** (wybór pliku .json,
  plik można też upuścić na okno; błędny plik daje czytelny komunikat), ikona **pobierz dane
  ligi (JSON)** i przycisk **Asystent**. Po starcie, po zmianie ligi i po wczytaniu pliku
  aplikacja od razu przelicza terminarz.
- **Panel „Życzenia i ograniczenia”** (po lewej) – tu są i tu się edytuje wszystkie dane ligi:
  - **Liga**: jedna linijka („16 drużyn · 1 runda · seria ≤ 3”) i ołówek, który otwiera małe
    okienko: drużyny jako chipy (klik w nazwę = zmiana nazwy w miejscu, × = usunięcie
    z potwierdzeniem, gdy drużyna ma warunki; pole „Dodaj drużynę”), przełącznik 1/2 rundy
    i stepper najdłuższej serii. Przy nieparzystej liczbie drużyn pauzy włączają się same.
    Zmiana nazwy drużyny zmienia ją we wszystkich warunkach.
  - **Wybory telewizji** jako lista kart tylko do odczytu („kol. 3 · Legia – Wisla · gosp.
    dowolny”). Klik w kartę otwiera edycję, kosz usuwa. **Dodaj wybór TV** otwiera okno z czterema
    polami (kolejka, drużyny, gospodarz) i przyciskiem **Sprawdź możliwe kolejki**: mapa kolejek ×
    gospodarz pokazuje, gdzie po dodaniu wyboru terminarz nadal istnieje (zielone: można,
    czerwone: nie, szare: nie rozstrzygnięto); klik w zielone pole od razu dodaje wybór.
  - **Pary bezpieczeństwa** jako chipy „Legia ↔ Polonia” i przycisk **Dodaj parę** (małe okno).
  - **Inne ograniczenia**: grupy bezpieczeństwa, zakazy i nakazy gry u siebie, mecze zakazane
    i mecze rozdzielone jako zdania z ikoną typu („Lech nie gra u siebie w kolejkach 4–6”).
    Klik = edycja w małym oknie, kosz = usunięcie, **Dodaj ograniczenie ▾** = menu typów i okno
    z 2–4 polami. Błędy i ostrzeżenia są pokazane przy pozycji. Pole `scored` zostaje w danych
    bez zmian (nie jest pokazywane).
  - **Ustawienia** (zwinięte): limit czasu (domyślnie 10 s), **Zmieniaj jak najmniej**
    i **Minimalizuj przerwy** (oba domyślnie włączone) oraz **Surowe dane JSON…** (okno edycji).
  - Na dole przyklejony czerwony przycisk **Przelicz terminarz** (`Ctrl+Enter`); pulsuje, gdy
    dane zmieniono po ostatnim przeliczeniu. Pozycje z błędem albo w sprzeczności są wyróżnione.
- **„Zmieniaj jak najmniej”**: przy kolejnym przeliczeniu tej samej ligi aplikacja wysyła do
  solvera kopię danych z `"mode": "in_season"`, poprzednim terminarzem jako `previous_schedule`,
  `played_rounds: 0` i `K23` w `scored`. Solver najpierw minimalizuje liczbę zmienionych meczów,
  a przy „Minimalizuj przerwy” potem przerwy. Nowe wybory telewizji zostają w `tv_picks`. Po
  dodaniu wyboru TV w `base_01` zmienia się zwykle 4–10 z 28 meczów (bez tego trybu około 23–25);
  w `L2_01` (240 meczów) około 14.
- **Pasek podsumowania wyniku**: status (zielony albo czerwony znaczek), liczba przerw, liczba
  zmienionych meczów względem poprzedniego wyniku (z przyciskiem ukrywania podświetleń) i czas;
  drużyny, rundy, kolejki i mecze w szarej linijce.
- **Zakładka „Terminarz”**: karty „Kolejka N” (najwyżej 3 kolumny) z meczami gospodarz – gość;
  mecz z wyboru telewizji ma fioletową ikonę TV, zmieniony mecz pomarańczowy pasek i kropkę,
  rozegrane kolejki kłódkę. Wyszukiwarka drużyny podświetla jej mecze.
- **Sezon drużyny**: kliknięcie nazwy drużyny (w terminarzu albo w macierzy) otwiera panel
  boczny: kolejka po kolejce rywal, dom/wyjazd, mecz TV, przerwy, a w podsumowaniu mecze
  u siebie i na wyjeździe, liczba przerw i najdłuższa seria. Strzałki zmieniają drużynę,
  `Esc` albo klik obok zamyka panel.
- **Zakładka „Dom–wyjazd”**: macierz drużyny × kolejki (H zielone, A niebieskie, pauza „–”),
  przerwy jako obwiedzione komórki połączone czerwonym znacznikiem, zmienione komórki
  z pomarańczowym rogiem, liczba przerw na drużynę (sortowanie po kliknięciu nagłówka), przerwy
  w każdej kolejce i suma.
- **Zakładka „Raport”**: przy sprzeczności (otwiera się sama) komunikat „Tego terminarza nie da
  się ułożyć”, karty warunków z identyfikatorem i opisem po polsku, informacja o zbiorze
  nieredukowalnym, przyciski „Usuń i przelicz” oraz „Pokaż w danych”, a pod spodem
  **propozycja naprawy** (K21): najmniejsza liczba wyborów telewizji i par bezpieczeństwa do
  usunięcia, znaczek „najmniejsza możliwa” i przycisk „Zastosuj naprawę”, który od razu pokazuje
  gotowy terminarz. Przy poprawnym terminarzu niezależna kontrola każdego warunku z danych
  i reguł ligi (H2, H3, H6, lustro, limit przerw).
- **Menu „Więcej ▾”** nad wynikiem:
  - **Dane ligi (JSON)**: plik wejściowy ze wszystkimi zmianami (z panelu i asystenta),
    bez pól pomocniczych aplikacji – poprawne wejście dla `./solve --input plik.json`.
  - **Eksport wyniku**: CSV terminarza (`kolejka;gospodarz;gość`), CSV macierzy dom–wyjazd z liczbą
    przerw oraz wynik JSON w formacie z karty. CSV ma separator średnik, kodowanie UTF-8 z BOM
    i końce linii CRLF, więc Excel poprawnie pokazuje polskie znaki.
  - **Zmiana w trakcie sezonu…** (K23, jedna albo dwie rundy): liczba rozegranych kolejek,
    opcjonalnie nowy wybór telewizji i zamknięcie stadionu. Aplikacja buduje dane w trybie
    `in_season` (obecny terminarz jako `previous_schedule`), a solver zmienia jak najmniej meczów.
    Rozegrane kolejki są zablokowane. Przy dwóch rundach wiosna pozostaje lustrem jesieni, więc
    lustra rozegranych kolejek też są ustalone; okno proponuje tylko kolejki, które mogą się zmienić.

## Dodatki z rozmowy z PZPN

- **Sędziowie** (zakładka z ikoną gwizdka): zdanie o tym, co zrobiła obsada, cztery kafelki (łączny dojazd,
  oszczędność względem obsady po kolei, średnio na mecz, rozpiętość obciążenia), mapa Polski z trasami
  sędziów w wybranej kolejce, tabela kolejki i edytowalna kadra (pole `referees` w danych, zachowywane przy eksporcie).
- **Atrakcyjność**: przewidywany hit każdej kolejki z rozbiciem na czynniki (marka, derby, rywalizacja, forma,
  tabela), kolejki z kilkoma hitami naraz i kolejki bez hitu; przycisk „Rozłóż hity po kolejkach” z kosztem w przerwach.
- **Wycofanie drużyny** (menu „Więcej”): wybór drużyn i kolejki, podgląd odwołanych i przesuniętych meczów, „Zastosuj”.

## Asystent

Przycisk **Asystent** w górnym pasku (a gdy pasek zniknie z widoku przy przewijaniu na wąskim
ekranie – pływający przycisk w prawym dolnym rogu) otwiera panel rozmowy. Na szerokim ekranie
treść strony przesuwa się w lewo, więc wynik jest widoczny obok czatu; na telefonie panel zajmuje
cały ekran. Enter wysyła, Shift+Enter dodaje nową linię, „Wyczyść” kasuje rozmowę (historia jest
też zapisywana w pamięci przeglądarki).

- Asystent dostaje bieżące dane, ostatni wynik i ustawienia aplikacji. Gdy zmieni dane albo
  przeliczy terminarz, aplikacja pokazuje to jak zwykłą zmianę: karty TV, chipy par, wynik,
  raport i porównanie zmian. Wykonane akcje są widoczne jako szare chipy pod odpowiedzią.
- Polecenia `ui` z odpowiedzi aplikacja wykonuje po kolei: `highlight` (pulsująca obwódka
  warunku w panelu), `open_tab`, `open_team` (panel „Sezon drużyny”), `show_round` (przewinięcie
  do kolejki) i `show_slots` (okno „Dodaj wybór TV” z mapą możliwych kolejek z odpowiedzi).
  Nieznane polecenia są pomijane.
- Błędy (np. brak środków na koncie, brak klucza) są pokazywane w czerwonym dymku asystenta.

Konfiguracja (po stronie serwera, `app/chat.py`):

| Ustawienie | Znaczenie |
| --- | --- |
| `OPENAI_API_KEY` albo plik `.openai_key` w katalogu repozytorium | klucz API (plik jest w `.gitignore`) |
| `OPENAI_MODEL` | nazwa modelu (domyślnie jak w `app/chat.py`) |
| `OPENAI_BASE_URL` | adres API zgodnego z OpenAI (domyślnie `https://api.openai.com/v1`) |

Przykład: `OPENAI_MODEL=nazwa-modelu .venv/bin/python -m app.server`. Bez klucza albo bez środków
na koncie reszta aplikacji działa normalnie, a asystent odpowiada czytelnym komunikatem o błędzie.

## Scenariusz pokazu (10 minut)

Kolejne kroki zostały sprawdzone na teście `base_01`; pkt 1–4 to punkty oceny jury dla K31.

1. **Start.** Uruchom serwer i otwórz `http://127.0.0.1:8080`. Aplikacja wczytuje `base_01`
   (8 drużyn, wybory TV1 i TV2, para bezpieczeństwa Legia ↔ Polonia) i od razu go przelicza:
   zielony znaczek „Terminarz ułożony”, 6 przerw.
2. **Wybór telewizji i przeliczenie (pkt 1).** Kliknij **Dodaj wybór TV**: kolejka 7, Lech – Legia,
   gospodarz Lech, **Dodaj**. Przycisk **Przelicz terminarz** zaczyna pulsować; kliknij go.
   Kolejka 7 ma mecz Lech – Legia z ikoną TV, a pasek podsumowania pokazuje tylko kilka
   zmienionych meczów (w próbach 4–10 z 28; bez „Zmieniaj jak najmniej” około 23).
3. **Gdzie telewizja może wybrać mecz?** Ponownie **Dodaj wybór TV**, wybierz Legia i Lech,
   **Sprawdź możliwe kolejki**: mapa pokazuje kolejki, w których mecz można ustawić (zielone)
   i w których nie (czerwone). Klik w zielone pole dodaje wybór.
4. **Macierz dom–wyjazd (pkt 3).** Zakładka **Dom–wyjazd**: H/A, przerwy jako czerwone
   połączenia, liczba przerw na drużynę i łącznie, sortowanie po kliknięciu „Przerwy”. Kliknij
   nazwę drużyny, np. Legia: panel „Sezon drużyny” z rywalami, przerwami i najdłuższą serią.
5. **Eksport (pkt 4).** **Więcej ▾ → CSV terminarza** i **CSV macierzy dom–wyjazd** otwierają się
   w Excelu (średniki, polskie znaki).
6. **Sprzeczność na żywo (pkt 2).** Dodaj dwa wybory w kolejce 2: Legia – Rakow z gospodarzem
   Legia oraz Polonia – Gornik z gospodarzem Polonia (Legia i Polonia są parą bezpieczeństwa B1).
   Przelicz: otwiera się **Raport** „Tego terminarza nie da się ułożyć” z trzema kartami
   (dwa wybory telewizji i para B1, opisy po polsku, zbiór nieredukowalny); te same pozycje są
   wyróżnione na czerwono w panelu po lewej.
7. **Propozycja naprawy (K21).** W raporcie kliknij **Znajdź najmniejszą naprawę**: „Wystarczy
   usunąć 1 warunek” ze znaczkiem „najmniejsza możliwa”. **Zastosuj naprawę** od razu pokazuje
   terminarz; **Przywróć i przelicz** cofa zmianę.
8. **Zmiana w trakcie sezonu (K23).** **Więcej ▾ → Zmiana w trakcie sezonu…**: rozegrane kolejki
   1–3, nowy wybór telewizji w kolejce 5 Legia – Gornik u Gornika, zamknięcie stadionu Wisły
   w kolejkach 6 i 7. **Przelicz zmianę**: kolejki 1–3 mają kłódkę, solver zmienia tylko kilka
   meczów (w próbie 4 z 28).
9. **Edycja danych i plik.** W panelu: ołówek przy „Lidze” → kliknij nazwę drużyny i zmień ją
   (zmienia się we wszystkich warunkach); **Dodaj ograniczenie ▾ → Zakaz gry u siebie** (np. Lech
   w kolejkach 4–6). Ikona **pobierz** w górnym pasku zapisuje dane jako poprawne wejście dla
   `./solve`; ikona **wczytaj** wczytuje ten plik z powrotem (dane identyczne) i od razu przelicza.
10. **Asystent (opcjonalnie, wymaga klucza API ze środkami).** **Asystent** → „Dodaj Lech – Legia
    w 7. kolejce u Lecha i przelicz”: asystent dodaje wybór, przelicza i podświetla zmianę.
    Przykład z listy „Dodaj Legia – Lech w 5. kolejce u Legii” w `base_01` tworzy sprzeczność
    (Lech gra wtedy mecz TV2) – dobra okazja, by asystent wyjaśnił raport i zaproponował naprawę.
11. **Opcjonalnie.** `L2_01` (16 drużyn, dwie rundy, 30 kolejek): nowy wybór telewizji
   i przeliczenie zmieniają kilkanaście z 240 meczów, a lustro zostaje zachowane; zmiana
   w sezonie z rozegranymi kolejkami 1–10 blokuje też ich lustra 16–25. Także `base_04`
   (łamigłówka z wyborami telewizji) albo 7 drużyn w surowych danych JSON (komunikat o błędnych
   danych).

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
  i rozdzielone, grupy) można usuwać z listy „Inne ograniczenia”, a zmieniać w surowych danych
  JSON (Ustawienia).
- Liczba zmienionych meczów zależy od pierwszego terminarza, który nie zawsze wychodzi
  identycznie, więc na pokazie może się nieco różnić od liczb podanych wyżej.
