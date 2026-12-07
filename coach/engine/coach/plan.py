"""Periodised plan: phases toward the race, weekly template from your time.

Philosophy for a time-crunched sub-3: ~80 % easy, two quality sessions and
one long run per week. Running is the priority until race day; the bike
keeps FTP alive (one sweet-spot session in base, easy rides in build) and
becomes the main focus after the marathon (5 W/kg block).

`[availability]` is a cap per weekday, not a target: quality sessions use up
to the cap, easy runs stay short. `[fixed.<day>]` sessions (e.g. the Tuesday
Z1 run with a friend) are planned around and never changed.
"""
from __future__ import annotations

import datetime as dt

from .athlete import Paces
from .settings import day_adjust, focus_of
from .workouts import BIKE_VO2, DOWNGRADE, Session, render

DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def phase_for(day: dt.date, race: dt.date) -> tuple[str, int]:
    monday = day - dt.timedelta(days=day.weekday())
    weeks_out = (race - monday).days // 7
    if day > race:
        return "post", weeks_out
    if weeks_out > 15:
        return "base", weeks_out
    if weeks_out > 5:
        return "build", weeks_out
    if weeks_out > 1:
        return "peak", weeks_out
    return "taper", weeks_out


def _roles(avail: dict[str, int], rest_days=(), fixed_days=(), second_long: bool = True) -> dict[int, str]:
    """Assign long / long2 / q1 / q2 / easy / fixed / rest to weekdays (0 = Monday).
    long2 = a second long day (100+ minutes available) next to the long run: a long endurance ride."""
    mins = {i: int(avail.get(d, 0)) for i, d in enumerate(DAYS)}
    roles = {i: "rest" for i in range(7)}
    for i in fixed_days:
        roles[i] = "fixed"
    open_days = [i for i, m in mins.items()
                 if m > 0 and i not in fixed_days and DAYS[i] not in rest_days]
    if not open_days:
        return roles
    long_day = max(open_days, key=lambda i: (mins[i], i >= 5))
    roles[long_day] = "long"

    def gap(a, b):
        d = abs(a - b) % 7
        return min(d, 7 - d)

    candidates = sorted((i for i in open_days if i != long_day and mins[i] >= 45),
                        key=lambda i: (-gap(i, long_day), -mins[i]))
    picked: list[int] = []
    for i in candidates:
        if gap(i, long_day) >= 2 and all(gap(i, j) >= 2 for j in picked):
            picked.append(i)
        if len(picked) == 2:
            break
    for name, i in zip(["q1", "q2"], sorted(picked)):
        roles[i] = name
    if second_long:
        nxt = [i for i in open_days if roles[i] == "rest" and mins[i] >= 100 and gap(i, long_day) == 1]
        if nxt:
            roles[max(nxt, key=lambda i: ((i - long_day) % 7 == 1, mins[i]))] = "long2"
    for i in open_days:
        if roles[i] == "rest":
            roles[i] = "easy"
    return roles


def planned_session(day: dt.date, cfg: dict, paces: Paces) -> Session:
    monday = day - dt.timedelta(days=day.weekday())
    return plan_week(monday, cfg, paces)[day.weekday()]


def plan_week(monday: dt.date, cfg: dict, paces: Paces) -> list[Session]:
    """One calendar week. With recent training data (cfg['_recent']) the
    running volume is ramped up safely: the long run grows ~15 %/week, total
    run minutes ~20 %/week, and easy runs above that budget become easy rides."""
    out = [_template(monday + dt.timedelta(days=i), cfg, paces) for i in range(7)]
    race = dt.date.fromisoformat(cfg["goal"]["race_date"])
    phase, weeks_out = phase_for(monday, race)
    _no_run(out, cfg, paces, phase, weeks_out)
    out = _ramp(out, monday, cfg, paces, phase)
    _add_intensity(out, cfg, paces, phase, weeks_out)
    _limit_hard(out, cfg, paces, phase)
    _apply_wishes(out, cfg, paces, phase, weeks_out)
    _no_bike_days(out, monday, cfg, paces, phase)
    _add_strength(out, cfg, paces, phase, weeks_out, race)
    _fit_week(out, cfg, paces, phase, weeks_out)
    return out


def _cap(cfg: dict, i: int, day: dt.date) -> tuple[int, bool]:
    """Time available on a day, and whether you set it by hand for that date."""
    a = day_adjust(cfg, day)
    if a.get("minutes") is not None:
        return int(a["minutes"]), True
    if a.get("max_minutes") is not None:
        return int(a["max_minutes"]), False
    return int(cfg["availability"].get(DAYS[i], 0)), False


RUN2BIKE = {"easy": "ride_z2", "easy_strides": "ride_z2", "recovery": "ride_recovery", "long": "ride_long", "long_ff": "ride_long",
            "long_mp": "ride_long", "progression": "ride_sweetspot", "threshold": "ride_sweetspot", "mp_run": "ride_sweetspot",
            "test_5k": "ride_test"}


