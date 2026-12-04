"""The coach itself, in plain Python: data in -> plan, reasons and report out.

Used by the daily GitHub run (with the neural net from model.py) and by the
phone app (in the browser, with the light linear model). No network, no
pandas: everything it needs is passed in.
"""
from __future__ import annotations

import datetime as dt
import json

from . import estimates, light
from .athlete import build_paces, fmt_pace, fmt_time
from .plan import DAYS, outline, phase_for, planned_session
from .workouts import FAMILY, HARD, Session, downgrade, render

EXTERNAL_PREFIX = "garmin-coach-"
TERMINAL = {"rest"}


def _nan(x) -> bool:
    return x is None or (isinstance(x, float) and x != x)


def decide(s: Session, state, model, floor: float, paces, phase) -> tuple[Session, list[str]]:
    why: list[str] = []
    r = state.get("readiness")
    r = 0.0 if _nan(r) else float(r)
    sleep = state.get("sleep_h")
    wrecked = r < -1.5 or (not _nan(sleep) and sleep < 5)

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
    weeks, longest, seen = [0.0] * 4, 0.0, False
    for a in activities:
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
            "long_min": max(60.0, 1.15 * longest + 5), "weeks": [round(w) for w in weeks], "longest": round(longest)}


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


_NAME_FAMILY = (("Threshold", "threshold"), ("VO2max ride", "bike_vo2"), ("VO2max", "vo2"), ("Sweet spot", "sweetspot"),
                ("pace", "race"), ("@ MP", "race"))


def progression_levels(past_events: list[dict], activities: list[dict], today: dt.date) -> dict:
    """Did you complete the coach's hard sessions? Each completed one in the
    last 4 weeks raises that session type a level (more or longer repeats);
    two misses in a row lower it. Same idea as adaptive plans elsewhere."""
    load_by_day: dict[str, float] = {}
    for a in activities:
        d = (a.get("start_date_local") or "")[:10]
        load_by_day[d] = load_by_day.get(d, 0.0) + (a.get("icu_training_load") or 0)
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
            hist.setdefault(fam, []).append(load_by_day.get(d, 0.0) >= 0.7 * planned)
    levels = {}
    for fam, results in hist.items():
        lvl = min(3, sum(results))
        if len(results) >= 2 and not results[-1] and not results[-2]:
            lvl = -1
        levels[fam] = lvl
    return levels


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

    start = data.get("start") or (today - dt.timedelta(days=mcfg.get("history_days", 400)))
    model, state = (model_factory or light.fit)(cfg, wellness, activities, start, today)

    race = dt.date.fromisoformat(cfg["goal"]["race_date"])
    phase, weeks_out = phase_for(today, race)
    plan = [planned_session(today + dt.timedelta(days=i), cfg, paces) for i in range(mcfg.get("plan_days", 7))]
    extra0 = plan[0].extra
    moved = move_missed(plan, activities, today, cfg, paces, phase) if live else None
    plan[0], why = decide(plan[0], state, model, mcfg.get("readiness_floor", -1.0), paces, phase)
    if moved:
        why.insert(0, moved)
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
                     "race": cfg["goal"]["race_name"], "date": cfg["goal"]["race_date"], "distance": dist},
            "est": {k: v for k, v in (est or {}).items() if not k.startswith("_")},
            "ramp": {k: v for k, v in (cfg.get("_recent") or {}).items() if k != "week_start"}, "forecast": fc,
            "mix": mix, "intensity": cfg.get("plan", {}).get("intensity", "standard"),
            "levels": cfg.get("_levels") or {}, "outline": outline(cfg, paces, today)}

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
    return {"events": events, "note": note, "report": "\n".join(out), "info": info, "why": why,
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
    return json.dumps({k: res[k] for k in ("events", "note", "info", "why", "status", "warnings")})
