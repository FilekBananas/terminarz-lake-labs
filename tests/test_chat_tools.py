"""Narzędzia asystenta operatora (ChatState) wywoływane bezpośrednio, bez modelu językowego i sieci.

Przykłady wykrytych błędów:
 - „Lechia” była dopasowywana do drużyny „Lech” (zawieranie liter zamiast całych słów);
 - kolejki nierozstrzygnięte w limicie czasu trafiały na listę „niemożliwe”;
 - w lidze z pauzami mecz u siebie, pauza i znów mecz u siebie liczyły się jako przerwa;
 - po zmianie listy drużyn przeliczenie „zmieniaj jak najmniej” kończyło się INVALID_INPUT;
 - dane w trybie zmiany w sezonie: przeliczenie gubiło rozegrane kolejki i nowe wybory telewizji.
"""
import pytest
from conftest import TEAMS8, league, public, violations

from app.chat import ChatState, _norm

SETTINGS = {"time_limit": 5}


def state(data, result=None, **settings):
    return ChatState(data, result, {**SETTINGS, **settings})


def key(matches):
    return {(m["round"], m["home"], m["away"]) for m in matches}


# ---------------------------------------------------------------------- nazwy drużyn
def test_norm_polish_letters_and_spaces():
    assert _norm("  ŁKS   Łódź ") == "lks lodz"
    assert _norm("Górnik Zabrze") == _norm("gornik  zabrze") == "gornik zabrze"
    assert _norm("Śląsk") == "slask" and _norm("Wisła") == "wisla"


def test_team_exact_and_normalized():
    st = state({"teams": ["Legia", "Legia II", "Górnik", "ŁKS Łódź", "Lech", "Jagiellonia"]})
    assert st.team("Legia") == "Legia" and st.team("legia") == "Legia" and st.team(" LEGIA ") == "Legia"
    assert st.team("Legia II") == "Legia II" and st.team("legia ii") == "Legia II"
    assert st.team("gornik") == "Górnik" and st.team("GÓRNIK") == "Górnik"
    assert st.team("lks lodz") == "ŁKS Łódź" and st.team("ŁKS") == "ŁKS Łódź"


def test_team_longer_name_resolves_to_most_specific_team():
    st = state({"teams": ["Legia", "Legia II", "Lech", "Górnik"]})
    assert st.team("Legia Warszawa") == "Legia"
    assert st.team("Legia II Warszawa") == "Legia II"
    assert st.team("Górnik Zabrze") == "Górnik"
    assert st.team("Lech Poznań") == "Lech"


def test_team_prefix_when_unique():
    st = state({"teams": ["Legia", "Lech", "Jagiellonia", "Pogon"]})
    assert st.team("Jagiel") == "Jagiellonia" and st.team("pog") == "Pogon"


@pytest.mark.parametrize("teams,name", [
    (["Lech", "Legia"], "Le"),                          # początek dwóch nazw
    (["Legia Warszawa", "Legia II"], "Legia"),          # część dwóch nazw
    (["Legia", "Lech", "Wisla"], "mecz Legia z Lech"),  # dwie różne drużyny w jednym napisie
    (["Lech", "Legia"], "Lechia"),                      # inny klub, nie „Lech”
    (["Lech", "Legia"], "Lechia Gdańsk"),
    (["Lech", "Legia"], "Arka"),
    (["Lech", "Legia"], ""),
    (["Lech", "Legia"], "   "),
])
def test_team_ambiguous_or_unknown_is_rejected(teams, name):
    with pytest.raises(ValueError):
        state({"teams": teams}).team(name)


def test_team_error_names_candidates():
    with pytest.raises(ValueError, match="Lech, Legia"):
        state({"teams": ["Lech", "Legia", "Wisla"]}).team("Le")