def _no_run(out: list[Session], cfg: dict, paces: Paces, phase: str, weeks_out: int) -> None:
    """Cyclists who do not run: every running session becomes its cycling counterpart."""
    if cfg.get("sports", {}).get("run", True):
        return
    pcfg = cfg.get("plan", {})
    for i, s in enumerate(out):
        if s.sport != "Run" or s.fixed or s.kind in ("rest", "race"):
            continue
        cap, exact = _cap(cfg, i, s.date)
        kind = RUN2BIKE.get(s.kind) or BIKE_VO2[(weeks_out + i) % 4]
        if kind == "ride_sweetspot" and any(x.kind == "ride_sweetspot" for x in out[:i]):
            kind = BIKE_VO2[weeks_out % 4]          # not two sweet-spot days in one week
        m = s.minutes
        if kind == "ride_long":                     # a long ride is longer than a long run
            m = min(cap, max(m, int(min(cap, int(pcfg.get("long_ride_max") or 180)) * (0.75 if s.minutes < 0.8 * cap and weeks_out % 4 == 3 else 1))))
        elif kind == "ride_z2":
            m = min(cap, max(m, 45))
        out[i] = render(Session(s.date, kind, int(cap if exact else m), level=s.level, variant=s.variant, fill=exact), paces, phase)


