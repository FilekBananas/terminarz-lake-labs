"""Sprawdzarka jednego dobrowolnego wyzwania. Python 3.10+."""
import argparse
import json
import sys
from pathlib import Path


def require(ok, message):
    if not ok:
        raise ValueError(message)


def pair(game):
    return frozenset((game["home"], game["away"]))


def unique_fields(items):
    obj = dict(items)
    require(len(obj) == len(items), "Powtórzona nazwa pola JSON.")
    return obj


def invalid_constant(value):
    raise ValueError(f"Niedozwolona stała JSON: {value}.")


def check(data, answer):
    club, locked = data["withdrawn"], data["played_rounds"]
    teams = set(data["teams"])
    old = {pair(g): (g["round"], g["home"]) for g in data["previous_schedule"]
           if g["round"] <= locked or club not in pair(g)}
    require(isinstance(answer, dict) and answer.get("status") == "FEASIBLE", "Wymagany status FEASIBLE.")
    games = answer.get("matches")
    require(isinstance(games, list) and len(games) == len(old), f"Wymagane {len(old)} meczów.")
    rounds = {r: {} for r in range(1, 26)}
    new = {}
    for i, g in enumerate(games, 1):
        require(isinstance(g, dict), f"Błędny mecz nr {i}.")
        r, h, a = g.get("round"), g.get("home"), g.get("away")
        require(type(r) is int and r in rounds, f"Błędna kolejka w meczu nr {i}.")
        require(isinstance(h, str) and isinstance(a, str) and h in teams and a in teams and h != a,
                f"Błędne drużyny w meczu nr {i}.")
        key = pair(g)
        require(key in old and key not in new, f"Niedozwolona lub powtórzona para {h} – {a}.")
        if r <= locked or old[key][0] <= locked:
            require(old[key] == (r, h), f"Zmiana rozegranego meczu {h} – {a}.")
        require(h not in rounds[r] and a not in rounds[r], f"Dwa mecze klubu w kolejce {r}.")
        rounds[r][h], rounds[r][a] = "H", "A"
        new[key] = (r, h)

    require(new.keys() == old.keys(), "Brakuje wymaganej pary.")
    for p in data["tv_picks"] + data["new_tv_picks"]:
        r, h = new[frozenset(p["teams"])]
        require(r == p["round"] and h == p.get("home", h), f"Niespełniony wybór {p['id']}.")
    for p in data["home_forbidden"]:
        require(all(rounds[r].get(p["team"]) != "H" for r in p["rounds"]), f"Złamany zakaz {p['id']}.")
    for r, roles in rounds.items():
        for p in data["security_pairs"] + data["security_groups"]:
            count = sum(roles.get(t) == "H" for t in p["teams"])
            require(count <= p.get("max_home", 1), f"Konflikt {p['id']} w kolejce {r}.")
    for p in data["separated_matches"]:
        first, second = (new[frozenset(match)][0] for match in p["matches"])
        require(abs(first - second) >= p["min_gap"], f"Za mały odstęp {p['id']}.")
    for team in sorted(teams):
        roles = "".join(day.get(team, "-") for day in rounds.values())
        require(all(side * (data["max_streak"] + 1) not in roles for side in "HA"),
                f"Za długa seria drużyny {team}.")
    return sum(old[key] != new[key] for key in old)


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wynik", type=Path)
    args = parser.parse_args()
    try:
        data = json.loads(Path(__file__).with_name("bonus.input.json").read_bytes())
        answer = json.loads(args.wynik.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_fields,
                            parse_constant=invalid_constant)
        changes = check(data, answer)
    except (OSError, ValueError, RecursionError) as exc:
        print(f"Błąd. {exc}")
        return 2
    print(f"Poprawny terminarz. Liczba zmian wynosi {changes}.")
    print("Cel osiągnięty!" if changes <= 11 else "Spróbujcie zejść do 11 zmian.")
    return 0 if changes <= 11 else 1


if __name__ == "__main__":
    raise SystemExit(main())
