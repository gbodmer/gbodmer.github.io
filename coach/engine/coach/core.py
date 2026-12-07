"""The coach itself, in plain Python: data in -> plan, reasons and report out.

Used by the daily GitHub run (with the neural net from model.py) and by the
phone app (in the browser, with the light linear model). No network, no
pandas: everything it needs is passed in.
"""
from __future__ import annotations

import datetime as dt
import json

from . import estimates, light
from .settings import focus_of, jsonable, sanitize, day_adjust
from .athlete import build_paces, fmt_pace, fmt_time
from .plan import DAYS, outline, phase_for, planned_session
from .workouts import FAMILY, HARD, Session, downgrade, reduce, render

EXTERNAL_PREFIX = "garmin-coach-"
TERMINAL = {"rest"}


def _nan(x) -> bool:
    return x is None or (isinstance(x, float) and x != x)


def hrv_status(wellness: list[dict], today: dt.date) -> dict | None:
    """HRV-guided training as used in the studies: compare the 7-day average
    with your own normal range (the previous 30 recorded nights, +/- half a
    standard deviation). Below the range = hold back on hard work."""
    import math
    rows = sorted((r for r in wellness if r.get("hrv") and r.get("id", "") <= today.isoformat()), key=lambda r: r["id"])
    week_ago = (today - dt.timedelta(days=7)).isoformat()
    recent = [math.log(r["hrv"]) for r in rows if r["id"] > week_ago]
    base = [math.log(r["hrv"]) for r in rows if r["id"] <= week_ago][-30:]
    if len(recent) < 4 or len(base) < 10:
        return None
    mean = sum(base) / len(base)
    sd = (sum((x - mean) ** 2 for x in base) / (len(base) - 1)) ** 0.5
    now = sum(recent) / len(recent)
    lo, hi = mean - 0.5 * sd, mean + 0.5 * sd
    return {"now": round(math.exp(now), 1), "low": round(math.exp(lo), 1), "high": round(math.exp(hi), 1), "nights": len(recent),
            "status": "low" if now < lo else "high" if now > hi else "normal"}


