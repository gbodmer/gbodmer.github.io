/* Coach – a token-free iPhone dashboard for garmin-coach.
   Data flow: Garmin -> Intervals.icu -> this page (directly from your phone).
   The API key lives only in this browser's localStorage. */
"use strict";

const APP_VERSION = "15";   // bump on every release: it is part of the file addresses, so phones never run a stale copy
const API = "https://intervals.icu/api/v1";
const LS = { cfg: "coach.cfg", cache: "coach.cache.v2." };
const DEFAULTS = { athlete: "", key: "", race: "2027-04-11", raceName: "Zurich Marathon", target: "2:59:00", wkg: "5.0", demo: false };
const $ = (s) => document.querySelector(s);

// ---------- tiny safe DOM helpers (data never goes through innerHTML) ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(3)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  kids.flat(3).forEach((k) => k != null && k !== false && el.append(k instanceof Node ? k : document.createTextNode(String(k))));
  return el;
}

// ---------- icons ----------
const ICON = {
  run: "M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 13v-2a5.2 5.2 0 0 1-4.5-2.5l-1-1.6a2 2 0 0 0-1.7-1c-.3 0-.5 0-.8.1L6 9.3V14h2V10.6z",
  ride: "M15.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 12a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm5.8-10.1 2.4-2.4.8.8A7 7 0 0 0 19 11V9a5 5 0 0 1-3.6-1.5l-1.9-1.9A2 2 0 0 0 12 5a2 2 0 0 0-1.4.6L7.8 8.4a2 2 0 0 0 0 2.8L11 14v5h2v-6.2zM19 12a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z",
  other: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 5v5.4l3.6 2.2-1 1.7L11 13.5V7z",
  rest: "M12 3a9 9 0 1 0 9 9c0-.5 0-.9-.1-1.4A5.5 5.5 0 0 1 12.4 3.1L12 3z",
  heart: "M12 21s-7.5-4.6-9.5-9.3C1 8 3.4 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.6 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z",
  bed: "M3 7v12h2v-3h14v3h2v-7a3 3 0 0 0-3-3h-7v6H5V7zm4.5 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  flag: "M5 21V4h10l.5 2H20v9h-6l-.5-2H7v8z",
  wave: "M2 12h3l2-6 4 12 3-9 2 3h6",
};
function icon(name, color) {
  const stroke = name === "wave";
  return s("svg", { viewBox: "0 0 24 24", class: "ico" },
    s("path", { d: ICON[name] || ICON.other, fill: stroke ? "none" : color || "currentColor",
      stroke: stroke ? color || "currentColor" : null, "stroke-width": stroke ? 2 : null, "stroke-linecap": "round", "stroke-linejoin": "round" }));
}

// ---------- config & storage ----------
function loadCfg() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(LS.cfg) || "{}") }; } catch { return { ...DEFAULTS }; } }
function saveCfg(c) { try { localStorage.setItem(LS.cfg, JSON.stringify(c)); } catch {} }
let cfg = loadCfg();
const cache = {
  get(k) { try { return JSON.parse(localStorage.getItem(LS.cache + k) || "null"); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(LS.cache + k, JSON.stringify(v)); } catch {} },
  clear() { try { Object.keys(localStorage).filter((k) => k.startsWith("coach.cache")).forEach((k) => localStorage.removeItem(k)); } catch {} },
};

// ---------- dates & formatting ----------
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const today = new Date(); today.setHours(0, 0, 0, 0);
const pDate = (str) => new Date(str.slice(0, 10) + "T00:00:00");
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmtPace = (sec) => { if (!sec || !isFinite(sec)) return "–"; let m = Math.floor(sec / 60), r = Math.round(sec - m * 60); if (r === 60) { m++; r = 0; } return `${m}:${String(r).padStart(2, "0")}`; };
const fmtClock = (sec) => { sec = Math.round(sec); const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60; return hh ? `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${mm}:${String(ss).padStart(2, "0")}`; };
const parseTime = (t) => t.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
const fmtDur = (min) => { const t = Math.round(min); return t >= 60 ? `${Math.floor(t / 60)}h ${String(t % 60).padStart(2, "0")}` : `${t} min`; };
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const num = (v, d = 0) => v == null || !isFinite(v) ? "–" : Number(v).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const sportOf = (t) => /run/i.test(t || "") ? "run" : /ride/i.test(t || "") ? "ride" : "other";
const SPORT_COLOR = { run: "var(--green)", ride: "var(--blue)", other: "var(--purple)" };

// ---------- data ----------
async function get(path, params = {}) {
  const url = new URL(API + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url, { headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.key) } });
  if (r.status === 401 || r.status === 403) throw new Error("Key or athlete ID not accepted by intervals.icu.");
  if (!r.ok) throw new Error(`intervals.icu answered ${r.status}`);
  return r.json();
}
async function send(method, path, body) {
  const r = await fetch(API + path, { method, headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.key), "Content-Type": "application/json" }, body: body == null ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`intervals.icu answered ${r.status} while saving`);
  return r.status === 204 ? null : r.json().catch(() => null);
}
const A = () => `/athlete/${encodeURIComponent(cfg.athlete)}`;
const SETTINGS_ID = "garmin-coach-settings", SETTINGS_DATE = "2020-01-01";
function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    if (v == null) continue;
    out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}
const ACT_FIELDS = "id,start_date_local,type,name,moving_time,distance,icu_training_load,total_elevation_gain,average_heartrate,max_heartrate,icu_weighted_avg_watts,icu_average_watts,icu_intensity,calories,average_cadence,decoupling,icu_hr_zone_times,interval_summary,feel,icu_rpe,perceived_exertion";

const LOADERS = {
  async core() {
    const [athlete, wellness, events, old] = await Promise.all([
      get(A()).catch(() => ({})),
      get(A() + "/wellness", { oldest: iso(addDays(today, -90)), newest: iso(today) }),
      get(A() + "/events", { oldest: iso(addDays(mondayOf(today), -1)), newest: iso(addDays(today, 7)) }),
      get(A() + "/events", { oldest: SETTINGS_DATE, newest: SETTINGS_DATE }).catch(() => []),   // settings you saved in the app
    ]);
    let overlay = null; try { const n = old.find((e) => e.external_id === SETTINGS_ID); overlay = n ? JSON.parse(n.description) : null; } catch {}
    return { athlete: { sportSettings: athlete.sportSettings, icu_weight: athlete.icu_weight }, wellness, events, overlay, at: Date.now() };
  },
  async acts() {
    const list = await get(A() + "/activities", { oldest: `${today.getFullYear() - 1}-01-01`, newest: iso(today), fields: ACT_FIELDS });
    return { list: list.filter((x) => x.type && x.start_date_local), at: Date.now() };
  },
  async curves() {
    const [power, pace] = await Promise.all([
      get(A() + "/power-curves", { curves: "42d,1y", type: "Ride" }).catch(() => ({ list: [] })),
      get(A() + "/pace-curves", { curves: "90d,1y", type: "Run" }).catch(() => ({ list: [] })),
    ]);
    const slim = (c, x) => ({ id: c.id, [x]: c[x], values: c.values });
    return { power: (power.list || []).map((c) => slim(c, "secs")), pace: (pace.list || []).map((c) => slim(c, "distance")), at: Date.now() };
  },
  // what the coach wrote on earlier days: the history behind the progress charts
  async progress() {
    const ev = await get(A() + "/events", { oldest: iso(addDays(today, -180)), newest: iso(today), category: "NOTE" });
    const pts = [];
    for (const e of ev) {
      if (!/^coach/i.test(e.name || "")) continue;
      try { const d = JSON.parse((e.description || "").split("[data]")[1]); if (d.est && d.est.vdot_now) pts.push({ date: e.start_date_local.slice(0, 10), vdot: d.est.vdot_now, ftp: d.est.ftp, thr: d.est.thr_pace, race: d.est.pred?.[d.goal?.distance || "marathon"]?.now }); } catch {}
    }
    return { pts: pts.sort((a, b) => a.date.localeCompare(b.date)), at: Date.now() };
  },
  // everything the in-phone coach needs to plan
  async engine() {
    const q = (path, params) => get(A() + path, params).catch(() => ({ list: [] }));
    const [athlete, wellness, past, power, pace, hr_run, hr_ride] = await Promise.all([
      get(A()).catch(() => ({})), get(A() + "/wellness", { oldest: iso(addDays(today, -210)), newest: iso(today) }),
      get(A() + "/events", { oldest: iso(addDays(today, -30)), newest: iso(today) }).catch(() => []),
      q("/power-curves", { curves: "42d,90d,1y", type: "Ride" }), q("/pace-curves", { curves: "90d,1y", type: "Run" }),
      q("/hr-curves", { curves: "90d,1y", type: "Run" }), q("/hr-curves", { curves: "90d,1y", type: "Ride" })]);
    const keep = (r, keys) => ({ list: (r.list || []).map((c) => Object.fromEntries(keys.filter((k) => k in c).map((k) => [k, c[k]]))), activities: r.activities });
    return { athlete: { sportSettings: athlete.sportSettings, icu_weight: athlete.icu_weight }, wellness,
      past_events: past.filter((e) => e.category === "WORKOUT").map((e) => ({ start_date_local: e.start_date_local, name: e.name, external_id: e.external_id, icu_training_load: e.icu_training_load, type: e.type, moving_time: e.moving_time })),
      power: keep(power, ["id", "secs", "values", "activity_id", "vo2max_5m"]), pace: keep(pace, ["id", "distance", "values"]),
      hr_run: keep(hr_run, ["id", "secs", "values"]), hr_ride: keep(hr_ride, ["id", "secs", "values"]), at: Date.now() };
  },
};
const D = {};
async function need(name) {
  if (cfg.demo) { D[name] = D[name] || demo()[name]; return D[name]; }
  if (!D[name]) D[name] = cache.get(name);
  const fresh = D[name] && Date.now() - D[name].at < 5 * 60000;
  if (!fresh) {
    const p = LOADERS[name]().then((v) => { D[name] = v; cache.set(name, v); return v; });
    if (!D[name]) return p;                              // nothing cached yet: wait
    p.then(() => renderTab(true)).catch(() => {});       // otherwise refresh in the background
  }
  return D[name];
}

// ---------- demo data ----------
let demoCache = null;
function demo() {
  if (demoCache) return demoCache;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const list = [], loadByDay = {};
  const start = new Date(today.getFullYear() - 1, 0, 1);
  for (let d = new Date(start), i = 0; d <= today; d = addDays(d, 1), i++) {
    const wd = (d.getDay() + 6) % 7, season = 0.75 + 0.25 * Math.sin((i / 365) * 2 * Math.PI);
    const plan = [["Run", 62, "VO2max 6x3'"], ["Run", 60, "Z1 run with a friend"], ["Ride", 75, "Sweet spot 3x12'"], ["Run", 50, "Easy run"], null, ["Run", 140, "Long run"], ["Ride", 60, "Endurance ride"]][wd];
    if (!plan || rnd() < 0.12) continue;
    const [type, min0, name] = plan, min = min0 * season * (0.85 + rnd() * 0.3);
    const speed = type === "Run" ? (name.startsWith("Z1") ? 2.75 : 3.25 + rnd() * 0.3) : 8.2 + rnd();
    const hard = /VO2|Sweet/.test(name), load = Math.round((min / 60) * (hard ? 72 : 48)), mt = Math.round(min * 60);
    loadByDay[iso(d)] = (loadByDay[iso(d)] || 0) + load;
    list.push({ id: "d" + i, start_date_local: iso(d) + "T07:10:00", type: type === "Ride" && rnd() < 0.5 ? "VirtualRide" : type, name, moving_time: mt,
      distance: Math.round(speed * mt), icu_training_load: load, total_elevation_gain: Math.round(min * (type === "Run" ? 1.4 : 5)),
      average_heartrate: Math.round(hard ? 156 : 138 + rnd() * 6), max_heartrate: hard ? 181 : 158, icu_weighted_avg_watts: type === "Ride" ? (hard ? 252 : 188) : null,
      icu_average_watts: type === "Ride" ? (hard ? 228 : 180) : null, icu_intensity: hard ? 86 : 66, calories: Math.round(min * 12), average_cadence: type === "Run" ? 86 : 88,
      decoupling: +(rnd() * 6).toFixed(1), icu_hr_zone_times: (hard ? [600, 1200, 700, 900, 300] : [900, 2300, 400, 0, 0]).map((x) => Math.round((x * mt) / 3700)),
      interval_summary: hard ? (type === "Run" ? ["6x 3m00s 3:54/km"] : ["3x 12m 262w"]) : [] });
  }
  const wellness = []; let ctl = 40, atl = 40;
  for (let i = 89; i >= 0; i--) {
    const d = addDays(today, -i), load = loadByDay[iso(d)] || 0;
    ctl += (load - ctl) / 42; atl += (load - atl) / 7;
    const worn = rnd() > 0.15;
    wellness.push({ id: iso(d), ctl, atl, hrv: worn ? Math.round(88 + rnd() * 16 - (atl - ctl) * 0.5) : null, restingHR: Math.round(44 + rnd() * 4 + (atl - ctl) * 0.1),
      sleepSecs: worn ? Math.round((6.6 + rnd() * 1.6) * 3600) : null, sleepScore: worn ? Math.round(70 + rnd() * 22) : null, steps: Math.round(6000 + rnd() * 9000),
      vo2max: i % 5 === 0 ? 56 + Math.round(rnd() * 1.4) : null, weight: i % 3 === 0 ? +(70.4 + rnd() * 0.8).toFixed(1) : null, spO2: worn ? 95 + Math.round(rnd() * 3) : null,
      respiration: worn ? +(13 + rnd() * 2).toFixed(1) : null, stress: Math.round(22 + rnd() * 20) });
  }
  const mk = (n, type, name, min, desc) => ({ category: "WORKOUT", start_date_local: iso(addDays(today, n)) + "T00:00:00", type, name, moving_time: min * 60, description: desc, external_id: "garmin-coach-" + iso(addDays(today, n)) });
  const est = { weight: 70.8, ftp: 288, eftp: 288, ftp_set: 304, wkg: 4.07, p5: 356, p20: 266, vo2_bike: 61.2, vo2_garmin: 57, vdot_now: 48.6, vdot_peak: 53.5, thr_pace: 259, thr_pace_set: 255,
    lthr_run: 171, lthr_ride: 166, lthr_set: 181, max_hr: 196, ftp_peak: 301,
    ftp_model: { cp: 305, w_prime: 22500, secs: 480, watts: 352, date: iso(addDays(today, -75)), decay: 0.94, lo: 279, hi: 297 },
    pred: { "5k": { now: 1226, peak: 1129, km: 5 }, "10k": { now: 2542, peak: 2341, km: 10 }, half: { now: 5631, peak: 5181, km: 21.0975 }, marathon: { now: 11723, peak: 10809, km: 42.195 } },
    paces: { easy: [346, 314], marathon: 278, threshold: 259, interval: 235, rep: 221 } };
  const data = { week_hours: { planned: 6.9, max: 7 }, overload: { rel: 0.9, high: false, lift: 2.09, km: 24, normal_km: 22, n_athletes: 74 }, hrv: { now: 91, low: 86, high: 97, nights: 6, status: "normal" }, v: 2, phase: "base", weeks_out: 18, model: "neural net", goal: { time: "2:59:00", pace: 255, wkg: 5, race: "Zurich Marathon", date: "2027-04-11", distance: "marathon" }, est, ramp: { run_budget: 200, long_min: 76, weeks: [0, 121, 51, 114], longest: 61 }, levels: { threshold: 1, bike_vo2: 0, sweetspot: 2 }, source: "github",
    cfg: { goal: { distance: "marathon", race_name: "Zurich Marathon", race_date: "2027-04-11", target_time: "2:59:00", ftp_wkg: 5 }, availability: { mon: 75, tue: 75, wed: 75, thu: 75, fri: 75, sat: 180, sun: 150 },
      sports: { bike: true }, strength: { enabled: true, equipment: "gym", minutes: 25 }, plan: { intensity: "high", volume_scale: 1, rest_days: ["fri"] }, model: { readiness_floor: -1 }, fixed: { tue: { kind: "social", name: "Z1 run with a friend", minutes: 60 } } },
    hr_caps: { easy: 150, long: 152, recovery: 139 },
    review: { start: iso(addDays(mondayOf(today), -7)), end: iso(addDays(mondayOf(today), -1)), planned: 8, done: 7, compliance: 0.88, missed: ["Endurance ride 35'"], hard_done: 3, hard_planned: 3, hours: 6.4, planned_hours: 6.9, sessions: 7, run_km: 41, long_min: 86, load: 388, fitness_change: 2.1, avg_effort: 5.6, verdict: "Strong week: you did what was planned." },
    race_plan: { distance: "marathon", target: 10740, pace: 255, now: 11723, start_km: 5, start_pace: 261, rest_pace: 254, proven: false, long_runs: { count: 1, need_min: 120, longest_min: 140, longest_km: 27.2, drift: 6.1 },
      splits: [5, 10, 15, 20, 25, 30, 35, 40, 42.2].map((k) => ({ km: k, t: Math.round(261 * Math.min(k, 5) + 253.7 * Math.max(0, k - 5)) })),
      advice: ["First 5 km at 4:21 /km, deliberately 6 s/km slower than goal pace. Then settle at 4:14 /km.", "Run the middle on rhythm, not on the watch. The race starts in the last quarter: push there only if you feel strong.", "You have 1 run(s) over 120 min in the last 8 weeks and your heart rate drifted 6.1 % on them. Until that improves, start conservatively: the plan builds exactly this."],
      fuel: { carbs_h: [60, 90], total_g: [179, 268], gels_25g: [7, 11], first_min: 20, every_min: [20, 25], fluid_ml_h: [400, 800], load_g_day: [708, 850], breakfast_g: [71, 283], caffeine_mg: [212, 425] } },
    outline: Array.from({ length: 19 }, (_, i) => { const wo = 18 - i, phase = wo > 15 ? "base" : wo > 5 ? "build" : wo > 1 ? "peak" : "taper", easier = wo > 5 && wo % 4 === 3;
      return { week: iso(addDays(mondayOf(today), 7 * i)), phase, weeks_out: wo, hours: phase === "taper" ? (wo ? 5.9 : 3) : easier ? 6.4 : Math.min(8, 6.6 + i * 0.12), long: phase === "taper" ? (wo ? 105 : 0) : easier ? 112 : Math.min(150, 75 + i * 13), hard: easier ? 2 : 4, strength: wo > 10 ? 2 : wo > 1 ? 1 : 0, easier, test: easier, key: "" }; }),
    forecast: { run: { need_vdot: 53.9, weeks: 14.4, ready: iso(addDays(today, 101)), weeks_to_race: 18.3, margin: 3.9, status: "on track" },
      bike: { target_w: 354, gap_w: 66, early: iso(addDays(today, 520)), late: iso(addDays(today, 890)), kg_for_goal_now: 57.6 },
      focus: [{ t: "Run more often", w: "Your last 4 weeks had 114 / 51 / 121 / 0 run minutes. Consistent weeks matter more than any single session right now." },
        { t: "Endurance over speed", w: "Your 5-10 km results are worth VO2max 54, your marathon only 50. Long runs and race-pace blocks close that gap." },
        { t: "Bike: sustained power", w: "You can do 356 W for 5 minutes but only 229 W for an hour. Sweet-spot and longer threshold blocks raise FTP more than short efforts." }] } };
  const events = [
    mk(0, "Run", "VO2max 6x3' @ 3:55", 56, "Warmup\n- 15m 74-81% Pace\n- 4x 15s 110-116% Pace\n\nMain set 6x\n- 3m 107-111% Pace\n- 2m 64-70% Pace\n\nCooldown\n- 10m 74-81% Pace\n\nKey session 2 of 3 this week: if the week gets tight, keep this one."),
    mk(1, "Run", "Z1 run with a friend", 60, "- 60m 54-75% Pace\n\nTalking pace only. If you can't chat in full sentences, slow down."),
    mk(2, "Ride", "Sweet spot 3x12'", 75, "Warmup\n- 10m 52-66%\n\nMain set 3x\n- 12m 83-89%\n- 4m 52%\n\nCooldown\n- 17m 52%"),
    mk(3, "Run", "Easy 50' + strides", 50, "- 43m 74-81% Pace\n\nStrides 6x\n- 20s 110-116% Pace\n- 50s 64-70% Pace"),
    { category: "WORKOUT", start_date_local: iso(addDays(today, 3)) + "T00:00:00", type: "WeightTraining", name: "Strength A: heavy legs 25'", moving_time: 1500, external_id: "garmin-coach-" + iso(addDays(today, 3)) + "-s",
      description: "Warm-up: 5 min easy, then 2 light sets of squats\nSquat or leg press: 3 x 5 heavy\nRomanian deadlift: 3 x 6\nStanding calf raise: 3 x 8 heavy, lower slowly\nPlank: 3 x 40 s\n\nRest 2 min between heavy sets. Pick a load that leaves 2-3 good reps in the tank; add weight when it feels easy." },
    mk(5, "Run", "Long run 85'", 85, "- 85m 74-81% Pace\n\nLong run is building up step by step from your recent runs."),
    mk(6, "Ride", "Endurance ride 50'", 50, "- 50m 57-68%"),
    { category: "WORKOUT", start_date_local: iso(addDays(today, 5)) + "T00:00:00", type: "Run", name: "Long Run (old plan)", description: "22km easy." },
    { category: "NOTE", start_date_local: iso(today) + "T00:00:00", name: "Coach: VO2max 6x3' @ 3:55",
      description: "Neural net active: 335 days learned, tomorrow-readiness error 0.79 (linear model 0.77, naive guess 0.90).\n'VO2max 6x3' @ 3:55' -> predicted tomorrow -0.21 (±0.14), above floor -1.0.\n\n[data]" + JSON.stringify(data) },
  ];
  const secs = [1, 5, 15, 30, 60, 120, 300, 480, 600, 1200, 1800, 3600, 5400, 9000];
  const pw = (k) => secs.map((t) => Math.round(k * (250 + 1000 * Math.exp(-t / 9) + 320 * Math.exp(-t / 140) + 70 * Math.exp(-t / 1500)) - (t > 3600 ? 25 : 0)));
  const dist = [400, 1000, 1609, 3000, 5000, 10000, 15000, 21097.5, 30000, 42195];
  const pc = (cs, max) => dist.filter((x) => x <= max).map((x) => Math.round(((x - 100) / cs) * (1 + 0.035 * Math.log(x / 1000 + 1))));
  demoCache = {
    core: { athlete: { icu_weight: 70.8, sportSettings: [{ types: ["Run"], threshold_pace: 1000 / 255, lthr: 181, max_hr: 196 }, { types: ["Ride"], ftp: 304, lthr: 176 }] }, wellness, events, at: Date.now() },
    acts: { list, at: Date.now() },
    progress: { at: Date.now(), pts: Array.from({ length: 30 }, (_, i) => ({ date: iso(addDays(today, -87 + i * 3)), vdot: +(46.9 + i * 0.06 + Math.sin(i) * 0.08).toFixed(1), ftp: Math.round(279 + i * 0.31), thr: Math.round(268 - i * 0.31), race: Math.round(12090 - i * 12.6) })) },
    curves: { power: [{ id: "42d", secs: secs.slice(0, 12), values: pw(0.86).slice(0, 12) }, { id: "1y", secs, values: pw(1) }],
      pace: [{ id: "90d", distance: dist.slice(0, 6), values: pc(4.0, 10000) }, { id: "1y", distance: dist, values: pc(4.4, 50000) }], at: Date.now() },
  };
  return demoCache;
}