def _no_bike_days(out: list[Session], monday: dt.date, cfg: dict, paces: Paces, phase: str) -> None:
    """Days without a bike (travel): rides become easy runs while your running
    has room for them this week, and rest days once it does not."""
    easy_min = int(cfg.get("plan", {}).get("easy_minutes", 50))
    rec = cfg.get("_recent")
    room = 10 ** 6
    if rec and phase not in ("taper", "post"):
        k = max(0, (monday - rec["week_start"]).days // 7)
        room = rec["run_budget"] * 1.2 ** k + 15 - sum(s.minutes for s in out if s.sport == "Run" and s.kind not in ("rest", "race"))
    for i, s in enumerate(out):
        if s.sport != "Ride" or s.fixed or day_adjust(cfg, s.date).get("bike") is not False:
            continue
        cap, _ = _cap(cfg, i, s.date)
        m = int(min(easy_min, cap, room))
        new = Session(s.date, "easy", m) if m >= 25 else Session(s.date, "rest", 0)
        new.notes.append("No bike on this day: an easy run instead." if m >= 25 else
                         "No bike on this day, and more running would be too big a jump this week: rest.")
        out[i] = render(new, paces, phase)
        room -= m if m >= 25 else 0


EASYISH = ("easy", "easy_strides", "recovery", "ride_z2", "ride_recovery")
LONGS = ("long", "long_mp", "long_ff")


def _apply_wishes(out: list[Session], cfg: dict, paces: Paces, phase: str, weeks_out: int) -> None:
    """"Today I want easy" / "today I want intervals". The week keeps its content
    where it can: the session you skip moves to a later free day, and the
    intervals you pull forward leave their old day easy. Fixed sessions, the
    race and days set to no-intensity are never touched."""
    pcfg = cfg.get("plan", {})
    rest_days = set(pcfg.get("rest_days", []))
    easy_min = int(pcfg.get("easy_minutes", 50))
    wd = lambda i: out[i].date.strftime("%A")

    def make(i: int, kind: str, src: Session | None = None, minutes: int | None = None, scale: float = 1.0) -> Session:
        cap, exact = _cap(cfg, i, out[i].date)
        m = minutes if minutes is not None else (src.minutes if src else easy_min)
        m = int(cap if exact and kind != "rest" else max(20, min(m, cap or m)))
        new = Session(out[i].date, kind, 0 if kind == "rest" else m, mp_minutes=src.mp_minutes if src else 0,
                      level=src.level if src else 0, bonus=src.bonus if src else False, variant=weeks_out % 2, fill=exact,
                      scale=scale)
        return render(new, paces, phase)

    def free(j: int) -> bool:
        a = day_adjust(cfg, out[j].date)
        return not (out[j].fixed or out[j].kind == "race" or a.get("want") or a.get("rest") or a.get("intensity") == "none")

    def clash(j: int, skip: int) -> bool:           # would a hard session on day j sit next to another hard one?
        return any(0 <= k < 7 and k != skip and out[k].hard for k in (j - 1, j + 1))

    def move_later(i: int) -> int | None:
        """Find a later day this week that can take session i, put it there, return that day."""
        s = out[i]
        big = s.kind in LONGS or s.kind == "ride_long"
        for j in range(i + 1, 7):
            t = out[j]
            cap, _ = _cap(cfg, j, t.date)
            # an easy day can take it; so can the week's extra session, which matters less than a planned one
            fits = t.kind in EASYISH or (s.kind in LONGS and t.kind == "ride_long") or (t.bonus and not s.bonus and not big)
            if not free(j) or DAYS[j] in rest_days or not fits or cap < (s.minutes if big else 30) \
                    or (s.hard and not t.hard and clash(j, i)):
                continue
            out[j] = make(j, s.kind, s, minutes=min(s.minutes, cap))
            return j
        return None

    first = out[0].date
    carry = day_adjust(cfg, first - dt.timedelta(days=1)).get("want") == "hard"     # intervals chosen on Sunday
    for i in range(7):
        s = out[i]
        adj = day_adjust(cfg, s.date)
        want = adj.get("want") or ("easy" if i == 0 and carry and s.hard and s.kind not in LONGS else None)
        asked = adj.get("want_note") or ("You chose intervals yesterday" if not adj.get("want") else "You asked for an easy day")
        if not want or s.fixed or s.kind == "race":
            continue
        if want == "easy":
            if s.kind == "rest":
                out[i] = make(i, "easy")
                out[i].notes.append("You asked for an easy session on your rest day.")
            elif s.hard or s.kind in LONGS or s.kind == "ride_long":
                j = move_later(i)
                out[i] = make(i, "easy")
                out[i].notes.append(f"{asked}. " + (f"'{s.name}' moves to {wd(j)}." if j is not None
                                                     else f"'{s.name}' has no free day left this week and is dropped."))
                if j is not None:
                    out[j].notes.append(f"Moved here from {wd(i)}.")
        elif want == "hard" and not s.hard and s.kind not in LONGS:
            cap, _ = _cap(cfg, i, s.date)
            if adj.get("intensity") == "none" or cap < 30:
                s.notes.append("You asked for intervals, but this day is set to easy only or is too short.")
                continue
            j = next((k for k in range(i + 1, 7) if out[k].hard and out[k].kind not in LONGS and free(k)), None)
            if j is not None:                       # pull the next quality session forward, leave its day easy
                h = out[j]
                out[i] = make(i, h.kind, h, minutes=min(h.minutes, cap))
                out[j] = make(j, "rest" if s.kind == "rest" else s.kind, None if s.kind == "rest" else s,
                              minutes=None if s.kind == "rest" else s.minutes)
                out[i].notes.append(f"You asked for intervals: pulled forward from {wd(j)}, which is now easy.")
                out[j].notes.append(f"Easy now: you did this day's session on {wd(i)}.")
            else:                                   # nothing left to pull forward: an extra session, and no hard day after it
                ride = s.sport == "Ride" and cfg.get("sports", {}).get("bike", True)
                kind = BIKE_VO2[weeks_out % 4] if ride else ("vo2" if weeks_out % 2 else "threshold")
                after_hard = i > 0 and out[i - 1].hard     # straight after a hard day it is a shorter version
                out[i] = make(i, kind, minutes=min(cap, int(pcfg.get("quality_minutes", 75))), scale=0.7 if after_hard else 1.0)
                out[i].notes.append("You asked for intervals: an extra session on top of this week's plan."
                                    + (" Shorter, because yesterday was hard too." if after_hard else ""))
                if i < 6 and out[i + 1].hard and free(i + 1):
                    nxt = out[i + 1]
                    out[i + 1] = make(i + 1, DOWNGRADE.get(nxt.kind, "easy"), nxt)
                    out[i + 1].notes.append("Eased because you chose intervals the day before.")


def _fit_week(out: list[Session], cfg: dict, paces: Paces, phase: str, weeks_out: int = 0) -> None:
    """Keep the whole week (training and strength) inside the hours you set.
    Time is taken where it costs the least fitness: easy sessions first, then
    the long ride, the extra session and strength, then the long run, and the
    quality sessions last. Their hard parts are what a short week lives on."""
    hours = cfg.get("plan", {}).get("weekly_hours_max")
    if not hours or phase == "post" or any(s.kind == "race" for s in out):
        return
    easy_week = phase in ("base", "build", "peak") and weeks_out % 4 == 3
    budget = int(hours * 60 * (0.75 if easy_week else 1))     # every fourth week is an easier one: three quarters of the limit
    over = lambda: sum(s.total_minutes for s in out) - budget
    if over() <= 0:
        return
    focus, dist = focus_of(cfg), cfg["goal"].get("distance", "marathon")
    long_floor = {"marathon": 120, "half": 100}.get(dist, 75) if focus == "run" else {"marathon": 105, "half": 90}.get(dist, 75)
    note = f"Shortened to keep the week inside your {hours:g} h."
    free = lambda s: not (s.fixed or s.kind in ("rest", "race") or day_adjust(cfg, s.date).get("minutes") is not None)

    def shrink(pick, floor: int) -> None:
        for i, s in enumerate(out):
            if over() <= 0:
                return
            if not free(s) or not pick(s) or s.minutes <= floor:
                continue
            new = render(Session(s.date, s.kind, max(floor, s.minutes - over()), mp_minutes=s.mp_minutes, level=s.level, bonus=s.bonus,
                                 variant=s.variant, scale=s.scale), paces, phase)
            new.notes += [n for n in s.notes if n not in new.notes and not n.startswith("Benefit")] + [note]
            new.extra = s.extra
            out[i] = new

    def strength(minutes: int) -> None:
        for s in out:
            if over() > 0 and s.extra and s.extra.minutes > minutes:
                if minutes:
                    s.extra = render(Session(s.date, s.extra.kind, minutes, equipment=s.extra.equipment), paces, phase)
                    s.extra.notes.append(note)
                else:
                    s.extra = None

    easy = lambda s: s.kind in EASYISH
    shrink(easy, 30)
    shrink(lambda s: s.kind == "ride_long", 75)
    shrink(lambda s: s.bonus and s.hard, 40)
    strength(15)
    shrink(lambda s: s.kind == "ride_long", 60)
    shrink(lambda s: s.kind in LONGS, long_floor)
    shrink(lambda s: s.hard and not s.bonus and s.kind not in LONGS, 50)
    for i, s in enumerate(out):                     # still too much: the extra session goes, then easy sessions
        if over() > 0 and free(s) and s.bonus:
            out[i] = render(Session(s.date, "rest", 0), paces, phase)
            out[i].notes.append(f"The extra session is left out to keep the week inside your {hours:g} h.")
    shrink(easy, 20)
    strength(0)
    shrink(lambda s: s.kind in LONGS, 75)


def key_sessions(week: list[Session], long_race: bool = True) -> dict:
    """The (up to) three sessions that matter most this week, in order.
    Marathon and half: long run first, then the quality run, then the next
    hard session. Shorter races: the quality run comes first."""
    def rank(s: Session):
        if s.kind in ("race", "rest") or s.bonus or s.fixed:
            return None
        if s.kind in ("long", "long_mp", "long_ff"):
            return 0 if long_race else 1
        if s.hard and s.sport == "Run":
            return 1 if long_race else 0
        if s.hard and s.sport == "Ride":
            return 2
        return 3 if s.kind == "ride_long" else None
    if any(s.kind == "race" for s in week):
        return {}
    cands = sorted((rank(s), s.date) for s in week if rank(s) is not None)[:3]
    return {d: (i + 1, len(cands)) for i, (_, d) in enumerate(cands)} if len(cands) >= 2 else {}


def _limit_hard(out: list[Session], cfg: dict, paces: Paces, phase: str) -> None:
    """plan.hard_sessions_max: drop the least important hard sessions first
    (extra session, fast finish, second quality day); the long run and the first quality day stay longest."""
    limit = cfg.get("plan", {}).get("hard_sessions_max")
    if limit is None:
        return
    def rank(s: Session) -> int:
        return 0 if s.bonus else 1 if s.kind == "long_ff" else 2 if s.kind in ("mp_run", "race_reps", "ride_sweetspot", "progression", *BIKE_VO2) else 3 if s.kind in ("threshold", "vo2") else 4
    while sum(1 for s in out if s.hard and s.kind != "race") > limit:
        cands = [i for i, s in enumerate(out) if s.hard and s.kind not in ("race", "test_5k", "ride_test") and not s.fixed]
        if not cands:
            break
        i = min(cands, key=lambda j: (rank(out[j]), -j))
        s = out[i]
        kind = DOWNGRADE.get(s.kind, "easy")
        mins = s.minutes if s.kind.startswith("long") else min(s.minutes, int(cfg.get("plan", {}).get("easy_minutes", 50)) if not kind.startswith("ride") else 60)
        out[i] = render(Session(s.date, kind, mins), paces, phase)


def _add_intensity(out: list[Session], cfg: dict, paces: Paces, phase: str, weeks_out: int) -> None:
    """High-intensity mode for people with little time: one more hard session
    a week (on the bike when possible, so the legs take no extra pounding) and
    a fast finish on the easy long run. Skipped in easier weeks, near the race,
    and when your heart-rate data says you already train hard enough."""
    pcfg = cfg.get("plan", {})
    if pcfg.get("intensity", "standard") != "high" or phase not in ("base", "build", "peak"):
        return
    if phase in ("base", "build") and weeks_out % 4 == 3:        # recovery week stays easy
        return
    mix = cfg.get("_mix")
    if mix and mix.get("hard", 0) >= 0.30:                         # already a lot of hard work: don't pile on
        return
    bike = cfg.get("sports", {}).get("bike", True)
    for i, s in enumerate(out):                                    # fast finish on a plain long run
        if s.kind == "long" and s.minutes >= 60 and day_adjust(cfg, s.date).get("intensity") != "none":
            out[i] = render(Session(s.date, "long_ff", s.minutes), paces, phase)
    best = None
    for i, s in enumerate(out):
        if s.fixed or s.hard or s.kind not in ("easy", "easy_strides", "ride_z2", "recovery"):
            continue
        a_i = day_adjust(cfg, s.date)
        if a_i.get("intensity") == "none" or a_i.get("max_minutes") is not None or a_i.get("bike") is False:
            continue
        nxt, prev = out[(i + 1) % 7], out[i - 1]
        if nxt.hard or (prev.hard and not bike):                   # never before a hard day; run-only never after one
            continue
        cap, exact = _cap(cfg, i, s.date)
        if cap < 45:
            continue
        score = (nxt.kind == "rest", cap)
        if best is None or score > best[0]:
            best = (score, i, cap, exact)
    if best:
        _, i, cap, exact = best
        # like a watch's "load focus": top up whichever kind of hard work your heart-rate data is short of
        short_top = bool(mix) and mix.get("top", 1) < 0.03 and not any(x.kind in ("vo2", *BIKE_VO2) for x in out)
        has_ss = any(x.kind == "ride_sweetspot" for x in out)
        has_vo2 = any(x.kind in BIKE_VO2 for x in out)
        # complement what the week already has; otherwise follow the load focus
        no_vo2 = not has_vo2 and not any(x.kind == "vo2" for x in out)
        # a week without any VO2max work gets it here every other week, in one of four formats
        want_vo2 = has_ss or (short_top and not has_vo2) or (no_vo2 and weeks_out % 2 == 0)
        kind = (BIKE_VO2[(weeks_out // 2) % 4 if not has_ss else weeks_out % 4] if want_vo2 else "ride_sweetspot") if bike else "progression"
        if kind in BIKE_VO2 and any(x.kind == kind for x in out):      # not the same interval format twice in a week
            kind = next((k for k in BIKE_VO2 if not any(x.kind == k for x in out)), kind)
        rec = cfg.get("_recent")
        if bike and rec and focus_of(cfg) == "run" and cfg["goal"].get("distance", "marathon") in ("marathon", "half"):
            k_w = max(0, (out[0].date - rec["week_start"]).days // 7)
            room = rec["run_budget"] * 1.2 ** k_w - sum(x.minutes for x in out if x.sport == "Run" and x.kind != "race")
            prev_run_hard = out[i - 1].hard and out[i - 1].sport == "Run"
            if room >= 45 and not prev_run_hard:    # your running can take more: make the extra session a run
                kind = "progression"
        from .workouts import FAMILY
        new = Session(out[i].date, kind, cap if exact else min(cap, 60 if kind.startswith("ride") else max(out[i].minutes, 45)),
                      bonus=True, fill=exact, variant=weeks_out % 2, level=(cfg.get("_levels") or {}).get(FAMILY.get(kind, ""), 0))
        new = render(new, paces, phase)
        new.notes.append("Extra quality session of your high-intensity plan." + (" On the bike, so your legs get the stimulus without the impact." if kind.startswith("ride") else " A run, because your running volume now has room for it."))
        out[i] = new


def _add_strength(out: list[Session], cfg: dict, paces: Paces, phase: str, weeks_out: int, race: dt.date) -> None:
    """Two short heavy sessions a week while building, one to maintain later,
    none in race week. Placed on easier days, ideally the day after a hard
    session and never right before one (see SCIENCE.md)."""
    scfg = cfg.get("strength", {})
    if not scfg.get("enabled", False):
        return
    mins = int(scfg.get("minutes", 25))
    equipment = scfg.get("equipment", "gym")
    recovery_week = phase in ("base", "build") and weeks_out % 4 == 3
    if phase == "base" or (phase == "build" and weeks_out > 10):
        n = 2
    elif phase in ("build", "peak") or (phase == "taper" and weeks_out == 1):
        n = 1
    elif phase == "post":
        n = 2 if (out[0].date - race).days >= 14 else 0
    else:
        n = 0
    if recovery_week:
        n = min(n, 1)
    if n == 0:
        return
    rest_days = set(cfg.get("plan", {}).get("rest_days", []))
    cands = []
    for i, s in enumerate(out):
        cap, _exact = _cap(cfg, i, s.date)
        if s.fixed or s.kind in ("race", "rest", "long", "long_mp", "long_ff") or DAYS[i] in rest_days:
            continue
        a_i = day_adjust(cfg, s.date)
        if a_i.get("strength") is False or a_i.get("rest"):
            continue
        if s.hard and not (s.bonus and s.sport == "Ride"):   # hard days stay as they are, except the bonus bike day ("hard days hard")
            continue
        if 0 <= (race - s.date).days < 10:      # nothing heavy in the last 10 days
            continue
        if cap - min(s.minutes, 30) < mins:     # even a shortened easy session leaves no room
            continue
        nxt, prev = out[(i + 1) % 7], out[i - 1]
        cands.append((2 * (not nxt.hard) + prev.hard + s.bonus, -i, i, cap))
    picked: list[int] = []
    for _, _, i, cap in sorted(cands, reverse=True):
        if all(abs(i - j) >= 2 for j in picked):
            picked.append(i)
            s = out[i]
            if s.minutes + mins > cap:          # keep the day inside your time limit
                short = Session(s.date, s.kind, cap - mins, mp_minutes=s.mp_minutes, bonus=s.bonus, level=s.level,
                                variant=s.variant, fill=s.fill)
                short.notes = [n for n in s.notes if n.startswith("Extra quality")]
                out[i] = s = render(short, paces, phase)
            kind = "strength_m" if n == 1 and phase != "base" else ("strength_a" if len(picked) == 1 else "strength_b")
            s.extra = render(Session(s.date, kind, mins, equipment=equipment), paces, phase)
        if len(picked) == n:
            break


def _ramp(out: list[Session], monday: dt.date, cfg: dict, paces: Paces, phase: str) -> list[Session]:
    rec = cfg.get("_recent")
    if not rec or phase in ("taper", "post"):
        return out
    k = max(0, (monday - rec["week_start"]).days // 7)
    long_allowed = rec["long_min"] * 1.15 ** k
    budget = rec["run_budget"] * 1.2 ** k
    for i, s in enumerate(out):
        if s.kind in ("long", "long_mp", "long_ff") and s.minutes > long_allowed:
            m = int(round(long_allowed / 5) * 5)
            kind = s.kind if m >= 100 else "long"
            new = Session(s.date, kind, m, mp_minutes=min(s.mp_minutes, m // 4))
            new.notes.append("Long run is building up step by step from your recent runs.")
            out[i] = render(new, paces, phase)
    ride_allowed = rec.get("ride_long_min", 10 ** 6) * 1.15 ** k
    for i, s in enumerate(out):
        if s.kind == "ride_long" and s.minutes > ride_allowed:
            new = Session(s.date, "ride_long", int(round(ride_allowed / 5) * 5))
            new.notes.append("Long ride is building up step by step from your recent rides.")
            out[i] = render(new, paces, phase)
    excess = sum(s.minutes for s in out if s.sport == "Run" and s.kind not in ("rest", "race")) - budget
    for i in reversed(range(7)):
        s = out[i]
        if excess <= 15:
            break
        if s.kind in ("easy", "easy_strides", "recovery") and not s.fixed:
            cap, _exact = _cap(cfg, i, s.date)
            if cfg.get("sports", {}).get("bike", True):
                new = Session(s.date, "ride_z2", min(cap, max(s.minutes, 45)))
                new.notes.append("Bike instead of run this week while your running volume builds up.")
            else:
                new = Session(s.date, "rest", 0)
            out[i] = render(new, paces, phase)
            excess -= s.minutes
    return out


def _template(day: dt.date, cfg: dict, paces: Paces) -> Session:
    race = dt.date.fromisoformat(cfg["goal"]["race_date"])
    avail = cfg["availability"]
    pcfg = cfg.get("plan", {})
    dist = cfg["goal"].get("distance", "marathon")
    bike = cfg.get("sports", {}).get("bike", True)
    tests = pcfg.get("fitness_tests", True)
    long_race = dist in ("marathon", "half")
    focus = focus_of(cfg)                           # run | endurance | bike
    fixed_cfg = {k: v for k, v in cfg.get("fixed", {}).items() if k in DAYS}
    wd = day.weekday()
    phase, weeks_out = phase_for(day, race)
    roles = _roles(avail, set(pcfg.get("rest_days", [])), {DAYS.index(k) for k in fixed_cfg}, second_long=bike)
    role = roles[wd]
    if focus == "bike" and bike and role in ("long", "long2") and "long2" in roles.values():
        role = "long2" if role == "long" else "long"    # cyclists: the longest day is the long ride
    cap = int(avail.get(DAYS[wd], 0))
    adj = day_adjust(cfg, day)                      # dated exceptions: travel, busy week, illness...
    if adj.get("max_minutes") is not None:
        cap = int(adj["max_minutes"])
    exact = adj.get("minutes")                      # you changed the time for this day: build the session for it
    if exact is not None:
        cap = int(exact)
    if adj.get("bike") is not None:
        bike = bool(adj["bike"])
    vscale = float(adj.get("volume_scale", pcfg.get("volume_scale", 1.0)))
    days_to_race = (race - day).days
    recovery_week = phase in ("base", "build") and weeks_out % 4 == 3

    def rest() -> Session:
        return render(Session(day, "rest", 0), paces, phase)

    if adj.get("rest") and day != race:
        s = rest()
        if adj.get("note"):
            s.notes.append(str(adj["note"]))
        return s
    if day == race:
        from .athlete import parse_time
        return render(Session(day, "race", round(parse_time(cfg["goal"]["target_time"]) / 60)), paces, phase)
    # Last two days: short shake-out with strides, then a full rest day.
    if 0 < days_to_race <= 2:
        if days_to_race == 2 and cap > 0:
            return render(Session(day, "easy_strides", min(cap, 25)), paces, phase)
        return rest()

    if role == "fixed":
        f = fixed_cfg[DAYS[wd]]
        minutes = int(f.get("minutes", 60))
        if adj.get("max_minutes") is not None and cap < 20:
            return rest()
        if cap:
            minutes = int(exact) if exact is not None else min(minutes, cap)
        s = Session(day, f.get("kind", "social"), minutes, fixed=True)
        if phase == "post" and (day - race).days < 7:
            s.minutes = min(s.minutes, 30)
            s.notes.append("First week after the race: optional. Walk or skip it if your legs are sore.")
        s = render(s, paces, phase)
        if f.get("name"):
            s.name = f["name"]
        return s
    if role == "rest" or cap == 0:
        return rest()
    if phase == "post" and (day - race).days <= (3 if long_race else 1):  # first days after the race: just rest
        return rest()

    # Target length by role, never above the weekday cap.
    if role == "long":
        minutes = min(cap, int(pcfg.get("long_run_max") or {"marathon": 165, "half": 125, "10k": 100, "5k": 90}[dist]))
        if focus == "bike":
            minutes = min(minutes, 75)              # cyclists keep one steady run, not a marathon long run
        minutes = min(cap, int(minutes * vscale))
    elif role == "long2":
        minutes = min(cap, int(min(cap, int(pcfg.get("long_ride_max") or 180)) * vscale))
    elif role in ("q1", "q2"):
        minutes = min(cap, int(pcfg.get("quality_minutes", 75)))
    else:
        minutes = min(cap, int(int(pcfg.get("easy_minutes", 50)) * vscale))
    if exact is not None and role != "fixed":
        minutes = int(exact)
    scale = 1.0
    if exact is not None:
        pass                                        # an explicit time is used as given
    elif recovery_week:
        scale = 0.75
    if phase == "taper" and exact is None:
        # 2-week taper: volume down ~30 % then ~55 %, intensity and frequency kept (Bosquet 2007)
        scale = 0.7 if weeks_out == 1 else 0.45
    minutes = int(minutes * scale)

    kind, mp_minutes = "easy", 0
    if phase == "post":
        if bike:  # after the race the bike block starts
            kind = {"q1": BIKE_VO2[weeks_out % 4], "q2": "ride_sweetspot", "long": "ride_long", "long2": "ride_long", "easy": "easy"}[role]
        else:
            kind = {"q1": "threshold", "q2": "easy_strides", "long": "long", "long2": "easy", "easy": "easy"}[role]
            minutes = min(minutes, 90)
        if (day - race).days < (14 if long_race else 7):  # recover from the race first
            kind = "ride_recovery" if (bike and role != "easy") else "recovery"
            minutes = min(minutes, 45)
    elif role == "long2":
        kind = "ride_long"       # low impact the day after (or before) the long run
    elif role == "long":
        if phase == "base" or not long_race or focus == "bike":
            kind = "long"
        else:
            # race-pace block grows from 20' (15 weeks out) to ~60' (2 weeks out); shorter for a half
            mp_minutes = int(max(20, min(60 if dist == "marathon" else 35, 20 + (15 - weeks_out) * 3)))
            kind = "long_mp" if not recovery_week else "long"
            if phase == "taper":
                mp_minutes = 20
    elif role == "q1":
        # High intensity every week: VO2max and threshold alternate.
        if phase == "base":
            kind = "vo2" if weeks_out % 2 == 0 else "threshold"
        elif phase == "build":
            kind = "vo2" if weeks_out % 4 == 1 else "threshold"
        elif phase == "peak":
            kind = "vo2" if weeks_out % 2 == 0 else "threshold"
        else:
            kind = "threshold"
        if focus == "bike" and bike and phase != "taper":
            kind = BIKE_VO2[weeks_out % 4]          # cycling first: both quality days are on the bike
        if recovery_week or (phase == "taper" and weeks_out == 0):
            kind = "easy_strides"
    elif role == "q2":
        specific = "mp_run" if long_race else "race_reps"
        balanced = bike and focus != "run" and phase in ("build", "peak")
        if phase == "base" or balanced:
            # which week the run (q1) does VO2max; the bike then does the other kind of work
            vo2_week = weeks_out % 2 == 0 if phase != "build" else weeks_out % 4 == 1
            if focus == "bike" and bike:
                kind = "ride_sweetspot"
            elif bike:
                # bike VO2max alternates classic 4-min efforts with 30/15 short intervals (Rønnestad)
                kind = "ride_sweetspot" if vo2_week else BIKE_VO2[(weeks_out // 2) % 4]   # four VO2max formats in rotation
            else:
                kind = "threshold" if vo2_week else "vo2"
        else:
            kind = specific
        if kind == "mp_run":
            # midweek race-pace block grows from 25' to 45' (30' for a half)
            mp_minutes = int(max(25, min(45 if dist == "marathon" else 30, 25 + (15 - weeks_out) * 2)))
        if recovery_week:
            # easier week: a short all-out test keeps the estimates (and paces) honest
            on_bike = bike and (phase == "base" or focus == "bike" or (focus == "endurance" and weeks_out % 8 == 3))
            if tests:
                kind = "ride_test" if on_bike else "test_5k"
            else:
                kind = "ride_z2" if on_bike else "easy_strides"
    else:  # easy days: one easy ride per week in build for low-impact volume
        easy_days = [i for i, r in roles.items() if r == "easy"]
        kind = "easy_strides" if wd == min(easy_days) and len(easy_days) > 1 and phase != "taper" else "easy"
        if bike and phase in ("build", "peak") and wd == max(easy_days) and "long2" not in roles.values():
            kind = "ride_z2"
            minutes = int(exact) if exact is not None else int(min(cap, 60) * scale)

    from .workouts import FAMILY, HARD
    if not bike and kind.startswith("ride"):        # no bike on this day (travel): run easy instead, or rest
        kind, minutes = ("easy", min(minutes, int(pcfg.get("easy_minutes", 50)))) if role in ("easy", "long2", "q2") else ("rest", 0)
    if adj.get("intensity") == "none" and (kind in HARD or (kind == "long" and minutes >= 100)):
        kind = DOWNGRADE.get(kind, "easy") if not kind.startswith("long") else "long"
        minutes = min(minutes, 90 if kind == "long" else int(pcfg.get("easy_minutes", 50)) + 10)
        mp_minutes = 0
    if cap < 30 and kind in HARD:                   # under 30 minutes there is no room for a quality session
        kind, minutes, mp_minutes = "easy", cap, 0
    if kind == "long_mp" and min(minutes, cap) < 75:   # too short for a race-pace block inside a long run
        kind, mp_minutes = "long", 0
    if kind == "long" and min(minutes, cap) < 60:      # an hour or less is simply an easy run
        kind = "easy"
    minutes = min(minutes, cap)
    if kind == "rest" or minutes < 15:
        return rest()
    level = (cfg.get("_levels") or {}).get(FAMILY.get(kind, ""), 0)
    if kind == "mp_run" and level:
        mp_minutes = max(15, mp_minutes + 3 * max(-1, min(level, 2)))
    s = Session(day, kind, max(minutes, 20) if cap >= 20 else minutes, mp_minutes=mp_minutes, level=level,
                variant=weeks_out % 2, fill=exact is not None)
    s = render(s, paces, phase)
    if exact is not None:
        s.notes.append(f"Built for the {int(exact)} min you set for this day.")
    if adj.get("note"):
        s.notes.append(str(adj["note"]))
    return s


def outline(cfg: dict, paces: Paces, today: dt.date, max_weeks: int = 30) -> list[dict]:
    """The road to race day, week by week: phase, hours, long run, hard sessions."""
    race = dt.date.fromisoformat(cfg["goal"]["race_date"])
    monday = today - dt.timedelta(days=today.weekday())
    rows = []
    while monday <= race and len(rows) < max_weeks:
        wk = plan_week(monday, cfg, paces)
        phase, weeks_out = phase_for(monday, race)
        long = max((s.minutes for s in wk if s.kind in ("long", "long_mp", "long_ff")), default=0)
        rows.append({"week": monday.isoformat(), "phase": phase, "weeks_out": weeks_out,
                     "hours": round(sum(s.total_minutes for s in wk if s.kind != "race") / 60, 1),
                     "run_min": sum(s.minutes for s in wk if s.sport == "Run" and s.kind != "race"),
                     "long_ride": max((x.minutes for x in wk if x.kind == "ride_long"), default=0),
                     "long": long, "hard": sum(1 for s in wk if s.hard and s.kind != "race"),
                     "strength": sum(1 for s in wk if s.extra),
                     "easier": phase in ("base", "build") and weeks_out % 4 == 3,
                     "test": any(s.kind in ("test_5k", "ride_test") for s in wk),
                     "key": next((s.name for s in wk if s.kind in ("long_mp", "race")), "")})
        monday += dt.timedelta(days=7)
    return rows
