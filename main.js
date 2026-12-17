// ---------- basics (work without any of the motion below) ----------
document.getElementById('y').textContent = new Date().getFullYear();
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const root = document.documentElement;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = t => 1 - Math.pow(1 - t, 3);

// highlight the tab of the section in view
const tabs = $$('.tabbar a, .topbar nav a');
const io = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  tabs.forEach(t => t.classList.toggle('on', t.getAttribute('href') === '#' + e.target.id));
}), { rootMargin: '-45% 0px -50% 0px' });
$$('main > section[id], main#top').forEach(s => io.observe(s));

// project and sport videos: play only while on screen
const vo = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause()), { threshold: .4 });
$$('.media video').forEach(v => vo.observe(v));

// project filters ("Mechanical design", "Robotics", ...) and the links that set them
let afterFilter = () => {};
const allCards = $$('.cards .card'), filterBtns = $$('.filters button');
function setFilter(f) {
  allCards.forEach(c => c.classList.toggle('hide', f !== 'all' && !c.dataset.cat.split(' ').includes(f)));
  filterBtns.forEach(b => b.classList.toggle('on', b.dataset.filter === f));
  afterFilter();
}
$$('[data-filter]').forEach(b => b.addEventListener('click', () => setFilter(b.dataset.filter)));

// the 3D model is a big file: fetch it only when its section is getting close
const skate = document.getElementById('skate');
if (skate) { const lo = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { lo.disconnect(); import('./js/scene.js').catch(() => skate.classList.add('no-webgl')); } }, { rootMargin: '1800px' }); lo.observe(skate); }

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ringStage = document.querySelector('.ringstage'), ring = ringStage.querySelector('.gallery');
const panels = $$('figure', ring), ringCap = ringStage.querySelector('.ring-cap');
if (reduce) $$('video', ring).forEach(v => vo.observe(v));

