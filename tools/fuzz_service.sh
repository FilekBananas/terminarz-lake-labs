#!/bin/zsh
# Tester losowy jako odłączony proces: działa sam w tle (przeżywa zamknięcie terminala i sesji),
# po restarcie komputera wystarczy ponownie `start`.
#   tools/fuzz_service.sh start    – uruchom (jeśli nie działa)
#   tools/fuzz_service.sh stop     – zatrzymaj
#   tools/fuzz_service.sh status   – czy działa + ostatnie partie
# Chwilowe wstrzymanie bez zatrzymania: touch FUZZ_STOP (wznowienie: rm FUZZ_STOP).
# (launchd odpada: macOS nie daje procesom w tle dostępu do ~/Documents bez Pełnego dostępu do dysku.)
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PIDF=$ROOT/fuzz_service.pid

running() { [[ -f $PIDF ]] && kill -0 $(cat $PIDF) 2>/dev/null; }

case $1 in
  start)
    if running; then echo "tester już działa (pid $(cat $PIDF))"; exit 0; fi
    /usr/bin/python3 - "$ROOT" <<'EOF'
import subprocess, sys
root = sys.argv[1]
log = open(f"{root}/fuzz_service.log", "a")
p = subprocess.Popen(["/bin/zsh", f"{root}/tools/fuzz_forever.sh"], cwd=root, stdin=subprocess.DEVNULL,
                     stdout=log, stderr=log, start_new_session=True)   # nowa sesja: niezależny od terminala
open(f"{root}/fuzz_service.pid", "w").write(str(p.pid))
EOF
    sleep 1; running && echo "tester działa (pid $(cat $PIDF))" || echo "nie udało się uruchomić – zob. fuzz_service.log";;
  stop)
    if running; then pkill -TERM -g $(cat $PIDF) 2>/dev/null || kill $(cat $PIDF); fi
    rm -f $PIDF; echo "tester zatrzymany";;
  status)
    running && echo "działa (pid $(cat $PIDF))$([[ -e $ROOT/FUZZ_STOP ]] && echo ', wstrzymany plikiem FUZZ_STOP')" || echo "nie działa"
    grep "przypadków:" $ROOT/fuzz_continuous.log | tail -5;;
  *) echo "użycie: $0 start|stop|status";;
esac
