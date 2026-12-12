# Hackathon PZPN 2026 – karta zadania dla uczestników

11–13 grudnia 2026 · Siedziba PZPN, Warszawa

## Zadanie w skrócie

Napiszcie program, który układa terminarz ligi piłkarskiej 8 drużyn tak, żeby odbyły się wszystkie mecze wybrane przez telewizję.

Stacje telewizyjne kupują od PZPN prawa do transmisji i same decydują, który mecz chcą pokazać w której kolejce, np. „w 3. kolejce Legia gra z Wisłą”. PZPN musi dopasować do tych wyborów cały terminarz, przestrzegając zasad ligi i wymogów bezpieczeństwa. Zadanie przypomina sudoku: część pól jest wypełniona z góry, a resztę trzeba uzupełnić zgodnie z regułami. Czasem rozwiązania nie ma i wtedy program ma to wykazać.

Zadanie ma dwie części:

1. **Faza kwalifikacyjna (zadanie bazowe):** terminarz 8 drużyn w wariancie 1-rundowym (7 kolejek) z sześcioma warunkami twardymi. Nie daje punktów, tylko działa jak flaga: dopiero po jego zaliczeniu jury liczy punkty z katalogu.
2. **Faza ligowa (katalog warunków punktowanych)** obejmuje 23 z 38 warunków. Program sprawdzamy automatycznie w 20 kategoriach. Jury ocenia aplikację, jakość kodu z dokumentacją i testy automatyczne.

Wygrywa zespół, który zbierze najwięcej punktów z katalogu (do 250 pkt, w tym 195 z testów i 55 od jury). Nie oczekujemy, że któryś zespół zbierze w czasie hackathonu wszystkie punkty, więc wybór, które warunki zbierać, jest częścią strategii zespołu.

## Faza kwalifikacyjna: zadanie bazowe w jednym miejscu

Faza kwalifikacyjna to minimum, które daje flagę. Bez niej zespół nie zbiera punktów w fazie ligowej, tak jak drużyna, która odpadła w kwalifikacjach, nie gra w fazie ligowej Ligi Mistrzów. Wszystko, czego tu nie ma, należy do katalogu warunków punktowanych.

### Przykład danych

Tak wyglądają dane jednego testu tej fazy:

```json
{
  "teams": ["Legia", "Polonia", "Wisla", "Lech", "Rakow", "Jagiellonia", "Pogon", "Gornik"],
  "legs": 1,
  "tv_picks": [
    {"id": "TV1", "round": 3, "teams": ["Legia", "Wisla"]},
    {"id": "TV2", "round": 5, "teams": ["Lech", "Rakow"], "home": "Lech"}
  ],
  "security_pairs": [
    {"id": "B1", "teams": ["Legia", "Polonia"]}
  ]
}
```

Co oznaczają klucze:

- `teams`: lista drużyn ligi, w tej fazie zawsze 8.
- `legs`: liczba rund. `1` oznacza, że każda para gra raz, czyli 7 kolejek. Po angielsku „leg” to runda, a „round” to kolejka.
- `tv_picks`: wybory telewizji. Każdy ma identyfikator (`id`), kolejkę (`round`), parę drużyn (`teams`) i opcjonalnie gospodarza (`home`). TV1 oznacza: Legia gra z Wisłą w 3. kolejce, u którejkolwiek z nich. TV2: Lech podejmuje Raków w 5. kolejce.
- `security_pairs`: pary bezpieczeństwa. B1 oznacza, że Legia i Polonia nie mogą być gospodarzami w tej samej kolejce.

Identyfikatory (TV1, B1) program podaje w polu `conflict`, gdy wykazuje sprzeczność. Pełny opis danych i wyniku jest w sekcji „Dane wejściowe i wynik”.

Test może zawierać też pola, którymi w fazie kwalifikacyjnej nie trzeba się zajmować. Na przykład ten sam test może mieć na końcu:

```json
  "schema_version": "1.0",
  "scored": ["K5", "K6"]
```

- `scored`: warunki fazy ligowej, za które jury przyzna punkty na tym samym teście. Tu K5 (jak najmniej przerw) i K6 (brak przerw na początku i końcu sezonu). Do zaliczenia testu w fazie kwalifikacyjnej przerw nie trzeba liczyć ani ograniczać; wystarczy poprawny terminarz.
- `schema_version`: wersja formatu danych, potrzebna organizatorowi. Program może ją pominąć.

Podobnie można pominąć każde inne pole spoza listy z przykładu wyżej.

### Podsumowanie fazy kwalifikacyjnej

Cała faza kwalifikacyjna w jednej tabeli:

| Co | Faza kwalifikacyjna |
| --- | --- |
| Dane | 8 drużyn, `"legs": 1`, wybory telewizji (`tv_picks`) i pary bezpieczeństwa (`security_pairs`). Pozostałe pola, np. `scored`, można pominąć. |
| Co ułożyć | 7 kolejek po 4 mecze; każda para drużyn gra ze sobą dokładnie raz. |
| Warunki | H2–H6. H1 jest spełnione z góry, bo drużyn jest zawsze 8. W wariancie 1-rundowym para bezpieczeństwa może w tej samej kolejce grać obie na wyjeździe. |
| Wynik | `FEASIBLE` z listą meczów albo `INFEASIBLE_PROVEN`. |
| Test zaliczony | test z rozwiązaniem: poprawny terminarz; test bez rozwiązania: status `INFEASIBLE_PROVEN`; w obu przypadkach w limicie czasu. |
| Test niezaliczony | `UNKNOWN`, złamany warunek twardy, zły status, brak wyniku albo plik niezgodny z formatem. |

**Do flagi nie są potrzebne** (to już katalog): wariant 2-rundowy i lustro (K1), mała liczba przerw i pole `penalties` (K5–K12), poprawne pole `conflict` (K19–K20), pauzy i nieparzysta liczba drużyn (K4), liga 16 drużyn (L1–L6), zmiany w sezonie (K22–K26) i aplikacja (K31).

**Testy bazowe:** 5 jawnych testów z odpowiedziami, 3 z rozwiązaniem i 2 bez. Testy bazowe zawsze mają poprawne dane, więc `INVALID_INPUT` w nich nie występuje. Flagę daje zaliczenie przez API każdego testu bazowego, a po zamrożeniu kodu jury sprawdza program jeszcze raz na 5 prywatnych testach tego samego rodzaju (szczegóły w sekcji o punktacji).

## Zasady ligi i warunki twarde

### Co na hackathonie znaczy „liga”

Liga to uproszczony model prawdziwych rozgrywek. Zadanie dotyczy wyłącznie tego, kto z kim, u kogo i w której kolejce gra.