# ---------------------------------------------------------------------- dodawanie warunków
def test_ids_are_unique_across_all_condition_lists():
    st = state(league(tv_picks=[{"id": "TV1", "round": 1, "teams": ["Legia", "Lech"]},
                                {"id": "TV3", "round": 2, "teams": ["Legia", "Wisla"]}],
                      new_tv_picks=[{"id": "TV2", "round": 3, "teams": ["Legia", "Pogon"]}],
                      security_pairs=[{"id": "B1", "teams": ["Legia", "Polonia"]}]))
    assert st.dodaj_wybor_tv(4, "legia", "rakow", "Raków") == {"ok": True, "id": "TV4"}
    assert st.data["tv_picks"][-1] == {"id": "TV4", "round": 4, "teams": ["Legia", "Rakow"], "home": "Rakow"}
    assert st.dodaj_pare_bezpieczenstwa("Wisla", "Lech")["id"] == "B2"
    assert st.dodaj_zakaz_gry_u_siebie("Pogoń", [5, 3, 5])["id"] == "Z1"
    assert st.data["home_forbidden"] == [{"id": "Z1", "team": "Pogon", "rounds": [3, 5]}]
    assert st.dodaj_nakaz_gry_u_siebie("Gornik", [1])["id"] == "N1"
    st.usun_warunek("TV1")
    assert st.dodaj_wybor_tv(1, "Legia", "Lech")["id"] == "TV1"  # zwolniony numer wraca
    ids = [it["id"] for f in ("tv_picks", "new_tv_picks", "security_pairs", "home_forbidden", "home_required")
           for it in st.data[f]]
    assert len(ids) == len(set(ids)) and st.changed_data


@pytest.mark.parametrize("call", [
    lambda st: st.dodaj_wybor_tv(8, "Legia", "Lech"),            # liga 1-rundowa ma 7 kolejek
    lambda st: st.dodaj_wybor_tv(0, "Legia", "Lech"),
    lambda st: st.dodaj_wybor_tv("trzecia", "Legia", "Lech"),
    lambda st: st.dodaj_wybor_tv(2.5, "Legia", "Lech"),
    lambda st: st.dodaj_wybor_tv(3, "Legia", "legia"),           # ta sama drużyna dwa razy
    lambda st: st.dodaj_wybor_tv(3, "Legia", "Lech", "Wisla"),   # gospodarz spoza meczu
    lambda st: st.dodaj_pare_bezpieczenstwa("Lech", "Lech"),
    lambda st: st.dodaj_zakaz_gry_u_siebie("Lech", [2, 9]),
    lambda st: st.dodaj_zakaz_gry_u_siebie("Lech", []),
    lambda st: st.dodaj_nakaz_gry_u_siebie("Arka", [2]),
    lambda st: st.usun_warunek("TV9"),
])
def test_bad_request_is_rejected_and_leaves_data_untouched(call):
    """Błędne wywołanie wraca do modelu jako błąd; gdyby weszło do danych, każde kolejne
    przeliczenie kończyłoby się INVALID_INPUT, dopóki operator sam nie znajdzie wpisu."""
    raw, _ = public("base_01")
    st = state(raw)
    with pytest.raises(ValueError):
        call(st)
    assert st.data == raw and not st.changed_data and st.actions == []


def test_round_number_given_as_text_or_whole_float_is_accepted():
    st = state(league())
    st.dodaj_wybor_tv("3", "Legia", "Lech")
    st.dodaj_wybor_tv(4.0, "Legia", "Wisla")
    assert [p["round"] for p in st.data["tv_picks"]] == [3, 4]
    assert all(type(p["round"]) is int for p in st.data["tv_picks"])


def test_remove_new_tv_pick():
    st = state(league(new_tv_picks=[{"id": "NTV1", "round": 3, "teams": ["Legia", "Pogon"]}]))
    assert st.usun_warunek("NTV1") == {"ok": True} and st.data["new_tv_picks"] == []


