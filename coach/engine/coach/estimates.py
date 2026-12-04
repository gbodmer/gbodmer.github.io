"""Estimate current fitness from your own best efforts (no lab, no tokens).

Sources: Intervals.icu power, pace and heart-rate curves (best efforts per
duration/distance), its eFTP and critical-speed models, and Garmin's VO2max
when the watch reports one.
"""
from __future__ import annotations

from .athlete import DISTANCES, pace_at_fraction, pace_for_duration, race_time, reference_vdot, vdot


def interp(xs, ys, x):
    """Value at x on a best-effort curve (linear between grid points)."""
    if not xs or x < xs[0] or x > xs[-1]:
        return None
    for i, xi in enumerate(xs):
        if xi == x:
            return ys[i]
        if xi > x:
            x0, x1, y0, y1 = xs[i - 1], xi, ys[i - 1], ys[i]
            if y0 is None or y1 is None:
                return None
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return None


def curve(resp: dict | None, cid: str) -> dict:
    for c in (resp or {}).get("list", []):
        if c.get("id") == cid:
            return c
    return {}


def _best_vdot(pace_curve: dict, dists=(5000, 10000, 15000, 21097.5)) -> float | None:
    best = None
    for d in dists:
        t = interp(pace_curve.get("distance") or [], pace_curve.get("values") or [], d)
        if t:
            v = vdot(d, t)
            best = v if best is None or v > best else best
    return best


def auto_performances(pace: dict | None, given: dict | None = None) -> dict:
    """Race-equivalent times straight from the athlete's best efforts of the
    last year (for people who sign in through the app and never typed a PB)."""
    out = {k: v for k, v in (given or {}).items() if k != "pace_reference" and v}
    c = curve(pace, "1y") or curve(pace, "90d")
    for name in ("5k", "10k", "half", "marathon"):
        t = interp(c.get("distance") or [], c.get("values") or [], DISTANCES[name])
        if t and name not in out:
            t = round(t)
            out[name] = f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}"
    if not out:
        return {}
    from .athlete import parse_time
    out["pace_reference"] = max((k for k in out), key=lambda k: vdot(DISTANCES[k], parse_time(out[k])))
    return out


def cp_envelope(secs, watts, lo=120, hi=1800, w_min=10000, w_max=30000):
    """My own FTP model. Best efforts are lower bounds of what you can do, so
    fit the critical-power curve P(t) = CP + W'/t that sits just on top of
    them (tightest fit over a plausible range of W'). Returns CP, W' and the
    duration of the effort that sets the result."""
    pts = [(t, p) for t, p in zip(secs or [], watts or []) if lo <= t <= hi and p]
    if len(pts) < 4:
        return None
    best = None
    for w in range(w_min, w_max + 1, 500):
        cp, t_lim = max((p - w / t, t) for t, p in pts)
        err = sum((cp + w / t - p) ** 2 for t, p in pts)
        if best is None or err < best[0]:
            best = (err, cp, w, t_lim)
    return {"cp": best[1], "w_prime": best[2], "secs": best[3]}


def _latest(wellness: list[dict], key: str):
    for rec in sorted(wellness, key=lambda r: r.get("id", ""), reverse=True):
        if rec.get(key) not in (None, ""):
            return rec[key]
    return None


