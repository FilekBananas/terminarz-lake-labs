"""Wyzwanie dodatkowe organizatorów: wycofanie drużyny w trakcie sezonu, najmniej zmian.
.venv/bin/python tools/bonus_withdraw.py docs/bonus/bonus.input.json wynik.json [limit_s]"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from solver.withdrawal import reschedule_min_changes  # noqa: E402

data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
w = data["withdrawn"]
res = reschedule_min_changes(
    data,
    [w] if isinstance(w, str) else list(w),
    data["played_rounds"],
    time_limit=float(sys.argv[3]) if len(sys.argv) > 3 else 60,
    workers=8,
)
print(res["summary"], f"({res.get('seconds')} s)")
for c in res.get("changes", []):
    print(
        f"  {c['home']} – {c['away']}: kolejka {c['from_round']} → {c['to_round']}{' (zmiana gospodarza)' if c['host_changed'] else ''}"
    )
if "matches" in res:
    Path(sys.argv[2]).write_text(
        json.dumps({"status": "FEASIBLE", "matches": res["matches"]}, ensure_ascii=False), encoding="utf-8"
    )