# ---------------------------------------------------------------------- przelicz
@pytest.mark.parametrize("teams,legs", [(TEAMS8, 1), (TEAMS8, 2), (TEAMS8 + ["Widzew"], 1), (TEAMS8[:7], 2)])
def test_recalculate_stable_mode(teams, legs):
    """Tryb „zmieniaj jak najmniej” dla 1 i 2 rund, także z pauzami: bez zmian w danych nic się
    nie rusza; po nowym wyborze telewizji terminarz jest poprawny (z lustrem), a liczba
    zmienionych meczów zgadza się z niezależnym porównaniem i jest mała."""
    data = {"teams": list(teams), "legs": legs, "allow_byes": bool(len(teams) % 2)}
    st = state(data)
    first = st.przelicz()
    assert first["status"] == "FEASIBLE" and "zmienione_mecze" not in first
    before = st.result["matches"]
    again = st.przelicz()
    assert again["zmienione_mecze"] == 0 and again["wszystkie_mecze"] == len(before)
    assert key(st.result["matches"]) == key(before)

    m = before[5]  # ten sam mecz u tego samego gospodarza, ale w sąsiedniej kolejce tej samej rundy
    per_leg = st.num_rounds() // legs
    start = (m["round"] - 1) // per_leg * per_leg
    target = start + (m["round"] - start) % per_leg + 1
    st.dodaj_wybor_tv(target, m["home"], m["away"], m["home"])
    out = st.przelicz()
    assert out["status"] == "FEASIBLE"
    after = st.result["matches"]
    assert violations(st.data, st.result) == []
    assert {"round": target, "home": m["home"], "away": m["away"]} in after
    assert out["wszystkie_mecze"] == len(after) == len(before)
    assert out["zmienione_mecze"] == len(key(after) - key(before)) == len(key(before) - key(after))
    assert 0 < out["zmienione_mecze"] <= len(before) // 2
    if legs == 2:  # wiosna dalej jest lustrem jesieni
        assert {(r + per_leg, a, h) for r, h, a in key(after) if r <= per_leg} == \
               {(r, h, a) for r, h, a in key(after) if r > per_leg}
    assert "mode" not in st.data and "previous_schedule" not in st.data  # tryb nie wycieka do danych ligi


def test_recalculate_played_rounds_stay_fixed():
    st = state(dict(league(), legs=2))
    st.przelicz()
    before = st.result["matches"]
    late = next(m for m in before if m["round"] == 6)
    st.dodaj_wybor_tv(5, late["home"], late["away"])
    out = st.przelicz(rozegrane_kolejki=4)
    assert out["status"] == "FEASIBLE" and out["zmienione_mecze"] > 0
    after = st.result["matches"]
    assert {k for k in key(after) if k[0] <= 4} == {k for k in key(before) if k[0] <= 4}
    assert violations(st.data, st.result) == []


def test_recalculate_played_rounds_need_a_previous_schedule():
    st = state(league())
    with pytest.raises(ValueError, match="poprzedniego terminarza"):
        st.przelicz(rozegrane_kolejki=3)
    with pytest.raises(ValueError, match="od 0 do 6"):
        st.przelicz(rozegrane_kolejki=7)
    assert st.result is None and not st.new_result


def test_recalculate_without_stability_ignores_previous_schedule():
    st = state(league())
    st.przelicz()
    out = st.przelicz(zmieniaj_jak_najmniej=False)
    assert out["status"] == "FEASIBLE" and "zmienione_mecze" in out


def test_recalculate_after_team_list_change_does_not_use_old_schedule():
    """Poprzedni terminarz z przeglądarki dotyczy innej listy drużyn: nie może być punktem odniesienia."""
    st = state(league())
    st.przelicz()
    old = st.result
    renamed = [t if t != "Gornik" else "Widzew" for t in TEAMS8]
    for data in ({"teams": renamed, "legs": 1}, dict(league(), legs=2), {"teams": TEAMS8[:6], "legs": 1}):
        st2 = state(data, old)
        out = st2.przelicz()
        assert out["status"] == "FEASIBLE" and "zmienione_mecze" not in out
        assert violations(data, st2.result) == []


def test_recalculate_respects_in_season_data():
    """Dane ligi w trybie zmiany w sezonie: rozegrane kolejki i nowe wybory telewizji z danych
    obowiązują, a zmiany liczymy względem poprzedniego terminarza z danych."""
    raw, _ = public("K23_01")
    played = raw["played_rounds"]
    st = state(raw, None, time_limit=15)
    out = st.przelicz()
    assert out["status"] == "FEASIBLE"
    prev, after = key(raw["previous_schedule"]), key(st.result["matches"])
    assert {k for k in after if k[0] <= played} == {k for k in prev if k[0] <= played}
    assert violations(raw, st.result) == []  # w tym nowe wybory telewizji
    assert out["zmienione_mecze"] == len(after - prev) and out["wszystkie_mecze"] == len(after)
    for pick in raw["new_tv_picks"]:
        assert any(r == pick["round"] and {h, a} == set(pick["teams"]) for r, h, a in after)