// ---------- analysis ----------
function zscores(values, win = 28) {
  return values.map((v, i) => {
    if (v == null) return null;
    const base = values.slice(Math.max(0, i - win), i).filter((x) => x != null);
    if (base.length < 7) return null;
    const m = base.reduce((a, b) => a + b, 0) / base.length;
    const sd = Math.sqrt(base.reduce((a, b) => a + (b - m) ** 2, 0) / (base.length - 1)) || null;
    return sd ? (v - m) / sd : null;
  });
}
function coachNote(events) {
  const n = events.filter((e) => e.category === "NOTE" && /^coach/i.test(e.name || "")).sort((a, b) => b.start_date_local.localeCompare(a.start_date_local))[0];
  if (!n) return null;
  const [txt, json] = (n.description || "").split("[data]");
  let data = null; try { data = JSON.parse(json); } catch {}
  return { date: n.start_date_local.slice(0, 10), why: txt.split("\n").map((x) => x.trim()).filter(Boolean), data: data || {} };
}
function analyse(core) {
  const w = [...core.wellness].sort((a, b) => a.id.localeCompare(b.id));
  const col = (k, f = (x) => x) => w.map((x) => (x[k] == null ? null : f(x[k])));
  const hrv = col("hrv"), rhr = col("restingHR"), sleep = col("sleepSecs", (x) => x / 3600);
  const zh = zscores(hrv), zr = zscores(rhr), zs = zscores(sleep);
  const readiness = w.map((_, i) => {
    const parts = [zh[i], zr[i] == null ? null : -zr[i], zs[i] == null ? null : 0.5 * zs[i]].filter((x) => x != null);
    return parts.length ? Math.max(-3, Math.min(3, parts.reduce((a, b) => a + b, 0) / parts.length)) : null;
  });
  let i = w.length - 1;
  while (i > 0 && readiness[i] == null) i--;
  const r = readiness[i];
  const mean = (arr, n = 28) => { const x = arr.slice(-n - 1, -1).filter((v) => v != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };
  const settings = core.athlete?.sportSettings || [];
  const run = settings.find((x) => (x.types || []).includes("Run")) || {};
  const ride = settings.find((x) => (x.types || []).includes("Ride")) || {};
  const note = coachNote(core.events);
  const est = note?.data?.est || {};
  return {
    w, col, hrv, rhr, sleep, readiness, score: r == null ? null : Math.round(Math.max(0, Math.min(100, 50 + 20 * r))),
    latest: w[i] || {}, dayIsToday: w[i]?.id === iso(today), base: { hrv: mean(hrv), rhr: mean(rhr), sleep: mean(sleep) },
    thrSec: run.threshold_pace ? 1000 / run.threshold_pace : 255, ftpSet: ride.ftp || 300, ftp: est.ftp || ride.ftp || 300,
    weight: est.weight || core.athlete?.icu_weight || 70.8, note, est, lthrSet: run.lthr || est.lthr_run || 170,
  };
}
// Race and goals come from the coach (config.toml) once it has run; the Settings values are the fallback.
function goalOf(a) {
  const g = a.note?.data?.goal || {};
  return { noEvent: !!g.no_event, focus: g.focus, race: g.race || cfg.raceName, date: g.date || cfg.race, target: g.time || cfg.target, wkg: g.wkg || parseFloat(cfg.wkg) || null, distance: g.distance || "marathon" };
}
const RACE_KM = { "5k": 5, "10k": 10, half: 21.0975, marathon: 42.195 };
function splitWorkouts(events) {
  const all = events.filter((e) => e.category === "WORKOUT");
  const mine = all.filter((e) => (e.external_id || "").startsWith("garmin-coach-"));
  const isX = (e) => /-x$/.test(e.external_id || ""), isS = (e) => !isX(e) && (/-s$/.test(e.external_id || "") || /weight/i.test(e.type || ""));
  return mine.length ? { wk: mine.filter((e) => !isS(e) && !isX(e)), strength: mine.filter(isS), extras: mine.filter(isX), other: all.filter((e) => !mine.includes(e)) }
    : { wk: all.filter((e) => !isS(e)), strength: all.filter(isS), extras: [], other: [] };
}
const lastVal = (w, k) => { for (let i = w.length - 1; i >= 0; i--) if (w[i][k] != null) return { v: w[i][k], age: Math.round((today - pDate(w[i].id)) / 86400000) }; return null; };

// ---------- charts ----------
function lineChart(series, { h: H = 90, w: W = 320, band = null } = {}) {
  const all = series.flatMap((x) => x.values).filter((v) => v != null);
  if (all.length < 2) return h("div", { class: "muted small" }, "Not enough data yet");
  let lo = Math.min(...all), hi = Math.max(...all);
  if (band) { lo = Math.min(lo, band[0]); hi = Math.max(hi, band[1]); }
  const pad = (hi - lo) * 0.12 || 1; lo -= pad; hi += pad;
  const n = Math.max(...series.map((x) => x.values.length));
  const X = (i) => (i / Math.max(1, n - 1)) * W, Y = (v) => H - ((v - lo) / (hi - lo)) * H;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", preserveAspectRatio: "none" });
  if (band) svg.append(s("rect", { x: 0, y: Y(band[1]), width: W, height: Math.max(1, Y(band[0]) - Y(band[1])), fill: "var(--fill)", rx: 4 }));
  for (const ser of series) {
    let d = "", last = null, first = null;
    ser.values.forEach((v, i) => { if (v == null) return; d += `${first ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; first = first || [X(i), Y(v)]; last = [X(i), Y(v)]; });
    if (ser.area && last) svg.append(s("path", { d: d + `L${last[0].toFixed(1)},${H}L${first[0].toFixed(1)},${H}Z`, fill: ser.color, opacity: 0.12 }));
    svg.append(s("path", { d, fill: "none", stroke: ser.color, "stroke-width": 2.2, "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }));
  }
  return svg;
}
function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
function stackPlot(labels, series, { unit = "", mini = false } = {}) {
  const W = mini ? 170 : 340, H = mini ? 80 : 120, B = 16, n = labels.length;
  const sums = labels.map((_, i) => series.reduce((a, x) => a + (x.values[i] || 0), 0));
  const max = niceMax(Math.max(...sums, 0.001));
  const svg = s("svg", { viewBox: `0 0 ${W} ${H + B}`, class: "plot" });
  [0.5, 1].forEach((f) => { const y = H - f * (H - 12); svg.append(s("line", { x1: 0, x2: W, y1: y, y2: y, stroke: "var(--sep)", "stroke-width": 0.6 }), s("text", { x: W, y: y - 3, "text-anchor": "end" }, `${num(max * f, max * f < 10 && max * f % 1 ? 1 : 0)} ${unit}`)); });
  const gap = mini ? 2.5 : n > 14 ? 3 : 5, bw = (W - gap * (n - 1)) / n;
  labels.forEach((lab, i) => {
    let y = H; const x = i * (bw + gap);
    series.forEach((ser) => { const v = ser.values[i] || 0; if (!v) return; const bh = (v / max) * (H - 12); y -= bh; svg.append(s("rect", { x, y, width: bw, height: bh, rx: Math.min(3, bw / 3), fill: ser.color, opacity: i === n - 1 ? 1 : 0.8 })); });
    if (lab) svg.append(s("text", { x: Math.max(13, x + bw / 2), y: H + 12, "text-anchor": "middle" }, lab));
  });
  return svg;
}
function logPlot(series, ticks, fmtY) {
  const W = 340, H = 150, B = 16;
  const pts = series.flatMap((x) => x.xs.map((v, i) => [v, x.ys[i]])).filter(([x, y]) => y != null && x >= ticks[0][0]);
  if (pts.length < 2) return h("div", { class: "muted small" }, "No best-effort data yet");
  const x0 = Math.log(ticks[0][0]), x1 = Math.log(Math.max(...pts.map((p) => p[0])));
  let lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1])); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const X = (v) => ((Math.log(v) - x0) / (x1 - x0)) * (W - 8) + 4, Y = (v) => H - ((v - lo) / (hi - lo)) * H;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H + B}`, class: "plot" });
  for (let k = 0; k < 4; k++) { const v = lo + ((hi - lo) * (k + 0.5)) / 4; svg.append(s("line", { x1: 0, x2: W, y1: Y(v), y2: Y(v), stroke: "var(--sep)", "stroke-width": 0.6 }), s("text", { x: W, y: Y(v) - 3, "text-anchor": "end" }, fmtY(v))); }
  ticks.forEach(([v, lab]) => { if (Math.log(v) > x1 + 0.01) return; svg.append(s("line", { x1: X(v), x2: X(v), y1: 0, y2: H, stroke: "var(--sep)", "stroke-width": 0.6 }), s("text", { x: Math.max(8, X(v)), y: H + 12, "text-anchor": "middle" }, lab)); });
  for (const ser of series) {
    let d = ""; ser.xs.forEach((x, i) => { if (ser.ys[i] == null || Math.log(x) < x0) return; d += `${d ? "L" : "M"}${X(x).toFixed(1)},${Y(ser.ys[i]).toFixed(1)}`; });
    svg.append(s("path", { d, fill: "none", stroke: ser.color, "stroke-width": ser.width || 2.2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  }
  return svg;
}
function ring(pct, color, size = 132, stroke = 14) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return s("svg", { viewBox: `0 0 ${size} ${size}` },
    s("circle", { cx: size / 2, cy: size / 2, r, fill: "none", stroke: "var(--fill)", "stroke-width": stroke }),
    s("circle", { cx: size / 2, cy: size / 2, r, fill: "none", stroke: color, "stroke-width": stroke, "stroke-linecap": "round", "stroke-dasharray": `${(c * Math.max(0.02, pct)).toFixed(1)} ${c.toFixed(1)}` }));
}
function interp(xs, ys, x) {
  if (!xs || !xs.length || x < xs[0] || x > xs[xs.length - 1]) return null;
  for (let i = 0; i < xs.length; i++) { if (xs[i] === x) return ys[i]; if (xs[i] > x) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]); }
  return null;
}

// ---------- shared UI bits ----------
const title = (t, right) => h("div", { class: "section-title" }, t, right ? h("small", {}, right) : null);
const card = (...kids) => h("section", { class: "card" }, kids);
const head = (ic, color, text, right) => h("div", { class: "card-head" }, icon(ic, color), text, right ? h("span", { class: "right" }, right) : null);
const tile = (k, v, unit, d, extra) => h("div", { class: "tile" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v, unit ? h("small", {}, " " + unit) : null), d ? h("div", { class: "d" }, d) : null, extra);
const statBox = (k, v, color) => h("div", { class: "stat" }, h("div", { class: "k" }, k), h("div", { class: "v", style: color ? `color:${color}` : "" }, v));
const legend = (...items) => h("div", { class: "legend" }, items.map(([c, t]) => h("span", {}, h("i", { style: `background:${c}` }), t)));
const kindColor = (txt) => /race/i.test(txt) ? "var(--pink)" : /threshold|vo2|sweet|marathon pace|@ mp/i.test(txt) ? "var(--orange)" : /long/i.test(txt) ? "var(--purple)" : "var(--green)";
const ago = (n) => n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;

function parseSteps(desc, a) {
  const blocks = []; let cur = { title: "", rep: null, steps: [] }; const notes = [];
  for (const raw of (desc || "").split("\n")) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(/^-\s*(?:(\d+)x\s+)?(\d+(?:\.\d+)?)(s|m|h|km)\s+(\d+)(?:-(\d+))?%\s*(Pace|LTHR)?/i);
    if (m) {
      const [, inner, n, unit, p1, p2, pace] = m;
      const dur = unit === "km" ? `${n} km` : unit === "s" ? (n >= 120 ? `${n / 60} min` : `${n} s`) : unit === "h" ? `${n} h` : `${n} min`;
      const lo = +p1, hi = p2 ? +p2 : +p1, z = (lo + hi) / 2;
      if (/lthr/i.test(pace || "")) { cur.steps.push({ dur: inner ? `${inner}× ${dur}` : dur, tgt: `under ${Math.round((a.lthrSet * hi) / 100)} bpm`, color: "var(--green)" }); continue; }
      const tgt = pace ? `${fmtPace(a.thrSec / (lo / 100))}${lo !== hi ? "–" + fmtPace(a.thrSec / (hi / 100)) : ""} /km`
        : `${Math.round((a.ftpSet * lo) / 100)}${lo !== hi ? "–" + Math.round((a.ftpSet * hi) / 100) : ""} W`;
      const rel = pace ? (z * (a.est.thr_pace || a.thrSec)) / a.thrSec : (z * a.ftpSet) / a.ftp;
      const color = rel >= 104 ? "var(--red)" : rel >= (pace ? 95 : 84) ? "var(--orange)" : rel >= (pace ? 88 : 76) ? "var(--yellow)" : "var(--green)";
      cur.steps.push({ dur: inner ? `${inner}× ${dur}` : dur, tgt, color });
    } else if (line.startsWith("-")) cur.steps.push({ dur: line.slice(1).trim(), tgt: "", color: "var(--muted)" });
    else if (/^(warmup|main set|cooldown|strides|marathon pace)/i.test(line) || /\d+x$/i.test(line)) {
      if (cur.steps.length || cur.title) blocks.push(cur);
      const rm = line.match(/(\d+)x$/i);
      cur = { title: line.replace(/\s*\d+x$/i, ""), rep: rm ? rm[1] : null, steps: [] };
    } else notes.push(line);
  }
  if (cur.steps.length || cur.title) blocks.push(cur);
  return { blocks, notes };
}
const keyOf = (e) => { const m = /Key session (\d) of (\d)/.exec((e && e.description) || ""); return m ? [m[1], m[2]] : null; };
function workoutCard(e, a, why, date) {
  if (!e) return card(head("rest", "var(--indigo)", date ? date.toLocaleDateString(undefined, { weekday: "long" }) : "Rest day"),
    h("div", { class: "workout-title" }, "Rest & recover"), h("p", { class: "muted small", style: "margin:4px 0 0" }, "Sleep, eat well, maybe a walk. Adaptation happens now."));
  const sp = sportOf(e.type), col = kindColor(e.name || ""), key = keyOf(e);
  const parsed = parseSteps(e.description, a), blocks = parsed.blocks, notes = parsed.notes.filter((n) => !/^Key session \d/.test(n));
  return card(
    h("div", { class: "card-head" }, h("span", { style: `width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:${col}` }, icon(sp, "#fff")),
      sp === "ride" ? "Ride" : "Run", key ? h("span", { class: "keytag" }, `★ Key ${key[0]} of ${key[1]}`) : null, h("span", { class: "right" }, fmtDur((e.moving_time || 0) / 60))),
    h("div", { class: "workout-title" }, e.name),
    key ? h("p", { class: "muted small keyline" }, "One of this week's most important sessions. If the week gets tight, keep this one.") : null,
    blocks.length ? h("div", { class: "steps" }, blocks.map((b) => h("div", { class: "step-block" },
      b.title ? h("h4", {}, b.title, b.rep ? h("span", { class: "rep" }, `${b.rep}×`) : null) : null,
      b.steps.map((st) => h("div", { class: "step" }, h("span", { class: "bar", style: `background:${st.color}` }), h("span", { class: "dur" }, st.dur), h("span", { class: "tgt" }, st.tgt)))))) : null,
    notes.length ? h("p", { class: "muted small" }, notes.join(" ")) : null,
    why && why.length ? h("ul", { class: "why" }, why.map((x) => h("li", {}, x.replace(/^- /, "")))) : null);
}
// ---------- you decide: time, easy or intervals, your head, sick, travel ----------
const planOverrides = (a) => (((a.note || {}).data || {}).cfg || {}).overrides || [];
const sameDay = (o, d) => String(o.from) === d && (!o.to || String(o.to) === d);
const weekOf = (d) => iso(mondayOf(pDate(d)));
const MAX_WISHES = 3;
const setDay = (list, d, patch) => {
  const cur = list.find((o) => sameDay(o, d) && Object.keys(o).every((k) => ["from", "to", "minutes", "want"].includes(k)));
  const next = { ...(cur || { from: d }), ...patch }; Object.keys(next).forEach((k) => next[k] == null && delete next[k]);
  const rest = list.filter((o) => o !== cur);
  return next.minutes != null || next.want ? [...rest, next] : rest;
};
// Every change goes the same way: store it with your settings, rebuild the plan in the phone, send it out.
async function changeOverrides(fn, msg, done) {
  if (cfg.demo) { planState.warn = "This is demo data. Sign in to change your own plan."; return renderTab(true); }
  if (planState.busy) return;
  const upd = (list) => fn((list || []).filter((o) => String(o.to || o.from) >= iso(today)).map((o) => ({ ...o })));
  try {
    const prof = loadProfile();
    if (prof) { prof.overrides = upd(prof.overrides); saveProfile(prof); }
    else {
      // automatic daily run: keep the change with your settings so tomorrow's run uses it too
      planState.error = ""; planState.busy = msg; renderTab(true);
      const core = await need("core"), note = coachNote(core.events), data = (note && note.data) || {}, base = data.cfg || {};
      const prev = freshOverlay(core, data) || {};
      const overlay = { updated_at: new Date().toISOString(), settings: { ...prev, overrides: upd(prev.overrides || base.overrides) } };
      await send("POST", A() + "/events/bulk?upsert=true", [{ category: "NOTE", start_date_local: SETTINGS_DATE + "T00:00:00", name: "Coach settings (edited in the app)", description: JSON.stringify(overlay), external_id: SETTINGS_ID }]);
      D.core.overlay = overlay; cache.set("core", D.core); planState.busy = "";
    }
    planState.ran = false; await ensurePlan(true, msg);
    if (!planState.error) { planState.warn = (done || "Sent.") + " Your watch picks it up at its next sync: open Garmin Connect on your phone to sync right away. " + (planState.warn || ""); renderTab(true); }
  } catch (e) { planState.busy = ""; planState.error = e.message; renderTab(true); }
}
const dayName = (d) => pDate(d).toLocaleDateString(undefined, { weekday: "long" });
const setDayMinutes = (dayIso, minutes) => changeOverrides((l) => setDay(l, dayIso, { minutes: minutes || null }),
  minutes ? `Rebuilding ${dayName(dayIso)} for ${fmtDur(minutes)}…` : "Restoring the coach's own plan…");
const setDayWish = (dayIso, want) => changeOverrides((l) => setDay(l, dayIso, { want: want || null }),
  want === "easy" ? `Making ${dayName(dayIso)} easy and moving the rest…` : want === "hard" ? `Bringing intervals to ${dayName(dayIso)}…` : "Restoring the coach's own plan…");

function dayControls(d, e, sx, a) {
  const dayIso = iso(d), ov = planOverrides(a), mine = ov.filter((o) => sameDay(o, dayIso));
  const hasMin = mine.some((o) => o.minutes != null), wish = (mine.find((o) => o.want) || {}).want;
  const fixed = !!(((((a.note || {}).data || {}).cfg || {}).fixed || {})[["sun", "mon", "tue", "wed", "thu", "fri", "sat"][d.getDay()]]);
  const kids = [];
  if (e) {
    const total = ((e.moving_time || 0) + (sx ? sx.moving_time || 0 : 0)) / 60, start = Math.min(240, Math.max(20, Math.round(total / 5) * 5));
    let val = start;
    const lab = h("b", { class: "tval" }, fmtDur(val));
    const go = h("button", { class: "btn wide hide", onclick: () => setDayMinutes(dayIso, val) }, "Rebuild and send to watch");
    const step = (n) => { val = Math.min(240, Math.max(20, val + n)); lab.textContent = fmtDur(val); go.classList.toggle("hide", val === start); };
    kids.push(h("div", { class: "trow" }, h("span", { class: "muted small" }, hasMin ? "Time you set for this day" : "Time for this day"),
      h("span", { class: "stepper" }, h("button", { class: "chip", "aria-label": "15 minutes less", onclick: () => step(-15) }, "−15"), lab, h("button", { class: "chip", "aria-label": "15 minutes more", onclick: () => step(15) }, "+15"))), go);
    if (hasMin) kids.push(h("button", { class: "btn ghost wide", onclick: () => setDayMinutes(dayIso, null) }, "Back to the coach's time"));
  }
  if (!fixed) {
    const used = ov.filter((o) => o.want && weekOf(String(o.from)) === weekOf(dayIso)).length, left = MAX_WISHES - used;
    const hardish = e && /threshold|vo2|sweet|pace|progression|test|long|@/i.test(e.name || "");
    const pick = (label, want) => h("button", { class: "chip", onclick: () => setDayWish(dayIso, want) }, label);
    if (wish) kids.push(h("div", { class: "trow wishrow" }, h("span", {}, "You chose ", h("b", {}, wish === "easy" ? "an easy day" : "intervals"), "."), h("button", { class: "chip", onclick: () => setDayWish(dayIso, null) }, "Undo")));
    else if (left <= 0) kids.push(h("div", { class: "muted small wishrow" }, "You have used your 3 changes for this week."));
    else kids.push(h("div", { class: "trow wishrow" }, h("span", { class: "muted small" }, e ? "Not feeling this one?" : "Want to train anyway?"),
      h("span", { class: "stepper" }, !e ? [pick("Easy session", "easy"), pick("Intervals", "hard")] : hardish ? pick("Make it easy", "easy") : pick("Give me intervals", "hard"))),
      h("div", { class: "muted small" }, `${left} of ${MAX_WISHES} changes left this week. The coach moves the rest of the week around your choice.`));
  }
  return kids.length ? h("div", { class: "timerow" }, kids) : null;
}

// How is your head today? Stored with your wellness data (the subjective "fatigue" field in Intervals.icu, 1 low to 4 extreme).
function headCard() {
  const row = ((D.core && D.core.wellness) || []).find((r) => r.id === iso(today)) || {}, cur = row.fatigue || 0;
  const chip = (n, v) => h("button", { class: "chip" + (cur === v ? " on" : ""), onclick: () => saveHead(v) }, n);
  return card(h("div", { class: "card-head" }, "How is your head today?"),
    h("div", { class: "chips" }, chip("Fresh", 1), chip("OK", 2), chip("Tired", 3), chip("Drained", 4)),
    h("p", { class: "muted small keyline" }, "Work and life tire you too. Tired: the hard part gets shorter. Drained: today turns easy and the hard session moves to a later day."));
}
async function saveHead(v) {
  if (cfg.demo) { planState.warn = "This is demo data. Sign in to change your own plan."; return renderTab(true); }
  if (planState.busy) return;
  try {
    planState.error = ""; planState.busy = "Saving how you feel…"; renderTab(true);
    await send("PUT", `${A()}/wellness/${iso(today)}`, { id: iso(today), fatigue: v });
    const w = D.core.wellness || (D.core.wellness = []), row = w.find((r) => r.id === iso(today));
    if (row) row.fatigue = v; else w.push({ id: iso(today), fatigue: v });
    cache.set("core", D.core); planState.busy = ""; planState.ran = false;
    await ensurePlan(true, "Planning today around how you feel…");
  } catch (e) { planState.busy = ""; planState.error = e.message; renderTab(true); }
}

// Sick: three days off, then a gentle restart. Travel: only what you can do there.
const sickPlan = () => { const d = (n) => iso(addDays(today, n)); return [
  { from: d(0), to: d(2), rest: true, tag: "sick", note: "Sick: full rest. With fever or chest symptoms, stay off longer." },
  { from: d(3), to: d(4), intensity: "none", max_minutes: 30, strength: false, tag: "sick", note: "Back from illness: short and easy only." },
  { from: d(5), to: d(7), intensity: "none", max_minutes: 60, strength: false, tag: "sick", note: "Back from illness: easy only, building back up." }]; };
const setSick = (on) => changeOverrides((l) => [...l.filter((o) => o.tag !== "sick"), ...(on ? sickPlan() : [])],
  on ? "Clearing the next days so you can recover…" : "Welcome back. Rebuilding your plan…", on ? "Rest well: 3 days off, then a gentle restart." : "Sent.");
function lifeCard(a) {
  const live = planOverrides(a).filter((o) => String(o.to || o.from) >= iso(today)), sick = live.some((o) => o.tag === "sick"), trav = live.find((o) => o.tag === "travel");
  const dd = (x) => pDate(String(x)).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const sw = h("button", { class: "switch" + (sick ? " on" : ""), role: "switch", "aria-checked": String(sick), "aria-label": "I am sick", onclick: () => setSick(!sick) }, h("i", {}));
  return card(
    h("div", { class: "trow" }, h("div", { class: "grow" }, h("b", {}, "I'm sick"), h("div", { class: "muted small" }, sick ? "Training is paused and restarts gently. Switch off if you are well sooner." : "3 days off, then a gentle restart.")), sw),
    h("div", { class: "trow lifesep" }, h("div", { class: "grow" }, h("b", {}, "Travelling"), h("div", { class: "muted small" }, trav ? `${dd(trav.from)} – ${dd(trav.to)}. ${trav.note || ""}` : "Only running, only easy, less time: you choose.")),
      h("button", { class: "chip", onclick: () => (trav ? changeOverrides((l) => l.filter((o) => o.tag !== "travel"), "Back to your normal plan…") : openTravel()) }, trav ? "Remove" : "Set up")));
}
function openTravel() {
  const body = $("#sheet-body"), st = { from: iso(today), to: iso(addDays(today, 6)), run: true, easy: false, gym: true, max: 0 };
  const save = () => {
    $("#sheet").close();
    const what = [st.run && "only running", st.easy && "only easy", st.gym && "no gym", st.max && `max ${st.max} min a day`].filter(Boolean).join(", ") || "plan as usual";
    changeOverrides((l) => [...l.filter((o) => o.tag !== "travel"), { from: st.from, to: st.to, ...(st.run ? { bike: false } : {}), ...(st.gym ? { strength: false } : {}),
      ...(st.easy ? { intensity: "none" } : {}), ...(st.max ? { max_minutes: st.max } : {}), tag: "travel", note: `Travelling: ${what}.` }], "Rebuilding your plan for the trip…", "Trip saved.");
  };
  const draw = () => {
    const chip = (label, on, fn) => h("button", { class: "chip" + (on ? " on" : ""), onclick: () => { fn(); draw(); } }, label);
    const date = (k) => h("input", { type: "date", class: "datein", value: st[k], min: iso(today), "aria-label": k === "from" ? "First day" : "Last day",
      onchange: (ev) => { st[k] = ev.target.value || st[k]; if (st.to < st.from) st.to = st.from; draw(); } });
    body.replaceChildren(h("div", { class: "grab" }), h("button", { class: "icon-btn close", "aria-label": "Close", onclick: () => $("#sheet").close() }, "✕"), h("h2", { class: "sheet-h" }, "Travelling"),
      h("p", { class: "muted small" }, "Tell the coach what is possible while you are away. Everything else disappears from those days and comes back afterwards."),
      title("When?"), h("div", { class: "trow dates" }, date("from"), h("span", { class: "muted" }, "to"), date("to")),
      title("What can you do there?"), h("div", { class: "chips" }, chip("Only running", st.run, () => { st.run = !st.run; }), chip("Only easy, no intervals", st.easy, () => { st.easy = !st.easy; }), chip("No gym", st.gym, () => { st.gym = !st.gym; })),
      title("Time per day"), h("div", { class: "chips" }, [[0, "As usual"], [30, "30 min"], [45, "45 min"], [60, "1 h"]].map(([m, n]) => chip(n, st.max === m, () => { st.max = m; }))),
      h("button", { class: "btn wide sheet-go", onclick: save }, "Save and rebuild"));
  };
  draw(); if (!$("#sheet").open) $("#sheet").showModal();
}
function strengthCard(e) {
  const lines = (e.description || "").split("\n").map((x) => x.trim()).filter(Boolean);
  const moves = lines.filter((x) => x.includes(":")), notes = lines.filter((x) => !x.includes(":"));
  return card(h("div", { class: "card-head" }, h("span", { style: "width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:var(--indigo)" }, icon("bolt", "#fff")), "Strength", h("span", { class: "right" }, fmtDur((e.moving_time || 0) / 60))),
    h("div", { class: "workout-title" }, e.name),
    h("ul", { class: "moves" }, moves.map((m) => { const i = m.indexOf(":"); return h("li", {}, h("b", {}, m.slice(0, i)), h("span", {}, m.slice(i + 1).trim())); })),
    notes.length ? h("p", { class: "muted small", style: "margin:10px 0 0" }, notes.join(" ")) : null);
}
function actItem(x) {
  const sp = sportOf(x.type), d = pDate(x.start_date_local), km = (x.distance || 0) / 1000;
  return h("button", { class: "item", onclick: () => openActivity(x) },
    h("div", { class: "badge", style: `background:${SPORT_COLOR[sp]}` }, icon(sp, "#fff")),
    h("div", { class: "meta" }, h("b", {}, x.name || x.type), h("span", { class: "muted small" }, `${WD[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}. · ${fmtDur((x.moving_time || 0) / 60)}${km ? ` · ${num(km, 1)} km` : ""}`)),
    h("div", { class: "num" }, h("b", {}, Math.round(x.icu_training_load || 0)), h("div", { class: "muted small" }, "load")), h("span", { class: "chev" }, "›"));
}

// ---------- TODAY ----------
const WELL = [
  { k: "sleepScore", n: "Sleep score" }, { k: "steps", n: "Steps" }, { k: "vo2max", n: "VO2max (Garmin)" },
  { k: "weight", n: "Weight", u: "kg", d: 1 }, { k: "avgSleepingHR", n: "Sleeping HR", u: "bpm" }, { k: "spO2", n: "SpO2", u: "%" },
  { k: "respiration", n: "Respiration", u: "/min", d: 1 }, { k: "stress", n: "Stress" }, { k: "readiness", n: "Garmin readiness" },
  { k: "bodyFat", n: "Body fat", u: "%", d: 1 }, { k: "hrvSDNN", n: "HRV (SDNN)", u: "ms" }, { k: "floorsClimbed", n: "Floors" },
  { k: "kcalConsumed", n: "Calories eaten", u: "kcal" }, { k: "soreness", n: "Soreness" }, { k: "fatigue", n: "Fatigue" }, { k: "mood", n: "Mood" }, { k: "motivation", n: "Motivation" },
];
async function renderToday(root) {
  const core = await need("core"), a = analyse(core);
  const G = goalOf(a), raceDate = pDate(G.date), daysTo = Math.round((raceDate - today) / 86400000);
  const sc = a.score, L = a.latest;
  const color = sc == null ? "var(--muted)" : sc >= 65 ? "var(--green)" : sc >= 45 ? "var(--teal)" : sc >= 30 ? "var(--orange)" : "var(--red)";
  const status = sc == null ? "Waiting for data" : sc >= 65 ? "Ready to train" : sc >= 45 ? "Normal day" : sc >= 30 ? "Take it easier" : "Recovery day";
  const delta = (v, b, invert, unit, digits = 0) => {
    if (v == null || b == null) return h("div", { class: "d flat" }, "—");
    const d = v - b, good = invert ? d < 0 : d > 0, cls = Math.abs(d) < (digits ? 0.15 : 1) ? "flat" : good ? "up" : "down";
    const txt = d.toFixed(digits).replace(/^-(0(?:\.0+)?)$/, "$1");
    return h("div", { class: `d ${cls}` }, `${d > 0 && !/^0(\.0+)?$/.test(txt) ? "+" : ""}${txt}${unit} vs avg`);
  };
  const sl = L.sleepSecs ? L.sleepSecs / 3600 : null, out = [], hv = (a.note && a.note.data && a.note.data.hrv) || null, ovl = (a.note && a.note.data && a.note.data.overload) || null;
  out.push(card(
    h("div", { class: "hero" },
      h("div", { class: "ring-wrap" }, ring((sc ?? 0) / 100, color), h("div", { class: "ring-center" }, h("div", {}, h("b", {}, sc ?? "–"), h("span", {}, "Readiness")))),
      h("div", {}, h("p", { class: "status" }, status),
        h("p", { class: "muted small", style: "margin:0" }, sc == null ? "Wear your watch at night so HRV, resting HR and sleep can sync." : a.dayIsToday ? "From last night's HRV, resting HR and sleep vs your own 28-day baseline." : `Latest day with data: ${ago(Math.round((today - pDate(L.id)) / 86400000))}.`),
        h("div", { style: "margin-top:10px" }, h("span", { class: "pill" }, icon("flag", "var(--pink)"), G.noEvent ? "General endurance, no race" : daysTo >= 0 ? `${daysTo} days to ${G.race}` : `${G.race} done`)))),
    h("div", { class: "stats" },
      h("div", { class: "stat" }, h("div", { class: "k" }, "HRV"), h("div", { class: "v" }, L.hrv != null ? Math.round(L.hrv) : "–", h("small", {}, " ms")), delta(L.hrv, a.base.hrv, false, " ms")),
      h("div", { class: "stat" }, h("div", { class: "k" }, "Resting HR"), h("div", { class: "v" }, L.restingHR ?? "–", h("small", {}, " bpm")), delta(L.restingHR, a.base.rhr, true, "")),
      h("div", { class: "stat" }, h("div", { class: "k" }, "Sleep"), h("div", { class: "v" }, sl ? fmtDur(sl * 60).replace(" min", "m") : "–"), delta(sl, a.base.sleep, false, " h", 1))),
    hv ? h("p", { class: "muted small hrvline" }, h("i", { class: "dotc " + hv.status }), `7-day HRV ${Math.round(hv.now)} ms, your normal range ${Math.round(hv.low)}–${Math.round(hv.high)}. `,
      hv.status === "low" ? "Below normal: the coach cuts hard work until it recovers." : hv.status === "high" ? "Above normal: you are absorbing the training." : "In range: train as planned.") : null,
    ovl ? h("p", { class: "muted small hrvline" }, h("i", { class: "dotc " + (ovl.high ? "low" : "high") }), ovl.high
      ? `Running load is high: ${Math.round(ovl.km)} km this week against your usual ${Math.round(ovl.normal_km)}. Weeks like this carried about ${ovl.lift}× the usual injury rate in ${ovl.n_athletes} studied runners.`
      : `Running load is normal for you: ${Math.round(ovl.km)} km this week, usual ${Math.round(ovl.normal_km)}.`) : null));

  const more = WELL.map((m) => ({ m, l: lastVal(a.w, m.k) })).filter((x) => x.l && x.l.age <= 14);
  if (more.length) out.push(h("div", { class: "tiles", style: "margin-bottom:12px" }, more.slice(0, 9).map(({ m, l }) => tile(m.n, num(l.v, m.d || 0), m.u, ago(l.age)))));

  const { wk, strength, extras, other } = splitWorkouts(core.events);
  const on = (list, d) => list.find((e) => e.start_date_local.slice(0, 10) === iso(d));
  const todayW = on(wk, today), todayS = on(strength, today), profile = loadProfile();
  const canPlan = !!(profile || a.note?.data?.cfg);
  if (!a.note && !profile && !cfg.demo) {
    root.replaceChildren(card(h("div", { class: "cta" }, h("img", { class: "logo", src: "icon-192.png", alt: "" }), h("h2", {}, "Let's build your plan"),
      h("p", { class: "muted" }, "You're signed in. Tell the coach your goal and how much time you have. It reads your training history, estimates your fitness and writes a plan to your watch."),
      h("button", { class: "btn", onclick: () => openWizard() }, "Create my plan"))));
    return core.at;
  }
  const why = a.note && a.note.date === iso(today) ? a.note.why : null;
  out.push(title("Today's session"), workoutCard(todayW, a, why));
  if (todayS) out.push(strengthCard(todayS));
  if (canPlan || cfg.demo) out.push(dayControls(today, todayW, todayS, a));
  extras.filter((e) => e.start_date_local.slice(0, 10) === iso(today)).forEach((e) => out.push(/weight/i.test(e.type || "") ? strengthCard(e) : workoutCard(e, a, null)));
  if (canPlan || cfg.demo) out.push(h("div", { class: "center", style: "margin-bottom:12px" }, h("button", { class: "btn ghost", onclick: () => openExtra() }, "＋ I have extra time today")));
  if (canPlan || cfg.demo) out.push(headCard(), lifeCard(a));
  const fbBox = h("div", {}); out.push(fbBox);
  const rv = a.note?.data?.review;
  if (rv && [1, 2].includes(today.getDay())) out.push(title("Last week"), reviewCard(rv));
  if (planState.busy) out.push(h("div", { class: "banner busy-line" }, planState.busy));
  else if (planState.error) out.push(h("div", { class: "banner" }, h("b", {}, "Couldn't update the plan. "), planState.error, " ", h("button", { class: "btn ghost", style: "margin-top:8px", onclick: () => ensurePlan(true) }, "Try again")));
  else if (planState.warn) out.push(h("div", { class: "banner" }, planState.warn));
  if (!planState.busy && !planState.error && !why && !canPlan) out.push(h("div", { class: "banner" }, "The coach hasn't written today's plan yet. The automatic run can be late; open Settings → Plan settings to let the app plan for you instead."));
  if (!why && canPlan && !cfg.demo && !planState.busy && !planState.error) ensurePlan(false);
  // today's plan was made before last night's sleep data reached the coach: redo it once now that it is here
  const night = ((D.core && D.core.wellness) || []).find((r) => r.id === iso(today)) || {};
  if (why && canPlan && !cfg.demo && !planState.busy && !planState.error && !planState.night && a.note.data && a.note.data.night_data === false && (night.sleepSecs || night.hrv)) {
    planState.night = true; planState.ran = false; ensurePlan(true, "Last night's sleep data has arrived: updating today…");
  }

  out.push(title("Next 7 days", "tap a day"));
  const wh = a.note && a.note.data && a.note.data.week_hours;
  if (wh && wh.planned) out.push(h("p", { class: "muted small weekhours" }, wh.max ? `This week's plan: ${wh.planned} h. Your limit is ${wh.max} h; every fourth week is an easier one.` : `This week's plan: ${wh.planned} h. No weekly limit set (Plan settings).`));
  const week = h("div", { class: "week" }), detail = h("div", { style: "margin-top:12px" });
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i), e = on(wk, d), sx = on(strength, d), type = e ? sportOf(e.type) : "rest";
    const btn = h("button", { class: "day" + (i === 0 ? " sel" : ""), onclick: () => { week.querySelectorAll(".day").forEach((x) => x.classList.remove("sel")); btn.classList.add("sel"); detail.replaceChildren(...(i === 0 ? [] : [workoutCard(e, a, null, d), sx ? strengthCard(sx) : null, (canPlan || cfg.demo) ? dayControls(d, e, sx, a) : null].filter(Boolean))); } },
      h("div", { class: "dn" }, i === 0 ? "Today" : WD[d.getDay()]), h("div", { class: "dd" }, d.getDate()),
      h("div", { class: "dot", style: `background:${e ? kindColor(e.name) : "var(--fill)"}` }, icon(type, e ? "#fff" : "var(--muted)")),
      h("div", { class: "dm" + (keyOf(e) ? " key" : "") }, e ? (keyOf(e) ? "★ " : "") + fmtDur((e.moving_time || 0) / 60).replace(" min", "′") : "Rest"), h("div", { class: "plus" }, sx ? "+ gym" : ""));
    week.append(btn);
  }
  out.push(week, detail, h("p", { class: "muted small center" }, "Replanned every morning from your recovery and what you actually did"));
  const upcoming = other.filter((e) => pDate(e.start_date_local) >= today);
  if (upcoming.length) out.push(h("div", { class: "banner" }, h("b", {}, "Other workouts in your calendar"), h("div", {}, `${upcoming.length} planned workout${upcoming.length > 1 ? "s" : ""} not made by the coach (${upcoming.slice(0, 3).map((e) => `${WD[pDate(e.start_date_local).getDay()]}: ${e.name}`).join(", ")}). They also go to your watch. Delete them in Intervals.icu if you want only the coach's plan.`)));
  const weekBox = h("div", {}), latest = h("div", {});
  out.push(weekBox, latest);
  root.replaceChildren(...out);
  need("acts").then((acts) => {
    const m0 = mondayOf(today), sun = addDays(m0, 6);
    const done = acts.list.filter((x) => pDate(x.start_date_local) >= m0);
    const hrs = (sp) => done.filter((x) => !sp || sportOf(x.type) === sp).reduce((t, x) => t + (x.moving_time || 0) / 3600, 0);
    const kmRun = done.filter((x) => sportOf(x.type) === "run").reduce((t, x) => t + (x.distance || 0) / 1000, 0);
    const inWeek = wk.filter((e) => pDate(e.start_date_local) >= m0 && pDate(e.start_date_local) <= sun);
    const plannedH = inWeek.reduce((t, e) => t + (e.moving_time || 0) / 3600, 0), left = inWeek.filter((e) => pDate(e.start_date_local) > today).length;
    const target = Math.max(plannedH, hrs(), 0.1);
    weekBox.replaceChildren(title("This week", `${WD[1]}–${WD[0]}`), card(
      h("div", { class: "grid2", style: "grid-template-columns:repeat(3,1fr);gap:8px" }, statBox("Done", `${num(hrs(), 1)} h`), statBox("Run", `${num(kmRun)} km`), statBox("Sessions left", left)),
      h("div", { class: "zonebar", style: "margin-top:12px" }, h("div", { style: `width:${(hrs("run") / target) * 100}%;background:${SPORT_COLOR.run}` }), h("div", { style: `width:${(hrs("ride") / target) * 100}%;background:${SPORT_COLOR.ride}` }), h("div", { style: `width:${(hrs("other") / target) * 100}%;background:${SPORT_COLOR.other}` })),
      h("div", { class: "muted small" }, plannedH ? `${num(hrs(), 1)} of about ${num(plannedH, 1)} h the coach planned this week` : "No coach plan for this week yet")));
    const recent = [...acts.list].sort((x, y) => y.start_date_local.localeCompare(x.start_date_local)).slice(0, 3);
    if (recent.length) latest.replaceChildren(title("Latest sessions", "tap for details"), h("section", { class: "card list" }, recent.map(actItem)));
    // ask how the latest session felt (used by the coach next to heart rate)
    const ask = recent.find((x) => (today - pDate(x.start_date_local)) / 86400000 <= 2 && !fbOf(x).rpe && !fbOf(x).feel);
    if (ask) fbBox.replaceChildren(card(h("div", { class: "card-head" }, icon("heart", "var(--pink)"), "How did it feel?", h("span", { class: "right" }, ask.name || ask.type)), feedbackRow(ask, () => renderTab(true))));
    // a new session since the last plan: replan so the week and all estimates reflect it
    const newest = recent[0], markKey = "coach.mark." + cfg.athlete;
    if (newest && canPlan && !cfg.demo) {
      let mark = null; try { mark = localStorage.getItem(markKey); } catch {}
      if (!mark) { try { localStorage.setItem(markKey, String(newest.id)); } catch {} }
      else if (mark !== String(newest.id) && (today - pDate(newest.start_date_local)) / 86400000 <= 1 && !planState.busy && !planState.actRan) { planState.actRan = true; planState.ran = false; ensurePlan(true, "New session found: updating your plan and estimates…"); }
    }
  }).catch(() => {});
  return core.at;
}

