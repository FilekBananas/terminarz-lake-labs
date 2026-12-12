#!/bin/zsh
# Tester losowy działający bez nadzoru (uruchamiany przez launchd, zob. tools/fuzz_service.sh).
# - partie po 50 przypadków, co piąta partia w trybie K23 (zmiana w sezonie),
# - kolejne ziarna zapisywane w fuzz_seed.txt (po restarcie nie powtarza przypadków),
# - log: fuzz_continuous.log, błędne przypadki: fuzz_failures/,
# - przy błędach powiadomienie macOS,
# - plik FUZZ_STOP w katalogu repozytorium wstrzymuje testy (usunięcie wznawia).
cd "$(dirname "$0")/.." || exit 1
ROOT=$PWD
PY=$ROOT/.venv/bin/python
LOG=$ROOT/fuzz_continuous.log
SEEDF=$ROOT/fuzz_seed.txt
export SOLVER_WORKERS=2

while true; do
  if [[ -e $ROOT/FUZZ_STOP ]]; then sleep 60; continue; fi
  seed=$(( $(cat $SEEDF 2>/dev/null || echo 1000) + 1 ))
  echo $seed > $SEEDF
  if (( seed % 5 == 0 )); then
    out=$($PY -u tools/fuzz.py --k23 --count 10 --seed $seed 2>&1)
  else
    out=$($PY -u tools/fuzz.py --count 50 --seed $seed 2>&1)
  fi
  print -r -- "$(date '+%F %T') seed=$seed" >> $LOG
  print -r -- "$out" >> $LOG
  errs=$(print -r -- "$out" | grep -c "BŁĄD\|Traceback")
  if (( errs > 0 )); then
    osascript -e "display notification \"Partia $seed: $errs błędów – szczegóły w fuzz_failures/\" with title \"Tester terminarza\" sound name \"Basso\"" 2>/dev/null
  fi
done