def test_new_tv_picks_apply_outside_in_season_mode_too():
    """Lista new_tv_picks bez trybu sezonu: wybór i tak obowiązuje (także w naprawie i mapie kolejek)."""
    pick = {"id": "NTV1", "round": 3, "teams": ["Legia", "Pogon"], "home": "Pogon"}
    st = state(league(new_tv_picks=[pick]))
    assert st.przelicz()["status"] == "FEASIBLE"
    assert {"round": 3, "home": "Pogon", "away": "Legia"} in st.result["matches"]
    clash = league(tv_picks=[{"id": "TV1", "round": 3, "teams": ["Legia", "Lech"]}], new_tv_picks=[pick])
    st = state(clash)
    out = st.przelicz()
    assert out["status"] == "INFEASIBLE_PROVEN" and {c["id"] for c in out["konflikt"]} == {"TV1", "NTV1"}
    fix = st.propozycja_naprawy()
    assert fix["status"] == "REPAIRED" and fix["najmniejsza"] and len(fix["usun"]) == 1
    assert st.zastosuj_naprawe([fix["usun"][0]["id"]])["status"] == "FEASIBLE"
    assert 3 in st.mozliwe_kolejki("Legia", "Wisla")["niemozliwe"]  # Legia gra w 3. kolejce z kim innym


# ---------------------------------------------------------------------- naprawa
def test_repair_proposal_then_apply():
    raw, _ = public("base_04")
    st = state(raw)
    out = st.przelicz()
    assert out["status"] == "INFEASIBLE_PROVEN" and out["konflikt"]
    fix = st.propozycja_naprawy()
    assert fix["status"] == "REPAIRED" and fix["najmniejsza"] is True and len(fix["usun"]) == 1
    assert st.data == raw, "sama propozycja nic nie zmienia w danych"
    cid = fix["usun"][0]["id"]
    assert cid in {c["id"] for c in out["konflikt"]}
    done = st.zastosuj_naprawe([cid])
    assert done["status"] == "FEASIBLE"
    assert cid not in {p["id"] for p in st.data["tv_picks"] + st.data["security_pairs"]}
    assert violations(st.data, st.result) == []


def test_repair_proposal_when_other_conditions_conflict():
    st = state(league(home_forbidden=[{"id": "Z1", "team": "Legia", "rounds": [2]}],
                      home_required=[{"id": "N1", "team": "Legia", "rounds": [2]}]))
    fix = st.propozycja_naprawy()
    assert fix["status"] == "NO_REPAIR" and fix["usun"] is None and fix["powod"]


# ---------------------------------------------------------------------- możliwe kolejki
def test_possible_rounds_lists():
    raw, _ = public("base_01")  # TV1: Legia–Wisla w 3., TV2: Lech–Rakow w 5.
    out = state(raw).mozliwe_kolejki("legia", "lech")
    assert out["mecz"] == "Legia – Lech" and out["niemozliwe"] == [3, 5] and out["nierozstrzygniete"] == []
    assert set(out["u_Legia"]) | set(out["u_Lech"]) == {1, 2, 4, 6, 7}
    with pytest.raises(ValueError):
        state(raw).mozliwe_kolejki("Legia", "legia")


def test_possible_rounds_undecided_is_not_impossible(monkeypatch):
    """Brak rozstrzygnięcia w limicie czasu (null) to nie „nie da się”."""
    import solver.api
    rows = [{"round": 1, "home": {"Legia": True, "Lech": None}},
            {"round": 2, "home": {"Legia": None, "Lech": None}},
            {"round": 3, "home": {"Legia": False, "Lech": None}},
            {"round": 4, "home": {"Legia": False, "Lech": False}},
            {"round": 5, "home": {"Legia": False, "Lech": True}}]
    monkeypatch.setattr(solver.api, "tv_slots_dict",
                        lambda *a, **k: {"status": "OK", "teams": ["Legia", "Lech"], "rounds": rows})
    st = state(league())
    out = st.mozliwe_kolejki("Legia", "Lech")
    assert out == {"mecz": "Legia – Lech", "u_Legia": [1], "u_Lech": [5], "niemozliwe": [4],
                   "nierozstrzygniete": [2, 3]}
    assert st.ui[-1] == {"type": "show_slots", "teams": ["Legia", "Lech"], "slots": rows}