// ---------- TRENDS ----------
const TREND = [
  { k: "hrv", n: "HRV", u: "ms", c: "var(--teal)", ic: "wave" }, { k: "restingHR", n: "Resting HR", u: "bpm", c: "var(--red)", ic: "heart" },
  { k: "sleepSecs", n: "Sleep", u: "h", c: "var(--indigo)", ic: "bed", conv: (v) => v / 3600, d: 1 }, { k: "sleepScore", n: "Sleep score", c: "var(--purple)", ic: "bed" },
  { k: "steps", n: "Steps", c: "var(--green)", ic: "run" }, { k: "vo2max", n: "VO2max (Garmin)", c: "var(--orange)", ic: "bolt" },
  { k: "weight", n: "Weight", u: "kg", c: "var(--blue)", ic: "other", d: 1 }, { k: "avgSleepingHR", n: "Sleeping HR", u: "bpm", c: "var(--pink)", ic: "heart" },
  { k: "spO2", n: "SpO2", u: "%", c: "var(--teal)", ic: "wave" }, { k: "respiration", n: "Respiration", u: "/min", c: "var(--blue)", ic: "wave", d: 1 },
  { k: "stress", n: "Stress", c: "var(--orange)", ic: "wave" }, { k: "readiness", n: "Garmin readiness", c: "var(--green)", ic: "bolt" }, { k: "bodyFat", n: "Body fat", u: "%", c: "var(--purple)", ic: "other", d: 1 },
];
function weekly(list, nWeeks = 12) {
  const m0 = mondayOf(today), weeks = [];
  for (let i = nWeeks - 1; i >= 0; i--) weeks.push({ start: addDays(m0, -7 * i), h: { run: 0, ride: 0, other: 0 }, km: { run: 0, ride: 0, other: 0 }, load: 0 });
  for (const x of list) {
    const idx = nWeeks - 1 - Math.round((m0 - mondayOf(pDate(x.start_date_local))) / (7 * 86400000));
    if (idx < 0 || idx >= nWeeks) continue;
    const sp = sportOf(x.type); weeks[idx].h[sp] += (x.moving_time || 0) / 3600; weeks[idx].km[sp] += (x.distance || 0) / 1000; weeks[idx].load += x.icu_training_load || 0;
  }
  return weeks;
}
function progressCards(list) {
  const m0 = mondayOf(today), n = 12, longest = Array(n).fill(0), count = Array(n).fill(0);
  for (const x of list) {
    const idx = n - 1 - Math.round((m0 - mondayOf(pDate(x.start_date_local))) / (7 * 86400000));
    if (idx < 0 || idx >= n) continue;
    count[idx]++;
    if (sportOf(x.type) === "run") longest[idx] = Math.max(longest[idx], (x.moving_time || 0) / 60);
  }
  let streak = 0; for (let i = n - 2; i >= 0 && count[i] >= 3; i--) streak++;
  if (count[n - 1] >= 3) streak++;
  const lab = longest.map(() => ""), best = Math.max(...longest);
  return h("div", { class: "grid2", style: "margin-bottom:12px" },
    card(head("run", "var(--purple)", "Long run"), h("div", { class: "big" }, num(longest[n - 1] || longest[n - 2]), h("small", {}, " min")), h("div", { class: "muted small" }, `longest in 12 weeks: ${num(best)} min`), stackPlot(lab, [{ values: longest, color: "var(--purple)" }], { unit: "min", mini: true })),
    card(head("flag", "var(--green)", "Consistency"), h("div", { class: "big" }, streak, h("small", {}, streak === 1 ? " week" : " weeks")), h("div", { class: "muted small" }, "in a row with 3+ sessions"), stackPlot(lab, [{ values: count, color: "var(--green)" }], { unit: "", mini: true })));
}
function intensityCard(list) {
  const since = addDays(today, -28), z = [0, 0, 0];
  for (const x of list) {
    if (pDate(x.start_date_local) < since) continue;
    (x.icu_hr_zone_times || []).forEach((v, i) => { const sec = typeof v === "number" ? v : v?.secs || 0; z[i <= 1 ? 0 : i === 2 ? 1 : 2] += sec; });
  }
  const tot = z[0] + z[1] + z[2];
  if (!tot) return null;
  const pct = z.map((v) => Math.round((v / tot) * 100)), cols = ["var(--green)", "var(--yellow)", "var(--red)"];
  const verdict = pct[2] < 8 ? "Very little hard work. The plan adds VO2max and threshold sessions every week." : pct[1] > 30 ? "A lot of medium effort. Keep easy days truly easy so the hard days can be hard." : pct[2] > 25 ? "A lot of hard work. Watch your recovery." : "A healthy mix: mostly easy, some hard.";
  return card(head("heart", "var(--red)", "Intensity mix", "last 4 weeks, by heart rate"),
    h("div", { class: "zonebar" }, pct.map((p, i) => h("div", { style: `width:${p}%;background:${cols[i]}` }))),
    legend([cols[0], `Easy ${pct[0]}%`], [cols[1], `Medium ${pct[1]}%`], [cols[2], `Hard ${pct[2]}%`]),
    h("p", { class: "muted small", style: "margin:8px 0 0" }, verdict));
}
async function renderTrends(root) {
  const core = await need("core"), a = analyse(core), out = [];
  const ctl = a.col("ctl"), atl = a.col("atl"), c = ctl.filter((x) => x != null).pop(), f = atl.filter((x) => x != null).pop();
  if (a.note?.data?.review) out.push(title("Last week", "review"), reviewCard(a.note.data.review));
  out.push(title("Fitness & fatigue", "90 days"), card(
    h("div", { class: "grid2", style: "grid-template-columns:repeat(3,1fr);gap:8px" },
      statBox("Fitness", c != null ? Math.round(c) : "–", "var(--blue)"), statBox("Fatigue", f != null ? Math.round(f) : "–", "var(--purple)"),
      statBox("Form", c != null && f != null ? (c - f > 0 ? "+" : "") + Math.round(c - f) : "–", c - f >= -10 ? "var(--green)" : c - f >= -30 ? "var(--orange)" : "var(--red)")),
    lineChart([{ values: ctl, color: "var(--blue)", area: true }, { values: atl, color: "var(--purple)" }], { h: 100 }),
    legend(["var(--blue)", "Fitness (42-day load)"], ["var(--purple)", "Fatigue (7-day load)"])));
  const volume = h("div", {}, h("div", { class: "skeleton" }));
  out.push(title("Training volume", "12 weeks"), volume, title("Recovery & wellness", "28 days"));
  const tiles = [];
  for (const m of TREND) {
    const conv = m.conv || ((x) => x), vals = a.col(m.k, conv).slice(-28), have = vals.filter((v) => v != null);
    if (have.length < 3) continue;
    const l = lastVal(a.w, m.k), avg = have.reduce((x, y) => x + y, 0) / have.length;
    tiles.push(h("div", { class: "tile" }, h("div", { class: "card-head", style: "margin-bottom:4px" }, icon(m.ic, m.c), m.n),
      h("div", { class: "v" }, num(conv(l.v), m.d || 0), m.u ? h("small", {}, " " + m.u) : null), h("div", { class: "d" }, `${ago(l.age)} · avg ${num(avg, m.d || 0)}`),
      lineChart([{ values: vals, color: m.c, area: true }], { h: 46, w: 160 })));
  }
  out.push(tiles.length ? h("div", { class: "tiles two" }, tiles) : card(h("p", { class: "muted" }, "No wellness data in the last 28 days.")));
  out.push(h("p", { class: "muted small center" }, "Missing a metric? In Intervals.icu, open Settings → Garmin and tick more wellness fields (weight, SpO2, respiration, stress…). They appear here automatically."));
  root.replaceChildren(...out);
  need("acts").then((acts) => {
    const wks = weekly(acts.list), labels = wks.map((w, i) => (i % 3 === 2 ? `${w.start.getDate()}.${w.start.getMonth() + 1}.` : ""));
    const cur = wks[wks.length - 1], prev4 = wks.slice(-5, -1), none = labels.map(() => "");
    const avg = (fn) => prev4.reduce((t, w) => t + fn(w), 0) / prev4.length, tot = (w) => w.h.run + w.h.ride + w.h.other;
    volume.replaceChildren(
      card(head("other", "var(--orange)", "Hours per week", `this week ${num(tot(cur), 1)} h`),
        stackPlot(labels, [{ values: wks.map((w) => w.h.run), color: SPORT_COLOR.run }, { values: wks.map((w) => w.h.ride), color: SPORT_COLOR.ride }, { values: wks.map((w) => w.h.other), color: SPORT_COLOR.other }], { unit: "h" }),
        legend([SPORT_COLOR.run, "Run"], [SPORT_COLOR.ride, "Ride"], [SPORT_COLOR.other, "Other"]), h("p", { class: "muted small", style: "margin:8px 0 0" }, `Average of the 4 weeks before: ${num(avg(tot), 1)} h`)),
      h("div", { class: "grid2", style: "margin-bottom:12px" },
        card(head("run", SPORT_COLOR.run, "Run km"), h("div", { class: "big" }, num(cur.km.run), h("small", {}, " km")), h("div", { class: "muted small" }, `avg ${num(avg((w) => w.km.run))} km`), stackPlot(none, [{ values: wks.map((w) => w.km.run), color: SPORT_COLOR.run }], { unit: "km", mini: true })),
        card(head("ride", SPORT_COLOR.ride, "Ride km"), h("div", { class: "big" }, num(cur.km.ride), h("small", {}, " km")), h("div", { class: "muted small" }, `avg ${num(avg((w) => w.km.ride))} km`), stackPlot(none, [{ values: wks.map((w) => w.km.ride), color: SPORT_COLOR.ride }], { unit: "km", mini: true }))),
      card(head("bolt", "var(--pink)", "Training load per week", `this week ${num(cur.load)}`), stackPlot(labels, [{ values: wks.map((w) => w.load), color: "var(--pink)" }], {})),
      intensityCard(acts.list), progressCards(acts.list));
  }).catch((e) => volume.replaceChildren(card(h("p", { class: "error" }, e.message))));
  return core.at;
}

