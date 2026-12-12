"""Punkt wejścia: python -m solver --input data.json --output result.json [--time-limit S]"""

import time

T0 = time.monotonic()  # limit czasu liczy się od startu programu

import argparse  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import sys  # noqa: E402

from .instance import InvalidInput, parse_instance  # noqa: E402
from .output import Writer  # noqa: E402


def available_cpus() -> int:
    """Liczba rdzeni naprawdę dostępnych dla programu: limit cgroup (docker --cpus), maska procesora."""
    cpus = os.cpu_count() or 2
    try:
        cpus = min(cpus, len(os.sched_getaffinity(0)))
    except (AttributeError, OSError):
        pass
    for path, parse in (("/sys/fs/cgroup/cpu.max", lambda s: s.split()), ("/sys/fs/cgroup/cpu/cpu.cfs_quota_us", None)):
        try:
            if parse:
                quota, period = parse(open(path).read())
            else:
                quota = open(path).read().strip()
                period = open("/sys/fs/cgroup/cpu/cpu.cfs_period_us").read().strip()
            if quota not in ("max", "-1"):
                cpus = min(cpus, max(1, round(int(quota) / int(period))))
            break
        except (OSError, ValueError):
            continue
    return cpus


def default_workers(limit: float = 20.0) -> int:
    """Wątki CP-SAT: tyle, ile rdzeni, 2–8. Przy długim limicie (60 s, liga 16 drużyn z L5)
    dwa razy więcej. Pomiar w kontenerze z 2 rdzeniami (tools/bench_docker.py, 2 powtórzenia):
    L5_02 – 2 wątki 22–24 przerwy, 4 wątki 16 (cel jury); K3_02 i K23_02 – 2 wątki wyraźnie lepsze."""
    env = os.environ.get("SOLVER_WORKERS")
    if env:
        return max(1, int(env))
    cpus = max(2, min(8, available_cpus()))
    return min(8, 2 * cpus) if limit >= 60 else cpus


def default_time_limit(inst) -> float:
    """Limity z karty: 10 s dla 8 drużyn, 20 s dla K3/K4/K23, 60 s dla pozostałych lig 16 drużyn."""
    if inst.in_season or inst.has_byes or set(inst.scored) & {"K3", "K4", "K23"} or inst.n > 16:
        return 20.0
    if inst.n <= 8:
        return 10.0
    return 60.0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="solve", description="Terminarz ligi PZPN 2026 (CP-SAT)")
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--time-limit", type=float, help="limit czasu w sekundach (domyślnie wg karty)")
    ap.add_argument(
        "--workers",
        type=int,
        default=None,
        help="wątki CP-SAT (domyślnie liczba dostępnych rdzeni albo SOLVER_WORKERS)",
    )
    args = ap.parse_args(argv)
    writer = Writer(args.output)

    try:
        with open(args.input, encoding="utf-8-sig") as f:  # znacznik BOM na początku pliku nie jest błędem danych
            raw = json.load(f)
        inst = parse_instance(raw)
    except (InvalidInput, ValueError, OSError) as e:
        writer.write({"status": "INVALID_INPUT", "reason": str(e)})
        return 0
    except Exception as e:  # noqa: BLE001  uszkodzone dane (np. lista w miejscu nazwy drużyny)
        writer.write({"status": "INVALID_INPUT", "reason": f"malformed input: {type(e).__name__}: {e}"})
        return 0

    limit = args.time_limit or default_time_limit(inst)
    writer.write({"status": "UNKNOWN"})  # plik istnieje od początku

    from .engine import solve  # import OR-Tools dopiero tutaj (INVALID_INPUT odpowiada od razu)

    # Kalibracja: czas startu interpretera i wczytania OR-Tools mówi, jak szybka jest maszyna.
    # Na wolniejszej (np. u jury) zostawiamy proporcjonalnie większy zapas na start kontenera,
    # budowę modelu i zapis wyniku; na szybszej więcej czasu idzie na liczenie.
    t_ready = time.monotonic() - T0
    margin = min(0.25 * limit, 1.5 + 0.07 * limit + 2.5 * t_ready)
    deadline = T0 + limit - margin
    workers = args.workers or default_workers(limit)
    print(
        f"plan: limit {limit:.0f} s, zapas {margin:.1f} s (start {t_ready:.2f} s), wątki {workers}, "
        f"drużyny {inst.n}, rundy {inst.legs}, oceniane {inst.scored}",
        file=sys.stderr,
    )
    try:
        status = solve(inst, writer, deadline, workers=workers)
    except Exception:  # noqa: BLE001  plik wyniku już istnieje (UNKNOWN albo najlepszy terminarz)
        import traceback

        traceback.print_exc()
        status = "błąd wewnętrzny; zostaje wynik zapisany wcześniej,"
    print(f"{status} in {time.monotonic() - T0:.2f} s", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