def compute(cfg: dict, athlete: dict, wellness: list[dict], power: dict, pace: dict,
            hr_run: dict, hr_ride: dict) -> dict:
    settings = athlete.get("sportSettings") or []
    run_set = next((x for x in settings if "Run" in (x.get("types") or [])), {})
    ride_set = next((x for x in settings if "Ride" in (x.get("types") or [])), {})
    weight = athlete.get("icu_weight") or _latest(wellness, "weight") or cfg["athlete"]["weight_kg"]

    # ---- bike ----
    p90, p1y = curve(power, "90d"), curve(power, "1y")
    pw = lambda c, s: interp(c.get("secs") or [], c.get("values") or [], s)  # noqa: E731
    eftp = None
    for rec in sorted(wellness, key=lambda r: r.get("id", ""), reverse=True):
        for si in rec.get("sportInfo") or []:
            if si.get("type") == "Ride" and si.get("eftp"):
                eftp = si["eftp"]
                break
        if eftp:
            break
    icu_ftp = ride_set.get("ftp")
    # Own estimate: critical-power fit on the last 90 days, minus a little if
    # your training load has dropped since the effort that sets it.
    model, ftp = None, None
    env = cp_envelope(p90.get("secs"), p90.get("values"))
    if env:
        idx = (p90.get("secs") or []).index(env["secs"])
        act_id = (p90.get("activity_id") or [None] * (idx + 1))[idx]
        date = ((power.get("activities") or {}).get(act_id) or {}).get("start_date_local", "")[:10]
        ctl_by_day = {r.get("id"): r.get("ctl") for r in wellness}
        ctl_now = _latest(wellness, "ctl")
        ratio = (ctl_now / ctl_by_day[date]) if date and ctl_by_day.get(date) and ctl_now else 1.0
        decay = max(0.90, min(1.0, 0.85 + 0.15 * ratio))
        ftp = round(0.96 * env["cp"] * decay)
        model = {"cp": round(env["cp"]), "w_prime": env["w_prime"], "secs": env["secs"],
                 "watts": round(pw(p90, env["secs"])), "date": date or None, "decay": round(decay, 3),
                 "lo": round(ftp * 0.97), "hi": round(ftp * 1.03)}
    if not ftp:
        ftp = round(eftp) if eftp else int(cfg["athlete"]["ftp_w"])
    env1y = cp_envelope(p1y.get("secs"), p1y.get("values"))
    ftp_peak = round(0.96 * env1y["cp"]) if env1y else None

    # ---- run ----
    peak = max(x for x in (reference_vdot(cfg["performances"]),
                           _best_vdot(curve(pace, "1y"), (10000, 15000, 21097.5))) if x)
    c90 = curve(pace, "90d")
    now_candidates = [peak - 5.0]
    v90 = _best_vdot(c90)
    if v90:
        now_candidates.append(v90)
    # shorter hard efforts (1.5-3 km) count too, at a small discount for their anaerobic share
    v_short = _best_vdot(c90, (1500, 2000, 3000))
    if v_short:
        now_candidates.append(v_short - 0.5)
    now = min(max(now_candidates), peak)
    thr = pace_for_duration(now, 60)
    icu_thr = run_set.get("threshold_pace")
    icu_thr_sec = (1000 / icu_thr) if icu_thr and icu_thr < 20 else None

    # ---- heart rate ----
    def lthr(c):
        h = lambda s: interp(c.get("secs") or [], c.get("values") or [], s)  # noqa: E731
        xs = [f * h(s) for s, f in ((3600, 1.03), (2400, 0.99), (1200, 0.96)) if h(s)]
        return round(max(xs)) if xs else None

    preds = {}
    for name, dist in (("5k", 5000), ("10k", 10000), ("half", DISTANCES["half"]), ("marathon", DISTANCES["marathon"])):
        preds[name] = {"now": round(race_time(now, dist)), "peak": round(race_time(peak, dist)), "km": dist / 1000}

    return {
        "weight": round(float(weight), 1),
        "ftp": ftp, "ftp_model": model, "ftp_peak": ftp_peak, "eftp": round(eftp) if eftp else None, "ftp_set": icu_ftp,
        "vdot_by_dist": {k: (round(v, 1) if v else None) for k, v in (
            ("5k", _best_vdot(curve(pace, "1y"), (5000,))), ("10k", _best_vdot(curve(pace, "1y"), (10000,))),
            ("half", _best_vdot(curve(pace, "1y"), (21097.5,))), ("marathon", _best_vdot(curve(pace, "1y"), (42195,))))},
        "p1": pw(p90, 60), "p60": pw(p90, 3600),
        "wkg": round(ftp / float(weight), 2),
        "p5": pw(p90, 300), "p20": pw(p90, 1200), "p60_1y": pw(p1y, 3600),
        "vo2_bike": round(p90.get("vo2max_5m"), 1) if p90.get("vo2max_5m") else None,
        "vo2_garmin": _latest(wellness, "vo2max"),
        "vdot_now": round(now, 1), "vdot_peak": round(peak, 1),
        "thr_pace": round(thr), "thr_pace_set": round(icu_thr_sec) if icu_thr_sec else None,
        "lthr_run": lthr(curve(hr_run, "1y")), "lthr_ride": lthr(curve(hr_ride, "1y")),
        "lthr_set": run_set.get("lthr"), "max_hr": run_set.get("max_hr"),
        "pred": preds,
        "paces": {"easy": [round(pace_at_fraction(now, 0.62)), round(pace_at_fraction(now, 0.70))],
                  "marathon": round(race_time(now, DISTANCES["marathon"]) / 42.195),
                  "threshold": round(thr), "interval": round(pace_for_duration(now, 11)),
                  "rep": round(pace_for_duration(now, 4.5))},
        "_icu_thr_sec": icu_thr_sec,
        "_ride_scale": (ftp / icu_ftp) if icu_ftp else 1.0,
    }


