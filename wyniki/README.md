# Wyniki testów jawnych

Wygenerowane z obrazu Dockera w warunkach jak u jury (2 rdzenie, 1 GB, bez sieci, system plików tylko do odczytu),
sprawdzone walidatorem z pakietu organizatora. Odtworzenie: `docker build -t terminarz . && python tools/wyniki_jawne.py`.

| Test | Status | Walidator | Czas (z uruchomieniem kontenera) | Przerwy | Ocena warunków |
|---|---|---|---|---|---|
| K1_01 | FEASIBLE | PASS | 1.4 s | 38 | K1=1.00 |
| K1_02 | INFEASIBLE_PROVEN | PASS | 1.5 s | – | K1=1.00 |
| K13_01 | FEASIBLE | PASS | 1.4 s | 6 | K13=1.00 |
| K13_02 | INFEASIBLE_PROVEN | PASS | 1.3 s | – | K13=1.00 |
| K14_01 | FEASIBLE | PASS | 1.2 s | 22 | K14=1.00 |
| K14_02 | INFEASIBLE_PROVEN | PASS | 1.2 s | – | K14=1.00 |
| K15_01 | FEASIBLE | PASS | 1.3 s | 6 | K15=1.00 |
| K15_02 | INFEASIBLE_PROVEN | PASS | 1.2 s | – | K15=1.00 |
| K16_01 | FEASIBLE | PASS | 1.5 s | 18 | K16=1.00 |
| K16_02 | INFEASIBLE_PROVEN | PASS | 1.5 s | – | K16=1.00 |
| K17_01 | FEASIBLE | PASS | 1.4 s | 20 | K17=1.00 |
| K17_02 | INFEASIBLE_PROVEN | PASS | 1.4 s | – | K17=1.00 |
| K18_01 | FEASIBLE | PASS | 1.4 s | 18 | K18=1.00 |
| K18_02 | INFEASIBLE_PROVEN | PASS | 1.2 s | – | K18=1.00 |
| K19_01 | INFEASIBLE_PROVEN | PASS | 1.5 s | – | K19=1.00 |
| K19_02 | INFEASIBLE_PROVEN | PASS | 1.3 s | – | K19=1.00 |
| K20_01 | INFEASIBLE_PROVEN | PASS | 1.2 s | – | K20=1.00 |
| K20_02 | INFEASIBLE_PROVEN | PASS | 1.2 s | – | K20=1.00 |
| K23_01 | FEASIBLE | PASS | 3.2 s | 76 | K23=1.00 |
| K23_02 | FEASIBLE | PASS | 16.1 s | 229 | K23=1.00 |
| K3_01 | FEASIBLE | PASS | 15.7 s | 18 | K3=1.00 |
| K3_02 | FEASIBLE | PASS | 16.1 s | 130 | K3=1.00 |
| K4_01 | FEASIBLE | PASS | 1.4 s | 27 | K4=1.00 |
| K4_02 | FEASIBLE | PASS | 3.3 s | 432 | K4=1.00 |
| K5_01 | FEASIBLE | PASS | 1.3 s | 6 | K5=1.00 |
| K5_02 | FEASIBLE | PASS | 1.5 s | 6 | K5=1.00 |
| K6_01 | FEASIBLE | PASS | 1.2 s | 10 | K6=1.00 |
| K6_02 | FEASIBLE | PASS | 1.3 s | 16 | K6=1.00 |
| K7_01 | FEASIBLE | PASS | 1.2 s | 6 | K7=1.00 |
| K7_02 | FEASIBLE | PASS | 1.2 s | 14 | K7=1.00 |
| K8_01 | FEASIBLE | PASS | 1.3 s | 6 | K8=1.00 |
| K8_02 | FEASIBLE | PASS | 1.2 s | 18 | K8=1.00 |
| L1_01 | FEASIBLE | PASS | 1.3 s | 14 | L1=1.00 |
| L1_02 | INFEASIBLE_PROVEN | PASS | 2.3 s | – | L1=1.00 |
| L2_01 | FEASIBLE | PASS | 1.7 s | 170 | L2=1.00 |
| L2_02 | INFEASIBLE_PROVEN | PASS | 2.0 s | – | L2=1.00 |
| L4_01 | FEASIBLE | PASS | 1.6 s | 90 | L4=1.00 |
| L4_02 | FEASIBLE | PASS | 2.2 s | 82 | L4=1.00 |
| L5_01 | FEASIBLE | PASS | 1.5 s | 14 | L5=1.00 |
| L5_02 | FEASIBLE | PASS | 25.0 s | 16 | L5=1.00 |
| base_01 | FEASIBLE | PASS | 1.7 s | 6 | K5=1.00, K6=1.00 |
| base_02 | FEASIBLE | PASS | 1.4 s | 8 | K5=1.00, K7=1.00 |
| base_03 | FEASIBLE | PASS | 1.6 s | 16 | K8=1.00 |
| base_04 | INFEASIBLE_PROVEN | PASS | 1.6 s | – | – |
| base_05 | INFEASIBLE_PROVEN | PASS | 1.6 s | – | – |
