/* Coach – a token-free iPhone dashboard for garmin-coach.
   Data flow: Garmin -> Intervals.icu -> this page (directly from your phone).
   The API key lives only in this browser's localStorage. */
"use strict";

const API = "https://intervals.icu/api/v1";
const LS = { cfg: "coach.cfg", cache: "coach.cache" };
const DEFAULTS = { athlete: "", key: "", race: "2027-04-11", raceName: "Zurich Marathon", target: "2:59:00", wkg: "5.0", demo: false };
const $ = (s) => document.querySelector(s);

// ---------- tiny safe DOM helper (never uses innerHTML for data) ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  kids.flat().forEach((k) => k && el.append(k instanceof Node ? k : document.createTextNode(String(k))));
  return el;
}

// ---------- icons (simple glyphs drawn as SVG paths) ----------
const ICON = {
  run: "M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 13v-2a5.2 5.2 0 0 1-4.5-2.5l-1-1.6a2 2 0 0 0-1.7-1c-.3 0-.5 0-.8.1L6 9.3V14h2V10.6z",
  ride: "M15.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 12a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm5.8-10.1 2.4-2.4.8.8A7 7 0 0 0 19 11V9a5 5 0 0 1-3.6-1.5l-1.9-1.9A2 2 0 0 0 12 5a2 2 0 0 0-1.4.6L7.8 8.4a2 2 0 0 0 0 2.8L11 14v5h2v-6.2zM19 12a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z",
  rest: "M12 3a9 9 0 1 0 9 9c0-.5 0-.9-.1-1.4A5.5 5.5 0 0 1 12.4 3.1L12 3z",
  heart: "M12 21s-7.5-4.6-9.5-9.3C1 8 3.4 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.6 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z",
  bed: "M3 7v12h2v-3h14v3h2v-7a3 3 0 0 0-3-3h-7v6H5V7zm4.5 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  flag: "M5 21V4h10l.5 2H20v9h-6l-.5-2H7v8z",
  wave: "M2 12h3l2-6 4 12 3-9 2 3h6",
};
function icon(name, color) {
  const fillable = name !== "wave";
  return s("svg", { viewBox: "0 0 24 24", class: "ico" },
    s("path", { d: ICON[name], fill: fillable ? color || "currentColor" : "none",
      stroke: fillable ? null : color || "currentColor", "stroke-width": fillable ? null : 2, "stroke-linecap": "round", "stroke-linejoin": "round" }));
}

// ---------- config ----------
function loadCfg() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(LS.cfg) || "{}") }; } catch { return { ...DEFAULTS }; } }
function saveCfg(c) { try { localStorage.setItem(LS.cfg, JSON.stringify(c)); } catch {} }
let cfg = loadCfg();

// ---------- dates & formatting ----------
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const today = new Date(); today.setHours(0, 0, 0, 0);
const fmtPace = (sec) => { const m = Math.floor(sec / 60), r = Math.round(sec - m * 60); return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, "0")}`; };
const parseTime = (t) => t.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
const fmtDur = (min) => { const t = Math.round(min); return t >= 60 ? `${Math.floor(t / 60)}h ${String(t % 60).padStart(2, "0")}` : `${t} min`; };
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// ---------- data ----------
async function api(path, params = {}) {
  const url = new URL(`${API}/athlete/${encodeURIComponent(cfg.athlete)}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url, { headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.key) } });
  if (r.status === 401 || r.status === 403) throw new Error("Key or athlete ID not accepted by intervals.icu.");
  if (!r.ok) throw new Error(`intervals.icu answered ${r.status}`);
  return r.json();
}

async function fetchAll() {
  const oldest = iso(addDays(today, -60)), newest = iso(addDays(today, 7));
  const [athlete, wellness, events, activities] = await Promise.all([
    api("").catch(() => ({})),
    api("/wellness", { oldest, newest: iso(today) }),
    api("/events", { oldest: iso(today), newest }),
    api("/activities", { oldest: iso(addDays(today, -14)), newest: iso(today) }),
  ]);
  return { athlete, wellness, events, activities, at: Date.now() };
}