**W modelu jest:**

- **Drużyny:** zamknięta lista z danych (`teams`): 8 w zadaniu bazowym, 16 w grupie L, 16, 20 lub 24 w K3, 9, 17 lub 25 w K4, 16 lub 25 w K23. W trakcie sezonu nikt nie dochodzi ani nie odpada, z wyjątkiem wycofania drużyny w K24–K25. Nazwy klubów są przykładowe.
- **System kołowy (każdy z każdym):** w wariancie 1-rundowym każda para gra raz, w 2-rundowym dwa razy, raz u każdej z drużyn. Liga N drużyn ma N−1 albo 2(N−1) kolejek po N/2 meczów (przy nieparzystej liczbie drużyn i `allow_byes`: N albo 2N kolejek po (N−1)/2 meczów, w każdej jedna drużyna pauzuje).
- **Mecz:** para gospodarz–gość przypisana do jednej kolejki. Gospodarz gra na swoim stadionie, a każda drużyna ma jeden stadion. Dwie drużyny ze wspólnym stadionem opisuje się tak jak parę bezpieczeństwa, bo nie mogą być gospodarzami w tej samej kolejce.
- **Kolejka:** numerowany termin gier (1, 2, 3…). Wszystkie jej mecze traktujemy jak rozgrywane w tym samym terminie. Kolejność kolejek ma znaczenie, bo od niej zależą serie i przerwy.
- **Ograniczenia z zewnątrz:** wybory telewizji i wymogi bezpieczeństwa (H4, H5), a w katalogu także zamknięte stadiony, mecze pucharowe, życzenia klubów, sędziowie i godziny meczów.

**Poza modelem (nie bierzemy pod uwagę):**

- wyniki meczów, punkty, tabela, awanse i spadki (tabela poprzedniego sezonu pojawia się tylko jako dane w K12);
- daty kalendarzowe, dni tygodnia, przerwa zimowa i przerwy na mecze reprezentacji: liczy się tylko numer kolejki;
- mecze przekładane i zaległe w trakcie sezonu, poza warunkami K22–K26;
- podróże, odległości i koszty wyjazdów;
- baraże, fazy play-off i podział ligi na grupy w trakcie sezonu;
- rozgrywki pucharowe jako takie: wchodzą do zadania tylko jako zakazy albo nakazy gry u siebie (K13, K14).

Z wyjątkiem drużyny pauzującej w lidze nieparzystej każda drużyna gra w kolejce dokładnie jeden mecz, u siebie (jako gospodarz) albo na wyjeździe (jako gość).

| Wariant | Kolejki | Mecze w kolejce | Mecze w sezonie | Zasada |
| --- | --- | --- | --- | --- |
| 1 runda | 7 | 4 | 28 | każda para drużyn gra ze sobą dokładnie raz |
| 2 rundy | 14 | 4 | 56 | każda para gra dwa razy, raz u każdej z drużyn; wiosna jest lustrem jesieni (opis niżej); warunek punktowany K1 |

Terminarz musi spełniać wszystkie warunki twarde. Naruszenie któregokolwiek oznacza, że terminarz jest niepoprawny.

| Kod | Warunek | Przykład naruszenia |
| --- | --- | --- |
| H1 | Liczba drużyn jest parzysta, chyba że dane zawierają `"allow_byes": true` (warunki K4, K23, K24, K25) | dane z 7 drużynami; program ma odmówić i podać powód |
| H2 | Każda drużyna gra dokładnie raz w każdej kolejce, z wyjątkiem jednej pauzującej przy nieparzystej liczbie drużyn | Legia gra w 3. kolejce dwa razy albo wcale |
| H3 | Mecz się nie powtarza i żaden nie brakuje | w wariancie 1-rundowym Legia i Wisła grają dwa razy; w 2-rundowym dwa razy u Legii |
| H4 | Mecze wybrane przez telewizję odbywają się we wskazanych kolejkach, a jeśli telewizja wskazała gospodarza, to u niego | telewizja chce Legii z Wisłą w 3. kolejce, a w terminarzu grają w 4. |
| H5 | Bezpieczeństwo: wskazane pary drużyn nie są gospodarzami w tej samej kolejce | Legia i Polonia grają obie u siebie w 2. kolejce |
| H6 | Drużyna gra u siebie albo na wyjeździe najwyżej 3 razy z rzędu | Legia gra u siebie w kolejkach 1–4 |

Wyjaśnienia:

- **H5** wynika z możliwości policji: nie obstawi dwóch meczów podwyższonego ryzyka w jednym mieście naraz. Nie zabrania meczu Legia–Polonia, bo wtedy gospodarzem jest tylko jedna z nich. Nie zabrania też, żeby obie grały w tej samej kolejce na wyjeździe.
- **H6** w wariancie 2-rundowym liczymy w sezonie ciągiem, także na styku rund (dla 8 drużyn między kolejkami 7 i 8).
- Pauza (tylko gdy dane zawierają `allow_byes`) przerywa serię i nie jest przerwą. Drużyna, która gra u siebie, pauzuje i znów gra u siebie, ma dwie osobne serie i żadnej przerwy.
- Bez `allow_byes` nieparzysta liczba drużyn to błąd danych: program zwraca `INVALID_INPUT`. To jedyny błąd danych, jaki może wystąpić w testach; poza tym dane są zawsze zgodne z formatem.

### Wariant 2-rundowy: wiosna jako lustro jesieni (warunek K1, poza zadaniem bazowym)

Runda wiosenna powtarza jesienną w tej samej kolejności, z zamienionymi gospodarzami. Przy 8 drużynach kolejka 8 to kolejka 1 odwrócona, kolejka 9 to kolejka 2 odwrócona i tak dalej. Jeśli w 3. kolejce gra Legia–Wisła, to w 10. gra Wisła–Legia. Tak zwykle wyglądają prawdziwe terminarze PZPN, a na hackathonie lustro jest zasadą bez wyjątków (poza trybem zmiany w sezonie, K22–K26).

Co z tego wynika dla łamigłówki:

