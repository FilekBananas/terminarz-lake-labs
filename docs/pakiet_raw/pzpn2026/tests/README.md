# Testy jawne

Plik wygenerowany przez `python -m jury.generate`; nie edytować ręcznie.

Katalog `base/` to faza kwalifikacyjna (5 testów: 3 z rozwiązaniem, 2 bez). Pozostałe katalogi odpowiadają warunkom z katalogu punktowanego. Każdy test to `<nazwa>.input.json` (dane) i `<nazwa>.expected.json` (odpowiedź jury: status, terminarz wzorcowy albo minimalne konflikty). Sprawdzenie wyniku:

```
python -m validator --input tests/K13/K13_01.input.json --output result.json --expected tests/K13/K13_01.expected.json
```

Kolumna „Przerwy”: odniesienie (pierwszy terminarz znaleziony przez prosty program jury) i cel (najlepszy wynik jury); „(?)” oznacza cel nieudowodniony jako optimum. Skala dotyczy warunków K3, K5 i L5. W K23 analogiczną skalę dla liczby zmienionych meczów podaje pole changes w pliku odpowiedzi. Wyniki etapu 2 są zamrożone w plikach. Ponowne generowanie może zmienić cele.

| Test | Drużyny / rundy | Oceniane | Status | Przerwy: odniesienie → cel | Opis |
|---|---|---|---|---|---|
| [base_01](base/base_01.input.json) | 8 / 1 | K5, K6 | rozwiązanie | 18 → 6 | Przykład z karty: dwa wybory telewizji (jeden ze wskazanym gospodarzem) i para bezpieczeństwa Legia-Polonia. |
| [base_02](base/base_02.input.json) | 8 / 1 | K5, K7 | rozwiązanie | 22 → 8 | Sześć wyborów telewizji (trzy ze wskazanym gospodarzem) i dwie pary bezpieczeństwa. |
| [base_03](base/base_03.input.json) | 8 / 1 | K8 | rozwiązanie | 14 → 10 | Ciasny układ: 12 z 28 meczów wybranych przez telewizję, połowa ze wskazanym gospodarzem, i dwie pary bezpieczeństwa; większość terminarzy odpada. |
| [base_04](base/base_04.input.json) | 8 / 1 | – | brak rozwiązania | – | Łamigłówka z wyborami telewizji (bez rozwiązania): trzy mecze wybrane w 6. kolejce zostawiają parę Polonia-Gornik, która musiałaby zagrać właśnie wtedy, a telewizja chce jej meczu w 2. kolejce. |
| [base_05](base/base_05.input.json) | 8 / 1 | – | brak rozwiązania | – | Bez rozwiązania, wymaga wnioskowania: w 4. kolejce Gornik może zagrać już tylko z Polonią (z Lechem, Wislą i Rakowem grał wcześniej, a Legia, Pogon i Jagiellonia grają mecze wybrane przez telewizję). Legia gra wtedy u siebie, więc przez parę bezpieczeństwa Legia-Polonia gospodarzem musi być Gornik, a on gra u siebie już w kolejkach 1-3 (seria 4 meczów u siebie). |
| [K1_01](K1/K1_01.input.json) | 8 / 2 | K1 | rozwiązanie | 52 → 22 | Dwie rundy z lustrem: po trzy wybory telewizji jesienią i wiosną (wiosenny ustala też mecz jesienny) i dwie pary bezpieczeństwa (w każdej kolejce gospodarzem jest dokładnie jedna z pary). |
| [K1_02](K1/K1_02.input.json) | 8 / 2 | K1 | brak rozwiązania | – | Bez rozwiązania przez lustro: Legia gra na wyjeździe w kolejkach 1-2, więc u siebie w 8-9, a telewizja chce jej meczów u siebie w kolejkach 6-7; seria 4 meczów u siebie na styku rund. |
| [K3_01](K3/K3_01.input.json) | 16 / 1 | K3 | rozwiązanie | 100 → 26 (?) | Minimalizacja przerw (16 drużyn). |
| [K3_02](K3/K3_02.input.json) | 24 / 2 | K3 | rozwiązanie | 414 → 166 (?) | Minimalizacja przerw (24 drużyn). |
| [K4_01](K4/K4_01.input.json) | 9 / 1 | K4 | rozwiązanie | – | Liga z pauzami (9 drużyn). |
| [K4_02](K4/K4_02.input.json) | 25 / 2 | K4 | rozwiązanie | – | Liga z pauzami (25 drużyn). |
| [K5_01](K5/K5_01.input.json) | 8 / 1 | K5 | rozwiązanie | 20 → 6 | Warunek K5 (jak najmniej przerw): 4 wybory telewizji i 1 para bezpieczeństwa. |
| [K5_02](K5/K5_02.input.json) | 8 / 1 | K5 | rozwiązanie | 18 → 6 | Warunek K5 (jak najmniej przerw): 8 wyborów telewizji i 2 pary bezpieczeństwa. |
| [K6_01](K6/K6_01.input.json) | 8 / 1 | K6 | rozwiązanie | 22 → 6 | Warunek K6 (bez przerw między kolejkami 1-2 i 6-7): 4 wybory telewizji i 1 para bezpieczeństwa. |
| [K6_02](K6/K6_02.input.json) | 8 / 1 | K6 | rozwiązanie | 20 → 8 | Warunek K6 (bez przerw między kolejkami 1-2 i 6-7): 8 wyborów telewizji i 2 pary bezpieczeństwa. |
| [K7_01](K7/K7_01.input.json) | 8 / 1 | K7 | rozwiązanie | 18 → 6 | Warunek K7 (limit przerw jednej drużyny): 4 wybory telewizji i 1 para bezpieczeństwa. |
| [K7_02](K7/K7_02.input.json) | 8 / 1 | K7 | rozwiązanie | 18 → 8 | Warunek K7 (limit przerw jednej drużyny): 8 wyborów telewizji i 2 pary bezpieczeństwa. |
| [K8_01](K8/K8_01.input.json) | 8 / 1 | K8 | rozwiązanie | 14 → 6 | Warunek K8 (równowaga dom-wyjazd w połowach rundy): 4 wybory telewizji i 1 para bezpieczeństwa. |
| [K8_02](K8/K8_02.input.json) | 8 / 1 | K8 | rozwiązanie | 24 → 8 | Warunek K8 (równowaga dom-wyjazd w połowach rundy): 8 wyborów telewizji i 2 pary bezpieczeństwa. |
| [K13_01](K13/K13_01.input.json) | 8 / 1 | K13 | rozwiązanie | 20 → 6 | Zakazy gry u siebie (remont, koncert) dla dwóch drużyn, cztery wybory telewizji i para bezpieczeństwa. |
| [K13_02](K13/K13_02.input.json) | 8 / 1 | K13 | brak rozwiązania | – | Bez rozwiązania: Legia nie może grać u siebie w kolejkach 1, 2 i 4, a w 3. kolejce telewizja chce jej meczu u Polonii; Legia grałaby 4 razy z rzędu na wyjeździe. |
| [K14_01](K14/K14_01.input.json) | 8 / 1 | K14 | rozwiązanie | 20 → 10 | Nakazy gry u siebie (puchary, mecz otwarcia) dla dwóch drużyn, cztery wybory telewizji i para bezpieczeństwa. |
| [K14_02](K14/K14_02.input.json) | 8 / 1 | K14 | brak rozwiązania | – | Bez rozwiązania: Legia i Polonia muszą grać u siebie w 3. kolejce, a są parą bezpieczeństwa. |
| [K15_01](K15/K15_01.input.json) | 8 / 1 | K15 | rozwiązanie | 22 → 6 | Dwa mecze zakazane we wskazanych kolejkach, cztery wybory telewizji i para bezpieczeństwa. |
| [K15_02](K15/K15_02.input.json) | 8 / 1 | K15 | brak rozwiązania | – | Bez rozwiązania: mecz Legia-Wisla jest zakazany w kolejkach 1-6, a w 7. kolejce telewizja chce meczu Legia-Lech; para Legia-Wisla nie ma kiedy zagrać. |
| [K16_01](K16/K16_01.input.json) | 8 / 1 | K16 | rozwiązanie | 16 → 6 | Dwie pary meczów, które muszą być rozdzielone o podaną liczbę kolejek, cztery wybory telewizji i para bezpieczeństwa. |
| [K16_02](K16/K16_02.input.json) | 8 / 1 | K16 | brak rozwiązania | – | Bez rozwiązania: mecze Legia-Lech i Polonia-Wisla muszą być oddalone o 6 kolejek, czyli grane w kolejkach 1 i 7, a w 1. kolejce Legia i Wisla grają już mecze wybrane przez telewizję. |
| [K17_01](K17/K17_01.input.json) | 8 / 1 | K17 | rozwiązanie | 18 → 10 | Grupa bezpieczeństwa trzech drużyn z jednego miasta (najwyżej 2 gospodarzy w kolejce), para bezpieczeństwa i wybory telewizji, w tym mecze u siebie dwóch drużyn grupy w tej samej kolejce (trzecia musi wtedy grać na wyjeździe). |
| [K17_02](K17/K17_02.input.json) | 8 / 2 | K17 | brak rozwiązania | – | Bez rozwiązania: dwie rundy i grupa trzech drużyn z limitem 1 gospodarza. Lustro odwraca gospodarzy, więc przy dwóch rundach limit musi wynosić co najmniej 2. |
| [K18_01](K18/K18_01.input.json) | 8 / 1 | K18 | rozwiązanie | 18 → 14 | Seria najwyżej 2 meczów u siebie albo na wyjeździe, para bezpieczeństwa i wybory telewizji, po których drużyny mają dwa mecze z rzędu w tym samym miejscu i wolną kolejkę zaraz po nich. |
| [K18_02](K18/K18_02.input.json) | 8 / 1 | K18 | brak rozwiązania | – | Bez rozwiązania przy serii najwyżej 2: Polonia gra u siebie w kolejkach 4-5, więc w 3. kolejce gra u Legii; Legia grałaby wtedy u siebie trzeci raz z rzędu. |
| [K19_01](K19/K19_01.input.json) | 8 / 1 | K19 | brak rozwiązania | – | Bez rozwiązania; sprzeczne są tylko niektóre warunki (łamigłówka w 3. kolejce), pozostałe wybory i pary nie biorą w niej udziału. |
| [K19_02](K19/K19_02.input.json) | 8 / 1 | K19 | brak rozwiązania | – | Bez rozwiązania; łańcuch: w 2. kolejce Jagiellonia może zagrać już tylko z Rakowem (z Legią, Lechem i Polonią gra w kolejkach 3-5, Wisla i Gornik oraz Pogon grają mecze telewizyjne). Wisla gra u siebie, więc przez parę bezpieczeństwa Rakow-Wisla gospodarzem jest Jagiellonia, która gra u siebie także w kolejkach 3-5. |
| [K20_01](K20/K20_01.input.json) | 8 / 1 | K20 | brak rozwiązania | – | Bez rozwiązania; łańcuch: Polonia gra u siebie w kolejkach 4-6, więc w 3. kolejce gra u Legii, a Legia gra u siebie także w kolejkach 1, 2 i 4. |
| [K20_02](K20/K20_02.input.json) | 8 / 1 | K20 | brak rozwiązania | – | Bez rozwiązania z dwóch niezależnych powodów: łamigłówka w 6. kolejce oraz Legia i Polonia (para bezpieczeństwa) u siebie w 3. kolejce. Każdy z dwóch konfliktów jest poprawną odpowiedzią. |
| [K23_01](K23/K23_01.input.json) | 16 / 1 | K23 | rozwiązanie | – | Zmiana po sześciu kolejkach (16 drużyn). |
| [K23_02](K23/K23_02.input.json) | 25 / 1 | K23 | rozwiązanie | – | Zmiana po sześciu kolejkach (25 drużyn). |
| [L1_01](L1/L1_01.input.json) | 16 / 1 | L1 | rozwiązanie | 92 → 14 | Liga 16 drużyn, jedna runda (15 kolejek): trzy pary bezpieczeństwa z miast z dwoma klubami i sześć wyborów telewizji. |
| [L1_02](L1/L1_02.input.json) | 16 / 1 | L1 | brak rozwiązania | – | Liga 16 drużyn bez rozwiązania: siedem meczów wybranych w 9. kolejce zostawia parę Slask-Korona, która musiałaby zagrać właśnie wtedy, a telewizja chce jej meczu w 3. kolejce. |
| [L2_01](L2/L2_01.input.json) | 16 / 2 | L2 | rozwiązanie | 170 → 48 (?) | Liga 16 drużyn, dwie rundy (30 kolejek, lustro): trzy pary bezpieczeństwa i po pięć wyborów telewizji jesienią i wiosną. |
| [L2_02](L2/L2_02.input.json) | 16 / 2 | L2 | brak rozwiązania | – | Liga 16 drużyn bez rozwiązania przez lustro: Legia gra na wyjeździe w kolejkach 1-2, więc u siebie w 16-17, a telewizja chce jej meczów u siebie w kolejkach 14-15. |
| [L4_01](L4/L4_01.input.json) | 16 / 1 | L4 | rozwiązanie | 86 → 16 | Bezpieczeństwo w kilku miastach: trzy pary (Warszawa, Kraków, Łódź) i grupa śląska (Gornik, Piast, Ruch; najwyżej 2 gospodarzy w kolejce). Wśród wyborów telewizji są mecze u siebie dwóch drużyn grupy w tej samej kolejce. |
| [L4_02](L4/L4_02.input.json) | 16 / 1 | L4 | rozwiązanie | 80 → 18 | Scenariusz ligowy: trzy pary bezpieczeństwa, grupa śląska i co najmniej jeden wybór telewizji w każdej z 15 kolejek, w tym mecze u siebie dwóch drużyn grupy w tej samej kolejce. |
| [L5_01](L5/L5_01.input.json) | 16 / 1 | L5 | rozwiązanie | 84 → 14 | Jak najmniej przerw w lidze 16 drużyn: trzy pary bezpieczeństwa i sześć wyborów telewizji. |
| [L5_02](L5/L5_02.input.json) | 16 / 1 | L5 | rozwiązanie | 92 → 16 | Jak najmniej przerw w lidze 16 drużyn: trzy pary bezpieczeństwa i wybór telewizji w każdej kolejce. |

Katalogi bez testów czekają na kolejne warunki z katalogu: K9, K10, K11, K12, K21, K22, K24, K25, K26, K27, K28, K29, K30, L3, L6.