def forecast(cfg: dict, est: dict, today, recent: dict | None, wellness: list[dict]) -> dict:
    """When could the goals be reached, and what holds you back most?
    A rough model, not a promise: regaining fitness you already had goes
    quickly, new fitness comes slowly. Assumes you follow the plan."""
    import datetime as dt

    from .athlete import parse_time
    goal = cfg["goal"]
    dist = goal.get("distance", "marathon")
    race = dt.date.fromisoformat(goal["race_date"])
    need = vdot(DISTANCES[dist], parse_time(goal["target_time"]))
    now, peak = est["vdot_now"], est["vdot_peak"]
    weeks = max(0.0, min(peak, need) - now) / 0.45 + max(0.0, need - max(peak, now)) / 0.12
    vd = est.get("vdot_by_dist") or {}
    short = max((v for v in (vd.get("5k"), vd.get("10k")) if v), default=None)
    endurance_gap = (short - vd[dist]) if short and vd.get(dist) and dist in ("half", "marathon") else None
    if endurance_gap and endurance_gap > 2.5:
        weeks += 2  # the long-distance engine needs extra time
    to_race = (race - today).days / 7
    run = {"need_vdot": round(need, 1), "weeks": round(weeks, 1), "ready": (today + dt.timedelta(weeks=weeks)).isoformat(),
           "weeks_to_race": round(to_race, 1), "margin": round(to_race - weeks, 1),
           "status": "on track" if to_race - weeks >= 2 else "tight" if to_race - weeks >= -2 else "behind"}

    out = {"run": run, "bike": None, "focus": []}
    wkg = goal.get("ftp_wkg")
    if wkg:
        target = wkg * est["weight"]
        ftp, pk = est["ftp"], max(est.get("ftp_peak") or 0, est["ftp"])
        regain_w = max(0.0, min(pk, target) - ftp) / 1.5
        start = max(today + dt.timedelta(weeks=regain_w), race + dt.timedelta(days=14)) if race >= today else today + dt.timedelta(weeks=regain_w)
        new = max(0.0, target - pk)
        out["bike"] = {"target_w": round(target), "gap_w": round(target - ftp),
                       "early": (start + dt.timedelta(weeks=new / 1.0)).isoformat(),
                       "late": (start + dt.timedelta(weeks=new / 0.5)).isoformat(),
                       "kg_for_goal_now": round(ftp / wkg, 1)}

    f = out["focus"]
    if recent and max(recent.get("weeks") or [0]) < 180:
        f.append({"t": "Run more often", "w": f"Your last 4 weeks had {' / '.join(str(x) for x in reversed(recent['weeks']))} run minutes. Consistent weeks matter more than any single session right now."})
    if endurance_gap and endurance_gap > 2.5:
        f.append({"t": "Endurance over speed", "w": f"Your 5-10 km results are worth VO2max {short:.0f}, your {dist} only {vd[dist]:.0f}. Long runs and race-pace blocks close that gap."})
    if now < peak - 2:
        f.append({"t": "Rebuild your threshold", "w": f"You are {peak - now:.1f} VO2max points below this year's best. Threshold and VO2max sessions bring that back fastest."})
    if est.get("p5") and est.get("p60") and est["ftp"]:
        if est["p5"] / est["ftp"] > 1.2 and est["p60"] / est["ftp"] < 0.88:
            f.append({"t": "Bike: sustained power", "w": f"You can do {est['p5']:.0f} W for 5 minutes but only {est['p60']:.0f} W for an hour. Sweet-spot and longer threshold blocks raise FTP more than short efforts."})
    nights = sum(1 for r in sorted(wellness, key=lambda r: r.get("id", ""))[-28:] if r.get("hrv"))
    if nights < 20:
        f.append({"t": "Wear the watch at night", "w": f"HRV was recorded on only {nights} of the last 28 nights, so recovery guidance is half blind."})
    sleeps = [r["sleepSecs"] / 3600 for r in sorted(wellness, key=lambda r: r.get("id", ""))[-28:] if r.get("sleepSecs")]
    if sleeps and sum(sleeps) / len(sleeps) < 7:
        f.append({"t": "Sleep", "w": f"You average {sum(sleeps) / len(sleeps):.1f} h on recorded nights. More sleep is the cheapest performance gain."})
    return out