// ---------- scroll-driven 3D ----------
if (!reduce) {
  root.classList.add('fx');
  const bar = document.querySelector('.topbar');
  const pageTop = el => { let y = 0; for (; el; el = el.offsetParent) y += el.offsetTop; return y; };

  // elements that swing in as they enter the screen
  const mark = (sel, kind, stagger = 0) => $$(sel).forEach((el, i) => { el.dataset.fx = kind; el.dataset.d = stagger ? (i % 4) * stagger : 0; });
  mark('main > section > .group-title', 'title');
  mark('main > section > .group:not(.travel):not(.skills), .highlight, .skill-row', 'rise');
  mark('.stat', 'pop', 70);
  mark('.pillar', 'rise', 60);
  mark('.tool', 'pop', 70);
  mark('.kicker, .allskills > summary', 'title');
  mark('.travel', 'map');
  mark('.film .screen', 'screen');
  const items = $$('[data-fx]').map(el => ({ el, top: 0, d: +el.dataset.d, last: -1 }));
  const pins = $$('[data-pin]').map(el => ({ el, top: 0, h: 0, last: -1 }));

  // projects deck
  const deck = document.querySelector('.deck'), track = deck.querySelector('.cards');
  let cards = $$('.card', track);
  const toggle = deck.querySelector('.deck-toggle');
  const count = Object.assign(document.createElement('span'), { className: 'count' });
  toggle.before(count);
  let travel = 0, centers = [];
  const setDeck = on => {
    deck.classList.toggle('on', on); deck.classList.toggle('grid', !on);
    toggle.textContent = on ? 'Show as grid' : 'Show as 3D deck'; toggle.setAttribute('aria-pressed', String(!on));
    if (!on) { deck.style.height = ''; track.style.transform = ''; allCards.forEach(c => { c.style.transform = ''; c.style.opacity = ''; }); }
    measure(); frame(true);
  };
  toggle.addEventListener('click', () => setDeck(!deck.classList.contains('on')));

  // sport ring
  const n = panels.length, step = 360 / n, turn = step * (n - 1);
  ringStage.classList.add('on');
  ring.style.setProperty('--step', step + 'deg'); ring.style.setProperty('--turn', turn + 'deg');
  panels.forEach((p, i) => p.style.setProperty('--i', i));
  let front = -1;

  let vh = innerHeight, vw = innerWidth, docH = 1;
  function measure() {
    vh = innerHeight; vw = document.documentElement.clientWidth;
    if (deck.classList.contains('on')) {
      deck.style.height = '';
      travel = Math.max(0, track.scrollWidth - vw);
      centers = cards.map(c => c.offsetLeft + c.offsetWidth / 2);
      deck.style.height = vh + travel + 'px';
    }
    const w = panels[0].offsetWidth;
    ring.style.setProperty('--r', Math.round(w / 2 / Math.tan(Math.PI / n) + 26) + 'px');
    items.forEach(it => { it.top = pageTop(it.el); });
    pins.forEach(p => { p.top = pageTop(p.el); p.h = p.el.offsetHeight; });
    docH = Math.max(1, document.documentElement.scrollHeight - vh);
  }

  let sy = scrollY, raf = 0, last = performance.now();
  function frame(force) {
    const target = scrollY, now = performance.now(), dt = Math.min(.1, (now - last) / 1000); last = now;
    sy += (target - sy) * (force === true ? 1 : 1 - Math.exp(-dt * 12));
    if (Math.abs(target - sy) < .4) sy = target;
    root.style.setProperty('--page', (sy / docH).toFixed(4));
    bar.style.borderBottomColor = sy > 40 ? 'var(--sep)' : 'transparent';

    for (const it of items) {
      const p = ease(clamp((sy + vh - it.top - it.d - vh * .04) / (vh * .42)));
      if (p !== it.last) { it.last = p; it.el.style.setProperty('--p', p.toFixed(3)); }
    }
    for (const pin of pins) {
      const s = clamp((sy - pin.top) / Math.max(1, pin.h - vh));
      if (s === pin.last) continue;
      pin.last = s; pin.el.style.setProperty('--s', s.toFixed(4));
      if (pin.el === deck && deck.classList.contains('on')) drawDeck(s);
      if (pin.el === ringStage) drawRing(s);
    }
    raf = sy === target ? 0 : requestAnimationFrame(frame);
  }
  function drawDeck(s) {
    const x = s * travel;
    track.style.transform = `translate3d(${-x.toFixed(1)}px,0,0)`;
    let best = 0, bd = 1e9;
    cards.forEach((c, i) => {
      const d = (centers[i] - x - vw / 2) / Math.min(vw, 900), a = Math.abs(d);
      if (a < bd) { bd = a; best = i; }
      if (a > 2.2) return;
      c.style.transform = `translateZ(${(-Math.min(a, 1) * 240).toFixed(0)}px) rotateY(${(clamp(d * 1.7, -1, 1) * -38).toFixed(1)}deg) scale(${(1.06 - Math.min(a, .5) * .12).toFixed(3)})`;
      c.style.opacity = (1 - clamp(a - .25, 0, 1) * .65).toFixed(2);
    });
    count.textContent = `${String(best + 1).padStart(2, '0')} / ${cards.length}`;
  }
  function drawRing(s) {
    const pos = s * (n - 1), f = clamp(Math.round(pos), 0, n - 1);
    panels.forEach((p, i) => {
      const a = Math.abs(i - pos);
      p.style.filter = `brightness(${(1 - clamp(a - .15, 0, 1.4) * .5).toFixed(2)})`;
    });
    if (f === front) return;
    front = f;
    panels.forEach((p, i) => { const v = p.querySelector('video'); if (v) Math.abs(i - f) <= 1 ? v.play().catch(() => {}) : v.pause(); });
    ringCap.innerHTML = `${panels[f].querySelector('figcaption').textContent}<small>${f + 1} / ${n}</small>`;
  }
  const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  addEventListener('scroll', kick, { passive: true });
  let rt = 0;
  const remeasure = () => { clearTimeout(rt); rt = setTimeout(() => { measure(); pins.forEach(p => p.last = -1); kick(); }, 80); };
  addEventListener('resize', remeasure);
  addEventListener('load', remeasure);
  new ResizeObserver(remeasure).observe(document.querySelector('main'));
  afterFilter = () => { cards = allCards.filter(c => !c.classList.contains('hide')); allCards.forEach(c => { c.style.transform = ''; c.style.opacity = ''; }); measure(); pins.forEach(p => p.last = -1); frame(true); };
  setDeck(true);

  // pointer: the portrait and (in grid view) the cards tilt towards it
  if (matchMedia('(hover: hover)').matches) {
    addEventListener('pointermove', e => {
      root.style.setProperty('--mx', (e.clientX / vw - .5).toFixed(3));
      root.style.setProperty('--my', (e.clientY / vh - .5).toFixed(3));
    }, { passive: true });
    [...allCards, ...$$('.pillar')].forEach(c => {
      c.addEventListener('pointermove', e => {
        if (c.classList.contains('card') && !deck.classList.contains('grid')) return;
        const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        c.style.transform = `perspective(900px) rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 10).toFixed(2)}deg) translateZ(10px)`;
      });
      c.addEventListener('pointerleave', () => { if (!c.classList.contains('card') || deck.classList.contains('grid')) c.style.transform = ''; });
    });
  }

  // numbers count up the first time they are seen (years are left alone)
  const co = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    co.unobserve(e.target);
    const node = e.target.firstChild, txt = node.textContent.trim(), end = parseFloat(txt.replace(/,/g, ''));
    if (!(node.nodeType === 3) || isNaN(end) || (end > 1900 && end < 2100 && !txt.includes(','))) return;
    const dec = (txt.split('.')[1] || '').length, t0 = performance.now();
    const tick = now => {
      const t = clamp((now - t0) / 1400), v = end * ease(t);
      node.textContent = dec ? v.toFixed(dec) : Math.round(v).toLocaleString('en-US');
      if (t < 1) requestAnimationFrame(tick); else node.textContent = txt;
    };
    requestAnimationFrame(tick);
  }), { threshold: .6 });
  $$('.num').forEach(el => co.observe(el));
}
