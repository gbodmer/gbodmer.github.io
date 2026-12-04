"""Running physiology helpers: VDOT (Jack Daniels) and training paces."""
from __future__ import annotations

import math
from dataclasses import dataclass

DISTANCES = {"5k": 5000, "10k": 10000, "15k": 15000, "half": 21097.5, "marathon": 42195}


def parse_time(s: str) -> float:
    """'18:13' -> 1093 s, '1:27:00' -> 5220 s."""
    parts = [float(p) for p in s.split(":")]
    secs = 0.0
    for p in parts:
        secs = secs * 60 + p
    return secs


def fmt_pace(sec_per_km: float) -> str:
    m, s = divmod(round(sec_per_km), 60)
    return f"{m}:{s:02d}"


def fmt_time(secs: float) -> str:
    h, rem = divmod(round(secs), 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}"


def vdot(dist_m: float, secs: float) -> float:
    t = secs / 60
    v = dist_m / t
    vo2 = -4.60 + 0.182258 * v + 0.000104 * v * v
    pct = 0.8 + 0.1894393 * math.exp(-0.012778 * t) + 0.2989558 * math.exp(-0.1932605 * t)
    return vo2 / pct


def _velocity_at_vo2(vo2: float) -> float:
    a, b, c = 0.000104, 0.182258, -4.60 - vo2
    return (-b + math.sqrt(b * b - 4 * a * c)) / (2 * a)  # m/min


def pace_at_fraction(vd: float, frac: float) -> float:
    return 60_000 / _velocity_at_vo2(vd * frac)


def race_time(vd: float, dist_m: float) -> float:
    lo, hi = 60.0, 8 * 3600.0
    for _ in range(80):
        mid = (lo + hi) / 2
        if vdot(dist_m, mid) > vd:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def pace_for_duration(vd: float, minutes: float) -> float:
    """Race pace you could hold for `minutes` (e.g. 60 -> threshold pace)."""
    lo, hi = 1000.0, 60000.0
    for _ in range(80):
        d = (lo + hi) / 2
        if race_time(vd, d) / 60 < minutes:
            lo = d
        else:
            hi = d
    d = (lo + hi) / 2
    return minutes * 60 / (d / 1000)


@dataclass
class Paces:
    vdot: float
    threshold: float     # s/km
    easy_lo: float       # faster end
    easy_hi: float       # slower end
    recovery: float
    marathon_goal: float
    interval: float
    predicted_marathon: float
    marathon_train: float = 0.0     # marathon pace to train at today (never faster than goal)
    icu_threshold: float | None = None  # threshold pace set in Intervals.icu (s/km)
    ride_scale: float = 1.0         # my FTP estimate / FTP set in Intervals.icu
    race: str = "marathon"          # goal distance: 5k | 10k | half | marathon
    lthr: float | None = None       # my threshold heart-rate estimate (bpm); None = no heart-rate caps
    icu_lthr: float | None = None   # threshold heart rate set in Intervals.icu (what "% LTHR" refers to)

    def hr_cap(self, frac: float) -> int | None:
        return round(frac * self.lthr) if self.lthr else None

    def hr_band(self, cap_frac: float, lo_frac: float = 0.62) -> str | None:
        """Heart-rate target 'lo-cap% LTHR' in Intervals.icu terms, capped at cap_frac of MY threshold."""
        if not self.lthr:
            return None
        base = self.icu_lthr or self.lthr
        return f"{round(100 * lo_frac * self.lthr / base)}-{round(100 * cap_frac * self.lthr / base)}% LTHR"

    @property
    def race_km(self) -> float:
        return DISTANCES[self.race] / 1000

    def pct(self, sec_per_km: float) -> int:
        """A pace as % of the threshold speed Intervals.icu uses ('% Pace')."""
        return round(100 * (self.icu_threshold or self.threshold) / sec_per_km)

    def rpct(self, pct_of_ftp: float) -> int:
        """% of my estimated FTP -> % of the FTP set in Intervals.icu."""
        return round(pct_of_ftp * self.ride_scale)

    def table(self) -> list[tuple[str, str]]:
        return [
            ("Easy", f"{fmt_pace(self.easy_lo)}-{fmt_pace(self.easy_hi)} /km"),
            ("Recovery", f"slower than {fmt_pace(self.recovery)} /km"),
            ("Race pace (goal)", f"{fmt_pace(self.marathon_goal)} /km"),
            ("Race pace (train now)", f"{fmt_pace(self.marathon_train)} /km"),
            ("Threshold", f"{fmt_pace(self.threshold)} /km"),
            ("Interval (VO2)", f"{fmt_pace(self.interval)} /km"),
        ]


def reference_vdot(performances: dict) -> float:
    ref = performances.get("pace_reference", "half")
    return vdot(DISTANCES[ref], parse_time(performances[ref]))


def build_paces(performances: dict, target_time: str, vdot_now: float | None = None,
                icu_threshold: float | None = None, ride_scale: float = 1.0,
                distance: str = "marathon") -> Paces:
    """`marathon_goal` / `marathon_train` hold the goal-race pace for any distance."""
    vd = vdot_now or reference_vdot(performances)
    dist = DISTANCES[distance]
    goal = parse_time(target_time) / (dist / 1000)
    return Paces(
        marathon_train=max(goal, race_time(vd, dist) / (dist / 1000)),
        icu_threshold=icu_threshold, ride_scale=ride_scale, race=distance,
        vdot=vd,
        threshold=pace_for_duration(vd, 60),
        easy_lo=pace_at_fraction(vd, 0.70),
        easy_hi=pace_at_fraction(vd, 0.62),
        recovery=pace_at_fraction(vd, 0.58),
        marathon_goal=goal,
        interval=pace_for_duration(vd, 11),
        predicted_marathon=race_time(vd, dist),
    )