- **Wybór telewizji na wiosnę ustala też mecz jesienny.** Telewizja chce Legii z Wisłą w 10. kolejce, więc para gra też w 3. kolejce. Jeśli w 10. gospodarzem ma być Legia, to w 3. jest nią Wisła.
- **Bezpieczeństwo (H5) działa w obie strony.** Jeśli Legia i Polonia obie grają na wyjeździe w kolejce jesiennej, to w lustrzanej kolejce wiosennej obie są gospodarzami, a tego H5 zabrania. Gdy obie grają w danej kolejce, gospodarzem musi być dokładnie jedna z nich. Gdy grają ze sobą, warunek jest spełniony sam z siebie.
- **Drużyna może należeć najwyżej do jednej pary bezpieczeństwa.** Pary Legia–Polonia i Polonia–Wisła oznaczałyby, że Legia i Wisła w każdej kolejce obie grają u siebie albo obie na wyjeździe, a przecież muszą ze sobą zagrać. Test z takimi parami w wariancie 2-rundowym nie ma rozwiązania. Trzy kluby z jednego miasta opisuje grupa bezpieczeństwa (K17), a nie trzy pary.
- **Serię (H6) liczymy przez cały sezon,** także na styku rund (dla 8 drużyn między kolejkami 7 i 8).

### Przykład: łamigłówka bez rozwiązania

Liga 8 drużyn, wariant 1-rundowy. Telewizja wybiera:

- w 1. kolejce: Legia–Wisła, Lech–Raków i Jagiellonia–Pogoń,
- w 5. kolejce: Polonia–Górnik.

Żadna drużyna nie jest wybrana dwa razy w jednej kolejce, a mimo to terminarza nie da się ułożyć. W 1. kolejce zostają tylko Polonia i Górnik, więc muszą zagrać ze sobą właśnie wtedy. W wariancie 1-rundowym para gra tylko raz, więc w 5. kolejce już nie może. Program powinien zwrócić status `INFEASIBLE_PROVEN`, a jeśli zbiera punkty za wyjaśnianie sprzeczności, wskazać te cztery wybory. (W tym przykładzie to wszystkie warunki testu; testy warunku K19 zawierają też warunki, które w sprzeczności nie biorą udziału.)

## Dane wejściowe i wynik

Program czyta jeden plik JSON z danymi testu i zapisuje jeden plik JSON z wynikiem. Każdy warunek ma własny identyfikator (`id`), który program podaje w raporcie o sprzeczności.

### Dane wejściowe

```json
{
  "teams": ["Legia", "Polonia", "Wisla", "Lech", "Rakow", "Jagiellonia", "Pogon", "Gornik"],
  "legs": 1,
  "tv_picks": [
    {"id": "TV1", "round": 3, "teams": ["Legia", "Wisla"]},
    {"id": "TV2", "round": 5, "teams": ["Lech", "Rakow"], "home": "Lech"}
  ],
  "security_pairs": [
    {"id": "B1", "teams": ["Legia", "Polonia"]}
  ]
}
```

| Pole | Znaczenie |
| --- | --- |
| `teams` | lista drużyn; w zadaniu bazowym zawsze 8 |
| `legs` | liczba rund: `1` (7 kolejek) albo `2` (14 kolejek) |
| `tv_picks` | mecze wybrane przez telewizję: kolejka (`round`) i para drużyn (`teams`); gospodarz (`home`) jest opcjonalny |
| `security_pairs` | pary drużyn, które nie mogą być gospodarzami w tej samej kolejce |
| `allow_byes` | opcjonalne; `true` dopuszcza nieparzystą liczbę drużyn i pauzy (tylko K4, K23, K24, K25) |
| `scored` | kody warunków ocenianych w tym teście, np. `["K5", "K13"]`; w teście bazowym są tu tylko warunki jakości (K5–K12) |
| `schema_version` | wersja formatu danych, `"1.0"` |

W testach punktowych dane mogą zawierać dodatkowe pola, opisane w katalogu warunków punktowanych. Pola, których program nie zna, może pominąć. Nazwy drużyn i identyfikatory warunków są zawsze napisami (string), nawet jeśli wyglądają jak liczby. Pliki danych i wyniku są w kodowaniu UTF-8.

### Wynik

```json
{
  "status": "FEASIBLE",
  "matches": [
    {"round": 1, "home": "Legia", "away": "Lech"},
    {"round": 1, "home": "Wisla", "away": "Polonia"}
  ],
  "penalties": {"breaks": 6},
  "conflict": []
}
```

| Status | Kiedy | Co jeszcze w wyniku |
| --- | --- | --- |
| `FEASIBLE` | terminarz znaleziony: spełnia wszystkie warunki twarde | pełna lista meczów; pole `penalties` jest opcjonalne (dotyczy warunków jakości) |
| `INFEASIBLE_PROVEN` | program udowodnił, że terminarza nie ma | opcjonalnie pole `conflict` z identyfikatorami warunków, które się wykluczają, np. `["TV1", "TV2", "TV3", "TV4"]`, a także kodami reguł, np. `"H6"`; do zaliczenia testu wystarczy status, a pole `conflict` daje punkty K19–K20 |
| `UNKNOWN` | w limicie czasu program nie znalazł terminarza ani nie udowodnił sprzeczności | – |
| `INVALID_INPUT` | dane są niepoprawne, np. nieparzysta liczba drużyn | pole `reason` z opisem |

Pole `penalties` zawiera kary za warunki jakości wyliczone przez Wasz program, np. liczbę przerw (`breaks`). Jury liczy je własnym walidatorem i przy niezgodności liczy się wynik walidatora. Nazwy pól dla poszczególnych warunków poda plik z przykładami.

Status `INFEASIBLE_PROVEN` zgłaszajcie tylko wtedy, gdy program naprawdę wykazał, że terminarza nie ma. Jeśli po prostu nie zdążył, właściwą odpowiedzią jest `UNKNOWN`. `UNKNOWN` daje 0 pkt za test. Fałszywe `INFEASIBLE_PROVEN` w teście, który ma rozwiązanie, kosztuje więcej: liczy się jako −1 (opis w sekcji o punktacji).

Format listy `matches`: `round` to liczba całkowita (`3`, a nie `3.0` ani `"3"`), `home` i `away` to nazwy drużyn zapisane dokładnie tak jak w danych. Lista zawiera każdy mecz sezonu dokładnie raz, w dowolnej kolejności. Nazwa pola nie może się powtarzać w jednym obiekcie. Pola, których walidator nie zna, pomija.

Wynik zapisujcie najpierw do pliku tymczasowego, a potem zmieńcie jego nazwę na docelową. Plik niepełny, uszkodzony albo niezgodny z formatem traktujemy jak brak wyniku.

### Słownik pól

Nazwy pól, statusów i poleceń są po angielsku, tak jak w kodzie. Pola warunków punktowanych opisuje tabela w katalogu.

