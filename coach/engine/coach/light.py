"""Readiness learning in plain Python (no numpy/pandas), so the same coach
can run inside the phone app. Same features as the full model; the learner
is a ridge regression fitted on your own history."""
from __future__ import annotations

import datetime as dt
import math

FEATURES = ["readiness", "hrv_z", "rhr_z", "sleep_z", "sleep_h",
            "ctl_prev", "atl_prev", "tsb_prev", "load_lag1", "load_lag2", "load"]


def _z(values: list, i: int, win: int = 28):
    v = values[i]
    if v is None:
        return None
    base = [x for x in values[max(0, i - win):i] if x is not None]
    if len(base) < 10:
        return None
    m = sum(base) / len(base)
    var = sum((x - m) ** 2 for x in base) / (len(base) - 1)
    return (v - m) / math.sqrt(var) if var > 0 else None


def build_rows(wellness: list[dict], activities: list[dict], start: dt.date, end: dt.date) -> list[dict]:
    days = [(start + dt.timedelta(days=i)) for i in range((end - start).days + 1)]
    w = {r.get("id"): r for r in wellness}
    load = {d.isoformat(): 0.0 for d in days}
    for a in activities:
        key = (a.get("start_date_local") or "")[:10]
        if key in load:
            load[key] += a.get("icu_training_load") or 0
    num = lambda r, k: (float(r[k]) if r.get(k) not in (None, "") else None)  # noqa: E731
    hrv = [num(w.get(d.isoformat(), {}), "hrv") for d in days]
    rhr = [num(w.get(d.isoformat(), {}), "restingHR") for d in days]
    sleep = [(num(w.get(d.isoformat(), {}), "sleepSecs") or 0) / 3600 or None for d in days]
    loads = [load[d.isoformat()] for d in days]
    c = a_ = sum(loads[:42]) / max(1, len(loads[:42]))
    rows = []
    for i, d in enumerate(days):
        prev = (c, a_)
        c += (loads[i] - c) / 42
        a_ += (loads[i] - a_) / 7
        zh, zr, zs = _z(hrv, i), _z(rhr, i), _z(sleep, i)
        parts = [x for x in (zh, -zr if zr is not None else None, 0.5 * zs if zs is not None else None) if x is not None]
        ready = max(-3.0, min(3.0, sum(parts) / len(parts))) if parts else None
        rows.append({"date": d, "readiness": ready, "hrv_z": zh, "rhr_z": zr, "sleep_z": zs, "sleep_h": sleep[i],
                     "ctl": c, "atl": a_, "tsb": c - a_,
                     "ctl_prev": prev[0] if i else None, "atl_prev": prev[1] if i else None,
                     "tsb_prev": (prev[0] - prev[1]) if i else None,
                     "load_lag1": loads[i - 1] if i >= 1 else None, "load_lag2": loads[i - 2] if i >= 2 else None,
                     "load": loads[i]})
    for i, r in enumerate(rows):
        r["target"] = rows[i + 1]["readiness"] if i + 1 < len(rows) else None
    return rows


def _vec(row, sleep_default: float) -> list[float]:
    out = []
    for k in FEATURES:
        v = row.get(k)
        if v is None or (isinstance(v, float) and v != v):
            v = sleep_default if k == "sleep_h" else 0.0
        out.append(float(v))
    return out


def _solve(a: list[list[float]], b: list[float]) -> list[float]:
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[piv] = m[piv], m[col]
        if abs(m[col][col]) < 1e-12:
            continue
        for r in range(n):
            if r != col:
                f = m[r][col] / m[col][col]
                m[r] = [x - f * y for x, y in zip(m[r], m[col])]
    return [m[i][n] / m[i][i] if abs(m[i][i]) > 1e-12 else 0.0 for i in range(n)]


class LightModel:
    def __init__(self, min_days: int = 60):
        self.min_days = min_days
        self.active = False
        self.kind = "rules"
        self.n_rows = 0
        self.mae = self.mae_naive = None
        self.spread = 0.5

    def _fit(self, x, y, lam):
        n, k = len(x), len(x[0])
        mu = [sum(r[j] for r in x) / n for j in range(k)]
        sd = [math.sqrt(sum((r[j] - mu[j]) ** 2 for r in x) / n) or 1.0 for j in range(k)]
        xs = [[(r[j] - mu[j]) / sd[j] for j in range(k)] for r in x]
        ym = sum(y) / n
        a = [[sum(r[i] * r[j] for r in xs) + (lam if i == j else 0.0) for j in range(k)] for i in range(k)]
        b = [sum(r[i] * (t - ym) for r, t in zip(xs, y)) for i in range(k)]
        return {"mu": mu, "sd": sd, "w": _solve(a, b), "b": ym}

    def _pred(self, p, v):
        return p["b"] + sum(w * (x - m) / s for w, x, m, s in zip(p["w"], v, p["mu"], p["sd"]))

    def fit(self, rows: list[dict]) -> "LightModel":
        data = [r for r in rows if r.get("target") is not None and r.get("readiness") is not None]
        self.n_rows = len(data)
        sl = sorted(r["sleep_h"] for r in rows if r.get("sleep_h"))
        self.sleep_default = sl[len(sl) // 2] if sl else 7.5
        if self.n_rows < self.min_days:
            return self
        x = [_vec(r, self.sleep_default) for r in data]
        y = [r["target"] for r in data]
        split = int(len(x) * 0.8)
        best = None
        for lam in (1.0, 10.0, 30.0, 100.0):
            p = self._fit(x[:split], y[:split], lam)
            err = [abs(self._pred(p, v) - t) for v, t in zip(x[split:], y[split:])]
            mae = sum(err) / len(err)
            if best is None or mae < best[0]:
                best = (mae, lam)
        self.mae, lam = best
        self.mae_naive = sum(abs(r["readiness"] - r["target"]) for r in data[split:]) / (len(data) - split)
        self.params = self._fit(x, y, lam)
        self.spread = min(0.6, max(0.1, self.mae * 0.5))
        self.active = self.mae <= self.mae_naive
        self.kind = "linear model" if self.active else "rules"
        return self

    def what_if(self, state, loads):
        means = []
        for load in loads:
            row = {k: state.get(k) for k in FEATURES}
            row["load"] = load
            if self.active:
                means.append(self._pred(self.params, _vec(row, self.sleep_default)))
            else:
                r = row["readiness"] or 0.0
                means.append(0.6 * r - 0.012 * (load - 50) + 0.02 * (row["tsb_prev"] or 0.0))
        return means, [self.spread] * len(loads)

    def status(self) -> str:
        if self.n_rows < self.min_days:
            return (f"Learning phase: {self.n_rows}/{self.min_days} days of data. "
                    "Using rule-based recovery logic until then.")
        if not self.active:
            return (f"Model trained on {self.n_rows} days but not yet better than the naive guess "
                    f"(error {self.mae:.2f} vs {self.mae_naive:.2f}); using rules.")
        return (f"Linear model active: {self.n_rows} days learned, tomorrow-readiness error "
                f"{self.mae:.2f} (naive guess {self.mae_naive:.2f}).")


def fit(cfg: dict, wellness, activities, start, end):
    rows = build_rows(wellness, activities, start, end)
    model = LightModel(min_days=cfg.get("model", {}).get("min_days", 60)).fit(rows)
    state = dict(rows[-1])
    if state["readiness"] is None and len(rows) > 1:   # this morning hasn't synced yet
        state["readiness"] = rows[-2]["readiness"]
    return model, state