function demoData() {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const wellness = []; let ctl = 46, atl = 44;
  for (let i = 59; i >= 0; i--) {
    const d = addDays(today, -i); const load = [0, 70, 40, 75, 0, 120, 45][d.getDay() === 0 ? 6 : d.getDay() - 1] * (0.8 + rnd() * 0.4);
    ctl += (load - ctl) / 42; atl += (load - atl) / 7;
    wellness.push({ id: iso(d), ctl, atl, hrv: Math.round(60 + rnd() * 12 - (atl - ctl) * 0.4), restingHR: Math.round(45 + rnd() * 4 + (atl - ctl) * 0.08),
      sleepSecs: Math.round((6.6 + rnd() * 1.6) * 3600), sleepScore: Math.round(70 + rnd() * 20), weight: 70.4 });
  }
  const mk = (n, type, name, min, desc) => ({ category: "WORKOUT", start_date_local: iso(addDays(today, n)) + "T00:00:00", type, name, moving_time: min * 60, description: desc });
  const events = [
    mk(0, "Run", "Threshold 4x6' @ 4:02", 60, "Warmup\n- 15m 75-82% Pace\n\nMain set 4x\n- 6m 98-102% Pace\n- 90s 66-72% Pace\n\nCooldown\n- 10m 75-82% Pace"),
    mk(1, "Run", "Easy run 45'", 45, "- 45m 75-82% Pace"),
    mk(2, "Ride", "Sweet spot 2x12'", 60, "Warmup\n- 10m 55-70%\n\nMain set 2x\n- 12m 88-94%\n- 4m 55%\n\nCooldown\n- 18m 55%"),
    mk(4, "Run", "Long run 150'", 150, "- 150m 75-82% Pace"),
    mk(5, "Run", "Easy run 60'", 60, "- 60m 75-82% Pace"),
    { category: "NOTE", start_date_local: iso(today) + "T00:00:00", name: "Coach: Threshold 4x6' @ 4:02",
      description: "Neural net active: 289 days learned, tomorrow-readiness error 0.48 vs naive 0.84.\n'Threshold 4x6' @ 4:02' -> predicted tomorrow -0.21 (±0.14), above floor -1.0." },
  ];
  const activities = [
    { start_date_local: iso(addDays(today, -1)) + "T07:00:00", type: "Run", name: "Easy run", moving_time: 2700, distance: 8900, icu_training_load: 38 },
    { start_date_local: iso(addDays(today, -2)) + "T06:40:00", type: "Run", name: "Long run", moving_time: 7200, distance: 24100, icu_training_load: 104 },
    { start_date_local: iso(addDays(today, -4)) + "T18:10:00", type: "Ride", name: "Endurance ride", moving_time: 3600, distance: 31000, icu_training_load: 44 },
  ];
  const athlete = { sportSettings: [{ types: ["Run"], threshold_pace: 1000 / 242 }, { types: ["Ride"], ftp: 322 }] };
  return { athlete, wellness, events, activities, at: Date.now() };
}