| Nazwa | Znaczenie |
| --- | --- |
| `teams` | drużyny |
| `legs` | liczba rund (1 albo 2) |
| `round` | numer kolejki |
| `home` / `away` | gospodarz / gość |
| `tv_picks` | wybory telewizji |
| `security_pairs` | pary drużyn, które nie mogą być gospodarzami w tej samej kolejce |
| `matches` | mecze terminarza |
| `penalties` | kary za warunki jakości |
| `conflict` | warunki, które się wykluczają |
| `reason` | powód błędu danych |
| `allow_byes` | pauzy dozwolone |
| `scored` | warunki oceniane w teście |
| `mode` / `in_season` | tryb zadania / zmiana w trakcie sezonu |
| `FEASIBLE` | terminarz znaleziony |
| `INFEASIBLE_PROVEN` | sprzeczność udowodniona |
| `UNKNOWN` | nie wiadomo |
| `INVALID_INPUT` | błędne dane |

Uwaga: po angielsku „round” oznacza kolejkę. Naszą rundę (mecz i rewanż, jesień i wiosna) nazywamy „leg”, stąd pole `legs`.

## Jak oceniamy testy

Każdy wynik sprawdza walidator jury, a liczby w rankingu pochodzą wyłącznie z niego. Walidator sprawdza:

1. **Liczbę kolejek i meczów:** N−1 albo 2(N−1) kolejek po N/2 meczów (dla 8 drużyn: 7 albo 14 kolejek po 4 mecze).
2. **Powtórzenia:** żaden mecz nie występuje dwa razy i żaden nie brakuje.
3. **Warunki twarde H1–H6.**
4. **Warunki miękkie:** liczbę przerw (dwa kolejne mecze drużyny u siebie albo dwa kolejne na wyjeździe) i warunki z katalogu punktowanego.

Zasady oceny pojedynczego testu:

- **Limit czasu:** 20 sekund na K3, K4 i K23, 10 sekund na test 8 drużyn i 60 sekund na pozostałe testy ligi 16 drużyn. Limit obejmuje cały czas działania programu, łącznie z uruchomieniem. Liczy się wynik zapisany przed upływem limitu; po jego upływie program jest zatrzymywany. Program dostaje 2 rdzenie i 1 GB pamięci (więcej w sekcji „Zasady techniczne i oddanie rozwiązania”).
- **Wynik poprawny:** terminarz bez naruszenia warunków twardych albo słusznie zgłoszona sprzeczność.
- **Wynik błędny:** naruszony warunek twardy, brak wyniku albo wynik niezgodny z formatem, `UNKNOWN` albo `INFEASIBLE_PROVEN` dla testu, który ma rozwiązanie. W teście bazowym liczy się do bramki (opis w sekcji o punktacji), a w teście punktowym daje 0 pkt za ten test. Fałszywie zgłoszona sprzeczność w teście z ocenianymi warunkami (pole `scored`) dodatkowo odejmuje punkty (opis w sekcji o punktacji).
- **Testy jawne** z odpowiedziami są razem z walidatorem w pakiecie dla zespołów (przycisk „Pobierz pakiet dla zespołów” na tablicy wyników), żebyście mogli sprawdzać swoje wyniki tak samo jak jury.
- **Testy ukryte** służą do oceny. Są tego samego rodzaju co jawne, ale z innymi danymi i innymi układami wyborów telewizji. Dotyczy to testów z katalogu i 5 prywatnych testów bazowych do sprawdzenia końcowego. Wśród testów ukrytych są testy bez rozwiązania.

### Sprawdzanie na bieżąco przez API

Przez cały hackathon możecie sprawdzać swój program w API jury, tyle razy, ile chcecie. Działa to tak:

1. **Program pobiera test:** `GET /task?kind=base` albo kod warunku z katalogu, np. `kind=L1` dla ligi 16 drużyn lub `kind=K5`. Dostaje dane testu w zwykłym formacie i jednorazowy token.
2. **Przed upływem `ttl_seconds`** program odsyła wynik przez `POST /result?token=…`. Limit API obejmuje transmisję i obliczenia. Wynosi 20 s dla K3, K4 i K23 oraz 60 s dla pozostałych testów. Przykładowy klient zostawia odpowiednio 1 s i 5 s na przesłanie wyniku. Przy wolnym połączeniu zakończcie obliczenia wcześniej. W ocenie końcowej jury mierzy czas programu w kontenerze.
3. **API od razu odpowiada,** czy test jest zaliczony, a jeśli nie, co jest nie tak, np. „H5: Legia and Polonia both at home in round 4”.
4. **`GET /status` pokazuje,** które testy już zaliczyliście i czy macie już flagę.

API podaje testy tego samego rodzaju co jawne, ale inne: ich odpowiedzi nie są nigdzie opublikowane. Każde pobranie daje też inną wersję testu: zmienione nazwy drużyn i identyfikatory warunków oraz inna kolejność list w danych. Numeracja kolejek się nie zmienia, bo od kolejności kolejek zależą serie i przerwy, a więc sama łamigłówka. Test zalicza więc tylko działający program.

- Zespół rejestruje się przez link od organizatora (kod QR na prezentacji) i od razu dostaje własny klucz. Podawajcie klucz w nagłówku `X-API-Key`. Obowiązuje średnio jedno zapytanie na sekundę na zespół, z krótką serią do trzech zapytań.
- Ten sam walidator, którego używa API, udostępniamy też do uruchomienia u siebie. To osobny, lekki program bez solvera, który dla uszkodzonego pliku wyniku zgłasza czytelny błąd zamiast się wywracać. Daje te same odpowiedzi, więc możecie pracować także wtedy, gdy API jest niedostępne.
- Wyniki z API to podgląd. O punktach decyduje ocena końcowa na zamrożonym kodzie.

## Etap 2 · dodatkowe 65 punktów

Zachowujecie dotychczasową flagę i wyniki w API. W sobotę dochodzą trzy warunki automatyczne (+40 pkt) oraz rozszerzona ocena kodu i testów (+25 pkt). W niedzielę pozostaje czas na poprawki, testy i dokumentację. Nie wprowadzamy wtedy nowych wymagań.

