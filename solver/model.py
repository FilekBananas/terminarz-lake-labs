"""Model CP-SAT terminarza.

Zmienne decyzyjne opisują tylko pierwszą rundę (jesień): x[i, j, r] = 1, gdy drużyna i
podejmuje drużynę j w kolejce r (0-based, r < L). Przy dwóch rundach wiosna jest lustrem,
więc kolejka r + L to kolejka r z zamienionymi gospodarzami; nie potrzebuje własnych zmiennych.

Na tym budujemy pomocnicze zmienne dla całego sezonu (r < R):
  home[i, r]  - drużyna i gra u siebie,
  away[i, r]  - drużyna i gra na wyjeździe (wyrażenie: gra - home),
  brk[i, r]   - przerwa drużyny i między kolejkami r-1 i r (tylko gdy potrzebna).

Reguły (H2–H6 i warunki z katalogu) są funkcjami w `rules.py`; model tylko udostępnia
wygodne wyrażenia i opcjonalne literały-założenia do wyjaśniania sprzeczności.
"""
from __future__ import annotations

from ortools.sat.python import cp_model

from .instance import Instance


class LeagueModel:
    def __init__(self, inst: Instance, *, guarded: bool = False):
        self.inst = inst
        self.m = cp_model.CpModel()
        self.n = inst.n
        self.L = inst.rounds_per_leg
        self.R = inst.num_rounds
        self.idx = {t: k for k, t in enumerate(inst.teams)}
        self.guarded = guarded
        self.guards: dict[str, cp_model.IntVar] = {}  # id warunku -> literał-założenie
        n, L = self.n, self.L

        self.x = {(i, j, r): self.m.NewBoolVar(f"x{i}_{j}_{r}")
                  for i in range(n) for j in range(n) if i != j for r in range(L)}
        # Liga nieparzysta: pauza to „mecz” z drużyną-widmem o indeksie D = n.
        # bye[i, r] = 1, gdy drużyna i pauzuje w kolejce jesiennej r.
        self.D = n if inst.has_byes else None
        self.bye = {(i, r): self.m.NewBoolVar(f"bye{i}_{r}")
                    for i in range(n) for r in range(L)} if inst.has_byes else {}

        # Czy drużyna gra w kolejce (przy pauzach może nie grać) i czy gra u siebie.
        # Przy lustrze wiosna nie ma własnych zmiennych: home(r+L) = gra(r) - home(r).
        self.plays = {}
        self.home = {}
        for i in range(n):
            for r in range(self.R):
                r0, flip = self.leg_round(r)
                # pauzy powtarzają się wiosną w tych samych kolejkach co jesienią
                self.plays[i, r] = 1 - self.bye[i, r0] if inst.has_byes else 1
                if flip and inst.mirrored:
                    self.home[i, r] = self.plays[i, r] - self.home[i, r0]
                    continue
                h = self.m.NewBoolVar(f"h{i}_{r}")
                self.m.Add(h == sum(self.host_expr(i, j, r) for j in range(n) if j != i))
                self.home[i, r] = h
        self._brk = None

    # ---------------------------------------------------------------- wyrażenia
    def leg_round(self, r: int) -> tuple[int, bool]:
        """Kolejka sezonu r (0-based) -> (kolejka jesienna, czy gospodarze zamienieni)."""
        return (r - self.L, True) if r >= self.L else (r, False)

    def host_expr(self, i: int, j: int, r: int):
        """1, gdy i podejmuje j w kolejce sezonu r."""
        r0, flip = self.leg_round(r)
        return self.x[j, i, r0] if flip else self.x[i, j, r0]

    def meet_expr(self, i: int, j: int, r: int):
        """1, gdy i i j grają ze sobą w kolejce sezonu r (u którejkolwiek)."""
        r0, _ = self.leg_round(r)
        return self.x[i, j, r0] + self.x[j, i, r0]

    def away(self, i: int, r: int):
        return self.plays[i, r] - self.home[i, r]

    @property
    def brk(self) -> dict:
        """brk[i, r] >= przerwa między kolejkami r-1 i r. Ograniczamy przerwy tylko od góry
        (cel, K6, K7), więc dolne oszacowanie wystarcza i jest dokładne w rozwiązaniu."""
        if self._brk is None:
            self._brk = {}
            # Przy lustrze wiosna ma odwrócone gospodarzy, więc przerwy wiosną są w tych samych
            # miejscach co jesienią: brk(r + L) = brk(r). Osobna zmienna tylko na styku rund (r = L).
            last = self.L + 1 if self.inst.mirrored else self.R
            for i in range(self.n):
                for r in range(1, last):
                    b = self.m.NewBoolVar(f"b{i}_{r}")
                    self.m.Add(b >= self.home[i, r - 1] + self.home[i, r] - 1)
                    self.m.Add(b >= self.away(i, r - 1) + self.away(i, r) - 1)
                    self._brk[i, r] = b
                if self.inst.mirrored:
                    for r in range(self.L + 1, self.R):
                        self._brk[i, r] = self._brk[i, r - self.L]
        return self._brk

    def total_breaks(self):
        return sum(self.brk[i, r] for i in range(self.n) for r in range(1, self.R))

    # ---------------------------------------------------------------- warunki z id
    def guard(self, cid: str):
        """Literał warunku `cid` (albo None, gdy model nie wyjaśnia sprzeczności)."""
        if not self.guarded:
            return None
        if cid not in self.guards:
            self.guards[cid] = self.m.NewBoolVar(f"g_{cid}")
        return self.guards[cid]

    def add(self, ct, lit):
        """Dodaje ograniczenie, warunkowo jeśli jest literał."""
        c = self.m.Add(ct)
        if lit is not None:
            c.OnlyEnforceIf(lit)
        return c

    # ---------------------------------------------------------------- odczyt
    def schedule(self, value) -> list[tuple[int, str, str]]:
        """Terminarz (kolejka 1-based, gospodarz, gość) z wartości zmiennych."""
        teams = self.inst.teams
        out = []
        for (i, j, r), v in self.x.items():
            if value(v):
                out.append((r + 1, teams[i], teams[j]))
                if self.inst.legs == 2:  # wiosna zawsze jako odbicie (model nie ma osobnych zmiennych)
                    out.append((r + 1 + self.L, teams[j], teams[i]))
        out.sort()
        return out