// ---------- PERFORMANCE ----------
async function renderPerf(root) {
  const core = await need("core"), a = analyse(core), e = a.est, out = [];
  const G = goalOf(a), goalW = G.wkg || 5, has = !!(e && e.vdot_now), km = RACE_KM[G.distance] || 42.195, rk = G.distance in (e.pred || {}) ? G.distance : "marathon";
  const progBox = h("div", {});
  out.push(progBox);
  need("progress").then((pg) => {
    const pts = pg.pts; if (pts.length < 2) { if (has) progBox.replaceChildren(title("Your progress"), card(h("p", { class: "muted", style: "margin:0" }, "Progress charts start once the coach has a few days of history. Every day adds a point."))); return; }
    const first = pts[0], last = pts[pts.length - 1], since = pDate(first.date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    const box = (name, key, fmt, unit, better, color) => {
      const vals = pts.map((x) => x[key]).filter((v) => v != null); if (vals.length < 2) return null;
      const d = vals[vals.length - 1] - vals[0], good = better === "up" ? d > 0 : d < 0, flat = Math.abs(d) < (key === "vdot" ? 0.05 : 0.5);
      return h("div", { class: "tile" }, h("div", { class: "k" }, name), h("div", { class: "v" }, fmt(vals[vals.length - 1]), unit ? h("small", {}, " " + unit) : null),
        h("div", { class: "d " + (flat ? "" : good ? "delta-up" : "delta-down") }, flat ? "no change yet" : `${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}${unit ? " " + unit : ""} since ${since}`),
        lineChart([{ values: pts.map((x) => x[key] ?? null), color, area: true }], { h: 46, w: 160 }));
    };
    progBox.replaceChildren(title("Your progress", `since ${since}`), h("div", { class: "tiles two", style: "margin-bottom:12px" },
      box("VO2max · running", "vdot", (v) => num(v, 1), "", "up", "var(--green)"), box("FTP", "ftp", (v) => num(v), "W", "up", "var(--orange)"),
      box("Threshold pace", "thr", (v) => fmtPace(v), "/km", "down", "var(--teal)"), box(`Predicted ${G.distance === "half" ? "half" : G.distance}`, "race", (v) => fmtClock(v), "", "down", "var(--pink)")));
  }).catch(() => {});
  if (!has) out.push(h("div", { class: "banner" }, "Your estimates appear here after the coach has planned once."));
  else {
    const p = e.pred, tgt = parseTime(G.target);
    out.push(title("Your numbers", "from your best efforts"), h("div", { class: "tiles two", style: "margin-bottom:12px" },
      tile("VO2max · running", num(e.vdot_now, 1), "", `best this year ${num(e.vdot_peak, 1)}${e.vo2_garmin ? ` · Garmin ${num(e.vo2_garmin)}` : ""}`),
      tile("VO2max · cycling", num(e.vo2_bike, 1), "", e.p5 ? `from 5-min power ${num(e.p5)} W` : ""),
      tile("FTP · coach's model", num(e.ftp), "W", `${num(e.wkg, 2)} W/kg · goal ${goalW}`, h("div", { class: "progress" }, h("div", { style: `width:${Math.min(100, (e.wkg / goalW) * 100).toFixed(0)}%;background:var(--orange)` }))),
      tile("Threshold pace", fmtPace(e.thr_pace), "/km", e.thr_pace_set ? `set in Intervals.icu ${fmtPace(e.thr_pace_set)}` : ""),
      tile("Threshold HR · run", num(e.lthr_run), "bpm", `ride ${num(e.lthr_ride)} · max ${num(e.max_hr)}`),
      tile("Weight", num(e.weight, 1), "kg", `${goalW} W/kg = ${num(goalW * e.weight)} W`)));
    const row = (name, k, hl) => h("tr", { class: hl ? "hl" : "" }, h("td", {}, name), h("td", {}, fmtClock(p[k].now), h("small", {}, fmtPace(p[k].now / p[k].km) + " /km")), h("td", {}, fmtClock(p[k].peak), h("small", {}, fmtPace(p[k].peak / p[k].km) + " /km")));
    out.push(title("Race predictions"), card(h("table", { class: "table" }, h("tr", {}, h("th", {}, ""), h("th", {}, "Now"), h("th", {}, "At this year's best")), row("5 km", "5k", rk === "5k"), row("10 km", "10k", rk === "10k"), row("Half", "half", rk === "half"), row("Marathon", "marathon", rk === "marathon")),
      h("div", { class: "progress" }, h("div", { style: `width:${Math.max(4, Math.min(100, 100 - ((p[rk].now - tgt) / (0.12 * tgt)) * 100)).toFixed(0)}%;background:var(--pink)` })),
      h("p", { class: "muted small", style: "margin:4px 0 0" }, `${G.race} goal ${G.target} (${fmtPace(tgt / km)} /km): ${p[rk].now > tgt ? fmtClock(p[rk].now - tgt) + " still to find" : "on target"}. These are equivalent times; the marathon one assumes full endurance.`)));
  }
  const fc = a.note?.data?.forecast;
  if (has && fc) {
    const r = fc.run, col = r.status === "on track" ? "var(--green)" : r.status === "tight" ? "var(--orange)" : "var(--red)";
    const dstr = (x) => pDate(x).toLocaleDateString(undefined, { month: "short", year: "numeric" });
    const kids = [h("div", { class: "card-head" }, icon("flag", "var(--pink)"), G.race, h("span", { class: "right", style: `color:${col};font-weight:700` }, r.status)),
      h("p", { style: "margin:0 0 6px" }, `Goal ${G.target} needs a running VO2max of about ${num(r.need_vdot, 1)}. You are at ${num(e.vdot_now, 1)}.`),
      h("div", { class: "progress" }, h("div", { style: `width:${Math.max(4, Math.min(100, r.weeks_to_race > 0 ? (r.weeks / r.weeks_to_race) * 100 : 100)).toFixed(0)}%;background:${col}` })),
      h("p", { class: "muted small", style: "margin:4px 0 0" }, `The bar shows time needed against time left: about ${num(r.weeks)} weeks of consistent training needed, ${num(r.weeks_to_race)} weeks until the race. ${r.margin >= 0 ? `That leaves ${num(r.margin)} weeks of margin.` : `That is ${num(-r.margin)} weeks short, so the goal is at risk.`}`)];
    out.push(title("Goal forecast", "rough model"), card(kids));
    if (fc.bike) out.push(card(head("bolt", "var(--orange)", `${goalW} W/kg on the bike`, `${num(fc.bike.gap_w)} W to go`),
      h("p", { style: "margin:0 0 4px" }, `Target ${num(fc.bike.target_w)} W. Earliest around ${dstr(fc.bike.early)}, more likely by ${dstr(fc.bike.late)}.`),
      h("p", { class: "muted small", style: "margin:0" }, `The bike is on maintenance until the race; the real FTP block starts after it. At ${num(fc.bike.kg_for_goal_now, 1)} kg today's power would already be ${goalW} W/kg.`)));
    const rp = a.note.data.race_plan;
    if (rp) {
      const fuel = rp.fuel, row = (n, v) => h("tr", {}, h("td", {}, n), h("td", {}, v));
      out.push(title("Race-day plan", fmtClock(rp.target)), card(
        rp.advice.map((x, i) => h("div", { class: "step", style: "align-items:flex-start" }, h("span", { class: "rep", style: "margin-top:2px" }, i + 1), h("div", { class: "small" }, x))),
        h("table", { class: "table", style: "margin-top:8px" }, h("tr", {}, h("th", {}, "Split"), h("th", {}, "Time")), rp.splits.map((sp) => row(`${sp.km} km`, fmtClock(sp.t)))),
        fuel ? h("div", {}, h("div", { class: "card-head", style: "margin:14px 0 4px" }, icon("bolt", "var(--orange)"), "Fuelling"), h("table", { class: "table" },
          row("During the race", `${fuel.carbs_h[0]}–${fuel.carbs_h[1]} g carbs per hour`), row("That is about", `${fuel.gels_25g[0]}–${fuel.gels_25g[1]} gels (25 g each)`),
          row("Timing", `first after ${fuel.first_min} min, then every ${fuel.every_min[0]}–${fuel.every_min[1]} min`), row("Drink", `${fuel.fluid_ml_h[0]}–${fuel.fluid_ml_h[1]} ml per hour`),
          row("Last 36–48 hours", `${fuel.load_g_day[0]}–${fuel.load_g_day[1]} g carbs per day`), row("Breakfast (1–4 h before)", `${fuel.breakfast_g[0]}–${fuel.breakfast_g[1]} g carbs`),
          row("Caffeine, if you tolerate it", `${fuel.caffeine_mg[0]}–${fuel.caffeine_mg[1]} mg`)),
          h("p", { class: "muted small", style: "margin:8px 0 0" }, "Practise this in your long runs: nothing new on race day. Guideline ranges, not medical advice.")) : null));
    }
    const ol = a.note.data.outline || [];
    if (ol.length > 1) {
      const PH = { base: ["Base", "var(--blue)"], build: ["Build", "var(--orange)"], peak: ["Peak", "var(--pink)"], taper: ["Taper", "var(--green)"] };
      const labels = ol.map((w, i) => (i % 4 === 0 ? `${pDate(w.week).getDate()}.${pDate(w.week).getMonth() + 1}.` : ""));
      const series = Object.entries(PH).map(([k, [, c]]) => ({ values: ol.map((w) => (w.phase === k ? w.hours : 0)), color: c }));
      const nowW = ol[0], peakLong = Math.max(...ol.map((w) => w.long)), tests = ol.filter((w) => w.test).length, easier = ol.filter((w) => w.easier).length;
      out.push(title(`Road to ${G.race}`, `${ol.length} weeks`), card(stackPlot(labels, series, { unit: "h" }), legend(...Object.values(PH).filter(([n]) => ol.some((w) => PH[w.phase] && PH[w.phase][0] === n)).map(([n, c]) => [c, n])),
        h("table", { class: "table", style: "margin-top:8px" },
          h("tr", {}, h("td", {}, "This week"), h("td", {}, `${num(nowW.hours, 1)} h · long run ${num(nowW.long)} min · ${nowW.hard} hard`)),
          h("tr", {}, h("td", {}, "Long run builds to"), h("td", {}, `${num(peakLong)} min`)),
          Math.max(...ol.map((w) => w.long_ride || 0)) ? h("tr", {}, h("td", {}, "Long ride builds to"), h("td", {}, `${num(Math.max(...ol.map((w) => w.long_ride || 0)))} min`)) : null,
          h("tr", {}, h("td", {}, "Easier weeks"), h("td", {}, `${easier}${tests ? ` · ${tests} fitness tests` : ""}`)),
          h("tr", {}, h("td", {}, "Strength"), h("td", {}, `${ol.reduce((t, w) => t + w.strength, 0)} sessions planned`))),
        h("p", { class: "muted small", style: "margin:8px 0 0" }, "The outline is rebuilt every day from what you actually did, so the weeks ahead shift when your training does.")));
    }
    const lv = Object.entries(a.note.data.levels || {});
    if (lv.length) {
      const LN = { threshold: "Threshold runs", vo2: "VO2max runs", race: "Race-pace runs", sweetspot: "Sweet spot rides", bike_vo2: "VO2max rides" };
      out.push(title("Progression levels", "from sessions you completed"), card(lv.map(([k, v]) => h("div", { class: "step" }, h("span", { class: "dur", style: "min-width:150px" }, LN[k] || k),
        h("div", { class: "progress", style: "flex:1;margin:0" }, h("div", { style: `width:${((v + 2) / 5) * 100}%;background:${v < 0 ? "var(--red)" : "var(--green)"}` })), h("span", { class: "tgt", style: "min-width:54px;text-align:right" }, `Level ${v + 1}`))),
        h("p", { class: "muted small", style: "margin:8px 0 0" }, "Complete a hard session and the next one of that kind gets a little bigger. Miss two in a row and it eases off.")));
    }
    if ((fc.focus || []).length) out.push(title("What to work on"), card(fc.focus.map((x, i) => h("div", { class: "step", style: "align-items:flex-start" }, h("span", { class: "rep", style: "margin-top:2px" }, i + 1), h("div", {}, h("b", {}, x.t), h("div", { class: "muted small" }, x.w))))));
  }
  if (has && e.ftp_model) {
    const m = e.ftp_model;
    out.push(title("How your FTP is estimated"), card(
      h("p", { style: "margin:0 0 6px" }, `${num(e.ftp)} W (likely ${num(m.lo)}–${num(m.hi)} W)`),
      h("p", { class: "muted small", style: "margin:0" }, `The coach fits its own critical-power curve on top of your best efforts of the last 90 days. The effort that sets it: ${num(m.watts)} W for ${Math.round(m.secs / 60)} min${m.date ? " on " + pDate(m.date).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""}. That gives a critical power of ${num(m.cp)} W with ${num(m.w_prime / 1000, 1)} kJ in reserve; FTP is 96% of it${m.decay < 0.995 ? `, reduced ${Math.round((1 - m.decay) * 100)}% because your training load has dropped since` : ""}.`),
      h("p", { class: "muted small", style: "margin:8px 0 0" }, `For comparison: Intervals.icu estimates ${num(e.eftp)} W and your setting there is ${num(e.ftp_set)} W. Level of your best efforts this year: ${num(e.ftp_peak)} W. A 20-minute test makes this much more certain.`)));
  }
  const curveBox = h("div", {}, h("div", { class: "skeleton" }));
  out.push(title("Power curve", "cycling"), curveBox);
  if (has) {
    const z = e.paces, P = fmtPace, f = e.ftp, l = e.lthr_run;
    const trow = (n, v) => h("tr", {}, h("td", {}, n), h("td", {}, v));
    out.push(title("Training zones"),
      card(head("run", SPORT_COLOR.run, "Run pace"), h("table", { class: "table" },
        trow("Easy", `${P(z.easy[1])}–${P(z.easy[0])} /km`), trow("Marathon (now)", `${P(z.marathon)} /km`), trow("Threshold", `${P(z.threshold)} /km`), trow("VO2max intervals", `${P(z.interval)} /km`), trow("Fast reps", `${P(z.rep)} /km`),
        a.note.data.hr_caps ? trow("Easy runs: heart-rate cap", `under ${a.note.data.hr_caps.easy} bpm`) : null, a.note.data.hr_caps ? trow("Recovery / social runs", `under ${a.note.data.hr_caps.recovery} bpm`) : null)),
      card(head("ride", SPORT_COLOR.ride, "Bike power"), h("table", { class: "table" },
        trow("Z1 Recovery", `< ${num(f * 0.55)} W`), trow("Z2 Endurance", `${num(f * 0.56)}–${num(f * 0.75)} W`), trow("Z3 Tempo", `${num(f * 0.76)}–${num(f * 0.9)} W`), trow("Sweet spot", `${num(f * 0.88)}–${num(f * 0.94)} W`), trow("Z4 Threshold", `${num(f * 0.91)}–${num(f * 1.05)} W`), trow("Z5 VO2max", `${num(f * 1.06)}–${num(f * 1.2)} W`))),
      l ? card(head("heart", "var(--red)", "Heart rate · run"), h("table", { class: "table" },
        trow("Z1 Recovery", `< ${num(l * 0.85)} bpm`), trow("Z2 Aerobic", `${num(l * 0.85)}–${num(l * 0.89)} bpm`), trow("Z3 Tempo", `${num(l * 0.9)}–${num(l * 0.94)} bpm`), trow("Z4 Threshold", `${num(l * 0.95)}–${num(l * 0.99)} bpm`), trow("Z5 Above", `> ${num(l)} bpm`))) : null);
    const d = a.note.data;
    out.push(title("Why the plan looks like this"), card(h("p", { class: "muted small", style: "margin:0 0 4px" }, "Each rule follows published research: heavy strength work improves running economy, a 2-week taper with about half the volume works best, mostly-easy training with some hard sessions beats lots of medium effort, and 30/15 intervals raise cycling VO2max."),
      h("div", { class: "links" }, [["Strength training and running economy (2022 meta-analysis)", "https://pmc.ncbi.nlm.nih.gov/articles/PMC9653533/"], ["Strength training for cyclists (2025 review)", "https://link.springer.com/article/10.1007/s00421-025-05883-2"], ["Keep strength and endurance sessions apart (2021)", "https://link.springer.com/article/10.1007/s40279-021-01426-9"], ["Polarized training and VO2peak (2024 meta-analysis)", "https://pmc.ncbi.nlm.nih.gov/articles/PMC11329428/"], ["The 2-week taper (2007 meta-analysis)", "https://pubmed.ncbi.nlm.nih.gov/17762369/"]].map(([t, u]) => h("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, t + " ›")))));
    out.push(title("How the coach decides"), card(h("p", { style: "margin:0 0 6px" }, h("b", {}, `In charge today: ${d.model || "rules"}`)),
      h("p", { class: "muted small", style: "margin:0" }, a.note.why[0] || ""),
      d.ramp && d.ramp.run_budget ? h("p", { class: "muted small", style: "margin:8px 0 0" }, `Run build-up: your last 4 weeks were ${(d.ramp.weeks || []).slice().reverse().join(" · ")} run minutes. This week: up to ${num(d.ramp.run_budget)} run minutes and a long run of up to ${num(d.ramp.long_min)} min. Extra easy runs become rides.`) : null));
  }
  root.replaceChildren(...out.filter(Boolean));
  need("curves").then((cv) => {
    const p1 = cv.power.find((x) => x.id === "1y"), p42 = cv.power.find((x) => x.id === "42d"), kg = a.weight;
    const series = [p1 && { xs: p1.secs, ys: p1.values, color: "var(--muted)", width: 1.8 }, p42 && { xs: p42.secs, ys: p42.values, color: "var(--orange)", width: 2.6 }].filter(Boolean);
    const cell = (c, t) => { const v = c && interp(c.secs, c.values, t); return h("td", {}, v ? `${num(v)} W` : "–", v ? h("small", {}, `${num(v / kg, 2)} W/kg`) : null); };
    const kids = [card(logPlot(series, [[5, "5s"], [60, "1m"], [300, "5m"], [1200, "20m"], [3600, "1h"], [10800, "3h"]], (v) => `${num(v)} W`),
      legend(["var(--orange)", "Last 42 days"], ["var(--muted)", "Last 12 months"]),
      h("table", { class: "table", style: "margin-top:8px" }, h("tr", {}, h("th", {}, "Best"), h("th", {}, "42 days"), h("th", {}, "12 months")),
        [[5, "5 s"], [60, "1 min"], [300, "5 min"], [1200, "20 min"], [3600, "60 min"]].map(([t, n]) => h("tr", {}, h("td", {}, n), cell(p42, t), cell(p1, t)))))];
    const r90 = cv.pace.find((x) => x.id === "90d"), r1 = cv.pace.find((x) => x.id === "1y");
    if (r90 || r1) {
      const rc = (c, dist) => { const t = c && interp(c.distance, c.values, dist); return h("td", {}, t ? fmtClock(t) : "–", t ? h("small", {}, fmtPace(t / (dist / 1000)) + " /km") : null); };
      kids.push(title("Best runs", "from your activities"), card(h("table", { class: "table" }, h("tr", {}, h("th", {}, ""), h("th", {}, "90 days"), h("th", {}, "12 months")),
        [[1000, "1 km"], [5000, "5 km"], [10000, "10 km"], [21097.5, "Half"], [42195, "Marathon"]].map(([dist, n]) => h("tr", {}, h("td", {}, n), rc(r90, dist), rc(r1, dist))))));
    }
    curveBox.replaceChildren(...kids);
  }).catch((er) => curveBox.replaceChildren(card(h("p", { class: "error" }, er.message))));
  return core.at;
}

// ---------- HISTORY ----------
let histYear = today.getFullYear(), histShown = 30, histFilter = "all";
async function renderHistory(root) {
  const acts = await need("acts"), out = [];
  const years = [today.getFullYear(), today.getFullYear() - 1];
  const inYear = acts.list.filter((x) => +x.start_date_local.slice(0, 4) === histYear);
  const hrs = (x) => (x.moving_time || 0) / 3600, km = (x) => (x.distance || 0) / 1000;
  const sum = (sp, f) => inYear.filter((x) => !sp || sportOf(x.type) === sp).reduce((t, x) => t + f(x), 0);
  const seg = (items, cur, set) => h("div", { class: "seg" }, items.map(([k, n]) => h("button", { class: k === cur ? "on" : "", onclick: () => { set(k); renderTab(true); } }, n)));
  out.push(h("div", { class: "section-title" }, "Year totals", seg(years.map((y) => [y, y]), histYear, (y) => { histYear = y; })));
  out.push(h("div", { class: "tiles", style: "margin-bottom:12px" },
    tile("Total time", num(sum(null, hrs)), "h", `${inYear.length} sessions`), tile("Distance", num(sum(null, km)), "km"), tile("Climbing", num(sum(null, (x) => x.total_elevation_gain || 0)), "m"),
    tile("Run", num(sum("run", km)), "km", `${num(sum("run", hrs))} h`), tile("Ride", num(sum("ride", km)), "km", `${num(sum("ride", hrs))} h`), tile("Load", num(sum(null, (x) => x.icu_training_load || 0)), "", "training stress")));
  const month = (sp, f) => MON.map((_, m) => inYear.filter((x) => +x.start_date_local.slice(5, 7) === m + 1 && sportOf(x.type) === sp).reduce((t, x) => t + f(x), 0));
  const alt = MON.map((m, i) => (i % 2 ? "" : m));
  out.push(card(head("other", "var(--orange)", "Hours per month", String(histYear)),
    stackPlot(MON, [{ values: month("run", hrs), color: SPORT_COLOR.run }, { values: month("ride", hrs), color: SPORT_COLOR.ride }, { values: month("other", hrs), color: SPORT_COLOR.other }], { unit: "h" }),
    legend([SPORT_COLOR.run, "Run"], [SPORT_COLOR.ride, "Ride"], [SPORT_COLOR.other, "Other"])));
  out.push(h("div", { class: "grid2", style: "margin-bottom:12px" },
    card(head("run", SPORT_COLOR.run, "Run km / month"), stackPlot(alt, [{ values: month("run", km), color: SPORT_COLOR.run }], { unit: "km", mini: true })),
    card(head("ride", SPORT_COLOR.ride, "Ride km / month"), stackPlot(alt, [{ values: month("ride", km), color: SPORT_COLOR.ride }], { unit: "km", mini: true }))));
  const all = [...acts.list].sort((x, y) => y.start_date_local.localeCompare(x.start_date_local)).filter((x) => histFilter === "all" || sportOf(x.type) === histFilter);
  out.push(h("div", { class: "section-title" }, "Sessions", seg([["all", "All"], ["run", "Run"], ["ride", "Ride"]], histFilter, (k) => { histFilter = k; histShown = 30; })));
  out.push(h("section", { class: "card list" }, all.slice(0, histShown).map(actItem), all.length ? null : h("p", { class: "muted" }, "No sessions yet.")));
  if (all.length > histShown) out.push(h("div", { class: "center" }, h("button", { class: "btn ghost", onclick: () => { histShown += 40; renderTab(true); } }, "Show more")));
  root.replaceChildren(...out);
  return acts.at;
}

// ---------- activity detail sheet ----------
const ZC = ["var(--teal)", "var(--green)", "var(--yellow)", "var(--orange)", "var(--red)", "var(--pink)", "var(--purple)"];
function downsample(arr, n = 240) {
  if (!arr || arr.length <= n) return arr || [];
  const out = [], step = arr.length / n;
  for (let i = 0; i < n; i++) { const sg = arr.slice(Math.floor(i * step), Math.floor((i + 1) * step)).filter((v) => v != null); out.push(sg.length ? sg.reduce((a, b) => a + b, 0) / sg.length : null); }
  return out;
}
async function openActivity(x) {
  const sp = sportOf(x.type), body = $("#sheet-body"), d = new Date(x.start_date_local);
  const draw = (a, streams) => {
    const km = (a.distance || 0) / 1000, mt = a.moving_time || 0, kids = [];
    kids.push(h("div", { class: "grab" }), h("button", { class: "icon-btn close", "aria-label": "Close", onclick: () => $("#sheet").close() }, "✕"),
      h("p", { class: "eyebrow" }, d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + " · " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })),
      h("h2", { style: "margin:2px 0 12px" }, a.name || a.type));
    const T = [];
    if (km) T.push(tile("Distance", num(km, km < 100 ? 2 : 0), "km"));
    T.push(tile("Time", fmtClock(mt)));
    if (km && mt) T.push(sp === "run" ? tile("Pace", fmtPace(mt / km), "/km") : tile("Speed", num(km / (mt / 3600), 1), "km/h"));
    if (a.average_heartrate) T.push(tile("Avg HR", num(a.average_heartrate), "bpm", a.max_heartrate ? `max ${num(a.max_heartrate)}` : ""));
    if (a.icu_weighted_avg_watts) T.push(tile("Power (NP)", num(a.icu_weighted_avg_watts), "W", a.icu_average_watts ? `avg ${num(a.icu_average_watts)} W` : ""));
    T.push(tile("Load", num(a.icu_training_load || 0), "", a.icu_intensity ? `intensity ${num(a.icu_intensity)}%` : ""));
    if (a.total_elevation_gain) T.push(tile("Climb", num(a.total_elevation_gain), "m"));
    if (a.calories) T.push(tile("Energy", num(a.calories), "kcal"));
    if (a.average_cadence) T.push(tile("Cadence", num(sp === "run" && a.average_cadence < 120 ? a.average_cadence * 2 : a.average_cadence), sp === "run" ? "spm" : "rpm"));
    if (a.decoupling != null) T.push(tile("HR drift", num(a.decoupling, 1), "%", Math.abs(a.decoupling) < 5 ? "steady" : "drifted"));
    kids.push(h("div", { class: "tiles" }, T));
    kids.push(title("How did it feel?"), card(feedbackRow(a, () => draw(a, streams))));
    const z = (a.icu_hr_zone_times || []).map((v) => (typeof v === "number" ? v : v?.secs || 0)), zt = z.reduce((p, q) => p + q, 0);
    if (zt > 0) kids.push(title("Time in heart-rate zones"), card(h("div", { class: "zonebar" }, z.map((v, i) => h("div", { style: `width:${(v / zt) * 100}%;background:${ZC[i]}` }))),
      h("div", { class: "legend", style: "flex-wrap:wrap" }, z.map((v, i) => (v > 0 ? h("span", {}, h("i", { style: `background:${ZC[i]}` }), `Z${i + 1} ${fmtDur(v / 60)}`) : null)))));
    if ((a.interval_summary || []).length) kids.push(title("Intervals"), card(a.interval_summary.map((t) => h("div", { class: "step" }, h("span", { class: "bar", style: "background:var(--orange)" }), h("span", {}, t)))));
    if (streams === "loading") kids.push(h("div", { class: "skeleton", style: "margin-top:14px" }));
    else if (streams) {
      const st = (t) => (streams.find((q) => q.type === t) || {}).data;
      const hr = st("heartrate"), wt = st("watts"), vel = st("velocity_smooth"), alt = (st("altitude") || []).filter((v) => v != null);
      if (hr) kids.push(title("Heart rate"), card(lineChart([{ values: downsample(hr), color: "var(--red)", area: true }], { h: 80 })));
      if (wt && sp !== "run") kids.push(title("Power"), card(lineChart([{ values: downsample(wt, 120), color: "var(--orange)", area: true }], { h: 80 })));
      else if (vel) kids.push(title(sp === "run" ? "Pace (higher = faster)" : "Speed"), card(lineChart([{ values: downsample(vel, 120), color: SPORT_COLOR[sp], area: true }], { h: 80 })));
      if (alt.length > 10 && Math.max(...downsample(alt)) - Math.min(...downsample(alt)) > 15) kids.push(title("Elevation"), card(lineChart([{ values: downsample(alt), color: "var(--muted)", area: true }], { h: 60 })));
    }
    body.replaceChildren(...kids.filter(Boolean));
  };
  draw(x, cfg.demo ? null : "loading");
  if (!$("#sheet").open) $("#sheet").showModal();
  if (cfg.demo) {
    const hard = (x.icu_intensity || 60) > 80, hr = Array.from({ length: 300 }, (_, i) => (x.average_heartrate || 140) - 14 + 16 * (1 - Math.exp(-i / 30)) + 9 * Math.sin(i / 11) * (hard ? 1.6 : 0.4));
    return draw(x, [{ type: "heartrate", data: hr }, { type: sp === "ride" ? "watts" : "velocity_smooth", data: hr.map((v) => (sp === "ride" ? v * 1.5 - 20 : v / 45)) }]);
  }
  try {
    const id = encodeURIComponent(x.id);
    const [full, streams] = await Promise.all([get(`/activity/${id}`).catch(() => ({})), get(`/activity/${id}/streams`, { types: "heartrate,watts,velocity_smooth,altitude" }).catch(() => null)]);
    draw({ ...x, ...full }, Array.isArray(streams) ? streams : null);
  } catch { draw(x, null); }
}
$("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") e.target.close(); });

// ---------- your plan: profile, wizard, in-phone coach ----------
const DAYKEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], DAYNAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
function loadProfile() { try { const p = JSON.parse(localStorage.getItem("coach.profile." + cfg.athlete) || "null"); return p && p.goal ? p : null; } catch { return null; } }
function saveProfile(p) { try { localStorage.setItem("coach.profile." + cfg.athlete, JSON.stringify(p)); } catch {} }
const planState = { busy: "", error: "", ran: false };
const engine = (() => {
  let w = null, seq = 0; const pending = {};
  return { run(payload) {
    if (!w) { w = new Worker("worker.js?v=" + APP_VERSION); w.onmessage = (e) => { const p = pending[e.data.id]; if (!p) return; delete pending[e.data.id]; e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result); };
      w.onerror = (e) => { Object.keys(pending).forEach((k) => { pending[k].reject(new Error(e.message || "The coach could not start")); delete pending[k]; }); w = null; }; }
    return new Promise((resolve, reject) => { const id = ++seq; pending[id] = { resolve, reject }; w.postMessage({ id, payload: JSON.stringify(payload) }); });
  } };
})();
function cfgFromProfile(p, weight, ftp) {
  const avail = p.availability, open = DAYKEYS.filter((d) => avail[d] > 0);
  const longDay = open.reduce((b, d) => (avail[d] > avail[b] || (avail[d] === avail[b] && (d === "sat" || d === "sun")) ? d : b), open[0]);
  const weekdayMax = Math.max(...open.filter((d) => d !== longDay).map((d) => avail[d]), 30);
  let rest = [];
  if (open.length === 7) { const before = DAYKEYS[(DAYKEYS.indexOf(longDay) + 6) % 7]; rest = [p.fixed && p.fixed.day === before ? DAYKEYS[(DAYKEYS.indexOf(longDay) + 2) % 7] : before]; }
  const c = { intervals: { athlete_id: cfg.athlete }, athlete: { weight_kg: weight || 70, ftp_w: ftp || 200 },
    performances: p.recent5k ? { "5k": p.recent5k } : {},
    goal: ["fitness", "ftp"].includes(p.goal.distance) ? { distance: p.goal.distance, race_date: "" } : { distance: p.goal.distance, race_name: p.goal.name || "My race", race_date: p.goal.date, target_time: p.goal.target },
    availability: avail, sports: { bike: !!p.bike, run: p.focus !== "bikeonly" }, strength: { enabled: p.strength !== "off", equipment: p.strength === "gym" ? "gym" : "home", minutes: 25 },
    plan: { rest_days: rest, focus: p.focus === "bikeonly" ? "bike" : p.focus || "run", intensity: p.intensity === "high" ? "high" : "standard", volume_scale: p.volume || 1, weekly_hours_max: p.weekly || 0, ...(p.hardmax ? { hard_sessions_max: p.hardmax } : {}), easy_minutes: Math.min(50, Math.max(30, Math.round(weekdayMax * 0.7 / 5) * 5)), quality_minutes: Math.min(75, weekdayMax), fitness_tests: true },
    model: { min_days: 60, readiness_floor: p.caution || -1.0, history_days: 200, plan_days: 7 }, overrides: (p.overrides || []).filter((o) => (o.to || o.from) >= iso(today)) };
  if (p.goal.wkg) c.goal.ftp_wkg = p.goal.wkg;
  if (p.fixed && p.fixed.day) c.fixed = { [p.fixed.day]: { kind: "social", name: p.fixed.name || "Easy run", minutes: p.fixed.minutes || 45 } };
  return c;
}
// ---------- how a session felt ----------
function fbLocal() { try { return JSON.parse(localStorage.getItem("coach.fb." + cfg.athlete) || "{}"); } catch { return {}; } }
function fbOf(x) { const l = fbLocal()[x.id] || {}; return { rpe: x.icu_rpe || x.perceived_exertion || l.icu_rpe || null, feel: x.feel || l.feel || null }; }
async function saveFb(x, patch) {
  Object.assign(x, patch);
  const hit = D.acts && D.acts.list.find((y) => y.id === x.id); if (hit) { Object.assign(hit, patch); cache.set("acts", D.acts); }
  if (cfg.demo) return;
  try { await send("PUT", `/activity/${encodeURIComponent(x.id)}`, patch); }
  catch { const l = fbLocal(); l[x.id] = { ...(l[x.id] || {}), ...patch }; try { localStorage.setItem("coach.fb." + cfg.athlete, JSON.stringify(l)); } catch {} }
}
function feedbackRow(x, after) {
  const cur = fbOf(x), chip = (label, on, fn) => h("button", { class: "chip" + (on ? " on" : ""), onclick: async () => { await fn(); after && after(); } }, label);
  return h("div", {}, h("div", { class: "k small muted" }, "Effort"), h("div", { class: "chips" }, [["Easy", 3], ["Moderate", 5], ["Hard", 7], ["Very hard", 9], ["All out", 10]].map(([n, v]) => chip(n, cur.rpe === v || (v === 3 && cur.rpe && cur.rpe <= 3) || (v === 5 && [4, 5, 6].includes(cur.rpe)) || (v === 7 && cur.rpe === 8), () => saveFb(x, { icu_rpe: v })))),
    h("div", { class: "k small muted", style: "margin-top:8px" }, "Body"), h("div", { class: "chips" }, [["Strong", 1], ["Good", 2], ["Normal", 3], ["Poor", 4], ["Weak", 5]].map(([n, v]) => chip(n, cur.feel === v, () => saveFb(x, { feel: v })))),
    h("p", { class: "muted small", style: "margin:8px 0 0" }, "The coach uses this next to your heart rate: comfortable hard sessions level up faster, and a day that felt too hard softens the next one."));
}
function reviewCard(rv) {
  const pct = rv.compliance == null ? null : Math.round(rv.compliance * 100), col = pct == null ? "var(--blue)" : pct >= 85 ? "var(--green)" : pct >= 60 ? "var(--orange)" : "var(--red)";
  const d = (x) => pDate(x).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return card(h("div", { class: "card-head" }, icon("flag", col), `${d(rv.start)} – ${d(rv.end)}`, pct != null ? h("span", { class: "right", style: `color:${col};font-weight:700` }, `${pct}% done`) : null),
    h("p", { style: "margin:0 0 10px" }, h("b", {}, rv.verdict)),
    h("div", { class: "grid2", style: "grid-template-columns:repeat(3,1fr);gap:8px" }, statBox("Sessions", rv.planned ? `${rv.done}/${rv.planned}` : rv.sessions), statBox("Time", `${num(rv.hours, 1)} h`), statBox("Run", `${num(rv.run_km)} km`)),
    h("div", { class: "grid2", style: "grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px" }, statBox("Hard done", rv.hard_planned ? `${rv.hard_done}/${rv.hard_planned}` : "–"), statBox("Long run", `${num(rv.long_min)} min`),
      statBox("Fitness", rv.fitness_change == null ? "–" : `${rv.fitness_change > 0 ? "+" : ""}${num(rv.fitness_change, 1)}`, rv.fitness_change > 0 ? "var(--green)" : rv.fitness_change < -1 ? "var(--red)" : null)),
    (rv.missed || []).length ? h("p", { class: "muted small", style: "margin:10px 0 0" }, "Missed: " + rv.missed.join(" · ")) : null,
    rv.avg_effort ? h("p", { class: "muted small", style: "margin:6px 0 0" }, `Average effort you reported: ${num(rv.avg_effort, 1)} / 10`) : null);
}