- **K3** obejmuje ligi 16, 20 i 24 drużyn, także 24 drużyny z rewanżami. Minimalizujcie łączną liczbę przerw w całym sezonie.
- **K4** obejmuje 9, 17 i 25 drużyn. Przy N drużynach nieparzystych runda ma N kolejek i (N−1)/2 meczów w kolejce. W dwóch rundach pauzy i mecze powtarzają się po N kolejkach, a gospodarze zamieniają się z gośćmi. Poprawny terminarz daje pełną ocenę.
- **K23** obejmuje jedną rundę dla 16 lub 25 drużyn. Dane mają `mode="in_season"`. Pole `previous_schedule` to lista meczów w formacie `matches`. Pierwszych `played_rounds` kolejek (6) nie wolno zmieniać. Zachowajcie gospodarzy, pary, kolejki i pauzy w tej części. Pole `new_tv_picks` ma ten sam format co `tv_picks`. Obie listy obowiązują łącznie. Pole `home_forbidden` obejmuje nowe zamknięcie stadionu. Oddajcie cały sezon, w tym rozegrane mecze. Dla każdej pary porównujemy numer kolejki i gospodarza z poprzednim terminarzem. Zmiana jednego lub obu pól liczy się jako jedna zmiana. Kolejność listy nie ma znaczenia.
- W każdym z tych testów obowiązują wszystkie podane ograniczenia twarde, również grupy bezpieczeństwa, zakazy gry u siebie i minimalne odstępy między meczami. Dane przykładowe są w katalogach `tests/K3`, `tests/K4` i `tests/K23`.

**Skala K3 i K23.** Poprawny terminarz daje co najmniej 20% oceny testu. Pozostałe 80% zależy od liczby przerw (K3) albo zmienionych meczów (K23). Jury zamraża punkt odniesienia B i osiągalny cel T przed oceną. Cel jest wynikiem osiągniętym przez jury i nie zawsze ma dowód optymalności. Dla wyniku X ocena wynosi `0,2 + 0,8 × max(0, min(1, (B − X) / (B − T)))`. Przykładowo B = 60, T = 20 i X = 30 dają 0,8. Błędy, brak wyniku i fałszywa sprzeczność podlegają zwykłym zasadom poniżej. Walidator sam oblicza X. W testach jawnych wartości B i T są w `breaks` lub `changes` w pliku odpowiedzi jury (pola `baseline` i `target`).

## Punktacja

Zadanie bazowe nie daje punktów, tylko decyduje, czy zespół w ogóle może je zdobywać. Wszystkie punkty pochodzą z katalogu warunków punktowanych.

| Część | Ocena | Maksimum |
| --- | --- | --- |
| Faza kwalifikacyjna (zadanie bazowe): wariant 1-rundowy, 8 drużyn | automatyczna, zaliczone albo nie | flaga, 0 pkt |
| Faza ligowa K1, K5–K8, K13–K20: skala, jakość, dodatkowe warunki, sprzeczność | automatyczna | 110 |
| Faza ligowa L1, L2, L4, L5: liga 16 drużyn | automatyczna | 45 |
| Etap 2 · K3, K4, K23 | automatyczna | 40 |
| K31–K33 · aplikacja, kod z dokumentacją i testy | jury | 55 |
| **Razem** |  | **250** |

Warunki K9–K12, K21, K22, K24–K30, L3 i L6 (razem 160 pkt) nie mają testów na tym hackathonie. Pełny katalog ma 410 pkt.

### Faza kwalifikacyjna (zadanie bazowe)

- **5 jawnych testów bazowych.** Publikujemy je razem z poprawnymi odpowiedziami, żebyście mogli sprawdzać program u siebie. Trzy testy mają rozwiązanie, a dwa nie: jeden to łamigłówka z wyborami telewizji (jak w przykładzie wyżej), drugi wynika z bezpieczeństwa albo z limitu serii. Dla nich poprawną odpowiedzią jest `INFEASIBLE_PROVEN`.
- **Flagę zdobywacie sami w trakcie hackathonu.** Gdy Wasz program zaliczy przez API każdy test bazowy co najmniej raz, zdobywacie flagę i widać ją na tablicy wyników. Flaga to podgląd i kryterium przy remisie; o punktach decyduje sprawdzenie końcowe.
- **Na koniec sprawdzamy jeszcze raz.** Po zamrożeniu kodu jury uruchamia Wasz program na 5 prywatnych testach bazowych tego samego rodzaju co jawne (3 z rozwiązaniem, 2 bez), z limitem czasu z karty. Testów jawnych do tego nie używamy, bo ich odpowiedzi są opublikowane. Działający program przejdzie bez niespodzianek, a jury wyłapie błędy wprowadzone później, np. przy dodawaniu warunków z katalogu.
- **Wynik końcowego sprawdzenia decyduje o punktach z katalogu, także o ocenie jury (K31–K33):**

| Zaliczone testy bazowe na koniec | Punkty z katalogu |
| --- | --- |
| 5 z 5 | 100% |
| 4 z 5, w tym oba testy bez rozwiązania | 50% |
| mniej albo bez któregoś testu bez rozwiązania | 0 |

Jeden błąd kosztuje więc dużo, ale nie wszystko. Testów bez rozwiązania nie da się pominąć: rozpoznawanie sprzeczności jest częścią zadania bazowego.

### Jak liczymy punkty z katalogu

- **Punkty za warunek = jego wartość × odsetek zaliczonych testów tego warunku.** Warunek za 10 pkt zaliczony w 3 z 4 testów daje 7,5 pkt. Każdy warunek ma własne testy punktowe: po 2 jawne w pakiecie i po 4 ukryte w ocenie końcowej; warunki jakości (K5–K12) liczymy też na tych testach bazowych, które mają je w polu `scored`. Każdy test podaje w polu `scored`, które warunki ocenia. K5 i K9 nigdy nie są oceniane w tym samym teście, bo się wykluczają.
- **Warunki optymalizacyjne K5 i L5** oceniamy na skali. Punkt odniesienia to wynik prostego programu jury (pierwszy znaleziony poprawny terminarz), a cel to najlepszy wynik znany jury. Wynik nie gorszy od celu daje pełne punkty, wynik nie lepszy od odniesienia daje 0, a wynik pomiędzy proporcjonalną (liniową) część. Przykład: odniesienie 24 przerwy, cel 18, Wasz wynik 20, więc dostajecie 4/6 wartości warunku w tym teście. Gdy odniesienie jest równe celowi, wynik nie gorszy od celu daje pełne punkty, a gorszy 0.
- **Złamany warunek twardy** H1–H6 (albo dodatkowy warunek twardy z danego testu) oznacza 0 pkt z tego testu za wszystkie warunki.
- **Fałszywa sprzeczność:** `INFEASIBLE_PROVEN` w teście z ocenianymi warunkami (także bazowym), który ma rozwiązanie, liczy się jako −1 zamiast 0 przy wyliczaniu odsetka zaliczonych testów każdego ocenianego w nim warunku. Punkty za warunek nie spadają poniżej 0. Przykład: 4 testy, 3 zaliczone, 1 fałszywa sprzeczność, więc (3 − 1) / 4 = 50%. Niepewny wynik zgłaszajcie jako `UNKNOWN`.
- **Poziomy trudności:** ★ 5 pkt, ★★ 10 pkt, ★★★ 15 pkt, ★★★★ 20 pkt.