def run_overload(activities: list[dict], today: dt.date) -> dict | None:
    """This week's running against your own normal week, scored with the model
    learned from 74 competitive runners (coach/priors.py). Needs at least four
    earlier weeks with running; returns None when there is too little to compare."""
    from . import priors
    day = lambda a: (a.get("start_date_local") or "")[:10]
    runs = [a for a in activities if "Run" in (a.get("type") or "") and day(a) < today.isoformat()]
    km = lambda lo, hi: sum((a.get("distance") or 0) for a in runs if (today - dt.timedelta(days=hi)).isoformat() <= day(a) < (today - dt.timedelta(days=lo)).isoformat()) / 1000
    earlier = sorted(x for x in (km(7 * k, 7 * k + 7) for k in range(1, 13)) if x > 0)
    if len(earlier) < 4:
        return None
    normal = max(earlier[len(earlier) // 2], 5.0)
    week = [a for a in runs if day(a) >= (today - dt.timedelta(days=7)).isoformat()]
    zone = [0.0, 0.0]
    for a in week:
        for i, v in enumerate(a.get("icu_hr_zone_times") or []):
            secs = (v if isinstance(v, (int, float)) else (v or {}).get("secs", 0)) or 0
            zone[1 if i >= 2 else 0] += secs
    active = {day(a) for a in activities if (today - dt.timedelta(days=7)).isoformat() <= day(a) < today.isoformat()}
    efforts = [_rpe(a) for a in week if _rpe(a)]
    out = priors.overload_risk(km(0, 7) / normal, km(7, 14) / normal, 7 - len(active), zone[1] / sum(zone) if sum(zone) > 600 else 0.17,
                               max(efforts) / 10 if efforts else None)
    if out:
        out.update(km=round(km(0, 7), 1), normal_km=round(normal, 1))
    return out


def _mind(row: dict) -> int | None:
    """How tired your head is, 1 (fresh) to 4 (drained). Stored in the subjective
    "fatigue" field of Intervals.icu wellness; Garmin's 0-100 stress score is a
    different thing and is not used here."""
    v = row.get("fatigue")
    return int(v) if isinstance(v, (int, float)) and 1 <= v <= 4 else None


def strain_signals(activities: list[dict], state: dict, hrv: dict | None, today: dt.date, wellness: list[dict] | None = None,
                   overload: dict | None = None) -> list[dict]:
    """Signs that training is piling up faster than you absorb it, in three
    groups: recovery (HRV, readiness), load, and how sessions felt. One group
    is normal life; two different groups together bring easy days forward."""
    out = []
    r = state.get("readiness")
    if hrv and hrv.get("status") == "low":
        out.append({"g": "recovery", "t": f"7-day HRV {hrv['now']:.0f} ms is below your normal range"})
    elif not _nan(r) and r < -0.5:
        out.append({"g": "recovery", "t": f"readiness {r:+.1f} is clearly below normal"})
    by: dict = {}
    for a in activities:
        d = (a.get("start_date_local") or "")[:10]
        by[d] = by.get(d, 0.0) + float(a.get("icu_training_load") or 0)
    day = lambda i: by.get((today - dt.timedelta(days=i)).isoformat(), 0.0)
    week = [day(i) for i in range(1, 8)]
    before = sum(day(i) for i in range(8, 36)) / 4
    mean = sum(week) / 7
    sd = (sum((x - mean) ** 2 for x in week) / 7) ** 0.5
    ctl, atl = state.get("ctl"), state.get("atl")
    if not _nan(ctl) and not _nan(atl) and ctl >= 15 and atl / ctl > 1.3:
        out.append({"g": "load", "t": f"fatigue is {atl / ctl:.1f}x your fitness"})
    elif sd > 0 and before > 0 and sum(week) > 1.3 * before and sum(week) >= 300 and mean / sd >= 2.0:
        out.append({"g": "load", "t": f"a heavy week with every day alike (monotony {mean / sd:.1f})"})
    elif overload and overload.get("high"):
        out.append({"g": "load", "t": f"your running week ({overload['km']:.0f} km against a normal {overload['normal_km']:.0f}) looks like the riskiest tenth "
                                      f"of weeks in {overload['n_athletes']} studied runners"})
    very_hard = {(a.get("start_date_local") or "")[:10] for a in activities
                 if (today - dt.timedelta(days=7)).isoformat() <= (a.get("start_date_local") or "")[:10] < today.isoformat() and (_rpe(a) or 0) >= 9}
    if len(very_hard) >= 2:
        out.append({"g": "felt", "t": f"{len(very_hard)} sessions this week felt close to all-out"})
    since = (today - dt.timedelta(days=5)).isoformat()
    heavy_head = [r for r in wellness or [] if since < r.get("id", "") <= today.isoformat() and (_mind(r) or 0) >= 3]
    if len(heavy_head) >= 3:
        out.append({"g": "mind", "t": f"your head was tired on {len(heavy_head)} of the last 5 days"})
    return out


def decide(s: Session, state, model, floor: float, paces, phase, wanted: bool = False) -> tuple[Session, list[str]]:
    why: list[str] = []
    r = state.get("readiness")
    r = 0.0 if _nan(r) else float(r)
    sleep = state.get("sleep_h")
    wrecked = r < -1.5 or (not _nan(sleep) and sleep < 5)

    if wanted and s.hard and not s.fixed and not wrecked:
        # you chose intervals yourself: the coach keeps them, and only shortens them when you are clearly tired
        ctl, atl = state.get("ctl"), state.get("atl")
        jump = not _nan(ctl) and not _nan(atl) and ctl >= 15 and atl / ctl > 1.5
        if (r < -0.75 or jump) and s.scale >= 1:
            s = reduce(s, paces, phase)
            why.append("You asked for intervals. " + (f"Readiness {r:+.1f} is low" if r < -0.75 else "Your last week was a big jump in load")
                       + ", so it is the shorter version.")
        else:
            why.append("You asked for intervals today: kept as you chose.")
        mean, spread = model.what_if(state, [s.load])
        why.append(f"'{s.name}' -> predicted tomorrow {mean[0]:+.2f} (±{spread[0]:.2f}).")
        return s, why

    if s.fixed:
        why.append("Fixed session: planned around it, never changed by the coach.")
        if wrecked:
            why.append(f"Readiness {r:+.1f} is low today: keep it short and truly easy.")
        mean, spread = model.what_if(state, [s.load])
        why.append(f"'{s.name}' -> predicted tomorrow {mean[0]:+.2f} (±{spread[0]:.2f}).")
        return s, why

    if wrecked:
        why.append(f"Readiness {r:+.1f} / sleep {'?' if _nan(sleep) else round(sleep, 1)} h: recovery only.")
        while s.kind not in {"recovery", "ride_recovery", "rest"}:
            s = downgrade(s, paces, phase)
    elif r < -0.75 and s.hard:
        why.append(f"Readiness {r:+.1f} is low: no hard session today.")
        s = downgrade(s, paces, phase)
    elif s.hard and (state.get("hrv_trend") or {}).get("status") == "low" and s.kind not in ("long", "long_mp", "long_ff", "race"):
        h = state["hrv_trend"]
        why.append(f"Your 7-day HRV ({h['now']:.0f} ms) is below your normal range ({h['low']:.0f}-{h['high']:.0f}): the hard part is cut by a third.")
        s = reduce(s, paces, phase)
    elif s.hard and -0.75 <= r < -0.35 and s.kind not in ("race", "test_5k", "ride_test"):
        kind = s.kind
        s = reduce(s, paces, phase)
        why.append(f"Readiness {r:+.1f} is a little below normal: " + ("same session, about a third less hard work." if s.kind == kind
                                                                          else "same length, without the hard part."))
    ctl, atl = state.get("ctl"), state.get("atl")
    if s.hard and not _nan(ctl) and not _nan(atl) and ctl >= 15 and atl / ctl > 1.5:
        why.append(f"Your last 7 days were {atl / ctl:.1f}x your normal load: too big a jump, so no hard session today.")
        s = downgrade(s, paces, phase)

    for _ in range(5):
        if s.kind in TERMINAL:
            break
        mean, spread = model.what_if(state, [s.load])
        if mean[0] - spread[0] >= floor:
            why.append(f"'{s.name}' -> predicted tomorrow {mean[0]:+.2f} (±{spread[0]:.2f}), above floor {floor:+.1f}.")
            break
        if s.hard and s.scale >= 1 and s.kind not in ("race", "test_5k", "ride_test"):   # first try the reduced version
            why.append(f"'{s.name}' -> predicted tomorrow {mean[0]:+.2f} (±{spread[0]:.2f}) below floor: trying a reduced version.")
            s = reduce(s, paces, phase)
            continue
        why.append(f"'{s.name}' -> predicted tomorrow {mean[0]:+.2f} (±{spread[0]:.2f}) below floor: easing off.")
        s = downgrade(s, paces, phase)
    return s, why


def to_event(s: Session, suffix: str = "") -> dict:
    desc = s.steps + ("\n\n" + "\n".join(s.notes) if s.notes else "")
    return {"category": "WORKOUT", "start_date_local": f"{s.date.isoformat()}T00:00:00", "type": s.sport,
            "name": s.name, "description": desc, "moving_time": s.minutes * 60,
            "external_id": f"{EXTERNAL_PREFIX}{s.date.isoformat()}{suffix}"}


def recent_running(activities: list[dict], today: dt.date) -> dict | None:
    """Run volume of the 4 completed weeks before this one -> safe ramp limits."""
    monday = today - dt.timedelta(days=today.weekday())
    weeks, longest, seen, ride = [0.0] * 4, 0.0, False, 0.0
    for a in activities:
        if "Ride" in (a.get("type") or "") and a.get("moving_time"):
            if 0 < (monday - dt.date.fromisoformat(a["start_date_local"][:10])).days <= 28:
                ride = max(ride, a["moving_time"] / 60)
        if "Run" not in (a.get("type") or "") or not a.get("moving_time"):
            continue
        seen = True
        back = (monday - dt.date.fromisoformat(a["start_date_local"][:10])).days
        if 0 < back <= 28:
            minutes = a["moving_time"] / 60
            weeks[(back - 1) // 7] += minutes
            longest = max(longest, minutes)
    if not seen:
        return None
    return {"week_start": monday, "run_budget": max(200.0, 1.2 * max(weeks)),
            "long_min": max(60.0, 1.15 * longest + 5), "ride_long_min": max(90.0, 1.2 * ride + 10),
            "weeks": [round(w) for w in weeks], "longest": round(longest), "longest_ride": round(ride)}


def intensity_mix(activities: list[dict], today: dt.date, days: int = 28) -> dict | None:
    """Share of training time in easy (zones 1-2), medium (zone 3) and hard
    (zone 4 and above) heart-rate zones over the last 4 weeks."""
    z = [0.0, 0.0, 0.0]
    since = (today - dt.timedelta(days=days)).isoformat()
    for a in activities:
        if (a.get("start_date_local") or "")[:10] < since:
            continue
        for i, v in enumerate(a.get("icu_hr_zone_times") or []):
            secs = v if isinstance(v, (int, float)) else (v or {}).get("secs", 0)
            z[0 if i <= 1 else 1 if i == 2 else 2] += secs or 0
    total = sum(z)
    if total < 3600:
        return None
    top = 0.0
    for a in activities:
        if (a.get("start_date_local") or "")[:10] >= since:
            for i, v in enumerate(a.get("icu_hr_zone_times") or []):
                if i >= 4:
                    top += (v if isinstance(v, (int, float)) else (v or {}).get("secs", 0)) or 0
    return {"easy": round(z[0] / total, 3), "medium": round(z[1] / total, 3), "hard": round(z[2] / total, 3),
            "top": round(top / total, 3), "hours": round(total / 3600, 1)}


def _rpe(a: dict):
    return a.get("icu_rpe") or a.get("perceived_exertion")


def day_feedback(activities: list[dict], day: dt.date) -> dict | None:
    """How a day's training felt: effort 1-10 and feel 1 (strong) to 5 (weak), from the watch or the app."""
    acts = [a for a in activities if (a.get("start_date_local") or "")[:10] == day.isoformat()]
    rpe = max((_rpe(a) for a in acts if _rpe(a)), default=None)
    feel = max((a.get("feel") for a in acts if a.get("feel")), default=None)
    return {"rpe": rpe, "feel": feel} if (rpe or feel) else None


def weekly_review(past_events: list[dict], activities: list[dict], wellness: list[dict], today: dt.date) -> dict | None:
    """Last week (Mon-Sun): what was planned, what you did, and what that means."""
    monday = today - dt.timedelta(days=today.weekday())
    start, end = monday - dt.timedelta(days=7), monday - dt.timedelta(days=1)
    in_week = lambda s: start.isoformat() <= (s or "")[:10] <= end.isoformat()  # noqa: E731
    acts = [a for a in activities if in_week(a.get("start_date_local"))]
    planned = [e for e in past_events if in_week(e.get("start_date_local")) and (e.get("external_id") or "").startswith(EXTERNAL_PREFIX)
               and "note-" not in (e.get("external_id") or "") and "review-" not in (e.get("external_id") or "")]
    if not acts and not planned:
        return None
    fam = lambda t: "run" if "Run" in (t or "") else "ride" if "Ride" in (t or "") else "strength" if ("Weight" in (t or "") or "Strength" in (t or "")) else "other"  # noqa: E731
    done, missed = [], []
    for e in planned:
        d, f = e["start_date_local"][:10], fam(e.get("type"))
        same = [a for a in acts if a["start_date_local"][:10] == d and fam(a.get("type")) == f]
        if f == "strength":
            ok = bool(same)
        elif e.get("icu_training_load"):
            ok = sum(a.get("icu_training_load") or 0 for a in same) >= 0.7 * e["icu_training_load"]
        else:
            ok = sum(a.get("moving_time") or 0 for a in same) >= 0.6 * (e.get("moving_time") or 1)
        (done if ok else missed).append(e.get("name") or "")
    hard_keys = tuple(k for k, _ in _NAME_FAMILY) + ("Long run", "test")
    is_hard = lambda n: any(k in n for k in hard_keys)  # noqa: E731
    hours = sum(a.get("moving_time") or 0 for a in acts) / 3600
    planned_h = sum(e.get("moving_time") or 0 for e in planned) / 3600
    runs = [a for a in acts if fam(a.get("type")) == "run"]
    ctl = {r.get("id"): r.get("ctl") for r in wellness}
    c1, c0 = ctl.get(end.isoformat()), ctl.get((start - dt.timedelta(days=1)).isoformat())
    fb = [x for x in (_rpe(a) for a in acts) if x]
    comp = len(done) / len(planned) if planned else None
    verdict = ("There was no coach plan yet for that week, so this is just what you did." if comp is None else
               "Strong week: you did what was planned." if comp >= 0.85 else
               "Solid week with a few gaps." if comp >= 0.6 else
               "Patchy week. Consistency is the first thing to fix.")
    return {"start": start.isoformat(), "end": end.isoformat(), "planned": len(planned), "done": len(done),
            "compliance": round(comp, 2) if comp is not None else None, "missed": missed[:6],
            "hard_done": sum(1 for n in done if is_hard(n)), "hard_planned": sum(1 for n in done + missed if is_hard(n)),
            "hours": round(hours, 1), "planned_hours": round(planned_h, 1), "sessions": len(acts),
            "run_km": round(sum(a.get("distance") or 0 for a in runs) / 1000, 1),
            "long_min": round(max((a.get("moving_time") or 0 for a in runs), default=0) / 60),
            "load": round(sum(a.get("icu_training_load") or 0 for a in acts)),
            "fitness_change": round(c1 - c0, 1) if c1 is not None and c0 is not None else None,
            "avg_effort": round(sum(fb) / len(fb), 1) if fb else None, "verdict": verdict}


_NAME_FAMILY = (("Threshold", "threshold"), ("VO2max ride", "bike_vo2"), ("VO2max", "vo2"), ("Sweet spot", "sweetspot"),
                ("pace", "race"), ("@ MP", "race"))


def progression_levels(past_events: list[dict], activities: list[dict], today: dt.date) -> dict:
    """Did you complete the coach's hard sessions? Each completed one in the
    last 4 weeks raises that session type a level (more or longer repeats);
    two misses in a row lower it. Same idea as adaptive plans elsewhere."""
    load_by_day: dict[str, float] = {}
    rpe_by_day: dict[str, float] = {}
    feel_by_day: dict[str, float] = {}
    for a in activities:
        d = (a.get("start_date_local") or "")[:10]
        load_by_day[d] = load_by_day.get(d, 0.0) + (a.get("icu_training_load") or 0)
        if _rpe(a):
            rpe_by_day[d] = max(rpe_by_day.get(d, 0), _rpe(a))
        if a.get("feel"):
            feel_by_day[d] = max(feel_by_day.get(d, 0), a["feel"])
    since, upto = (today - dt.timedelta(days=28)).isoformat(), today.isoformat()
    hist: dict[str, list[bool]] = {}
    for e in sorted(past_events, key=lambda e: e.get("start_date_local", "")):
        d = (e.get("start_date_local") or "")[:10]
        ext = e.get("external_id") or ""
        if not (since <= d < upto) or not ext.startswith(EXTERNAL_PREFIX) or ext.endswith("-s") or "note-" in ext:
            continue
        fam = next((f for key, f in _NAME_FAMILY if key in (e.get("name") or "")), None)
        planned = e.get("icu_training_load") or 0
        if fam and planned:
            ok = load_by_day.get(d, 0.0) >= 0.7 * planned
            # how it felt counts too: done but at the limit earns nothing, done and comfortable earns double
            score = 0.0 if not ok else 0.0 if (rpe_by_day.get(d, 0) >= 10 or feel_by_day.get(d, 0) >= 5) else \
                2.0 if 0 < rpe_by_day.get(d, 0) <= 5 else 1.0
            hist.setdefault(fam, []).append((ok, score))
    levels = {}
    for fam, results in hist.items():
        lvl = min(3, int(sum(sc for _, sc in results)))
        if len(results) >= 2 and not results[-1][0] and not results[-2][0]:
            lvl = -1
        levels[fam] = lvl
    return levels


def unplanned_hard(activities: list[dict], day: dt.date) -> bool:
    """Did that day contain real hard work (10+ min in heart-rate zone 4 or above, or a very intense session)?"""
    for a in activities:
        if (a.get("start_date_local") or "")[:10] != day.isoformat():
            continue
        z = a.get("icu_hr_zone_times") or []
        top = sum((v if isinstance(v, (int, float)) else (v or {}).get("secs", 0)) or 0 for v in z[3:])
        if top >= 600 or ((a.get("icu_intensity") or 0) >= 88 and (a.get("moving_time") or 0) >= 1800):
            return True
    return False


def suggest_extra(cfg: dict, plan: list[Session], state, activities: list[dict], today: dt.date, paces, phase: str,
                  minutes: int, sport: str = "any", variant: int = 0) -> dict:
    """You found extra time today: what is the most useful thing to add?"""
    t, nxt = plan[0], (plan[1] if len(plan) > 1 else None)
    r = state.get("readiness")
    r = 0.0 if _nan(r) else float(r)
    ctl, atl = state.get("ctl"), state.get("atl")
    spike = not _nan(ctl) and not _nan(atl) and ctl >= 15 and atl / ctl > 1.5
    tired = r < -0.75 or spike
    bike = cfg.get("sports", {}).get("bike", True)
    scfg = cfg.get("strength", {})
    hard_today = t.hard or unplanned_hard(activities, today)
    next_hard = bool(nxt and nxt.hard)
    mix = cfg.get("_mix") or {}
    rec = cfg.get("_recent") or {}
    monday = today - dt.timedelta(days=today.weekday())
    run_done = sum((a.get("moving_time") or 0) / 60 for a in activities if "Run" in (a.get("type") or "")
                   and (a.get("start_date_local") or "")[:10] >= monday.isoformat())
    run_left = sum(s.minutes for s in plan if s.sport == "Run" and s.date <= monday + dt.timedelta(days=6))
    run_room = (rec.get("run_budget", 10 ** 6) - run_done - run_left) if rec else 10 ** 6
    did_strength = any(("Weight" in (a.get("type") or "")) and (a.get("start_date_local") or "")[:10] == today.isoformat() for a in activities)
    opts: list[tuple[str, int, str]] = []
    if tired:
        why_t = "Your body is asking for recovery today" + (" (your last 7 days were a big jump in load)" if spike else "") + ", so extra time should be very easy."
        if bike:
            opts.append(("ride_recovery", min(minutes, 40), why_t))
        opts.append(("recovery", min(minutes, 30), why_t))
    else:
        if not hard_today and not next_hard and minutes >= 45 and mix.get("hard", 0) < 0.25:
            if bike:
                has_ss = any(s.kind == "ride_sweetspot" for s in plan)
                opts.append(("ride_3015" if has_ss else "ride_sweetspot", min(minutes, 60),
                             "You are fresh, tomorrow is not a hard day, and your recent training is light on hard work: a quality bike session adds the most."))
            elif run_room >= 30:
                opts.append(("progression", min(minutes, 50), "You are fresh and tomorrow is not a hard day: a progression run adds quality without a full interval session."))
        if scfg.get("enabled") and not t.extra and not did_strength and not next_hard and minutes >= 20:
            opts.append(("strength_a", min(minutes, 30), "A strength session fits today: nothing hard follows tomorrow."))
        if bike:
            opts.append(("ride_z2", min(minutes, 90), "Easy riding adds aerobic volume without extra impact on your legs"
                         + (" (you already have a hard session today)." if hard_today else ".")))
        if run_room >= 20:
            opts.append(("easy", int(min(minutes, 60, run_room)), "An easy run adds running volume, which is what your marathon needs most."))
        elif not bike:
            opts.append(("recovery", min(minutes, 25), "Your running volume for this week is already at its safe limit, so keep it very short and easy."))
    want = {"run": "Run", "ride": "Ride", "strength": "WeightTraining"}.get(sport)
    sessions = []
    for kind, mins, reason in opts:
        s = render(Session(today, kind, max(15, int(mins)), equipment=scfg.get("equipment", "gym")), paces, phase)
        if want is None or s.sport == want:
            sessions.append((s, reason))
    if not sessions:
        return {"event": None, "why": "Nothing sensible fits that choice today. Try another sport or rest.", "count": 0}
    s, reason = sessions[variant % len(sessions)]
    ev = to_event(s, "-x")
    ev["name"] = "Extra: " + ev["name"]
    return {"event": ev, "why": reason, "count": len(sessions), "variant": variant % len(sessions)}


def move_missed(plan: list[Session], activities: list[dict], today: dt.date, cfg: dict, paces, phase) -> str | None:
    """If yesterday's key session wasn't done and today is an easy day, do it today."""
    y = planned_session(today - dt.timedelta(days=1), cfg, paces)
    t = plan[0]
    if y.kind not in HARD or y.kind in ("race", "long_mp") or y.fixed:
        return None
    if t.fixed or t.hard or t.kind == "rest" or (len(plan) > 1 and plan[1].hard):
        return None
    yday = (today - dt.timedelta(days=1)).isoformat()
    done = sum((a.get("icu_training_load") or 0) for a in activities if (a.get("start_date_local") or "")[:10] == yday)
    if done >= 0.5 * y.load:
        return None
    cap = int(cfg["availability"].get(DAYS[today.weekday()], 0))
    if cap < 45:
        return None
    plan[0] = render(Session(today, y.kind, min(y.minutes, cap), mp_minutes=y.mp_minutes), paces, phase)
    return f"Yesterday's key session ({y.name}) wasn't done, so it moved to today."


def build(cfg: dict, data: dict, today: dt.date, model_factory=None, live: bool = True, source: str = "github") -> dict:
    """data: athlete, wellness, activities, power, pace, hr_run, hr_ride (curves optional)."""
    sanitize(cfg)
    mcfg = cfg.get("model", {})
    dist = cfg["goal"].get("distance", "marathon")
    wellness, activities = data.get("wellness") or [], data.get("activities") or []
    warnings: list[str] = []

    est = None
    if data.get("pace") or data.get("power"):
        try:  # estimates are a bonus: never let them break the plan
            est = estimates.compute(cfg, data.get("athlete") or {}, wellness, data.get("power") or {},
                                    data.get("pace") or {}, data.get("hr_run") or {}, data.get("hr_ride") or {})
        except Exception as e:  # noqa: BLE001
            warnings.append(f"estimates unavailable: {type(e).__name__}: {e}")
    mix = intensity_mix(activities, today)
    if live:
        rec = recent_running(activities, today)
        if rec:
            cfg["_recent"] = rec
        if mix:
            cfg["_mix"] = mix
        levels = progression_levels(data.get("past_events") or [], activities, today)
        if levels:
            cfg["_levels"] = levels
    if est:
        paces = build_paces(cfg["performances"], cfg["goal"]["target_time"], vdot_now=est["vdot_now"],
                            icu_threshold=est["_icu_thr_sec"], ride_scale=est["_ride_scale"], distance=dist)
    else:
        paces = build_paces(cfg["performances"], cfg["goal"]["target_time"], distance=dist)

    if est and cfg.get("plan", {}).get("easy_by_hr", True) and est.get("lthr_run"):
        paces.lthr = est["lthr_run"]
        paces.icu_lthr = est.get("lthr_set") or est["lthr_run"]

    start = data.get("start") or (today - dt.timedelta(days=mcfg.get("history_days", 400)))
    model, state = (model_factory or light.fit)(cfg, wellness, activities, start, today)
    hrv = hrv_status(wellness, today)
    if hrv:
        state["hrv_trend"] = hrv
    extra_note = None
    fb_note = None
    fb = day_feedback(activities, today - dt.timedelta(days=1)) if live else None
    if fb:
        y_hard = planned_session(today - dt.timedelta(days=1), cfg, paces).hard
        too_hard = (fb["feel"] or 0) >= 4 or (fb["rpe"] or 0) >= (10 if y_hard else 7)
        if too_hard:
            r_now = state.get("readiness")
            state["readiness"] = (0.0 if _nan(r_now) else float(r_now)) - 0.5
            fb_note = ("Yesterday felt harder than it should have"
                       + (f" (effort {fb['rpe']:.0f}/10)" if fb["rpe"] else "") + ", so today is treated as a more tired day.")

    race = dt.date.fromisoformat(cfg["goal"]["race_date"])
    phase, weeks_out = phase_for(today, race)
    wish = day_adjust(cfg, today).get("want")
    mind = next((_mind(r) for r in wellness if r.get("id") == today.isoformat()), None)
    mind_note = None
    if live and mind and mind >= 4 and not wish:
        # mentally drained: hard work feels harder and goes worse, so today is easy and the session moves to a later day
        cfg.setdefault("_auto", []).append({"from": today, "want": "easy", "want_note": "Your head is drained today"})
        mind_note = "You said your head is drained: today is easy, and the hard session moves to a later day if one is free."
    overload = run_overload(activities, today) if live and cfg.get("sports", {}).get("run", True) else None
    signs = strain_signals(activities, state, hrv, today, wellness, overload) if live else []
    strain = [x["t"] for x in signs]
    ease_note = None
    if len({x["g"] for x in signs}) >= 2 and phase in ("base", "build", "peak") and (race - today).days > 10:
        # two or more warning signs at once: three easier days now, instead of waiting for the planned easy week
        cfg.setdefault("_auto", []).append({"from": today, "to": today + dt.timedelta(days=2), "intensity": "none", "volume_scale": 0.8,
                                            "note": "Easier day set by the coach: " + "; ".join(strain) + ". Normal training returns when these clear."})
        ease_note = "Easy days brought forward (today and the next two): " + "; ".join(strain) + "."
    plan = [planned_session(today + dt.timedelta(days=i), cfg, paces) for i in range(mcfg.get("plan_days", 7))]
    extra0 = plan[0].extra
    yday = today - dt.timedelta(days=1)
    if live and wish != "hard" and plan[0].hard and plan[0].kind not in ("race", "long", "long_mp", "long_ff", "test_5k", "ride_test") \
            and unplanned_hard(activities, yday) and not planned_session(yday, cfg, paces).hard:
        plan[0] = downgrade(plan[0], paces, phase)
        extra_note = "You added a hard session yesterday that was not in the plan, so today's quality session becomes easy."
    moved = move_missed(plan, activities, today, cfg, paces, phase) if live and not extra_note and not ease_note and not wish and not mind_note else None
    if live and mind == 3 and plan[0].hard and not wish and plan[0].kind not in ("race", "test_5k", "ride_test"):
        plan[0] = reduce(plan[0], paces, phase)
        mind_note = "You said your head is tired: same session, with less hard work."
    plan[0], why = decide(plan[0], state, model, mcfg.get("readiness_floor", -1.0), paces, phase, wanted=wish == "hard")
    if mind_note:
        why.insert(0, mind_note)
    if ease_note:
        why.insert(0, ease_note)
    # mark the sessions that matter most, so a busy week loses the right ones
    from .plan import key_sessions, plan_week
    keys: dict = {}
    for monday in sorted({s.date - dt.timedelta(days=s.date.weekday()) for s in plan}):
        ph_w, _ = phase_for(monday, race)
        if ph_w in ("base", "build", "peak"):
            keys.update(key_sessions(plan_week(monday, cfg, paces), dist in ("marathon", "half")))
    for s in plan:
        k = keys.get(s.date)
        if k and (s.hard or s.kind in ("long", "ride_long")):
            s.notes.insert(0, f"Key session {k[0]} of {k[1]} this week: if the week gets tight, keep this one.")
    if moved:
        why.insert(0, moved)
    if fb_note:
        why.insert(0, fb_note)
    if extra_note:
        why.insert(0, extra_note)
    r0 = state.get("readiness")
    sleep0 = state.get("sleep_h")
    if extra0 and ((not _nan(r0) and r0 < -1.0) or (not _nan(sleep0) and sleep0 < 5.5) or plan[0].hard):
        why.append("Strength skipped today: recovery comes first.")
        extra0 = None
    plan[0].extra = extra0
    if extra0:
        why.append(f"Plus '{extra0.name}', kept short so it supports the running instead of tiring you.")

    fc = None
    if est:
        try:
            fc = estimates.forecast(cfg, est, today, cfg.get("_recent"), wellness)
        except Exception as e:  # noqa: BLE001
            warnings.append(f"forecast unavailable: {type(e).__name__}: {e}")
    w = est["weight"] if est else cfg["athlete"]["weight_kg"]
    ftp = est["ftp"] if est else cfg["athlete"]["ftp_w"]
    info = {"v": 3, "source": source, "phase": phase, "weeks_out": weeks_out, "model": model.kind,
            "goal": {"time": cfg["goal"]["target_time"], "pace": round(paces.marathon_goal), "wkg": cfg["goal"].get("ftp_wkg"),
                     "race": cfg["goal"]["race_name"], "date": cfg["goal"]["race_date"], "distance": dist,
                     "no_event": bool(cfg["goal"].get("no_event")), "focus": focus_of(cfg)},
            "est": {k: v for k, v in (est or {}).items() if not k.startswith("_")},
            "ramp": {k: v for k, v in (cfg.get("_recent") or {}).items() if k != "week_start"}, "forecast": fc,
            "mix": mix, "intensity": cfg.get("plan", {}).get("intensity", "standard"),
            "levels": cfg.get("_levels") or {}, "outline": outline(cfg, paces, today),
            # the settings this plan was built with (no secrets), so the phone app can replan with the same ones
            "hrv": hrv, "strain": strain, "mind": mind, "overload": overload,
            "week_hours": {"planned": round(sum(s.total_minutes for s in plan_week(today - dt.timedelta(days=today.weekday()), cfg, paces)) / 60, 1),
                           "max": cfg.get("plan", {}).get("weekly_hours_max")},
            # did last night's sleep or HRV already arrive when this plan was made? (if not, a later run or the app redoes it)
            "night_data": any(r.get("id") == today.isoformat() and (r.get("sleepSecs") or r.get("hrv")) for r in wellness), "config_changed_at": cfg.get("_config_changed_at"), "cfg": jsonable(cfg), "settings_from": cfg.get("_settings_from", "config.toml"),
            "hr_caps": {"easy": paces.hr_cap(0.88), "long": paces.hr_cap(0.89), "recovery": paces.hr_cap(0.81)} if paces.lthr else None}
    review = None
    try:
        review = weekly_review(data.get("past_events") or [], activities, wellness, today) if live else None
        info["review"] = review
        info["race_plan"] = None if cfg["goal"].get("no_event") else estimates.race_plan(cfg, est, activities, today)
    except Exception as e:  # noqa: BLE001
        warnings.append(f"review/race plan unavailable: {type(e).__name__}: {e}")

    events = []
    for s in plan:
        if s.kind != "rest":
            events.append(to_event(s))
        if s.extra:
            events.append(to_event(s.extra, "-s"))
    note = {"category": "NOTE", "start_date_local": f"{today.isoformat()}T00:00:00", "name": f"Coach: {plan[0].name}",
            "description": "\n".join([model.status(), *why]) + "\n\n[data]" + json.dumps(info, separators=(",", ":")),
            "external_id": f"{EXTERNAL_PREFIX}note-{today.isoformat()}"}

    # ---------------- report ----------------
    out = [f"# Coach report {today.isoformat()}", ""]
    out.append(f"**Phase:** {phase} ({weeks_out} weeks to {cfg['goal']['race_name']} on {race})  ")
    out.append(f"**Readiness this morning:** {'n/a' if _nan(r0) else f'{r0:+.2f}'}"
               + ("" if _nan(state.get("hrv_z")) or _nan(sleep0) else
                  f" (HRV z {state['hrv_z']:+.1f}, RHR z {0.0 if _nan(state.get('rhr_z')) else state['rhr_z']:+.1f}, sleep {sleep0:.1f} h)") + "  ")
    out.append(f"**Fitness/fatigue/form:** CTL {state['ctl']:.0f} / ATL {state['atl']:.0f} / TSB {state['tsb']:+.0f}  ")
    out.append(f"**Model:** {model.status()}")
    out += ["", "## Today", f"**{plan[0].name}** ({plan[0].minutes}', load ~{plan[0].load:.0f})"
            + (f" + **{plan[0].extra.name}**" if plan[0].extra else ""), ""]
    out += [f"- {x}" for x in why]
    out += ["", "## Next 7 days", "| Day | Session | Min | Strength |", "|---|---|---|---|"]
    for s in plan:
        out.append(f"| {s.date:%a %d.%m} | {s.name} | {s.minutes} | {s.extra.name if s.extra else ''} |")
    hard_min = sum(s.minutes for s in plan if s.hard and s.kind not in ("long", "race"))
    mode = cfg.get("plan", {}).get("intensity", "standard")
    out += ["", f"_Intensity mode: {mode}. Hard sessions in these 7 days: {sum(1 for s in plan if s.hard)} ({hard_min} min incl. warm-ups)."
            + (f" Your last 4 weeks by heart rate: {mix['easy']:.0%} easy / {mix['medium']:.0%} medium / {mix['hard']:.0%} hard over {mix['hours']} h._" if mix else "_")]
    if cfg.get("_levels"):
        out += ["", "_Progression levels (from sessions you completed): " + ", ".join(f"{k} {v + 1}" for k, v in cfg["_levels"].items()) + "._"]
    if cfg.get("_recent"):
        rc = cfg["_recent"]
        out += ["", f"_Run ramp: last 4 weeks {rc['weeks']} min/week, longest run {rc['longest']}'. "
                    f"This week: up to {rc['run_budget']:.0f} run minutes, long run up to {rc['long_min']:.0f}'._"]
    if est:
        pr = est["pred"]
        out += ["", "## Estimates (from your own best efforts)",
                f"- Running VO2max (VDOT): now ~{est['vdot_now']}, best this year {est['vdot_peak']}"
                + (f"; Garmin says {est['vo2_garmin']}" if est.get("vo2_garmin") else ""),
                f"- Cycling VO2max (from 5-min power {est['p5']} W): {est['vo2_bike']}",
                f"- FTP (own model): ~{est['ftp']} W = {est['wkg']} W/kg"
                + (f" [CP {est['ftp_model']['cp']} W, W' {est['ftp_model']['w_prime'] / 1000:.1f} kJ, set by {est['ftp_model']['watts']} W for "
                   f"{est['ftp_model']['secs'] // 60} min on {est['ftp_model']['date']}, form factor {est['ftp_model']['decay']}]" if est.get("ftp_model") else "")
                + f"; best-of-year level {est.get('ftp_peak')} W; Intervals eFTP {est['eftp']}, set {est['ftp_set']}",
                f"- Threshold pace: {fmt_pace(est['thr_pace'])}/km"
                + (f" (set in Intervals.icu: {fmt_pace(est['thr_pace_set'])}/km)" if est.get("thr_pace_set") else ""),
                f"- Threshold HR: run ~{est['lthr_run']} bpm, ride ~{est['lthr_ride']} bpm (set: {est['lthr_set']}, max {est['max_hr']})",
                "", "| Race | Now | At this year's best |", "|---|---|---|"]
        for k in ("5k", "10k", "half", "marathon"):
            out.append(f"| {k} | {fmt_time(pr[k]['now'])} ({fmt_pace(pr[k]['now'] / pr[k]['km'])}/km) | "
                       f"{fmt_time(pr[k]['peak'])} ({fmt_pace(pr[k]['peak'] / pr[k]['km'])}/km) |")
    if fc:
        r = fc["run"]
        out += ["", "## Forecast (rough model, assumes you follow the plan)",
                f"- {cfg['goal']['race_name']}: goal needs VO2max {r['need_vdot']}; about {r['weeks']} weeks of consistent training "
                f"(ready ~{r['ready']}), race in {r['weeks_to_race']} weeks -> {r['status']} (margin {r['margin']:+.1f} weeks)"]
        if fc["bike"]:
            b = fc["bike"]
            out += [f"- {cfg['goal']['ftp_wkg']} W/kg = {b['target_w']} W: {b['gap_w']} W to go, earliest ~{b['early']}, more likely by ~{b['late']} "
                    f"(or today at {b['kg_for_goal_now']} kg)"]
        out += ["", "## What to work on"] + [f"- **{x['t']}**: {x['w']}" for x in fc["focus"]]
    out += ["", "## Goals",
            f"- {cfg['goal']['race_name']} ({dist}): target {cfg['goal']['target_time']} ({fmt_pace(paces.marathon_goal)}/km), "
            f"current equivalent {fmt_time(paces.predicted_marathon)}"]
    if cfg["goal"].get("ftp_wkg"):
        out += [f"- Bike: FTP {ftp} W / {w} kg = {ftp / w:.2f} W/kg, target {cfg['goal']['ftp_wkg']} W/kg "
                f"({cfg['goal']['ftp_wkg'] * w:.0f} W)"]
    out += ["", "## Training paces (used for the workouts)", "| Zone | Pace |", "|---|---|"]
    out += [f"| {a} | {b} |" for a, b in paces.table()]
    review_note = None
    if review:
        monday = today - dt.timedelta(days=today.weekday())
        lines = [review["verdict"], (f"Done: {review['done']} of {review['planned']} planned sessions, " if review["planned"] else f"{review['sessions']} sessions, ") + f"{review['hours']} h"
                 + (f" (planned {review['planned_hours']} h)" if review["planned_hours"] else "") + f", {review['run_km']} km running, long run {review['long_min']} min.",
                 (f"Hard sessions completed: {review['hard_done']} of {review['hard_planned']}. " if review["planned"] else "") + f"Training load {review['load']}."
                 + (f" Fitness {review['fitness_change']:+.1f}." if review["fitness_change"] is not None else "")]
        if review["missed"]:
            lines.append("Missed: " + "; ".join(review["missed"]) + ".")
        review_note = {"category": "NOTE", "start_date_local": f"{monday.isoformat()}T00:00:00", "name": "Weekly review (coach)",
                       "description": "\n".join(lines), "external_id": f"{EXTERNAL_PREFIX}review-{monday.isoformat()}"}
        out[2:2] = ["## Last week"] + [f"- {x}" for x in lines] + [""]
    rp = info.get("race_plan")
    if rp:
        fuel = rp.get("fuel")
        out += ["", "## Race-day plan", *[f"- {x}" for x in rp["advice"]]]
        if fuel:
            out += [f"- Fuel: {fuel['carbs_h'][0]}-{fuel['carbs_h'][1]} g carbs/h ({fuel['total_g'][0]}-{fuel['total_g'][1]} g in total), first after {fuel['first_min']} min; "
                    f"carb-load {fuel['load_g_day'][0]}-{fuel['load_g_day'][1]} g/day for the last 36-48 h."]
    suggestion = None
    if data.get("extra"):
        x = data["extra"]
        suggestion = suggest_extra(cfg, plan, state, activities, today, paces, phase, int(x.get("minutes", 30)), x.get("sport", "any"), int(x.get("variant", 0)))
    return {"events": events, "note": note, "review_note": review_note, "suggestion": suggestion, "report": "\n".join(out), "info": info, "why": why,
            "status": model.status(), "warnings": warnings, "plan": plan}


def build_json(payload: str) -> str:
    """Entry point for the phone app: JSON in, JSON out."""
    p = json.loads(payload)
    today = dt.date.fromisoformat(p["today"])
    cfg, data = p["cfg"], p["data"]
    extra = []
    if not (cfg.get("performances") or {}).get(cfg.get("performances", {}).get("pace_reference", "")):
        cfg["performances"] = estimates.auto_performances(data.get("pace"), cfg.get("performances"))
        if not cfg["performances"]:
            cfg["performances"] = {"5k": "27:00", "pace_reference": "5k"}
            extra.append("No hard run found in your history yet, so paces start from a careful guess. They adjust after your first fitness test.")
    res = build(cfg, data, today, source="app")
    res["warnings"] = extra + res["warnings"]
    return json.dumps({k: res[k] for k in ("events", "note", "review_note", "suggestion", "info", "why", "status", "warnings")})
