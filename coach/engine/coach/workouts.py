"""Workout library, written in Intervals.icu structured-workout syntax.

Run targets use '% Pace' = percent of the threshold pace set in Intervals.icu.
Ride targets are % of the FTP set in Intervals.icu (scaled so they match the
coach's own FTP estimate). Intervals.icu converts these into Garmin workouts.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import datetime as dt

from .athlete import Paces, fmt_pace

# Intensity factor per session type -> estimated load = h * IF^2 * 100
IF = {
    "rest": 0, "social": 0.58, "recovery": 0.62, "easy": 0.70, "easy_strides": 0.72, "long": 0.74,
    "long_ff": 0.77, "progression": 0.76, "long_mp": 0.79, "mp_run": 0.82, "race_reps": 0.86, "threshold": 0.85, "vo2": 0.86, "test_5k": 0.90,
    "ride_recovery": 0.55, "ride_z2": 0.65, "ride_long": 0.66, "ride_sweetspot": 0.80, "ride_vo2": 0.82, "ride_3015": 0.83, "ride_4x8": 0.84, "ride_faststart": 0.84, "ride_test": 0.88,
    "strength_a": 0.60, "strength_b": 0.55, "strength_m": 0.55,
    "race": 1.0,
}
HARD = {"long_ff", "progression", "long_mp", "mp_run", "race_reps", "threshold", "vo2", "test_5k", "ride_sweetspot", "ride_vo2", "ride_3015", "ride_4x8", "ride_faststart", "ride_test", "race"}

# Strength sessions (see SCIENCE.md): few heavy sets for the legs, a little jumping, done in ~25 minutes.
STRENGTH = {
    "gym": {
        "strength_a": ("Strength A: heavy legs", [
            "Warm-up: 5 min easy, then 2 light sets of squats",
            "Squat or leg press: 3 x 5 heavy",
            "Romanian deadlift: 3 x 6",
            "Standing calf raise: 3 x 8 heavy, lower slowly",
            "Plank: 3 x 40 s"]),
        "strength_b": ("Strength B: single leg + jumps", [
            "Warm-up: 5 min easy, leg swings, 10 bodyweight squats",
            "Box jumps or squat jumps: 3 x 5, full recovery",
            "Bulgarian split squat: 3 x 6 each leg",
            "Step-up or single-leg press: 3 x 6 each leg",
            "Bent-knee calf raise: 3 x 10",
            "Side plank: 2 x 30 s each side"]),
        "strength_m": ("Strength: keep it (short)", [
            "Warm-up: 5 min easy, 1 light set",
            "Squat or leg press: 2 x 5 heavy",
            "Romanian deadlift: 2 x 5",
            "Standing calf raise: 2 x 8 heavy",
            "Pogo hops: 2 x 12"]),
    },
    "home": {
        "strength_a": ("Strength A: legs at home", [
            "Warm-up: 5 min easy, 10 bodyweight squats",
            "Split squat with a loaded backpack: 3 x 8 each leg, slow down, fast up",
            "Single-leg Romanian deadlift: 3 x 8 each leg",
            "Single-leg calf raise off a step: 3 x 12 each, lower slowly",
            "Plank: 3 x 40 s"]),
        "strength_b": ("Strength B: jumps + single leg", [
            "Warm-up: 5 min easy, leg swings",
            "Squat jumps: 3 x 6, full recovery",
            "Pogo hops: 3 x 15",
            "Step-up onto a chair with backpack: 3 x 8 each leg",
            "Single-leg glute bridge: 3 x 10 each",
            "Side plank: 2 x 30 s each side"]),
        "strength_m": ("Strength: keep it (short)", [
            "Warm-up: 5 min easy",
            "Split squat with backpack: 2 x 8 each leg",
            "Single-leg calf raise: 2 x 12 each",
            "Pogo hops: 2 x 15"]),
    },
}
# What each session is mainly for (shown with the workout, like a watch's "primary benefit").
BENEFIT = {"recovery": "Recovery", "social": "Recovery", "easy": "Aerobic base", "easy_strides": "Aerobic base + leg speed",
           "long": "Endurance", "long_ff": "Endurance + finishing strong", "long_mp": "Race-specific endurance",
           "progression": "Tempo", "mp_run": "Race pace", "race_reps": "Race pace", "threshold": "Threshold", "vo2": "VO2max",
           "test_5k": "Fitness test", "ride_recovery": "Recovery", "ride_z2": "Aerobic base", "ride_long": "Endurance", "ride_sweetspot": "Threshold (sweet spot)",
           "ride_vo2": "VO2max", "ride_3015": "VO2max + anaerobic", "ride_4x8": "VO2max + threshold", "ride_faststart": "VO2max", "ride_test": "Fitness test",
           "strength_a": "Max strength", "strength_b": "Power + stability", "strength_m": "Keep strength"}
FAMILY = {"threshold": "threshold", "vo2": "vo2", "mp_run": "race", "race_reps": "race", "long_mp": "race",
          "ride_sweetspot": "sweetspot", "ride_vo2": "bike_vo2", "ride_3015": "bike_vo2", "ride_4x8": "bike_vo2", "ride_faststart": "bike_vo2"}
BIKE_VO2 = ["ride_vo2", "ride_3015", "ride_4x8", "ride_faststart"]   # rotated so the stimulus keeps changing
RACE_LABEL = {"marathon": "Marathon pace", "half": "Half-marathon pace", "10k": "10k pace", "5k": "5k pace"}

# What a session becomes when the body says "not today".
DOWNGRADE = {
    "vo2": "easy_strides", "threshold": "easy_strides", "mp_run": "easy_strides", "race_reps": "easy_strides",
    "test_5k": "easy_strides", "ride_test": "ride_z2",
    "long_mp": "long", "long_ff": "long", "progression": "easy", "long": "easy", "easy_strides": "easy", "easy": "recovery",
    "recovery": "rest", "ride_vo2": "ride_z2", "ride_sweetspot": "ride_z2",
    "ride_z2": "ride_recovery", "ride_recovery": "rest", "ride_3015": "ride_z2", "ride_4x8": "ride_z2", "ride_faststart": "ride_z2", "ride_long": "ride_z2",
}


@dataclass
class Session:
    date: dt.date
    kind: str
    minutes: int
    name: str = ""
    sport: str = "Run"
    steps: str = ""
    notes: list[str] = field(default_factory=list)
    mp_minutes: int = 0
    fixed: bool = False   # set in config.toml; the coach never changes it
    bonus: bool = False   # the extra hard session of the high-intensity mode
    level: int = 0        # progression level: goes up as you complete this kind of session, down when you can't
    scale: float = 1.0    # 0.7 = "reduced": same session, about a third less hard work (slightly tired day)
    variant: int = 0      # alternates the structure of some sessions week to week
    fill: bool = False    # you gave this day more time: extend the easy part so the session uses it
    extra: "Session | None" = None   # a second, short session the same day (strength)
    equipment: str = "gym"

    @property
    def total_minutes(self) -> int:
        return self.minutes + (self.extra.minutes if self.extra else 0)

    @property
    def load(self) -> float:
        return round(self.minutes / 60 * IF[self.kind] ** 2 * 100, 1)

    @property
    def hard(self) -> bool:
        return self.kind in HARD or (self.kind == "long" and self.minutes >= 100)


def render(s: Session, p: Paces, phase: str) -> Session:
    """Fill name/steps for a session from its kind and minutes."""
    pc = p.pct
    T = p.threshold

    def band(slow: float, fast: float) -> str:  # sec/km -> "lo-hi% Pace"
        return f"{pc(slow)}-{pc(fast)}% Pace"

    def watts(lo: int, hi: int | None = None) -> str:  # % of my FTP
        return f"{p.rpct(lo)}-{p.rpct(hi)}%" if hi else f"{p.rpct(lo)}%"

    easy = band(p.easy_hi, p.easy_lo)
    rec = band(p.recovery / 0.92, p.recovery)
    mp_pace = p.marathon_train or p.marathon_goal
    mp = band(mp_pace / 0.99, mp_pace / 1.01)
    thr = band(T / 0.98, T / 1.02)
    vo2 = band(p.interval / 0.99, p.interval / 1.02)
    strides = band(T / 1.12, T / 1.18)
    # Easy running is steered by heart rate (a cap), hard running by pace.
    easy_hr, long_hr, rec_hr = p.hr_band(0.88), p.hr_band(0.89), p.hr_band(0.81)

    def cap_note(frac: float) -> str:
        return f"Heart rate decides: stay under {p.hr_cap(frac)} bpm, whatever the pace (about {fmt_pace(p.easy_hi)}-{fmt_pace(p.easy_lo)} /km on the flat)."

    m = s.minutes
    k = s.kind
    # Quality sessions fit the time you have: warm-up and cool-down shrink first, then the number of repeats.
    wu, cd = (15, 10) if m >= 55 else (12, 8) if m >= 40 else (10, 5)

    def reps(fit: float, usual: int, lowest: int = 1) -> int:
        """How many repeats: what fits the time, what your level allows, fewer on a reduced day."""
        n = min(int(fit), usual + max(-1, min(s.level, 1)))
        return max(lowest, round(n * s.scale) if s.scale < 1 else n)

    s.sport = "Ride" if k.startswith("ride") else "WeightTraining" if k.startswith("strength") else "Run"

    if k.startswith("strength"):
        title, moves = STRENGTH.get(s.equipment, STRENGTH["gym"])[k]
        s.name = f"{title} {m}'"
        s.steps = "\n".join(moves)
        s.notes = [f"Benefit: {BENEFIT[k]}.", "Rest 2 min between heavy sets. Pick a load that leaves 2-3 good reps in the tank; add weight when it feels easy.",
                   "Best several hours away from your run or ride. If back to back, do the endurance session first."]
        return s

    if k == "rest":
        s.name, s.steps = "Rest day", ""
    elif k == "social":
        s.name = s.name or f"Z1 social run {m}'"
        s.steps = f"- {m}m {rec_hr or band(T / 0.55, T / 0.76)}"
        s.notes.append("Talking pace only. If you can't chat in full sentences, slow down."
                       + (f" Heart rate under {p.hr_cap(0.81)} bpm." if rec_hr else ""))
    elif k == "recovery":
        s.name, s.steps = f"Recovery run {m}'", f"- {m}m {rec_hr or rec}"
        if rec_hr:
            s.notes.append(f"Stay under {p.hr_cap(0.81)} bpm.")
    elif k == "easy":
        s.name, s.steps = f"Easy run {m}'", f"- {m}m {easy_hr or easy}"
        if easy_hr:
            s.notes.append(cap_note(0.88))
    elif k == "easy_strides":
        s.name = f"Easy {m}' + strides"
        s.steps = f"- {m - 7}m {easy_hr or easy}\n\nStrides 6x\n- 20s {strides}\n- 50s {rec}"
        if easy_hr:
            s.notes.append(cap_note(0.88))
    elif k == "threshold":
        rep = {"base": 6, "build": 10, "peak": 12}.get(phase, 8)
        if (m - wu - cd) // (rep + 1.5) < 2:          # short on time: shorter repeats so there are still two
            rep = 6 if (m - wu - cd) >= 15 else 5
        n = reps((m - wu - cd) // (rep + 1.5), {5: 3, 6: 5, 8: 4, 10: 3, 12: 3}[rep])
        s.minutes = round(wu + cd + n * (rep + 1.5))
        s.name = f"Threshold {n}x{rep}' @ {fmt_pace(T)}"
        s.steps = (f"Warmup\n- {wu}m {easy}\n\nMain set {n}x\n- {rep}m {thr}\n- 90s {rec}\n\n"
                   f"Cooldown\n- {cd}m {easy}")
    elif k == "vo2":
        rep, jog = (3, 2) if phase == "base" or m < 50 else (4, 2.5)
        n = reps((m - wu - cd - 1) // (rep + jog), 6 if rep == 3 else 5, 2)
        s.minutes = round(wu + cd + 1 + n * (rep + jog))
        jog_txt = "2m" if jog == 2 else "150s"
        s.name = f"VO2max {n}x{rep}' @ {fmt_pace(p.interval)}"
        s.steps = (f"Warmup\n- {wu}m {easy}\n- 4x 15s {strides}\n\nMain set {n}x\n- {rep}m {vo2}\n- {jog_txt} {rec}\n\n"
                   f"Cooldown\n- {cd}m {easy}")
    elif k == "mp_run":
        main = max(10, min(s.mp_minutes or 10 ** 6, m - wu - cd))
        main = max(10, round(main * s.scale))
        s.minutes = main + wu + cd
        s.name = f"{RACE_LABEL[p.race]} {main}' @ {fmt_pace(mp_pace)}"
        s.steps = f"Warmup\n- {wu}m {easy}\n\nMain set\n- {main}m {mp}\n\nCooldown\n- {cd}m {easy}"
    elif k == "race_reps":
        rep, jog, jmin = (3, "2m", 2) if p.race == "5k" else (4, "90s", 1.5)
        n = reps((m - wu - cd - 1) // (rep + jmin), 6 if p.race == "5k" else 7, 2)
        s.minutes = round(wu + cd + 1 + n * (rep + jmin))
        s.name = f"{RACE_LABEL[p.race]} {n}x{rep}' @ {fmt_pace(mp_pace)}"
        s.steps = (f"Warmup\n- {wu}m {easy}\n- 4x 15s {strides}\n\nMain set {n}x\n- {rep}m {mp}\n- {jog} {rec}\n\n"
                   f"Cooldown\n- {cd}m {easy}")
    elif k == "test_5k":
        s.minutes = 47
        s.name = "Fitness test: 5 km all-out"
        s.steps = (f"Warmup\n- 15m {easy}\n- 4x 15s {strides}\n\nTest\n- 5km {band(T / 0.99, T / 1.12)}\n\n"
                   f"Cooldown\n- 10m {easy}")
        s.notes.append("Even pace, as hard as you can hold. Flat route or track. Your training paces update from this run.")
    elif k == "ride_3015":
        sets = 3 if m >= 50 else 2
        fit = (m - wu - cd - 3 * (sets - 1)) / (sets * 0.75)
        n = max(6, min(13, int(fit), round((10 + max(-1, s.level) * 2) * s.scale)))
        s.minutes = round(wu + cd + sets * n * 0.75 + 3 * (sets - 1))
        s.name = f"VO2max ride {sets}x({n}x 30/15)"
        block = f"- 30s {watts(118, 128)}\n- 15s {watts(50)}"
        mid = f"\n\n- 3m {watts(50)}\n\n".join(f"{lab} set {n}x\n{block}" for lab in ["First", "Second", "Third"][:sets])
        s.steps = f"Warmup\n- {wu}m {watts(55, 75)}\n\n{mid}\n\nCooldown\n- {cd}m {watts(50)}"
        s.notes.append("30 s hard, 15 s easy. Keep the hard parts even: the last set should match the first.")
    elif k == "ride_4x8":
        work = 8 if (m - wu - cd + 2) // 10 >= 2 else 6     # short on time: six-minute efforts
        n = reps((m - wu - cd + 2) // (work + 2), 4, 2)
        s.minutes = round(wu + cd + n * (work + 2) - 2)
        s.name = f"VO2max ride {n}x{work}'"
        s.steps = (f"Warmup\n- {wu}m {watts(55, 75)}\n\nMain set {n}x\n- {work}m {watts(100, 106)}\n- 2m {watts(50)}\n\n"
                   f"Cooldown\n- {cd}m {watts(50)}")
        s.notes.append("Eight-minute efforts at the hardest power you can repeat for every one of them.")
    elif k == "ride_faststart":
        n = reps((m - wu - cd) // 8, 5, 2)
        s.minutes = round(wu + cd + n * 8)
        s.name = f"VO2max ride {n}x5' fast start"
        s.steps = (f"Warmup\n- {wu}m {watts(55, 75)}\n\nMain set {n}x\n- 90s {watts(112, 120)}\n- 210s {watts(98, 104)}\n- 3m {watts(50)}\n\n"
                   f"Cooldown\n- {cd}m {watts(50)}")
        s.notes.append("Start each effort hard for 90 s, then settle and hold. The fast start gets your breathing to its limit sooner.")
    elif k == "ride_test":
        s.minutes = 55
        s.name = "Fitness test: 20-min FTP test"
        s.steps = (f"Warmup\n- 15m {watts(55, 75)}\n- 3m {watts(100, 105)}\n- 5m {watts(50)}\n\nTest\n- 20m {watts(100, 112)}\n\n"
                   f"Cooldown\n- 12m {watts(50)}")
        s.notes.append("20 minutes as hard as you can hold evenly. Your FTP estimate updates from this ride.")
    elif k == "long":
        s.name = f"Long run {m}'"
        s.steps = f"- {m}m {long_hr or easy}"
        if long_hr:
            s.notes.append(cap_note(0.89))
    elif k in ("long_ff", "progression"):
        fast = 15 if m >= 60 else 12
        steady = band(T / 0.90, T / 0.97)   # between marathon and threshold effort
        s.name = f"Long run {m}' with fast finish" if k == "long_ff" else f"Progression run {m}'"
        s.steps = f"- {m - fast - 5}m {long_hr or easy}\n\nFast finish\n- {fast}m {steady}\n\n- 5m {easy}"
        if long_hr:
            s.notes.append(f"Easy part: heart rate under {p.hr_cap(0.89)} bpm.")
        s.notes.append("Finish strong but controlled: comfortably hard, not a race.")
    elif k == "long_mp":
        mpm = max(10, round(min(s.mp_minutes or 30, m - 30) * s.scale))
        label = "MP" if p.race == "marathon" else "race pace"
        if s.variant and mpm >= 30:                    # every other week: the same work in three blocks with short floats
            blk = mpm // 3
            s.name = f"Long run {m}' with 3x{blk}' @ {label}"
            s.steps = f"- {m - 3 * blk - 8 - 5}m {long_hr or easy}\n\nRace-pace blocks 3x\n- {blk}m {mp}\n- 4m {easy}\n\n- 1m {easy}"
        else:
            s.name = f"Long run {m}' with {mpm}' @ {label}"
            s.steps = f"- {m - mpm - 5}m {long_hr or easy}\n\nMarathon pace\n- {mpm}m {mp}\n\n- 5m {easy}"
        if long_hr:
            s.notes.append(f"Easy part: heart rate under {p.hr_cap(0.89)} bpm.")
        s.notes.append("Practise race fuelling: 60-90 g carbs/h during the MP block.")
    elif k == "ride_recovery":
        s.name, s.steps = f"Recovery spin {m}'", f"- {m}m {watts(45, 55)}"
    elif k == "ride_long":
        s.name, s.steps = f"Long ride {m}'", f"- {m}m {watts(58, 72)}"
        s.notes.append("Steady and easy enough to talk. Eat 40-60 g of carbs per hour.")
    elif k == "ride_z2":
        s.name, s.steps = f"Endurance ride {m}'", f"- {m}m {watts(60, 72)}"
    elif k == "ride_sweetspot":
        swu = 10 if m >= 40 else 8
        if (m - swu - 5) // 16 >= 2:
            n = reps((m - swu - 5 + 4) // 16, 3, 2)
            s.minutes = round(swu + n * 16 - 4 + max(5, min(10, m - swu - n * 16 + 4)))
            s.name = f"Sweet spot {n}x12'"
            s.steps = (f"Warmup\n- {swu}m {watts(55, 70)}\n\nMain set {n}x\n- 12m {watts(88, 94)}\n- 4m {watts(55)}\n\n"
                       f"Cooldown\n- {max(1, s.minutes - swu - n * 16)}m {watts(55)}")
        else:                                           # short on time: one unbroken block
            blk = max(8, round((m - swu - 5) * s.scale))
            s.minutes = swu + blk + 5
            s.name = f"Sweet spot 1x{blk}'"
            s.steps = f"Warmup\n- {swu}m {watts(55, 70)}\n\nMain set\n- {blk}m {watts(88, 94)}\n\nCooldown\n- 5m {watts(55)}"
    elif k == "ride_vo2":
        n = reps((m - wu - cd + 4) // 8, 5, 2) + (1 if s.level >= 2 and m >= 70 and s.scale >= 1 else 0)
        s.minutes = round(wu + cd + n * 8 - 4)
        s.name = f"VO2max ride {n}x4'"
        s.steps = (f"Warmup\n- {wu}m {watts(55, 75)}\n\nMain set {n}x\n- 4m {watts(108, 118)}\n- 4m {watts(50)}\n\n"
                   f"Cooldown\n- {cd}m {watts(55)}")
    elif k == "race":
        s.name = f"RACE DAY - target {fmt_pace(p.marathon_goal)}/km"
        s.steps = f"- {p.race_km:.1f}km {band(p.marathon_goal / 0.99, p.marathon_goal / 1.01)}"
    if s.fill and k in HARD and "\n\nCooldown\n" in s.steps and m - s.minutes >= 8:
        # more time than the hard part needs: the rest becomes easy volume after the main set
        ride = s.sport == "Ride"
        add = min(m - s.minutes, 45 if ride else 30)
        head, tail = s.steps.rsplit("\n\nCooldown\n", 1)
        s.steps = f"{head}\n\nEasy volume\n- {add}m {watts(60, 72) if ride else (easy_hr or easy)}\n\nCooldown\n{tail}"
        s.minutes += add
        s.name += f" + {add}' easy"
    if s.scale < 1 and k in HARD:
        s.name += " (reduced)"
    if k in BENEFIT and k not in ("rest", "race"):
        s.notes.insert(0, f"Benefit: {BENEFIT[k]}." + (f" Level {s.level + 1}." if k in FAMILY and s.level else ""))
    return s


def reduce(s: Session, p: Paces, phase: str) -> Session:
    """The same session with about a third less hard work, for a slightly tired day.
    Sessions with no repeats to cut (fast-finish long run, progression run, tests)
    lose their hard part instead: the long run stays, the fast finish goes."""
    if s.kind in ("long_ff", "progression", "test_5k", "ride_test"):
        return downgrade(s, p, phase)
    out = Session(date=s.date, kind=s.kind, minutes=s.minutes, mp_minutes=s.mp_minutes, level=s.level, bonus=s.bonus,
                  variant=s.variant, scale=0.7, equipment=s.equipment, fill=s.fill)
    return render(out, p, phase)


def downgrade(s: Session, p: Paces, phase: str) -> Session:
    new_kind = DOWNGRADE.get(s.kind, "rest")
    minutes = s.minutes
    if s.kind == "long" and new_kind == "easy":
        minutes = min(60, int(s.minutes * 0.6))
    if new_kind == "recovery":
        minutes = min(40, minutes)
    if new_kind == "ride_recovery":
        minutes = min(45, minutes)
    if s.kind == "ride_long":
        minutes = min(60, minutes)
    out = Session(date=s.date, kind=new_kind, minutes=minutes, mp_minutes=s.mp_minutes)
    return render(out, p, phase)