### Remis i tablica wyników

- **Remis:** decyduje więcej punktów z części automatycznej katalogu (K1–K30 i L1–L6), potem ocena aplikacji (K31), potem ocena kodu i dokumentacji (K32), ocena testów (K33), na końcu wcześniejsze zdobycie flagi w API.
- **Tablica wyników:** w trakcie hackathonu pokazuje flagę każdego zespołu i punkty zdobyte przez API, żebyście widzieli swoją pozycję. Punkty końcowe mogą się od niej różnić, bo liczymy je na testach ukrytych.

## Faza ligowa: katalog warunków punktowanych

Faza ligowa to katalog 38 warunków w ośmiu grupach. Jak w lidze punkty zbiera się z wielu spotkań, a wygrywa ten, kto ma ich najwięcej. Każdy warunek jest niezależny: można zbierać punkty w dowolnej kolejności i w dowolnym zestawie.

**Zakres tego hackathonu.** K1, K3–K8, K13–K20, K23, L1, L2, L4 i L5 dają do 195 pkt. Za K31–K33 jury przyznaje do 55 pkt. Warunki oznaczone „bez testów” nie dają punktów.

### Skala i struktura (35 pkt)

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| K1 | Wariant 2-rundowy: 14 kolejek, wiosna jest lustrem jesieni | ★★ | 10 |
| K3 | Najmniej przerw w dużej lidze w limicie czasu (opt.) | ★★★ | 15 |
| K4 | Liga nieparzysta z pauzami. W każdej kolejce pauzuje jedna drużyna i każda pauzuje raz na rundę | ★★ | 10 |

Dawny warunek K2 (liga 16 drużyn) przeszedł do osobnej grupy jako L1.

### Liga 16 drużyn (75 pkt)

Ta grupa pokazuje zadanie w skali prawdziwej ligi. Scenariusz:

- 16 drużyn: 15 kolejek po 8 meczów w wariancie 1-rundowym albo 30 kolejek w 2-rundowym;
- telewizja wybiera mecze w części kolejek, a w warunku L3 jeden mecz w każdej kolejce;
- pary bezpieczeństwa z miast, w których grają dwa kluby: Legia–Polonia (Warszawa), Wisła–Cracovia (Kraków), ŁKS–Widzew (Łódź);
- grupa trzech klubów ze Śląska (np. Górnik Zabrze, Piast Gliwice, Ruch Chorzów), z których w jednej kolejce gospodarzami mogą być najwyżej dwa. Limit jeden byłby niewykonalny w wariancie 2-rundowym: lustro odwraca gospodarzy, więc jeśli jesienią w danej kolejce u siebie gra jedna z trzech drużyn, to w lustrzanej kolejce wiosną grają u siebie dwie. Dla prostoty limit dwa obowiązuje w obu wariantach.

Nazwy klubów są przykładowe; testy mogą używać innych drużyn. Testy tej grupy korzystają z tych samych pól danych co zadanie bazowe i pozostałe warunki katalogu.

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| L1 | 16 drużyn, 1 runda (15 kolejek), warunki H1–H6 | ★★ | 10 |
| L2 | 16 drużyn, 2 rundy (30 kolejek, wiosna jako lustro jesieni) | ★★ | 10 |
| L3 | Wybór telewizji w każdej kolejce (15 albo 30 wyborów) | ★★ | 10, bez testów |
| L4 | Bezpieczeństwo w kilku miastach: trzy pary i grupa śląska | ★★ | 10 |
| L5 | Jak najmniej przerw w teście ligowym (opt.) | ★★★ | 15 |
| L6 | Test ligowy: wszystko naraz, a do tego zamknięte stadiony, mecze pucharowe i życzenia klubów (opt.: najpierw najmniej przerw, potem najmniej niespełnionych życzeń) | ★★★★ | 20, bez testów |

Najlepszy znany wynik dla L5 jury wylicza przed hackathonem, bez limitu czasu.

### Jakość terminarza (60 pkt)

Te warunki są miękkie: ich naruszenie nie psuje terminarza, ale nie daje punktów.

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| K5 | Najmniejsza możliwa liczba przerw (opt.) | ★★ | 10 |
| K6 | Łagodny początek i koniec: żadna drużyna nie ma przerwy między kolejkami 1 i 2 ani między dwiema ostatnimi kolejkami sezonu | ★ | 5 |
| K7 | Sprawiedliwość: żadna drużyna nie ma więcej przerw niż limit podany w danych | ★★ | 10 |
| K8 | Równowaga: w pierwszej i drugiej połowie każdej rundy każda drużyna ma różnicę meczów u siebie i na wyjeździe najwyżej 1 (pierwsza połowa to połowa kolejek rundy zaokrąglona w dół) | ★ | 5 |
| K9 | Brak przerw na styku rund: w wariancie 2-rundowym żadna drużyna nie gra w kolejkach 7 i 8 dwa razy u siebie ani dwa razy na wyjeździe. Kłóci się z K5: przy 8 drużynach bez innych warunków minimum to 18 przerw, a bez przerw na styku co najmniej 24, więc trzeba wybrać | ★ | 5, bez testów |
| K10 | Rozłożenie meczów czołówki: najwyżej jeden mecz z listy top\_matches w kolejce | ★★ | 10, bez testów |
| K11 | Życzenia klubów: jak najwięcej spełnionych życzeń gry u siebie albo na wyjeździe (opt.) | ★★ | 10, bez testów |
| K12 | Łagodny start beniaminka: w 1. kolejce gra u siebie z drużyną z dolnej połowy tabeli poprzedniego sezonu (według previous\_standings; beniaminków w tej tabeli nie ma i ich nie liczymy) | ★ | 5, bez testów |

### Dodatkowe warunki twarde (45 pkt)

W testach tych warunków dochodzą one do H1–H6 i ich złamanie daje 0 pkt z testu.

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| K13 | Zakaz gry u siebie we wskazanych kolejkach (remont, koncert, mecz pucharowy na wyjeździe) | ★ | 5 |
| K14 | Nakaz gry u siebie we wskazanych kolejkach (puchary, mecz otwarcia) | ★ | 5 |
| K15 | Mecz zakazany we wskazanych kolejkach | ★ | 5 |
| K16 | Mecze rozdzielone: dwa mecze oddalone co najmniej o podaną liczbę kolejek; w wariancie 2-rundowym dotyczy każdego wystąpienia obu meczów, także rewanży | ★★ | 10 |
| K17 | Grupy bezpieczeństwa: w grupie 3 lub więcej drużyn najwyżej podana liczba gospodarzy w kolejce. W wariancie 2-rundowym limit musi wynosić co najmniej połowę grupy zaokrągloną w górę (dla 3 drużyn: 2), bo lustro odwraca gospodarzy; niższy limit oznacza test bez rozwiązania | ★★ | 10 |
| K18 | Inna długość serii: maksymalna seria podana w danych (np. 2 zamiast 3) | ★★ | 10 |