# ---------------------------------------------------------------------- odczyt terminarza
def test_team_schedule_bye_interrupts_a_run():
    """Dom, pauza, dom to dwie osobne serie i żadnej przerwy (karta: pauza przerywa serię)."""
    data = {"teams": ["A", "B", "C"], "allow_byes": True}
    result = {"status": "FEASIBLE", "matches": [{"round": 1, "home": "A", "away": "B"},
                                                {"round": 2, "home": "B", "away": "C"},
                                                {"round": 3, "home": "A", "away": "C"}]}
    st = state(data, result)
    a = st.terminarz_druzyny("a")
    assert a == {"druzyna": "A", "przerwy": 0, "pauzy": [2],
                 "mecze": [{"kolejka": 1, "rywal": "B", "gdzie": "dom", "przerwa": False},
                           {"kolejka": 3, "rywal": "C", "gdzie": "dom", "przerwa": False}]}
    c = st.terminarz_druzyny("C")
    assert c["przerwy"] == 1 and c["pauzy"] == [1] and [m["przerwa"] for m in c["mecze"]] == [False, True]
    assert st.mecze_kolejki(2) == ["B – C"]


@pytest.mark.parametrize("teams,legs", [(TEAMS8, 2), (TEAMS8 + ["Widzew"], 1), (TEAMS8[:7], 2)])
def test_team_schedule_breaks_match_solver_count(teams, legs):
    data = {"teams": list(teams), "legs": legs, "allow_byes": bool(len(teams) % 2),
            "tv_picks": [{"id": "TV1", "round": 2, "teams": teams[:2], "home": teams[1]}]}
    st = state(data)
    assert st.przelicz()["status"] == "FEASIBLE"
    rounds, total = st.num_rounds(), 0
    for t in teams:
        out = st.terminarz_druzyny(t)
        assert out["przerwy"] == st.result["home_away"]["breaks"][t]
        assert sorted([m["kolejka"] for m in out["mecze"]] + out.get("pauzy", [])) == list(range(1, rounds + 1))
        assert len(out.get("pauzy", [])) == (legs if len(teams) % 2 else 0)
        rivals = [m["rywal"] for m in out["mecze"]]
        assert sorted(rivals) == sorted([u for u in teams if u != t] * legs)
        total += out["przerwy"]
    assert total == st.result["penalties"]["breaks"]
    per_round = (len(teams) // 2)
    for r in range(1, rounds + 1):
        games = st.mecze_kolejki(r)
        assert len(games) == per_round
        assert sorted(games) == sorted(f"{m['home']} – {m['away']}" for m in st.result["matches"] if m["round"] == r)
    for bad in (0, rounds + 1, "x"):
        with pytest.raises(ValueError):
            st.mecze_kolejki(bad)


def test_reading_tools_need_a_schedule():
    st = state(league())
    for call in (lambda: st.terminarz_druzyny("Legia"), lambda: st.mecze_kolejki(1)):
        with pytest.raises(ValueError, match="najpierw przelicz"):
            call()


def test_summary_shows_all_conditions():
    raw, _ = public("K23_01")
    out = state(raw).pokaz_dane()
    assert out["druzyny"] == raw["teams"] and out["kolejki"] == 15 and out["rundy"] == 1
    assert out["nowe_wybory_tv"] == raw["new_tv_picks"]
    assert out["zmiana_w_sezonie"] == {"rozegrane_kolejki": raw["played_rounds"]}
    assert "nowe_wybory_tv" not in state(league()).pokaz_dane()


# ---------------------------------------------------------------------- obsada sędziów
def test_referees_tool_whole_season_and_one_round():
    """Sędzia nie prowadzi meczu drużyny ze swojego miasta; interfejs dostaje tę samą obsadę i otwiera zakładkę."""
    st = state(league())
    assert st.przelicz()["status"] == "FEASIBLE"
    out = st.obsadz_sedziow()
    assert out["status"] in ("OPTIMAL", "FEASIBLE")
    assert out["laczny_dojazd_km"] < out["obsada_po_kolei_km"] and out["oszczednosc_proc"] > 0
    assert sum(x["mecze"] for x in out["sedziowie"]) == len(st.result["matches"])
    ev = st.ui[-1]
    assert ev["type"] == "show_referees" and ev["round"] is None
    assert ev["result"]["total_km"] == out["laczny_dojazd_km"]

    out3 = st.obsadz_sedziow("3")
    assert out3["kolejka"] == 3 and st.ui[-1]["round"] == 3
    games = {(m["home"], m["away"]) for m in st.result["matches"] if m["round"] == 3}
    assert {tuple(row["mecz"].split(" – ")) for row in out3["obsada"]} == games
    city = st.ui[-1]["result"]["team_cities"]
    for row in out3["obsada"]:
        home, away = row["mecz"].split(" – ")
        assert row["z_miasta"] not in (city[home], city[away]) and row["stadion"] == city[home]
    assert len({row["sedzia"] for row in out3["obsada"]}) == len(out3["obsada"])  # jeden mecz na sędziego
    for bad in (0, 8, "x"):
        with pytest.raises(ValueError):
            st.obsadz_sedziow(bad)


def test_referees_tool_custom_roster_and_missing_city():
    data = {"teams": ["Alfa", "Beta", "Gamma", "Delta"],
            "referees": [{"id": "R1", "city": "Warszawa"}, {"id": "R2", "city": "Kraków"},
                         {"id": "R3", "city": "Poznań"}, {"id": "R4", "city": "Łódź"}]}
    result = {"status": "FEASIBLE", "matches": [
        {"round": 1, "home": "Alfa", "away": "Beta"}, {"round": 1, "home": "Gamma", "away": "Delta"},
        {"round": 2, "home": "Alfa", "away": "Gamma"}, {"round": 2, "home": "Delta", "away": "Beta"},
        {"round": 3, "home": "Delta", "away": "Alfa"}, {"round": 3, "home": "Beta", "away": "Gamma"}]}
    st = state(data, result)
    out = st.obsadz_sedziow()
    assert out["status"] == "MISSING_CITIES" and out["brak_miasta"] == ["Alfa", "Beta", "Gamma", "Delta"]
    assert st.ui[-1]["type"] == "show_referees"

    st.data["team_cities"] = {"Alfa": "Warszawa", "Beta": "Kraków", "Gamma": "Gdańsk", "Delta": "Wrocław"}
    out = st.obsadz_sedziow(1)
    assert out["status"] == "OPTIMAL" and out["przykladowa_kadra"] is False
    assert {row["sedzia"] for row in out["obsada"]} <= {"R1", "R2", "R3", "R4"}
    for row in out["obsada"]:
        assert not (row["sedzia"] == "R1" and "Alfa" in row["mecz"]) and not (row["sedzia"] == "R2" and "Beta" in row["mecz"])
    st.zmien_nazwe_druzyny("Alfa", "Omega")  # miasto drużyny idzie za nową nazwą
    assert st.data["team_cities"]["Omega"] == "Warszawa" and "Alfa" not in st.data["team_cities"]


def test_referees_tool_needs_a_schedule():
    with pytest.raises(ValueError, match="najpierw przelicz"):
        state(league()).obsadz_sedziow()


# ---------------------------------------------------------------------- atrakcyjność i wycofanie drużyny
def test_attractiveness_tool_spreads_hits_and_reports_cost():
    st = state(league(), minimize_breaks=True)
    assert st.przelicz()["status"] == "FEASIBLE"
    out = st.atrakcyjnosc()
    assert out["podsumowanie"] and len(out["hity"]) == st.num_rounds() and st.ui[-1] == {"type": "open_tab", "tab": "attract"}
    assert "spread_hits" not in st.data
    out = st.atrakcyjnosc(rozloz=True)
    assert st.data["spread_hits"]["id"] == "HITY" and len(st.data["spread_hits"]["matches"]) == st.num_rounds()
    assert out["przeliczenie"]["status"] == "FEASIBLE"
    assert out["po"]["kolejki_z_kilkoma_hitami"] == [] and out["po"]["kolejki_bez_hitu"] == []
    assert isinstance(out["przed"]["przerwy"], int) and isinstance(out["po"]["przerwy"], int)
    assert {"type": "highlight", "id": "HITY"} in st.ui


def test_withdraw_tool_is_a_preview_with_ui_event():
    st = state(league())
    assert st.przelicz()["status"] == "FEASIBLE"
    before = [dict(m) for m in st.result["matches"]]
    out = st.wycofaj_druzyne(["legia"], 3)
    assert out["status"] in ("OPTIMAL", "FEASIBLE") and out["odwolane_mecze"] == 4
    ev = st.ui[-1]
    assert ev["type"] == "show_withdraw" and ev["teams"] == ["Legia"] and ev["after"] == 3
    assert all("Legia" not in (m["home"], m["away"]) for m in ev["result"]["matches"] if m["round"] > 3)
    assert st.result["matches"] == before and not st.changed_data  # podgląd niczego nie zmienia
    for bad in ((["Nieznana"], 3), (["Legia"], 7), ([], 3)):
        with pytest.raises(ValueError):
            st.wycofaj_druzyne(*bad)