// ---------- planning in the phone ----------
// In-app edits count only while they are newer than the last change to the settings file in the repository.
function freshOverlay(core, data) {
  const o = core && core.overlay; if (!(o && o.settings)) return null;
  const at = data && data.config_changed_at;
  const mine = Date.parse(o.updated_at || ""), repo = Date.parse(at || "");
  if (at && !isNaN(repo) ? !(mine >= repo) : /newer than the edits/.test(String((data && data.settings_from) || ""))) return null;
  return o.settings;
}
function activeCfg(core, eng) {
  const profile = loadProfile(), ride = ((eng.athlete || {}).sportSettings || []).find((x) => (x.types || []).includes("Ride")) || {};
  if (profile) return cfgFromProfile(profile, eng.athlete.icu_weight, ride.ftp);
  const note = coachNote(core.events); if (!(note && note.data && note.data.cfg)) return null;
  const base = JSON.parse(JSON.stringify(note.data.cfg)), mine = freshOverlay(core, note.data);
  const c = mine ? deepMerge(base, mine) : base;
  c._config_changed_at = note.data.config_changed_at || null; c._settings_from = note.data.settings_from || "config.toml";
  return c;
}
async function planPayload(extra) {
  const [core, acts, eng] = await Promise.all([need("core"), need("acts"), LOADERS.engine()]);
  const c = activeCfg(core, eng); if (!c) throw new Error("No plan settings yet. Open Settings → Plan settings.");
  const since = iso(addDays(today, -210)), local = fbLocal();
  return { today: iso(today), cfg: c,
    data: { athlete: eng.athlete, wellness: eng.wellness, past_events: eng.past_events, power: eng.power, pace: eng.pace, hr_run: eng.hr_run, hr_ride: eng.hr_ride, extra: extra || undefined,
      activities: acts.list.filter((x) => x.start_date_local.slice(0, 10) >= since).map((x) => ({ id: x.id, start_date_local: x.start_date_local, type: x.type, moving_time: x.moving_time, distance: x.distance, icu_training_load: x.icu_training_load,
        icu_hr_zone_times: x.icu_hr_zone_times, icu_intensity: x.icu_intensity, decoupling: x.decoupling, icu_rpe: x.icu_rpe || (local[x.id] || {}).icu_rpe, feel: x.feel || (local[x.id] || {}).feel, perceived_exertion: x.perceived_exertion })) } };
}
async function ensurePlan(force, message) {
  if (cfg.demo || planState.busy || (planState.ran && !force)) return;
  planState.ran = true; planState.error = ""; planState.busy = message || "The coach is reading your training and planning your week…"; renderTab(true);
  try {
    if (force) { D.acts = await LOADERS.acts(); cache.set("acts", D.acts); }
    const acts = await need("acts");
    const payload = await planPayload();
    const res = await engine.run(payload);
    planState.busy = "Sending the plan to your calendar and watch…"; renderTab(true);
    await send("POST", A() + "/events/bulk?upsert=true", [...res.events, res.note, ...(res.review_note ? [res.review_note] : [])]);
    const keep = new Set(res.events.map((e) => e.external_id));
    const cur = await get(A() + "/events", { oldest: iso(today), newest: iso(addDays(today, 6)) });
    for (const ev of cur) { const ext = ev.external_id || ""; if (ext.startsWith("garmin-coach-") && !ext.includes("note-") && !/-x$/.test(ext) && !keep.has(ext)) await send("DELETE", `${A()}/events/${ev.id}`).catch(() => {}); }
    D.core = await LOADERS.core(); cache.set("core", D.core); delete D.progress;
    const newest = [...acts.list].sort((x, y) => y.start_date_local.localeCompare(x.start_date_local))[0];
    if (newest) { try { localStorage.setItem("coach.mark." + cfg.athlete, String(newest.id)); } catch {} }
    planState.busy = ""; planState.warn = (res.warnings || []).join(" ");
  } catch (e) { planState.busy = ""; planState.error = e.message; }
  renderTab(true);
}
async function openExtra() {
  const body = $("#sheet-body"), st = { minutes: 45, sport: "any", variant: 0, res: null, busy: false, err: "" };
  const draw = () => {
    const chip = (label, on, fn) => h("button", { class: "chip" + (on ? " on" : ""), onclick: () => { fn(); st.res = null; st.variant = 0; draw(); } }, label);
    const kids = [h("div", { class: "grab" }), h("button", { class: "icon-btn close", "aria-label": "Close", onclick: () => $("#sheet").close() }, "✕"), h("h2", { style: "margin:2px 0 6px" }, "Extra time today"),
      h("p", { class: "muted small" }, "Tell the coach how long you have. It suggests what helps most given today's plan, your recovery and the days ahead."),
      title("How long?"), h("div", { class: "chips" }, [20, 30, 45, 60, 90].map((m) => chip(fmtDur(m), st.minutes === m, () => { st.minutes = m; }))),
      title("What?"), h("div", { class: "chips" }, [["any", "Coach decides"], ["run", "Run"], ["ride", "Ride"], ["strength", "Strength"]].map(([k, n]) => chip(n, st.sport === k, () => { st.sport = k; })))];
    if (st.busy) kids.push(h("div", { class: "banner busy-line", style: "margin-top:14px" }, "Thinking…"));
    else if (st.err) kids.push(h("div", { class: "banner", style: "margin-top:14px" }, st.err));
    else if (st.res) {
      const sg = st.res;
      if (!sg.event) kids.push(h("div", { class: "banner", style: "margin-top:14px" }, sg.why));
      else kids.push(title("Suggestion"), h("p", { class: "muted small", style: "margin:0 4px 8px" }, sg.why), /weight/i.test(sg.event.type) ? strengthCard(sg.event) : workoutCard(sg.event, st.a, null),
        h("div", { class: "row" }, sg.count > 1 ? h("button", { class: "btn ghost", onclick: () => { st.variant++; go(); } }, "Another idea") : null,
          h("button", { class: "btn", onclick: add }, "Add to today")),
        h("p", { class: "muted small" }, "It goes to your calendar and watch. Once it is done, the coach replans the following days and updates your estimates."));
    }
    if (!st.res && !st.busy) kids.push(h("div", { class: "row" }, h("button", { class: "btn", onclick: go }, "Suggest")));
    body.replaceChildren(...kids.filter(Boolean));
  };
  const go = async () => {
    st.busy = true; st.err = ""; draw();
    try {
      if (cfg.demo) { await new Promise((r) => setTimeout(r, 500)); const ride = st.sport !== "run";
        st.res = st.sport === "strength" ? { count: 1, why: "A strength session fits today: nothing hard follows tomorrow.", event: demo().core.events.find((e) => /weight/i.test(e.type || "")) }
          : { count: 2, why: ride ? "You are fresh, tomorrow is not a hard day, and your recent training is light on hard work: a quality bike session adds the most." : "An easy run adds running volume, which is what your marathon needs most.",
            event: ride ? { type: "Ride", name: "Extra: Sweet spot 2x12'", moving_time: Math.min(st.minutes, 60) * 60, description: "Warmup\n- 10m 52-66%\n\nMain set 2x\n- 12m 83-89%\n- 4m 52%\n\nCooldown\n- 8m 52%\n\nBenefit: Threshold (sweet spot)." }
              : { type: "Run", name: `Extra: Easy run ${Math.min(st.minutes, 60)}'`, moving_time: Math.min(st.minutes, 60) * 60, description: `- ${Math.min(st.minutes, 60)}m 59-83% LTHR\n\nBenefit: Aerobic base.` } };
      } else { const res = await engine.run(await planPayload({ minutes: st.minutes, sport: st.sport, variant: st.variant })); st.res = res.suggestion; }
    } catch (e) { st.err = e.message; }
    st.busy = false; draw();
  };
  const add = async () => {
    if (cfg.demo) { $("#sheet").close(); return; }
    st.busy = true; draw();
    try { await send("POST", A() + "/events/bulk?upsert=true", [st.res.event]); D.core = await LOADERS.core(); cache.set("core", D.core); $("#sheet").close(); renderTab(true); }
    catch (e) { st.err = e.message; st.busy = false; draw(); }
  };
  st.a = D.core ? analyse(D.core) : analyse(await need("core"));
  draw(); if (!$("#sheet").open) $("#sheet").showModal();
}
function riegel(pace, distKey) {
  const c = (pace || []).find((x) => x.id === "1y") || (pace || [])[0]; if (!c) return null;
  let best = null;
  for (const [d0] of [[5000], [10000], [21097.5]]) { const t = interp(c.distance, c.values, d0); if (t) { const est = t * Math.pow((RACE_KM[distKey] * 1000) / d0, 1.06); if (!best || est < best) best = est; } }
  return best;
}
async function openWizard() {
  const f = $("#wizard-form"), p = loadProfile(), a = D.core ? analyse(D.core) : null, g = a ? goalOf(a) : null;
  const days = $("#wizard-days");
  if (!days.children.length) DAYKEYS.forEach((d, i) => days.append(h("label", {}, DAYNAMES[i], h("select", { name: "day_" + d }, [0, 30, 45, 60, 75, 90, 120, 150, 180, 210].map((m) => h("option", { value: m }, m ? fmtDur(m) : "Rest"))))));
  const eff = !p && D.core && a?.note?.data?.cfg ? deepMerge(a.note.data.cfg, freshOverlay(D.core, a.note.data) || {}) : null;   // settings of the automatic run
  wizardMode = eff ? "overlay" : "profile";
  $("#wizard-save").textContent = eff || p ? "Save and replan" : "Create my plan";
  const fx = eff && eff.fixed ? Object.entries(eff.fixed)[0] : null;
  const def = p || (eff ? { goal: { distance: eff.goal.no_event ? eff.goal.kind || "fitness" : eff.goal.distance, name: eff.goal.race_name, date: eff.goal.race_date, target: eff.goal.target_time, wkg: eff.goal.ftp_wkg },
    availability: eff.availability, bike: (eff.sports || {}).bike !== false, focus: (eff.sports || {}).run === false ? "bikeonly" : (eff.plan || {}).focus, strength: (eff.strength || {}).enabled === false ? "off" : ((eff.strength || {}).equipment || "gym"),
    intensity: (eff.plan || {}).intensity, volume: (eff.plan || {}).volume_scale, weekly: (eff.plan || {}).weekly_hours_max, hardmax: (eff.plan || {}).hard_sessions_max, caution: (eff.model || {}).readiness_floor,
    fixed: fx ? { day: fx[0], name: fx[1].name, minutes: fx[1].minutes } : null, recent5k: "" } : null) || { goal: { distance: g?.distance || "half", name: a?.note ? g.race : "", date: a?.note ? g.date : iso(addDays(today, 112)), target: a?.note ? g.target : "", wkg: a?.note ? g.wkg : "" },
    availability: { mon: 45, tue: 60, wed: 45, thu: 60, fri: 0, sat: 90, sun: 60 }, bike: false, strength: "home", fixed: null, recent5k: "" };
  f.elements.distance.value = def.goal.distance; f.elements.raceName.value = def.goal.name || ""; f.elements.race.value = def.goal.date; f.elements.target.value = def.goal.target || "";
  f.elements.intensity.value = def.intensity || "standard"; f.elements.wkg.value = def.goal.wkg || ""; f.elements.bike.value = !def.bike ? "no" : ["endurance", "bike", "bikeonly"].includes(def.focus) ? def.focus : "yes";
  const noRace = () => { const n = ["fitness", "ftp"].includes(f.elements.distance.value); ["raceName", "race", "target"].forEach((k) => { f.elements[k].required = !n && k !== "raceName"; f.elements[k].closest("label").classList.toggle("hide", n); }); };
  if (!f.dataset.noRace) { f.dataset.noRace = "1"; f.elements.distance.addEventListener("change", noRace); }
  noRace(); f.elements.strength.value = def.strength || "home";
  DAYKEYS.forEach((d) => { f.elements["day_" + d].value = def.availability[d] ?? 0; });
  const near = (el, v) => { const opts = [...el.options].map((o) => o.value).filter((x) => x !== ""); el.value = v == null || v === "" ? el.options[0].value : opts.reduce((b, x) => (Math.abs(+x - +v) < Math.abs(+b - +v) ? x : b), opts[0]); };
  near(f.elements.volume, def.volume ?? 1); f.elements.weekly.value = def.weekly || ""; f.elements.hardmax.value = def.hardmax ? String(def.hardmax) : ""; near(f.elements.caution, def.caution ?? -1);
  DAYKEYS.forEach((d) => near(f.elements["day_" + d], def.availability[d] ?? 0));
  for (const k of ["offFrom", "offTo"]) { f.elements[k].value = ""; f.elements[k].min = iso(today); }
  f.elements.offMax.value = ""; f.elements.offHard.value = "yes"; f.elements.offBike.value = "yes";
  f.elements.fixedDay.value = def.fixed?.day || ""; f.elements.fixedName.value = def.fixed?.name || ""; f.elements.fixedMin.value = def.fixed?.minutes || ""; f.elements.recent5k.value = def.recent5k || "";
  f.elements.race.min = iso(addDays(today, 7));
  $("#wizard-hint").className = "muted small";
  $("#wizard-hint").textContent = eff ? "These are the settings your coach is using now. Change anything and save: the app replans at once and your automatic morning run uses the same settings from then on."
    : "A few answers and the coach builds a plan from your own training data.";
  const hint = async () => {
    const box = $("#wizard-suggest"); box.textContent = "";
    try { const cv = await need("curves"), t = riegel(cv.pace, f.elements.distance.value);
      if (t) { box.textContent = `From your best runs this year, about ${fmtClock(t)} is realistic for this distance. Ambitious would be ${fmtClock(t * 0.97)}.`; if (!f.elements.target.value) f.elements.target.value = fmtClock(Math.round(t / 30) * 30).replace(/^(\d+:\d\d)$/, "0:$1"); }
      else box.textContent = "No hard runs found in your history yet. Enter a time you think is realistic; the coach adjusts as it learns.";
    } catch {}
  };
  f.elements.distance.onchange = () => { f.elements.target.value = ""; hint(); };
  hint();
  $("#wizard").showModal(); $("#wizard").scrollTop = 0;
}
// Self-check used by automated tests: runs the real in-phone coach on demo data, writes nothing.
window.coachOpenWizard = () => openWizard();      // for the automated phone-size test
window.coachSelfTest = async (overrides, patch) => {
  const dm = demo(), prof = { goal: { distance: "half", name: "Test race", date: iso(addDays(today, 100)), target: "1:35:00" }, availability: { mon: 60, tue: 60, wed: 45, thu: 60, fri: 0, sat: 120, sun: 60 }, bike: true, strength: "home", fixed: { day: "tue", name: "Easy run with a friend", minutes: 45 }, overrides: overrides || [], ...(patch || {}) };
  return engine.run({ today: iso(today), cfg: cfgFromProfile(prof, 70.8, 300), data: { extra: { minutes: 45, sport: "any", variant: 0 }, athlete: dm.core.athlete, wellness: dm.core.wellness, pace: { list: dm.curves.pace }, power: { list: dm.curves.power },
    activities: dm.acts.list.slice(-200).map((x) => ({ start_date_local: x.start_date_local, type: x.type, moving_time: x.moving_time, icu_training_load: x.icu_training_load })) } });
};
$("#wizard-cancel").addEventListener("click", () => $("#wizard").close());
$("#wizard-form").addEventListener("submit", (ev) => {
  ev.preventDefault(); const f = ev.target, v = (k) => f.elements[k].value.trim();
  const availability = Object.fromEntries(DAYKEYS.map((d) => [d, +f.elements["day_" + d].value]));
  if (DAYKEYS.filter((d) => availability[d] > 0).length < 3) { $("#wizard-hint").textContent = "Please give the coach at least 3 training days."; $("#wizard-hint").className = "error small"; $("#wizard").scrollTop = 0; return; }
  let target = v("target");
  // "1:45" for a half or marathon means hours:minutes; for 5k/10k "22:30" means minutes:seconds
  if (/^\d+:\d\d$/.test(target) && (v("distance") === "half" || v("distance") === "marathon") && +target.split(":")[0] <= 6) target += ":00";
  const off = v("offFrom") ? { from: v("offFrom"), to: v("offTo") || v("offFrom"), ...(v("offMax") !== "" ? (+v("offMax") === 0 ? { rest: true } : { max_minutes: +v("offMax") }) : {}),
    ...(v("offHard") === "no" ? { intensity: "none" } : {}), ...(v("offBike") === "no" ? { bike: false } : {}), note: "Time off / travel (set in the app)" } : null;
  const fixed = v("fixedDay") ? { day: v("fixedDay"), name: v("fixedName"), minutes: Math.min(parseInt(v("fixedMin")) || 45, availability[v("fixedDay")] || 45) } : null;
  const prof = { goal: { distance: v("distance"), name: v("raceName"), date: v("race"), target, wkg: parseFloat(v("wkg")) || null }, availability,
    bike: v("bike") !== "no", focus: ["endurance", "bike", "bikeonly"].includes(v("bike")) ? v("bike") : "run", intensity: v("intensity"), strength: v("strength"), volume: +v("volume"), weekly: +v("weekly") || 0, hardmax: v("hardmax") ? +v("hardmax") : null, caution: +v("caution"), fixed, recent5k: v("recent5k") };
  $("#wizard").close(); $("#wizard-hint").className = "muted small";
  if (cfg.demo) return;
  if (wizardMode === "overlay") return saveOverlay(prof, off);
  const prev = loadProfile(); prof.overrides = [...((prev && prev.overrides) || []).filter((o) => (o.to || o.from) >= iso(today)), ...(off ? [off] : [])];
  saveProfile(prof); planState.ran = false; ensurePlan(true);
});
// Automatic-run users: store the edits as an overlay in the Intervals.icu calendar, where the morning run reads them too.
let wizardMode = "profile";
async function saveOverlay(prof, off) {
  planState.error = ""; planState.busy = "Saving your settings…"; renderTab(true);
  try {
    const core = await need("core"), note = coachNote(core.events), base = (note && note.data && note.data.cfg) || {};
    const prevOver = (freshOverlay(core, note && note.data) || {}).overrides || base.overrides || [];
    const noRace = ["fitness", "ftp"].includes(prof.goal.distance);
    const settings = { goal: { distance: prof.goal.distance, race_name: noRace ? "" : prof.goal.name || base.goal?.race_name, race_date: noRace ? "" : prof.goal.date, target_time: noRace ? "" : prof.goal.target, ...(prof.goal.wkg ? { ftp_wkg: prof.goal.wkg } : {}) },
      availability: prof.availability, sports: { bike: prof.bike, run: prof.focus !== "bikeonly" }, strength: { enabled: prof.strength !== "off", ...(prof.strength !== "off" ? { equipment: prof.strength } : {}) },
      plan: { focus: prof.focus === "bikeonly" ? "bike" : prof.focus || "run", intensity: prof.intensity === "high" ? "high" : "standard", volume_scale: prof.volume, weekly_hours_max: prof.weekly || 0, ...(prof.hardmax ? { hard_sessions_max: prof.hardmax } : {}) }, model: { readiness_floor: prof.caution },
      overrides: [...prevOver.filter((o) => String(o.to || o.from) >= iso(today)), ...(off ? [off] : [])],
      ...(prof.fixed ? { fixed: { [prof.fixed.day]: { kind: "social", name: prof.fixed.name || "Easy run", minutes: prof.fixed.minutes } } } : {}) };
    const overlay = { updated_at: new Date().toISOString(), settings };
    await send("POST", A() + "/events/bulk?upsert=true", [{ category: "NOTE", start_date_local: SETTINGS_DATE + "T00:00:00", name: "Coach settings (edited in the app)", description: JSON.stringify(overlay), external_id: SETTINGS_ID }]);
    D.core.overlay = overlay; cache.set("core", D.core);
    planState.busy = ""; planState.ran = false; await ensurePlan(true);
  } catch (e) { planState.busy = ""; planState.error = e.message; renderTab(true); }
}
$("#wizard").addEventListener("click", (e) => { if (e.target.id === "wizard") e.target.close(); });
$("#plan-btn").addEventListener("click", () => { $("#settings").close(); if (!cfg.athlete || !cfg.key) return openSettings(); openWizard(); });
$("#replan-btn").addEventListener("click", () => { $("#settings").close(); const n = D.core ? coachNote(D.core.events) : null; if (loadProfile() || (n && n.data && n.data.cfg)) { planState.ran = false; ensurePlan(true); } else openWizard(); });