### Sprzeczność (45 pkt)

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| K19 | W teście bez rozwiązania program wskazuje warunki, które rzeczywiście się wykluczają; zbiór musi być mniejszy niż lista wszystkich warunków testu | ★★ | 10 |
| K20 | Wskazany zbiór jest nieredukowalny: po usunięciu dowolnego z jego warunków terminarz istnieje (nie musi to być najmniejszy możliwy zbiór) | ★★★ | 15 |
| K21 | Propozycja naprawy: najmniejsza liczba warunków do usunięcia, żeby terminarz istniał, wraz z tym terminarzem; usuwać można tylko wybory telewizji i pary bezpieczeństwa, każdy usunięty warunek kosztuje 1 (opt.) | ★★★★ | 20, bez testów |

Warunki testu to pozycje danych z identyfikatorem, które są warunkami twardymi: wybory telewizji, pary i grupy bezpieczeństwa oraz dodatkowe warunki twarde (K13–K17). Tylko je można „usunąć” w rozumieniu K19–K21. Kody reguł (np. `H6`) można dopisać do pola `conflict` dla czytelności; walidator ich nie liczy ani przy porównaniu wielkości zbioru, ani przy sprawdzaniu nieredukowalności. Identyfikatory powtórzone liczymy raz.

### Zmiany w trakcie sezonu (60 pkt)

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| K22 | Nowy wybór telewizji w trakcie sezonu: poprawny terminarz bez zmian w rozegranych kolejkach | ★★ | 10, bez testów |
| K23 | Zamknięcie stadionu i nowy wybór telewizji po sześciu kolejkach. Jak najmniej zmienionych meczów (opt.) | ★★★ | 15 |
| K24 | Wycofanie drużyny: poprawny terminarz pozostałych drużyn, pauzy dozwolone | ★★ | 10, bez testów |
| K25 | Jak K24: najpierw najmniej kolejek, potem najmniej zmienionych meczów (opt.) | ★★★ | 15, bez testów |
| K26 | Zamiana dwóch kolejek albo przełożenie meczu z wykryciem konfliktów | ★★ | 10, bez testów |

**Tryb zmiany w sezonie.** Testy warunków K22–K26 mają w danych `"mode": "in_season"`. W tym trybie kolejki rozegrane (`played_rounds`) są ustalone i nie wolno ich zmieniać. Mecz liczymy jako zmieniony, jeśli ma inną kolejkę albo innego gospodarza niż w poprzednim terminarzu. Po zakończeniu jesieni lustro wyznacza całą wiosnę, więc zmiana może wymagać odstępstwa od lustra, np. tego samego gospodarza w obu meczach pary. Tak zdarzało się w prawdziwych terminarzach. W tym trybie takie odstępstwo jest dozwolone (wyjątek od lustra i od H3) i liczy się jako zmieniony mecz. K24 i K25 dodatkowo korzystają z `allow_byes`, bo po wycofaniu drużyny pojawiają się pauzy.

### Dodatki (35 pkt)

| Kod | Warunek | Poziom | Pkt |
| --- | --- | --- | --- |
| K27 | Obsada sędziów: sędzia nie prowadzi meczu drużyny ze swojego miasta, najwyżej jeden mecz w kolejce, nie w kolejkach niedostępności | ★★ | 10, bez testów |
| K28 | Wyrównana obsada: różnica między najczęściej a najrzadziej obsadzanym sędzią najwyżej 1 mecz, ten sam sędzia nie prowadzi tej samej drużyny w dwóch kolejnych kolejkach | ★★ | 10, bez testów |
| K29 | Godziny meczów: każdy mecz ma godzinę z dozwolonej listy, a na stadionach bez oświetlenia nie później niż podano w danych; w jednej kolejce najwyżej 2 mecze o tej samej godzinie | ★★ | 10, bez testów |
| K30 | Trzy warianty terminarza, każde dwa różnią się w co najmniej 10% meczów (mecz się różni, jeśli ma inną kolejkę albo innego gospodarza; 10% zaokrąglamy w górę: 3 z 28, 6 z 56) | ★ | 5, bez testów |

### Produkt (55 pkt, ocena jury)

| Kod | Element | Pkt |
| --- | --- | --- |
| K31 | Aplikacja dla operatora na 10-minutowym pokazie według scenariusza jury: wprowadzenie wyboru telewizji i przeliczenie (5), czytelny raport sprzeczności (5), widok terminarza i macierzy dom–wyjazd (5), eksport do CSV lub XLSX (5) | do 20 |
| K32 | Uruchomienie według instrukcji (4), podział odpowiedzialności w kodzie (4), łatwość dodania reguły (4), diagnostyka błędów (3), czytelność (3), dokumentacja i licencja (2) | do 20 |
| K33 | Po 3 pkt za testy reguł, testy integracyjne całego programu, przypadki brzegowe i sprzeczne, testy generatywne lub własności oraz wykrywanie spadków wydajności | do 15 |

Dla K33 dołączcie polecenie uruchomienia testów. W każdej kategorii dostajecie po punkcie za powtarzalne uruchomienie, sprawdzenie oczekiwanego wyniku i pokazanie konkretnego błędu, który test wykrywa. Przy testach losowych podajcie ziarno.

### Dane i wynik dla warunków punktowanych

Testy punktowe zawierają dodatkowe pola danych. Program, który ich nie obsługuje, może je pominąć, ale wtedy nie zdobędzie punktów za dany warunek. Pola opisuje tabela niżej, a przykłady dla warunków z testami są w testach jawnych w pakiecie dla zespołów.