// ---------- analysis ----------
function zscores(values, win = 28) {
  return values.map((v, i) => {
    if (v == null) return null;
    const base = values.slice(Math.max(0, i - win), i).filter((x) => x != null);
    if (base.length < 10) return null;
    const m = base.reduce((a, b) => a + b, 0) / base.length;
    const sd = Math.sqrt(base.reduce((a, b) => a + (b - m) ** 2, 0) / (base.length - 1)) || null;
    return sd ? (v - m) / sd : null;
  });
}
function analyse(data) {
  const w = [...data.wellness].sort((a, b) => a.id.localeCompare(b.id));
  const hrv = w.map((x) => x.hrv ?? null), rhr = w.map((x) => x.restingHR ?? null);
  const sleep = w.map((x) => (x.sleepSecs ? x.sleepSecs / 3600 : null));
  const zh = zscores(hrv), zr = zscores(rhr), zs = zscores(sleep);
  const readiness = w.map((_, i) => {
    const parts = [zh[i], zr[i] == null ? null : -zr[i], zs[i] == null ? null : 0.5 * zs[i]].filter((x) => x != null);
    return parts.length ? Math.max(-3, Math.min(3, parts.reduce((a, b) => a + b, 0) / parts.length)) : null;
  });
  let i = w.length - 1;
  while (i > 0 && readiness[i] == null) i--;
  const r = readiness[i];
  const score = r == null ? null : Math.round(Math.max(0, Math.min(100, 50 + 20 * r)));
  const mean = (arr, n) => { const x = arr.slice(-n - 1, -1).filter((v) => v != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };
  const settings = data.athlete?.sportSettings || [];
  const run = settings.find((x) => (x.types || []).includes("Run")) || {};
  const ride = settings.find((x) => (x.types || []).includes("Ride")) || {};
  let thr = run.threshold_pace; // m/s in intervals.icu
  const thrSec = thr ? (thr < 20 ? 1000 / thr : thr) : 242;
  const weight = [...w].reverse().find((x) => x.weight)?.weight || 70.5;
  return {
    w, hrv, rhr, sleep, readiness, score, latest: w[i] || {}, dayIsToday: w[i]?.id === iso(today),
    base: { hrv: mean(hrv, 28), rhr: mean(rhr, 28), sleep: mean(sleep, 28) },
    thrSec, ftp: ride.ftp || 322, weight,
  };
}

// ---------- charts ----------
function lineChart(series, { h = 90, w = 320, band = null } = {}) {
  const all = series.flatMap((x) => x.values).filter((v) => v != null);
  if (!all.length) return h ? document.createTextNode("") : null;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (band) { lo = Math.min(lo, band[0]); hi = Math.max(hi, band[1]); }
  const pad = (hi - lo) * 0.12 || 1; lo -= pad; hi += pad;
  const n = Math.max(...series.map((x) => x.values.length));
  const X = (i) => (i / (n - 1)) * w, Y = (v) => h - ((v - lo) / (hi - lo)) * h;
  const svg = s("svg", { viewBox: `0 0 ${w} ${h}`, class: "chart", preserveAspectRatio: "none" });
  if (band) svg.append(s("rect", { x: 0, y: Y(band[1]), width: w, height: Math.max(1, Y(band[0]) - Y(band[1])), fill: "var(--fill)", rx: 4 }));
  for (const ser of series) {
    let d = "", pen = false, last = null;
    ser.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; last = [X(i), Y(v)]; });
    if (ser.area) svg.append(s("path", { d: d + `L${w},${h}L0,${h}Z`, fill: ser.color, opacity: 0.12 }));
    svg.append(s("path", { d, fill: "none", stroke: ser.color, "stroke-width": 2.2, "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }));
    if (last) svg.append(s("circle", { cx: last[0], cy: last[1], r: 3.5, fill: ser.color }));
  }
  return svg;
}
function barChart(values, { h = 80, w = 320, goal = null, color = "var(--indigo)" } = {}) {
  const max = Math.max(goal || 0, ...values.filter((v) => v != null)) * 1.1 || 1;
  const n = values.length, gap = 4, bw = (w - gap * (n - 1)) / n;
  const svg = s("svg", { viewBox: `0 0 ${w} ${h}`, class: "chart", preserveAspectRatio: "none" });
  values.forEach((v, i) => {
    if (v == null) return;
    const bh = (v / max) * h;
    svg.append(s("rect", { x: i * (bw + gap), y: h - bh, width: bw, height: bh, rx: Math.min(4, bw / 2), fill: color, opacity: i === n - 1 ? 1 : 0.55 }));
  });
  if (goal) svg.append(s("line", { x1: 0, x2: w, y1: h - (goal / max) * h, y2: h - (goal / max) * h, stroke: "var(--muted)", "stroke-dasharray": "3 4", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }));
  return svg;
}
function ring(pct, color, size = 132, stroke = 14) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return s("svg", { viewBox: `0 0 ${size} ${size}` },
    s("circle", { cx: size / 2, cy: size / 2, r, fill: "none", stroke: "var(--fill)", "stroke-width": stroke }),
    s("circle", { cx: size / 2, cy: size / 2, r, fill: "none", stroke: color, "stroke-width": stroke, "stroke-linecap": "round",
      "stroke-dasharray": `${(c * Math.max(0.02, pct)).toFixed(1)} ${c.toFixed(1)}` }));
}

// ---------- workout parsing ----------
const kindColor = (txt) => /race/i.test(txt) ? "var(--pink)" : /threshold|vo2|sweet|marathon pace|mp/i.test(txt) ? "var(--orange)" : /long/i.test(txt) ? "var(--purple)" : /rest/i.test(txt) ? "var(--muted)" : "var(--green)";
function parseSteps(desc, a) {
  const blocks = []; let cur = { title: "", rep: null, steps: [] }; const notes = [];
  for (const raw of (desc || "").split("\n")) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(/^-\s*(?:(\d+)x\s+)?(\d+(?:\.\d+)?)(s|m|h|km)\s+(\d+)(?:-(\d+))?%\s*(Pace)?/i);
    if (m) {
      const [, inner, num, unit, p1, p2, pace] = m;
      const dur = unit === "km" ? `${num} km` : unit === "s" ? `${num} s` : unit === "h" ? `${num} h` : `${num} min`;
      const lo = +p1, hi = p2 ? +p2 : +p1;
      let tgt;
      if (pace) tgt = `${fmtPace(a.thrSec / (lo / 100))}${lo !== hi ? "–" + fmtPace(a.thrSec / (hi / 100)) : ""} /km`;
      else tgt = `${Math.round(a.ftp * lo / 100)}${lo !== hi ? "–" + Math.round(a.ftp * hi / 100) : ""} W`;
      const z = (lo + hi) / 2, color = pace ? (z >= 105 ? "var(--red)" : z >= 95 ? "var(--orange)" : z >= 88 ? "var(--yellow, #ffcc00)" : "var(--green)")
        : (z >= 105 ? "var(--red)" : z >= 85 ? "var(--orange)" : "var(--green)");
      cur.steps.push({ dur: inner ? `${inner}× ${dur}` : dur, tgt, color });
    } else if (line.startsWith("-")) {
      cur.steps.push({ dur: line.slice(1).trim(), tgt: "", color: "var(--muted)" });
    } else if (/^(warmup|main set|cooldown|strides|marathon pace)/i.test(line) || /\d+x$/i.test(line)) {
      if (cur.steps.length || cur.title) blocks.push(cur);
      const rm = line.match(/(\d+)x$/i);
      cur = { title: line.replace(/\s*\d+x$/i, ""), rep: rm ? rm[1] : null, steps: [] };
    } else notes.push(line);
  }
  if (cur.steps.length || cur.title) blocks.push(cur);
  return { blocks, notes };
}