// ---------- shell ----------
let tab = "today", renderSeq = 0;
const TABS = { today: ["Today", renderToday], trends: ["Trends", renderTrends], perf: ["Performance", renderPerf], history: ["History", renderHistory] };
function renderEmpty(msg) {
  $("#content").replaceChildren(h("section", { class: "card empty" }, h("img", { class: "logo", src: "icon-192.png", alt: "" }), h("h2", {}, "Your coach"),
    h("p", { class: msg ? "error" : "muted" }, msg || "Sign in with your free Intervals.icu account and get a plan built from your own training data. Your key stays on this phone."),
    h("div", { class: "row", style: "justify-content:center" }, h("button", { class: "btn ghost", onclick: () => { cfg.demo = true; saveCfg(cfg); renderTab(); } }, "Try demo"), h("button", { class: "btn", onclick: openSettings }, "Sign in"))));
}
async function renderTab(keepScroll) {
  const seq = ++renderSeq, root = $("#content"), y = window.scrollY;
  $("#title").textContent = TABS[tab][0];
  document.querySelectorAll("#tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  if (!cfg.demo && (!cfg.athlete || !cfg.key)) return renderEmpty();
  if (root.dataset.tab !== tab) root.replaceChildren(h("div", { class: "skeleton" }), h("div", { class: "skeleton" }));
  const holder = h("div", {});
  try {
    const at = await TABS[tab][1](holder);
    if (seq !== renderSeq) return;
    root.replaceChildren(holder); root.dataset.tab = tab;
    $("#updated").textContent = (cfg.demo ? "Demo data · " : "") + "Updated " + new Date(at || Date.now()).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) + " · pull down to refresh · v" + APP_VERSION;
    if (keepScroll) window.scrollTo(0, y);
  } catch (err) { if (seq === renderSeq) { delete root.dataset.tab; renderEmpty(err.message); } }
}
document.querySelectorAll("#tabbar button").forEach((b) => b.addEventListener("click", () => { const same = tab === b.dataset.tab; tab = b.dataset.tab; window.scrollTo(0, 0); renderTab(same); }));
function reset() { Object.keys(D).forEach((k) => delete D[k]); demoCache = null; delete $("#content").dataset.tab; }
let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true; ptr.textContent = "Refreshing…"; ptr.classList.add("show", "busy"); $("#refresh-btn").classList.add("spin");
  try {
    if (!cfg.demo && cfg.athlete && cfg.key) {
      const names = Object.keys(LOADERS).filter((k) => D[k] || k === "core");
      await Promise.all(names.map((k) => LOADERS[k]().then((v) => { D[k] = v; cache.set(k, v); })));
    } else await new Promise((r) => setTimeout(r, 400));
    await renderTab(true);
    ptr.textContent = "Updated ✓";
  } catch (e) { ptr.textContent = "Couldn't refresh: " + e.message; }
  setTimeout(() => { ptr.classList.remove("show", "busy"); ptr.style.transform = ""; }, 900);
  $("#refresh-btn").classList.remove("spin"); refreshing = false;
}