def race_plan(cfg: dict, est: dict | None, activities: list[dict], today) -> dict:
    """Pacing and fuelling for race day, shaped by the long runs you actually did."""
    import datetime as dt

    from .athlete import parse_time
    goal = cfg["goal"]
    dist = goal.get("distance", "marathon")
    km = DISTANCES[dist] / 1000
    target = parse_time(goal["target_time"])
    pace = target / km
    weight = (est or {}).get("weight") or cfg["athlete"]["weight_kg"]

    # long runs of the last 8 weeks: how many, how long, how much the heart rate drifted
    since = (today - dt.timedelta(days=56)).isoformat()
    need_min = {"marathon": 120, "half": 80}.get(dist, 60)
    longs = [a for a in activities if "Run" in (a.get("type") or "") and (a.get("start_date_local") or "")[:10] >= since
             and (a.get("moving_time") or 0) >= need_min * 60]
    drift = [a["decoupling"] for a in longs if a.get("decoupling") is not None]
    long_info = {"count": len(longs), "need_min": need_min,
                 "longest_min": round(max((a["moving_time"] for a in longs), default=0) / 60),
                 "longest_km": round(max((a.get("distance") or 0 for a in longs), default=0) / 1000, 1),
                 "drift": round(sum(drift) / len(drift), 1) if drift else None}
    now = ((est or {}).get("pred") or {}).get(dist, {}).get("now")
    proven = len(longs) >= 3 and (long_info["drift"] is None or long_info["drift"] < 5)
    # start a touch slower than goal pace; how much depends on how proven your endurance is
    start_km = {"marathon": 5, "half": 3, "10k": 1, "5k": 1}[dist]
    ease = 3 if proven else 6
    start_pace = pace + ease
    rest_pace = (target - start_pace * start_km) / (km - start_km)
    step = 5 if dist in ("marathon", "half") else 1
    marks = [float(x) for x in range(step, int(km) + 1, step)]
    if marks[-1] < km - 0.01:
        marks.append(km)
    splits = [{"km": round(m, 1), "t": round(start_pace * min(m, start_km) + rest_pace * max(0.0, m - start_km))} for m in marks]
    plan = {"distance": dist, "target": round(target), "pace": round(pace), "now": now, "start_km": start_km,
            "start_pace": round(start_pace), "rest_pace": round(rest_pace), "splits": splits, "long_runs": long_info, "proven": proven,
            "advice": [f"First {start_km} km at {round(start_pace) // 60}:{round(start_pace) % 60:02d} /km, deliberately {ease} s/km slower than goal pace. Then settle at {round(rest_pace) // 60}:{round(rest_pace) % 60:02d} /km.",
                       "Run the middle on rhythm, not on the watch. The race starts in the last quarter: push there only if you feel strong."]}
    if not proven and dist in ("marathon", "half"):
        plan["advice"].append(f"You have {len(longs)} run(s) over {need_min} min in the last 8 weeks"
                              + (f" and your heart rate drifted {long_info['drift']} % on them" if long_info["drift"] else "")
                              + ". Until that improves, start conservatively: the plan builds exactly this.")
    if now and now > target * 1.03:
        plan["advice"].append("Today's fitness is not at goal pace yet. If that is still true two weeks before the race, pace by the 'now' time instead.")
    if dist == "marathon":
        # what real runners did: split times of Boston Marathon finishers (see coach/priors.py)
        from . import priors
        goal_min = plan["target"] / 60
        f = priors.fade(goal_min / 2)
        if f:
            ahead = [(m, priors.p_under(goal_min, goal_min / 2 - m)) for m in (0, 1, 2, 3)]
            plan["evidence"] = {"n": f["n"], "median_fade": round(f["median"] - 1, 3), "even_share": f["even"],
                                "fast_start": f["fast_start"], "slow_start": f["slow_start"], "by_half": [[m, p] for m, p in ahead], "source": "Boston Marathon 2013-14"}
            plan["advice"].append(f"What {f['n']:,} Boston finishers at your speed did: a typical second half was {f['median'] - 1:.0%} slower than the first, "
                                  f"and only {f['even']:.0%} ran it as fast. Boston drops early and has its hills after half-way, so a flat course fades less, but plan for some slowing.")
            plan["advice"].append(f"The start decides it: runners who took the first 5 km {1 - f['fast_start'][0]:.0%} faster than their own average pace lost "
                                  f"{f['fast_start'][1] - 1:.0%} in the second half; those who started {f['slow_start'][0] - 1:.0%} slower lost {f['slow_start'][1] - 1:.0%}.")
            if ahead[0][1] is not None and ahead[2][1] is not None:
                plan["advice"].append(f"Reaching half-way exactly on goal pace worked for about {ahead[0][1]:.0%} of them; two minutes ahead, for about {ahead[2][1]:.0%}. "
                                      "That is fitness in hand, not a fast start: be fit for a few minutes under your goal.")
    if dist in ("marathon", "half"):
        hours = target / 3600
        per_h = (60, 90) if dist == "marathon" else (30, 60)
        plan["fuel"] = {"carbs_h": list(per_h), "total_g": [round(per_h[0] * hours), round(per_h[1] * hours)],
                        "gels_25g": [round(per_h[0] * hours / 25), round(per_h[1] * hours / 25)], "first_min": 20, "every_min": [20, 25],
                        "fluid_ml_h": [400, 800],
                        "load_g_day": [round(10 * weight), round(12 * weight)] if dist == "marathon" else [round(7 * weight), round(10 * weight)],
                        "breakfast_g": [round(1 * weight), round(4 * weight)], "caffeine_mg": [round(3 * weight), round(6 * weight)]}
    return plan