// ---------- render ----------
function render(data) {
  const a = analyse(data);
  const root = $("#content"); root.replaceChildren();
  $("#date").textContent = today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const raceDate = new Date(cfg.race + "T00:00:00");
  const daysTo = Math.round((raceDate - today) / 86400000);

  // ----- readiness hero -----
  const sc = a.score;
  const color = sc == null ? "var(--muted)" : sc >= 65 ? "var(--green)" : sc >= 45 ? "var(--teal)" : sc >= 30 ? "var(--orange)" : "var(--red)";
  const status = sc == null ? "Waiting for data" : sc >= 65 ? "Ready to train" : sc >= 45 ? "Normal day" : sc >= 30 ? "Take it easier" : "Recovery day";
  const L = a.latest;
  const delta = (v, b, invert, unit, digits = 0) => {
    if (v == null || b == null) return h("div", { class: "d flat" }, "—");
    const d = v - b, good = invert ? d < 0 : d > 0, cls = Math.abs(d) < (digits ? 0.15 : 1) ? "flat" : good ? "up" : "down";
    const txt = d.toFixed(digits).replace(/^-(0(?:\.0+)?)$/, "$1");
    return h("div", { class: `d ${cls}` }, `${d > 0 && !/^0(\.0+)?$/.test(txt) ? "+" : ""}${txt}${unit} vs avg`);
  };
  const sl = L.sleepSecs ? L.sleepSecs / 3600 : null;
  root.append(h("section", { class: "card" },
    h("div", { class: "hero" },
      h("div", { class: "ring-wrap" }, ring((sc ?? 0) / 100, color), h("div", { class: "ring-center" }, h("div", {}, h("b", {}, sc ?? "–"), h("span", {}, "Readiness")))),
      h("div", {},
        h("p", { class: "status" }, status),
        h("p", { class: "muted small", style: "margin:0" }, a.dayIsToday ? "Based on last night's HRV, resting HR and sleep vs your 28-day baseline." : "This morning's data hasn't synced yet – showing the latest day."),
        h("div", { style: "margin-top:10px" }, h("span", { class: "pill" }, icon("flag", "var(--pink)"), daysTo >= 0 ? `${daysTo} days to ${cfg.raceName}` : `${cfg.raceName} done`)))),
    h("div", { class: "stats" },
      h("div", { class: "stat" }, h("div", { class: "k" }, "HRV"), h("div", { class: "v" }, L.hrv ?? "–", h("small", {}, " ms")), delta(L.hrv, a.base.hrv, false, " ms")),
      h("div", { class: "stat" }, h("div", { class: "k" }, "Resting HR"), h("div", { class: "v" }, L.restingHR ?? "–", h("small", {}, " bpm")), delta(L.restingHR, a.base.rhr, true, "")),
      h("div", { class: "stat" }, h("div", { class: "k" }, "Sleep"), h("div", { class: "v" }, sl ? fmtDur(sl * 60).replace(" min", "m") : "–"), delta(sl, a.base.sleep, false, " h", 1)))));

  // ----- today's workout -----
  const wk = data.events.filter((e) => e.category === "WORKOUT");
  const todayW = wk.find((e) => e.start_date_local.slice(0, 10) === iso(today));
  const note = data.events.find((e) => e.category === "NOTE" && e.start_date_local.slice(0, 10) === iso(today) && /^coach/i.test(e.name || ""));
  root.append(h("div", { class: "section-title" }, "Today's session"));
  root.append(workoutCard(todayW, a, note));

  // ----- week strip -----
  root.append(h("div", { class: "section-title" }, "This week", h("small", {}, "tap a day")));
  const week = h("div", { class: "week" }); const detail = h("div", { style: "margin-top:12px" });
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i); const e = wk.find((x) => x.start_date_local.slice(0, 10) === iso(d));
    const type = e ? (/ride/i.test(e.type || "") ? "ride" : "run") : "rest";
    const btn = h("button", { class: "day" + (i === 0 ? " sel" : ""), onclick: () => {
      week.querySelectorAll(".day").forEach((x) => x.classList.remove("sel")); btn.classList.add("sel");
      detail.replaceChildren(i === 0 ? h("span") : workoutCard(e, a, null, d)); } },
      h("div", { class: "dn" }, i === 0 ? "Today" : WD[d.getDay()]), h("div", { class: "dd" }, d.getDate()),
      h("div", { class: "dot", style: `background:${e ? kindColor(e.name) : "var(--fill)"}` }, icon(type, e ? "#fff" : "var(--muted)")),
      h("div", { class: "dm" }, e ? fmtDur((e.moving_time || 0) / 60).replace(" min", "′") : "Rest"));
    week.append(btn);
  }
  root.append(week, detail);

  // ----- trends -----
  root.append(h("div", { class: "section-title" }, "Recovery trends", h("small", {}, "28 days")));
  const last = (arr, n = 28) => arr.slice(-n);
  const hb = a.base.hrv;
  root.append(h("section", { class: "card" },
    h("div", { class: "card-head" }, icon("wave", "var(--teal)"), "Heart rate variability", h("span", { class: "right" }, a.latest.hrv ? `${a.latest.hrv} ms` : "")),
    lineChart([{ values: last(a.hrv), color: "var(--teal)", area: true }], { band: hb ? [hb * 0.93, hb * 1.07] : null }),
    h("div", { class: "legend" }, h("span", {}, h("i", { style: "background:var(--fill)" }), "your normal range"))));
  root.append(h("div", { class: "grid2" },
    h("section", { class: "card" }, h("div", { class: "card-head" }, icon("bed", "var(--indigo)"), "Sleep"),
      h("div", { class: "big" }, a.base.sleep ? a.base.sleep.toFixed(1) : "–", h("small", {}, " h avg")), barChart(last(a.sleep, 14), { goal: 8, h: 60, w: 160 })),
    h("section", { class: "card" }, h("div", { class: "card-head" }, icon("heart", "var(--red)"), "Resting HR"),
      h("div", { class: "big" }, a.latest.restingHR ?? "–", h("small", {}, " bpm")), lineChart([{ values: last(a.rhr), color: "var(--red)" }], { h: 60, w: 160 }))));

  // ----- fitness -----
  const ctl = last(a.w.map((x) => x.ctl ?? null), 42), atl = last(a.w.map((x) => x.atl ?? null), 42);
  const c = a.latest.ctl, f = a.latest.atl;
  root.append(h("div", { class: "section-title" }, "Fitness & fatigue", h("small", {}, "6 weeks")));
  root.append(h("section", { class: "card" },
    h("div", { class: "grid2", style: "grid-template-columns:repeat(3,1fr);gap:8px" },
      statBox("Fitness", c != null ? Math.round(c) : "–", "var(--blue)"), statBox("Fatigue", f != null ? Math.round(f) : "–", "var(--purple)"),
      statBox("Form", c != null && f != null ? (c - f > 0 ? "+" : "") + Math.round(c - f) : "–", c - f >= -10 ? "var(--green)" : c - f >= -30 ? "var(--orange)" : "var(--red)")),
    lineChart([{ values: ctl, color: "var(--blue)", area: true }, { values: atl, color: "var(--purple)" }], { h: 100 }),
    h("div", { class: "legend" }, h("span", {}, h("i", { style: "background:var(--blue)" }), "Fitness (CTL)"), h("span", {}, h("i", { style: "background:var(--purple)" }), "Fatigue (ATL)"))));

  // ----- goals -----
  root.append(h("div", { class: "section-title" }, "Goals"));
  const tgtSec = parseTime(cfg.target), mpace = tgtSec / 42.195;
  const wkg = a.ftp / a.weight, goalW = parseFloat(cfg.wkg) || 5;
  const totalDays = Math.max(1, Math.round((raceDate - new Date("2026-12-01T00:00:00")) / 86400000));
  root.append(h("div", { class: "grid2" },
    h("section", { class: "card" }, h("div", { class: "card-head" }, icon("run", "var(--pink)"), "Marathon"),
      h("div", { class: "big" }, cfg.target.replace(/^0/, "")), h("div", { class: "muted small" }, `${fmtPace(mpace)} /km · ${raceDate.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`),
      h("div", { class: "progress" }, h("div", { style: `width:${Math.min(100, Math.max(2, 100 - (daysTo / totalDays) * 100)).toFixed(0)}%;background:var(--pink)` })),
      h("div", { class: "muted small" }, daysTo >= 14 ? `${Math.floor(daysTo / 7)} weeks to go` : daysTo >= 0 ? `${daysTo} days to go` : "Race done")),
    h("section", { class: "card" }, h("div", { class: "card-head" }, icon("bolt", "var(--orange)"), "FTP"),
      h("div", { class: "big" }, wkg.toFixed(2), h("small", {}, " W/kg")), h("div", { class: "muted small" }, `${Math.round(a.ftp)} W · goal ${goalW} (${Math.round(goalW * a.weight)} W)`),
      h("div", { class: "progress" }, h("div", { style: `width:${Math.min(100, (wkg / goalW) * 100).toFixed(0)}%;background:var(--orange)` })),
      h("div", { class: "muted small" }, `${Math.max(0, Math.round(goalW * a.weight - a.ftp))} W to go`))));

  // ----- recent -----
  const acts = [...data.activities].sort((x, y) => y.start_date_local.localeCompare(x.start_date_local)).slice(0, 6);
  if (acts.length) {
    root.append(h("div", { class: "section-title" }, "Recent"));
    root.append(h("section", { class: "card list" }, acts.map((x) => {
      const ride = /ride/i.test(x.type || ""); const d = new Date(x.start_date_local);
      return h("div", { class: "item" },
        h("div", { class: "badge", style: `background:${ride ? "var(--blue)" : "var(--green)"}` }, icon(ride ? "ride" : "run", "#fff")),
        h("div", { class: "meta" }, h("b", {}, x.name || x.type), h("span", { class: "muted small" }, `${WD[d.getDay()]} · ${fmtDur((x.moving_time || 0) / 60)}${x.distance ? ` · ${(x.distance / 1000).toFixed(1)} km` : ""}`)),
        h("div", { class: "num" }, h("b", {}, Math.round(x.icu_training_load || 0)), h("div", { class: "muted small" }, "load")));
    })));
  }
  $("#updated").textContent = (cfg.demo ? "Demo data · " : "") + "Updated " + new Date(data.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) + " · pull down to refresh";
}