function openSettings() {
  const f = $("#settings-form");
  for (const k of ["athlete", "key", "race", "raceName", "target", "wkg"]) f.elements[k].value = cfg[k] || "";
  $("#settings").showModal();
}
$("#settings-btn").addEventListener("click", openSettings);
$("#settings-form").addEventListener("submit", (ev) => {
  ev.preventDefault(); const f = ev.target;
  for (const k of ["athlete", "key", "race", "raceName", "target", "wkg"]) cfg[k] = f.elements[k].value.trim();
  cfg.demo = false; saveCfg(cfg); reset(); cache.clear(); $("#settings").close(); renderTab();
});
$("#demo-btn").addEventListener("click", () => { cfg.demo = true; saveCfg(cfg); reset(); $("#settings").close(); renderTab(); });
$("#forget-btn").addEventListener("click", () => { cfg.key = ""; cfg.demo = false; saveCfg(cfg); reset(); cache.clear(); $("#settings").close(); renderTab(); });
$("#settings").addEventListener("click", (e) => { if (e.target.id === "settings") e.target.close(); });

// pull down to refresh, with a visible indicator
const ptr = h("div", { class: "ptr" }, "↓ Pull to refresh"); document.body.append(ptr);
$("#refresh-btn").addEventListener("click", refresh);
let y0 = null, pulled = 0;
document.addEventListener("touchstart", (e) => { y0 = window.scrollY <= 2 && !document.querySelector("dialog[open]") && !refreshing ? e.touches[0].clientY : null; pulled = 0; }, { passive: true });
document.addEventListener("touchmove", (e) => {
  if (y0 == null) return;
  pulled = e.touches[0].clientY - y0;
  if (pulled > 8 && window.scrollY <= 2) { ptr.classList.add("show"); ptr.style.transform = `translate(-50%, ${Math.min(pulled / 2.2, 64)}px)`; ptr.textContent = pulled > 110 ? "↑ Release to refresh" : "↓ Pull to refresh"; }
  else if (pulled < 0) { y0 = null; ptr.classList.remove("show"); }
}, { passive: true });
document.addEventListener("touchend", () => { if (y0 != null && pulled > 110) refresh(); else { ptr.classList.remove("show"); ptr.style.transform = ""; } y0 = null; }, { passive: true });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !document.querySelector("dialog[open]")) renderTab(true); });

$("#date").textContent = today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { scope: "./" }).then((r) => r.update()).catch(() => {});
renderTab();
