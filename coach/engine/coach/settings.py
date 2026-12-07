"""Training settings as variable inputs.

Everything that shapes the plan is a setting: time per day, intensity,
volume, strength, rest days, goal, and dated exceptions (travel, illness,
a busy week). Three parties can change them:
  * you, by editing config.toml or in the phone app,
  * Claude, by editing config.toml in this repo (see CLAUDE.md),
  * the app, which stores your edits as a small "overlay" on top of config.toml.
The most recent change wins. Values are clamped to safe ranges here, so a
typo or an over-eager edit cannot produce a dangerous plan.
"""
from __future__ import annotations

import copy
import datetime as dt

DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
MAX_WISHES = 3      # "today I want easy / intervals" changes per week
SETTINGS_ID = "garmin-coach-settings"
SETTINGS_DATE = "2020-01-01"


def _clamp(v, lo, hi, default):
    try:
        return max(lo, min(hi, type(default)(v)))
    except (TypeError, ValueError):
        return default


def _date(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    try:
        return dt.date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def deep_merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        elif v is not None:
            out[k] = copy.deepcopy(v)
    return out


def focus_of(cfg: dict) -> str:
    """What the plan is built around: "run" (a running race comes first),
    "endurance" (running and cycling balanced all season) or "bike"."""
    sp = cfg.get("sports", {})
    if not sp.get("run", True):
        return "bike"
    if not sp.get("bike", True):
        return "run"
    f = cfg.get("plan", {}).get("focus")
    return f if f in ("run", "endurance", "bike") else "run"


def sanitize(cfg: dict) -> dict:
    """Clamp every variable input to a safe range (in place) and return cfg."""
    sp = cfg.setdefault("sports", {})
    sp["bike"], sp["run"] = bool(sp.get("bike", True)), bool(sp.get("run", True))
    if not sp["bike"] and not sp["run"]:
        sp["run"] = True
    g = cfg.setdefault("goal", {})
    if g.get("distance") in ("fitness", "ftp") or not g.get("race_date") or (g.get("no_event") and str(g.get("race_date")) >= "2099"):
        # no race: general endurance (or a cycling power goal). The maths needs a distance and a
        # date, so a stand-in far in the future is used; nothing is ever tapered or raced.
        g.update(no_event=True, kind=g.get("kind") or (g.get("distance") if g.get("distance") in ("fitness", "ftp") else "fitness"),
                 distance="half", race_date="2099-12-27")
        g["race_name"] = "Cycling power" if g["kind"] == "ftp" else "General endurance"
        g["target_time"] = g.get("target_time") or "1:45:00"
    else:
        g.pop("no_event", None), g.pop("kind", None)   # a real race was chosen (again)
    if not cfg.get("performances"):
        cfg["performances"] = {"5k": "25:00", "pace_reference": "5k"}   # no running results: a neutral stand-in
    if cfg.get("plan", {}).get("focus") not in (None, "run", "endurance", "bike"):
        cfg["plan"].pop("focus")
    av = cfg.setdefault("availability", {})
    for d in DAYS:
        av[d] = _clamp(av.get(d, 0), 0, 300, 0)
    p = cfg.setdefault("plan", {})
    if p.get("intensity") not in ("standard", "high"):
        p["intensity"] = "standard"
    p["volume_scale"] = _clamp(p.get("volume_scale", 1.0), 0.5, 1.3, 1.0)
    if p.get("weekly_hours_max"):               # the whole week, strength included, stays inside this many hours
        p["weekly_hours_max"] = _clamp(p["weekly_hours_max"], 3, 25, 7)
    else:
        p.pop("weekly_hours_max", None)
    p["easy_minutes"] = _clamp(p.get("easy_minutes", 50), 20, 90, 50)
    p["quality_minutes"] = _clamp(p.get("quality_minutes", 75), 40, 100, 75)
    if p.get("hard_sessions_max") is not None:
        p["hard_sessions_max"] = _clamp(p["hard_sessions_max"], 0, 5, 3)
    for key, hi in (("long_run_max", 210), ("long_ride_max", 300)):
        if p.get(key) is not None:
            p[key] = _clamp(p[key], 30, hi, 150)
    p["rest_days"] = [d for d in p.get("rest_days", []) if d in DAYS]
    m = cfg.setdefault("model", {})
    m["readiness_floor"] = _clamp(m.get("readiness_floor", -1.0), -2.0, -0.3, -1.0)
    s = cfg.setdefault("strength", {})
    s["minutes"] = _clamp(s.get("minutes", 25), 15, 45, 25)
    clean = []
    wishes: dict = {}
    for o in cfg.get("overrides") or []:
        a, b = _date(o.get("from")), _date(o.get("to") or o.get("from"))
        if not a or not b or b < a:
            continue
        x = {"from": a, "to": b}
        if o.get("max_minutes") is not None:
            x["max_minutes"] = _clamp(o["max_minutes"], 0, 300, 0)
        if o.get("minutes") is not None:        # "today I have exactly this long": the session is rebuilt to use it
            x["minutes"] = _clamp(o["minutes"], 15, 300, 60)
        if o.get("rest"):
            x["rest"] = True
        if o.get("intensity") in ("none", "standard"):
            x["intensity"] = o["intensity"]
        for k in ("bike", "strength"):
            if o.get(k) is not None:
                x[k] = bool(o[k])
        if o.get("volume_scale") is not None:
            x["volume_scale"] = _clamp(o["volume_scale"], 0.3, 1.3, 1.0)
        if o.get("note"):
            x["note"] = str(o["note"])[:120]
        if o.get("tag"):                        # what the app set this for: "sick", "travel"
            x["tag"] = str(o["tag"])[:12]
        if o.get("want") in ("easy", "hard") and a == b:
            # "today I want easy / intervals": at most 3 such changes per week (Mon-Sun)
            week = a - dt.timedelta(days=a.weekday())
            wishes[week] = wishes.get(week, 0) + 1
            if wishes[week] <= MAX_WISHES:
                x["want"] = o["want"]
        clean.append(x)
    cfg["overrides"] = clean
    return cfg


def day_adjust(cfg: dict, day: dt.date) -> dict:
    """The dated exceptions that apply on this day (later entries win)."""
    out: dict = {}
    auto = list(cfg.get("_auto") or [])         # changes the coach made itself for a few days (never saved)
    for o in list(cfg.get("overrides") or []) + auto:
        a, b = _date(o.get("from")), _date(o.get("to") or o.get("from"))
        if a and b and a <= day <= b:
            out.update({k: v for k, v in o.items() if k not in ("from", "to")})
    return out


def jsonable(cfg: dict) -> dict:
    """Settings without internals, with dates as text (for notes, the app and data files)."""
    def conv(v):
        if isinstance(v, dict):
            return {k: conv(x) for k, x in v.items() if not str(k).startswith("_")}
        if isinstance(v, list):
            return [conv(x) for x in v]
        if isinstance(v, (dt.date, dt.datetime)):
            return v.isoformat()[:10]
        return v
    return conv(cfg)


def _moment(text) -> float | None:
    """A timestamp in any ISO form (with Z or an offset) as seconds, so times from different clocks compare correctly."""
    try:
        t = dt.datetime.fromisoformat(str(text).strip().replace("Z", "+00:00"))
        return (t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)).timestamp()
    except (ValueError, TypeError):
        return None


def apply_overlay(cfg: dict, overlay: dict | None, config_changed_at: str | None) -> tuple[dict, str]:
    """Merge the app's saved edits over config.toml when they are the newer change."""
    if not overlay or not isinstance(overlay.get("settings"), dict):
        return cfg, "config.toml"
    mine, repo = _moment(overlay.get("updated_at")), _moment(config_changed_at)
    if repo is not None and (mine is None or mine < repo):
        return cfg, "config.toml (newer than the edits saved in the app)"
    return deep_merge(cfg, overlay["settings"]), f"config.toml + edits saved in the app on {str(overlay.get('updated_at', ''))[:10]}"