function statBox(k, v, color) {
  return h("div", { class: "stat" }, h("div", { class: "k" }, k), h("div", { class: "v", style: `color:${color}` }, v));
}

function workoutCard(e, a, note, date) {
  if (!e) return h("section", { class: "card" },
    h("div", { class: "card-head" }, icon("rest", "var(--indigo)"), date ? date.toLocaleDateString(undefined, { weekday: "long" }) : "Rest day"),
    h("div", { class: "workout-title" }, "Rest & recover"), h("p", { class: "muted small", style: "margin:4px 0 0" }, "Sleep, eat well, maybe a walk. Adaptation happens now."));
  const ride = /ride/i.test(e.type || ""); const col = kindColor(e.name || "");
  const { blocks, notes } = parseSteps(e.description, a);
  const why = note ? (note.description || "").split("\n").filter(Boolean) : [];
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("span", { class: "dot", style: `width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:${col}` }, icon(ride ? "ride" : "run", "#fff")),
      ride ? "Ride" : "Run", h("span", { class: "right" }, fmtDur((e.moving_time || 0) / 60))),
    h("div", { class: "workout-title" }, e.name),
    blocks.length ? h("div", { class: "steps" }, blocks.map((b) => h("div", { class: "step-block" },
      b.title ? h("h4", {}, b.title, b.rep ? h("span", { class: "rep" }, `${b.rep}×`) : null) : null,
      b.steps.map((st) => h("div", { class: "step" }, h("span", { class: "bar", style: `background:${st.color}` }), h("span", { class: "dur" }, st.dur), h("span", { class: "tgt" }, st.tgt)))))) : null,
    notes.length ? h("p", { class: "muted small" }, notes.join(" ")) : null,
    why.length ? h("ul", { class: "why" }, why.map((x) => h("li", {}, x.replace(/^- /, "")))) : null);
}

