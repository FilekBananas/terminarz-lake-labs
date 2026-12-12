# Wyzwanie na 13:00 · Lech wycofuje się z ligi

W pliku `bonus.input.json` znajdziecie publiczny przykład K23_02 z trzema zmianami. Pole `played_rounds` ma wartość 10, pole `withdrawn` wskazuje klub `Lech`, a lista `scored` jest pusta. Oryginalna lista `teams` pozostaje bez zmian ze względu na historię spotkań. Wszystkie nazwy należy zachować dokładnie jak w danych, np. `LKS`.

1. Zwróćcie pełny terminarz w formacie `{"status":"FEASIBLE","matches":[...]}` z karty. Obowiązuje jedna runda, bez rewanżów. Zachowajcie wszystkie 120 meczów z kolejek 1–10 z `previous_schedule`, w tym rozegrane mecze Lecha.
2. Usuńcie 15 przyszłych spotkań Lecha. W kolejkach 11–25 każdy z pozostałych klubów może zagrać najwyżej raz w kolejce. Dozwolona jest dowolna liczba pauz w kolejce. Każda pauza przerywa serię. Każda para spośród 24 pozostałych klubów musi rozegrać dokładnie jeden mecz w całym sezonie. Łącznie zwróćcie 285 meczów.
3. Uwzględnijcie obie listy wyborów telewizji, zakazy gry u siebie, pary i grupy bezpieczeństwa, odstęp między meczami oraz limit serii. W szczególności TV99 wymaga gospodarza `Arka` w meczu z `LKS` w kolejce 13. Zakaz Z99 nie pozwala, by `Resovia` była wtedy gospodarzem.
4. Porównujemy każdą zachowaną parę z `previous_schedule`. Zmiana numeru kolejki lub gospodarza daje jedną zmianę, nawet gdy zmieniły się obie wartości. Kolejność wpisów jest dowolna. Celem jest najwyżej 11 zmian. Spróbujcie uzyskać jeszcze mniej.

Zapiszcie wynik jako JSON w kodowaniu UTF-8. Uruchomcie sprawdzarkę z katalogu paczki w Pythonie 3.10 lub nowszym, bez dodatkowych bibliotek.

```sh
python sprawdz.py wynik.json
```

Kod wyjścia 0 oznacza poprawny wynik w limicie, 1 poprawny terminarz powyżej limitu, a 2 błąd. Sprawdzarka obsługuje wyłącznie ten przykład. Wyzwanie nie ma limitu czasu obliczeń ani wpływu na klasyfikację. Nie wysyłajcie rozwiązania do API. Do zwykłych testów etapu 2 nadal używajcie oryginalnego pakietu i walidatora.