| Kod | Pole w danych | Przykład |
| --- | --- | --- |
| K1 | `legs` | `"legs": 2` |
| K7 | `max_breaks_per_team` | `"max_breaks_per_team": 2` |
| K9 | `–` | brak dodatkowych pól |
| K10 | `top_matches` | `"top_matches": [["Legia", "Lech"], ["Legia", "Rakow"]]` |
| K11 | `home_wishes` | `{"id": "W1", "team": "Lech", "round": 5, "at_home": true}` |
| K12 | `previous_standings`, `promoted` | `"previous_standings": {"Legia": 1, "Lech": 2}`, `"promoted": ["Gornik"]` |
| K13 | `home_forbidden` | `{"id": "Z1", "team": "Lech", "rounds": [4, 5, 6]}` |
| K14 | `home_required` | `{"id": "N1", "team": "Legia", "rounds": [1]}` |
| K15 | `forbidden_match` | `{"id": "M1", "teams": ["Legia", "Polonia"], "rounds": [2]}` |
| K16 | `separated_matches` | `{"id": "R1", "matches": [["Legia", "Lech"], ["Polonia", "Wisla"]], "min_gap": 2}` |
| K17 | `security_groups` | `{"id": "G1", "teams": ["Legia", "Polonia", "Lech"], "max_home": 2}` |
| K18 | `max_streak` | `"max_streak": 2` |
| K22–K26 | `mode`, `previous_schedule`, `played_rounds` oraz `new_tv_picks`, `withdrawn` albo `change` | `"change": {"type": "swap_rounds", "rounds": [5, 6]}` albo `{"type": "move_match", "teams": ["Legia", "Lech"], "round": 7}` |
| K27–K28 | `referees`, `team_cities` | `{"id": "S1", "city": "Warszawa", "unavailable_rounds": [3]}` |
| K29 | `allowed_times`, `latest_kickoff` | `"allowed_times": ["12:30", "15:00", "17:30", "20:00"]`, `"latest_kickoff": {"Gornik": {"6": "13:00"}}` |

Pola `home_wishes`, `home_forbidden`, `home_required`, `forbidden_match`, `separated_matches`, `security_groups` i `referees` są listami obiektów; tabela pokazuje jedną pozycję takiej listy. Pary drużyn w `forbidden_match`, `separated_matches` i `top_matches` są nieuporządkowane: kolejność nazw nie wskazuje gospodarza.

Wartość min\_gap równa 2 w K16 oznacza, że mecze nie mogą być w tej samej ani w sąsiedniej kolejce. Najpóźniejsze godziny rozpoczęcia w K29 wylicza organizator z godziny zachodu słońca, więc zespoły nie muszą go liczyć.

Dodatkowe pola wyniku:

| Kod | Pole w wyniku | Znaczenie |
| --- | --- | --- |
| K21 | `repair` | warunki do usunięcia (`remove`) i terminarz po ich usunięciu |
| K27–K28 | `referee` przy każdym meczu | identyfikator sędziego |
| K29 | `kickoff` przy każdym meczu | godzina rozpoczęcia |
| K30 | `variants` | lista trzech terminarzy, od najlepszego |

## Zasady techniczne i oddanie rozwiązania

- **Technologia:** dowolny język i metoda (solver, heurystyka, własny algorytm). Wolno używać wyłącznie bibliotek open source.
- **Uruchomienie:** program musi dać się uruchomić jednym poleceniem z dwoma parametrami: plik z danymi i plik na wynik, np. `solve --input data.json --output result.json`. Rodzaj testu wynika z danych (pola scored i mode).
- **Środowisko oceny:** jury uruchamia program w kontenerze Linux (Docker) bez dostępu do sieci, z limitem 2 rdzeni, 1 GB pamięci i 128 procesów, jako użytkownik o UID 10000. System plików jest tylko do odczytu: zapisywać można wyłącznie w `/tmp` (do 64 MB) i w katalogu pliku wyniku (do 4 MB). Punkt wejścia obrazu przyjmuje parametry `--input` i `--output`. Program nie może korzystać z usług zewnętrznych. Wynik zapisujcie atomowo: najpierw plik tymczasowy w katalogu pliku wyniku, potem zmiana nazwy (pliku z `/tmp` nie da się tam przenieść samą zmianą nazwy). Po upływie limitu czasu liczy się plik, który już istnieje.
- **Licencja:** MIT albo Apache 2.0, tak żeby PZPN mógł dalej rozwijać rozwiązanie.

Do oddania:

1. repozytorium z kodem, instrukcją uruchomienia i plikiem Dockerfile, z którego jury zbuduje obraz do oceny;
2. wyniki dla wszystkich testów jawnych;
3. prezentacja do 10 minut z pokazem aplikacji według scenariusza jury.

Harmonogram:

| Etap | Termin |
| --- | --- |
| Odprawa, omówienie wyzwań i start; karta, walidator i testy jawne w pakiecie na tablicy wyników | piątek 11 grudnia, ok. 19:00 |
| Etap 2 i praca nad rozwiązaniami | sobota 12 grudnia, 8:00–22:00 |
| Zamrożenie kodu | niedziela 13 grudnia, ok. 12:00 |
| Ocena na testach ukrytych, prezentacje i ogłoszenie wyników | niedziela 13 grudnia, do ok. 15:00 |

Wielkość zespołów i pozostałe zasady wydarzenia opisuje regulamin: luma.com/arupmmig. Pytania o zadanie zadawajcie organizatorom.

## Słowniczek

| Pojęcie | Znaczenie |
| --- | --- |
| Kolejka | jeden termin gier; każda drużyna gra w nim jeden mecz |
| Runda | w wariancie 2-rundowym: kolejki 1–7 albo 8–14 |
| Gospodarz | drużyna, która gra u siebie |
| Wybór telewizji | mecz, który telewizja chce pokazać w określonej kolejce |
| Warunek twardy | musi być spełniony, inaczej terminarz jest niepoprawny |
| Warunek miękki | można go naruszyć, ale jego spełnienie daje punkty z katalogu |
| Seria | kolejne mecze drużyny u siebie albo kolejne na wyjeździe |
| Przerwa | dwa kolejne mecze drużyny u siebie albo dwa kolejne na wyjeździe |
| Pauza | kolejka, w której drużyna nie gra (tylko gdy dane mają allow\_byes: K4, K23, K24 i K25); przerywa serię i nie jest przerwą |
| Sprzeczność | sytuacja, w której żaden terminarz nie spełnia wszystkich warunków naraz |
| Walidator | program jury, który sprawdza wynik i liczy punkty |
| Test jawny / ukryty | dane opublikowane przed hackathonem / dane znane tylko jury, użyte do oceny |
| Tryb zmiany w sezonie | test, w którym część kolejek jest już rozegrana, a program poprawia resztę terminarza (K22–K26) |
| Lustro | wiosna powtarza jesień w tej samej kolejności, z zamienionymi gospodarzami |
| Faza kwalifikacyjna | zadanie bazowe; jej zaliczenie daje flagę i otwiera zbieranie punktów |
| Faza ligowa | katalog warunków punktowanych (K1–K33, L1–L6) |