function renderEmpty(msg) {
  const root = $("#content");
  root.replaceChildren(h("section", { class: "card empty" },
    h("img", { class: "logo", src: "icon-192.png", alt: "" }),
    h("h2", {}, "Your coach"),
    h("p", { class: "muted" }, msg || "Connect intervals.icu once. Your key stays on this iPhone."),
    h("div", { class: "row", style: "justify-content:center" },
      h("button", { class: "btn ghost", onclick: () => { cfg.demo = true; saveCfg(cfg); load(); } }, "Try demo"),
      h("button", { class: "btn", onclick: openSettings }, "Connect"))));
}

// ---------- flow ----------
async function load() {
  if (cfg.demo) return render(demoData());
  if (!cfg.athlete || !cfg.key) return renderEmpty();
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(LS.cache) || "null"); } catch {}
  if (cached) render(cached); else $("#content").replaceChildren(h("div", { class: "skeleton" }), h("div", { class: "skeleton" }));
  try {
    const data = await fetchAll();
    try { localStorage.setItem(LS.cache, JSON.stringify(data)); } catch {}
    render(data);
  } catch (err) {
    if (!cached) renderEmpty(err.message);
    else $("#updated").textContent = "Offline – showing saved data. " + err.message;
  }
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
  cfg.demo = false; saveCfg(cfg); $("#settings").close(); load();
});
$("#demo-btn").addEventListener("click", () => { cfg.demo = true; saveCfg(cfg); $("#settings").close(); load(); });
$("#forget-btn").addEventListener("click", () => { cfg.key = ""; cfg.demo = false; saveCfg(cfg); try { localStorage.removeItem(LS.cache); } catch {} $("#settings").close(); load(); });
$("#settings").addEventListener("click", (e) => { if (e.target.id === "settings") e.target.close(); });

// pull-to-refresh (simple)
let y0 = null;
window.addEventListener("touchstart", (e) => { y0 = window.scrollY === 0 ? e.touches[0].clientY : null; }, { passive: true });
window.addEventListener("touchend", (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 90) load(); y0 = null; }, { passive: true });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") load(); });

$("#date").textContent = today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(() => {});
load();
