// 3D scenes for the landing page. Source file: bundle with
//   npx esbuild src/scene.js --bundle --minify --format=esm --outfile=js/scene.js
// The models are stylised, built from primitives in code (no CAD files are published).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------- shared helpers ----------
function setup(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(3, 5, 4); scene.add(key);
  const rim = new THREE.DirectionalLight(0x5aa0ff, 2.4); rim.position.set(-5, 2, -4); scene.add(rim);
  const warm = new THREE.DirectionalLight(0xff9a5a, .7); warm.position.set(4, -3, -2); scene.add(warm);
  return { renderer, scene, camera };
}
function fit(ctx) {
  const c = ctx.renderer.domElement, w = c.clientWidth, h = c.clientHeight;
  if (ctx.w !== w || ctx.h !== h) {
    ctx.w = w; ctx.h = h;
    ctx.renderer.setSize(w, h, false);
    ctx.camera.aspect = w / h; ctx.camera.updateProjectionMatrix();
  }
}
function progress(section) {
  const r = section.getBoundingClientRect();
  return clamp(-r.top / Math.max(1, r.height - innerHeight));
}
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
const rnd = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);

function materials() {
  const carbon = canvasTex(128, 128, (g, w) => {
    const n = 8, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = (i + j) % 4 < 2;
      const gr = k ? g.createLinearGradient(i * s, 0, i * s + s, 0) : g.createLinearGradient(0, j * s, 0, j * s + s);
      gr.addColorStop(0, '#0c0c0e'); gr.addColorStop(.5, '#3b3c42'); gr.addColorStop(1, '#0c0c0e');
      g.fillStyle = gr; g.fillRect(i * s, j * s, s, s);
    }
  }, [6, 18]);
  return {
    carbon: new THREE.MeshPhysicalMaterial({ map: carbon, roughness: .38, metalness: .25, clearcoat: 1, clearcoatRoughness: .08 }),
    anod: new THREE.MeshPhysicalMaterial({ color: 0x23252b, roughness: .32, metalness: .9 }),
    alu: new THREE.MeshPhysicalMaterial({ color: 0xc4c8cf, roughness: .26, metalness: 1 }),
    steel: new THREE.MeshPhysicalMaterial({ color: 0xdfe2e6, roughness: .14, metalness: 1 }),
    chrome: new THREE.MeshPhysicalMaterial({ color: 0xf4f6f8, roughness: .06, metalness: 1 }),
    sls: new THREE.MeshPhysicalMaterial({ color: 0xece9e3, roughness: .82, metalness: 0, sheen: .4 }),
    slsDark: new THREE.MeshPhysicalMaterial({ color: 0x2a2b2f, roughness: .78, metalness: 0 }),
    tire: new THREE.MeshPhysicalMaterial({ color: 0x0f0f11, roughness: .9 }),
    copper: new THREE.MeshPhysicalMaterial({ color: 0xd2803f, roughness: .3, metalness: 1 }),
    gold: new THREE.MeshPhysicalMaterial({ color: 0xe8c15a, roughness: .25, metalness: 1 }),
    accent: new THREE.MeshPhysicalMaterial({ color: 0x2997ff, roughness: .35, metalness: .2, emissive: 0x0a3a80, emissiveIntensity: .6 }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0x111827, roughness: .05, metalness: .1, clearcoat: 1, emissive: 0xff2a2a, emissiveIntensity: .35 }),
    brush: new THREE.MeshStandardMaterial({ color: 0x141416, roughness: .95 }),
  };
}
const cylX = (r, l, seg = 40, r2 = r) => new THREE.CylinderGeometry(r2, r, l, seg).rotateZ(-Math.PI / 2);
const cylZ = (r, l, seg = 40) => new THREE.CylinderGeometry(r, r, l, seg).rotateX(Math.PI / 2);
function mesh(geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; }
class Helix extends THREE.Curve {
  constructor(r, len, turns) { super(); this.r = r; this.len = len; this.turns = turns; }
  getPoint(t, o = new THREE.Vector3()) { const a = t * this.turns * TAU; return o.set(t * this.len, Math.cos(a) * this.r, Math.sin(a) * this.r); }
}
function shadowBlob() {
  const t = canvasTex(128, 128, (g, w) => {
    const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; return m;
}

// ---------- labels projected from 3D ----------
function labelLayer(el, items) {
  return items.map(it => {
    const d = document.createElement('div');
    d.className = 'lbl3d' + (it.down ? ' down' : '');
    d.innerHTML = `<div class="t"><b>${it.title}</b><span>${it.text}</span></div>`;
    el.appendChild(d); return d;
  });
}
const _v = new THREE.Vector3();
function placeLabel(div, world, camera, w, h, alpha) {
  _v.copy(world).project(camera);
  const x = (_v.x * .5 + .5) * w, y = (-_v.y * .5 + .5) * h;
  div.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  div.style.opacity = alpha.toFixed(3);
}

// ---------- scroll-driven text steps ----------
function stepper(stage) {
  const steps = [...stage.querySelectorAll('.step')].map(el => ({ el, a: +el.dataset.from, b: +el.dataset.to }));
  return p => steps.forEach(({ el, a, b }) => {
    const fadeIn = a <= 0 ? 1 : ss(a, a + .03, p), fadeOut = b >= 1 ? 1 : 1 - ss(b - .03, b, p);
    const o = Math.min(fadeIn, fadeOut);
    el.style.opacity = o.toFixed(3);
    el.style.translate = `0 ${((1 - fadeIn) * 40 - (1 - fadeOut) * 40).toFixed(1)}px`;
    el.style.pointerEvents = o > .5 ? 'auto' : 'none';
  });
}

// =====================================================================
// 1. Skating payload (rolling EMAT payload for the Voliro T)
// =====================================================================
function buildPayload(M) {
  const pay = new THREE.Group(), parts = [], wheels = [];
  const add = (obj, off, anchor) => {
    obj.userData.base = obj.position.clone(); obj.userData.off = V(...off);
    pay.add(obj); const p = { obj, anchor: anchor && V(...anchor) }; parts.push(p); return p;
  };

  // payload interface plate (drone side)
  const upi = new THREE.Group();
  upi.add(new THREE.Mesh(new RoundedBoxGeometry(.12, .82, .82, 4, .04), M.anod));
  upi.add(mesh(cylX(.2, .16, 48, .16), M.alu, .13));
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; upi.add(mesh(cylX(.02, .07, 12), M.gold, -.09, Math.cos(a) * .27, Math.sin(a) * .27)); }
  for (const [y, z] of [[.31, .31], [-.31, .31], [.31, -.31], [-.31, -.31]]) upi.add(mesh(cylX(.035, .03, 18), M.steel, .07, y, z));
  upi.add(mesh(new THREE.BoxGeometry(.02, .5, .03), M.accent, .065, 0, .37));
  add(upi, [-1.1, 0, 0], [0, .41, 0]);

  // carbon boom
  const boom = new THREE.Group();
  boom.add(mesh(cylX(.075, 1.8, 48), M.carbon, 1.1));
  boom.add(mesh(cylX(.09, .1, 40), M.alu, .25));
  add(boom, [-.4, 0, 0], [1.1, .075, 0]);

  // actuator: motor + printed cover around the end of the boom
  const motor = new THREE.Group();
  motor.add(mesh(cylX(.14, .3, 40), M.alu, 1.86));
  motor.add(mesh(cylX(.05, .08, 20), M.steel, 2.05));
  for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; motor.add(mesh(new THREE.BoxGeometry(.26, .012, .03).rotateX(a), M.anod, 1.86, Math.cos(a) * .142, Math.sin(a) * .142)); }
  add(motor, [0, -.8, 0], [1.86, -.14, 0]).down = true;
  const cover = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(.21, .19, .42, 56, 1, true).rotateZ(-Math.PI / 2), M.sls);
  shell.material = M.sls.clone(); shell.material.side = THREE.DoubleSide; shell.position.x = 1.88; cover.add(shell);
  cover.add(mesh(new THREE.TorusGeometry(.2, .015, 10, 56).rotateY(Math.PI / 2), M.slsDark, 2.09));
  add(cover, [0, .9, 0], [1.88, .21, 0]);

  // linear rails + compliance spring
  const rails = new THREE.Group();
  for (const z of [-.22, .22]) { rails.add(mesh(cylX(.022, .6, 20), M.steel, 2.28, 0, z)); rails.add(mesh(cylX(.045, .1, 24), M.slsDark, 2.08, 0, z)); }
  add(rails, [-.75, .62, 0], [2.0, .02, .22]);
  const spring = mesh(new THREE.TubeGeometry(new Helix(.11, .34, 7), 220, .014, 8), M.steel, 2.12);
  add(spring, [.3, -.5, 0], [2.29, -.12, 0]).down = true;

  // printed carriage
  const car = new THREE.Group();
  car.add(mesh(new RoundedBoxGeometry(.28, 1.06, .6, 5, .07), M.sls, 2.6));
  car.add(mesh(new THREE.BoxGeometry(.05, .9, .62), M.slsDark, 2.48));
  for (const y of [-.42, .42]) car.add(mesh(cylZ(.05, .64, 24), M.slsDark, 2.76, y));
  add(car, [.75, 0, 0], [2.6, .53, 0]);

  // EMAT probe
  const probe = new THREE.Group();
  probe.add(mesh(cylX(.15, .3, 56), M.anod, 2.76));
  probe.add(mesh(cylX(.155, .04, 56), M.alu, 2.64));
  probe.add(mesh(cylX(.13, .014, 56), M.copper, 2.915));
  probe.add(mesh(cylX(.15, .006, 56), M.tire, 2.926));
  const coil = mesh(new THREE.TorusGeometry(.085, .006, 8, 64).rotateY(Math.PI / 2), M.gold, 2.924); probe.add(coil);
  probe.add(mesh(cylX(.03, .25, 16), M.tire, 2.5, .08, .1));
  add(probe, [1.5, 0, 0], [2.93, -.15, 0]).down = true;

  // optical encoder + brush skirt
  const enc = new THREE.Group();
  enc.add(mesh(new RoundedBoxGeometry(.14, .16, .14, 3, .02), M.slsDark, 2.84, .33, 0));
  enc.add(mesh(cylX(.03, .02, 24), M.lens, 2.915, .33, 0));
  const bristle = new THREE.CylinderGeometry(.004, .004, .07, 4).rotateZ(-Math.PI / 2);
  const ib = new THREE.InstancedMesh(bristle, M.brush, 96), mtx = new THREE.Matrix4();
  for (let i = 0; i < 96; i++) {
    const t = i / 96, side = Math.floor(t * 4), u = (t * 4) % 1 - .5;
    const y = .33 + (side === 0 ? .085 : side === 2 ? -.085 : u * .17), z = side === 1 ? .085 : side === 3 ? -.085 : u * .17;
    ib.setMatrixAt(i, mtx.makeTranslation(2.935, y, z));
  }
  enc.add(ib);
  add(enc, [1.25, .5, 0], [2.86, .41, 0]);

  // axles and four wheels
  for (const y of [-.42, .42]) add(mesh(cylZ(.016, .92, 16), M.steel, 2.76, y), [.95, Math.sign(y) * .32, 0]);
  for (const y of [-.42, .42]) for (const z of [-.38, .38]) {
    const w = new THREE.Group(); w.position.set(2.76, y, z);
    const tire = new THREE.Mesh(new THREE.TorusGeometry(.155, .04, 18, 64), M.tire); w.add(tire);
    w.add(new THREE.Mesh(cylZ(.15, .07, 48), M.sls));
    w.add(new THREE.Mesh(cylZ(.045, .085, 32), M.steel));
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; w.add(mesh(cylZ(.025, .074, 16), M.slsDark, Math.cos(a) * .09, Math.sin(a) * .09)); }
    const p = add(w, [.95, Math.sign(y) * .32, Math.sign(z) * .42], y < 0 && z > 0 ? [2.76, -.6, .38] : null);
    if (p.anchor) p.down = true;
    wheels.push(w);
  }
  return { pay, parts, wheels };
}

const PAYLOAD_LABELS = [
  ['Payload interface', 'Swaps on and off the drone in seconds'],
  ['Carbon boom', 'Stiff and light, keeps the sensor clear of the rotors'],
  ['Actuator', 'Raises and lowers the probe'],
  ['Printed cover', 'Protects the drive'],
  ['Linear rails', 'Let the head float'],
  ['Compliance spring', 'Keeps the contact force steady'],
  ['SLS carriage', 'Printed nylon frame'],
  ['EMAT probe', 'Ultrasonic wall thickness, no couplant needed'],
  ['Optical encoder', 'Knows where every reading was taken'],
  ['SLS wheels', 'Roll the probe across steel'],
];

function steelWall() {
  const W = 256, H = 320;
  const base = document.createElement('canvas'); base.width = W; base.height = H;
  const g = base.getContext('2d');
  g.fillStyle = '#5d6168'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) { const v = 70 + rnd() * 60 | 0; g.fillStyle = `rgba(${v},${v + 3},${v + 8},.35)`; g.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 8, 1); }
  for (let i = 0; i < 28; i++) {
    const x = rnd() * W, y = rnd() * H, r = 4 + rnd() * 18, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(140,72,30,.55)'); gr.addColorStop(1, 'rgba(140,72,30,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  g.fillStyle = 'rgba(255,255,255,.07)'; for (let y = 0; y < H; y += 80) g.fillRect(0, y, W, 2);
  // thickness map strip (illustration): mostly sound plate with a corrosion patch
  const strip = document.createElement('canvas'); strip.width = W; strip.height = H;
  const s = strip.getContext('2d'), img = s.createImageData(W, H);
  const cmap = t => { // 0 = thin (red) .. 1 = nominal (blue)
    const stops = [[.86, .17, .2], [1, .58, .1], [.98, .86, .25], [.2, .78, .45], [.16, .56, 1]];
    const f = clamp(t) * 4, i = Math.min(3, f | 0), k = f - i, a = stops[i], b = stops[i + 1];
    return [lerp(a[0], b[0], k) * 255, lerp(a[1], b[1], k) * 255, lerp(a[2], b[2], k) * 255];
  };
  const x0 = W * .5 - W * .052, x1 = W * .5 + W * .052;
  for (let y = 0; y < H; y++) for (let x = Math.floor(x0); x < x1; x++) {
    const dy = (y - H * .42) / 22, dx = (x - W * .51) / 9, d2 = (y - H * .7) / 12;
    const t = .95 - .75 * Math.exp(-dy * dy - dx * dx) - .35 * Math.exp(-d2 * d2) + .05 * Math.sin(y * .4 + x);
    const [r, gg, b] = cmap(t), o = (y * W + x) * 4;
    img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 235;
  }
  s.putImageData(img, 0, 0);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const tex = new THREE.CanvasTexture(out); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const o = out.getContext('2d');
  let last = -1;
  const paint = (v0, v1) => { // v in [0,1] texture coords, painted from v0 (bottom) to v1
    const key = Math.round(v1 * H);
    if (key === last) return; last = key;
    o.drawImage(base, 0, 0);
    const yTop = (1 - v1) * H, yBot = (1 - v0) * H;
    if (yBot > yTop) o.drawImage(strip, 0, yTop, W, yBot - yTop, 0, yTop, W, yBot - yTop);
    tex.needsUpdate = true;
  };
  paint(0, 0);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: .6, metalness: .55, transparent: true, opacity: 0 });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 5).rotateY(-Math.PI / 2), mat);
  return { wall, paint };
}

function payloadScene() {
  const section = document.getElementById('voliro');
  const canvas = document.getElementById('payload3d');
  if (!section || !canvas) return;
  const ctx = setup(canvas), { scene, camera, renderer } = ctx, M = materials();
  const { pay, parts, wheels } = buildPayload(M);
  const rig = new THREE.Group(); scene.add(rig);
  pay.position.x = -1.5; rig.add(pay);
  const { wall, paint } = steelWall(); wall.position.x = 1.452; rig.add(wall);
  const blob = shadowBlob(); blob.scale.set(4.2, 1.6, 1); blob.position.y = -.95; rig.add(blob);

  const labeled = parts.filter(p => p.anchor);
  const divs = labelLayer(document.getElementById('payloadLabels'), labeled.map((p, i) => ({ title: PAYLOAD_LABELS[i][0], text: PAYLOAD_LABELS[i][1], down: p.down })));
  const steps = stepper(section);

  let target = 0, p = 0, t0 = performance.now(), visible = true, mx = 0, my = 0, smx = 0, smy = 0;
  addEventListener('pointermove', e => { mx = e.clientX / innerWidth - .5; my = e.clientY / innerHeight - .5; }, { passive: true });
  new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) loop(); }).observe(section);
  const world = new THREE.Vector3();

  function frame(now) {
    fit(ctx);
    target = progress(section);
    p = reduce ? target : lerp(p, target, .12);
    if (Math.abs(p - target) < 1e-4) p = target;
    const time = reduce ? 0 : (now - t0) / 1000;
    smx = lerp(smx, mx, .05); smy = lerp(smy, my, .05);
    steps(p);

    const mobile = ctx.w < 760;
    const explode = ss(.30, .44, p) * (1 - ss(.56, .63, p));
    const wallIn = ss(.70, .78, p), scan = ss(.78, .97, p);

    // orientation: spin with time + scroll, then settle facing the wall
    // one full turn into a steady 3/4 side view for the exploded view, idle spin otherwise
    const hold = ss(.28, .34, p) * (1 - ss(.60, .68, p));
    const az = lerp(.6, .3 + TAU, ss(0, .32, p)) + ss(.6, .72, p) * 1.2 + time * .12 * (1 - hold) * (1 - wallIn);
    const scanAz = .78;
    const azW = scanAz + ((((az - scanAz) % TAU) + TAU + Math.PI) % TAU - Math.PI);
    rig.rotation.y = lerp(azW, scanAz, wallIn) + smx * .25;
    rig.rotation.x = lerp(lerp(.32 + Math.sin(time * .5) * .04, .22, hold), .12, wallIn) + smy * .12;
    rig.rotation.z = lerp(-.08, 0, wallIn);
    rig.position.y = lerp(Math.sin(time * .8) * .04, 0, wallIn);
    const sy = lerp(-.9, .9, scan);
    pay.position.y = sy * wallIn;
    pay.position.x = -1.5 - .25 * (1 - wallIn);

    // explode the parts
    for (const { obj } of parts) obj.position.copy(obj.userData.base).addScaledVector(obj.userData.off, explode);
    for (const w of wheels) w.rotation.z = -pay.position.y / .19;

    // wall + B-scan trail
    wall.material.opacity = wallIn;
    wall.visible = wallIn > .001;
    blob.material.opacity = 1 - wallIn;
    paint(clamp((-.9 + 2.5) / 5), clamp((sy * (scan > 0 ? 1 : 0) + 2.5) / 5));

    // camera: framing shifts so the product sits beside the text
    const dist = mobile ? lerp(15, 23, explode) : lerp(8.4, 9.4, explode);
    camera.position.set(0, .3 + wallIn * .2, lerp(dist, mobile ? 12 : 6.8, wallIn));
    camera.lookAt(0, wallIn * sy * .35, 0);
    const textSide = 1 - ss(.27, .32, p) * (1 - ss(.58, .64, p)); // 0 while exploded
    if (mobile) camera.setViewOffset(ctx.w, ctx.h, 0, ctx.h * .17 * textSide, ctx.w, ctx.h);
    else camera.setViewOffset(ctx.w, ctx.h, -ctx.w * .25 * textSide, ctx.h * .09 * (1 - textSide), ctx.w, ctx.h);

    renderer.render(scene, camera);

    // labels follow their parts while exploded
    const la = ss(.38, .44, p) * (1 - ss(.54, .57, p));
    labeled.forEach((pt, i) => {
      world.copy(pt.anchor).addScaledVector(pt.obj.userData.off, explode);
      pay.localToWorld(world);
      placeLabel(divs[i], world, camera, ctx.w, ctx.h, la);
    });
  }
  let raf = 0;
  function loop() { cancelAnimationFrame(raf); const tick = now => { frame(now); if (visible) raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); }
  loop();
}

// =====================================================================
// 2. High-precision ratchet
// =====================================================================
function ratchetGear(N, r0, r1, depth) {
  const s = new THREE.Shape(), step = TAU / N;
  for (let i = 0; i < N; i++) {
    const a = i * step;
    const p0 = [Math.cos(a) * r0, Math.sin(a) * r0], p1 = [Math.cos(a + step * .78) * r1, Math.sin(a + step * .78) * r1];
    i ? s.lineTo(...p0) : s.moveTo(...p0);
    s.lineTo(...p1);
    s.lineTo(Math.cos(a + step * .82) * r0, Math.sin(a + step * .82) * r0);
  }
  s.closePath();
  const h = .2, hole = new THREE.Path(); hole.moveTo(-h, -h); hole.lineTo(h, -h); hole.lineTo(h, h); hole.lineTo(-h, h); hole.closePath(); s.holes.push(hole);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: .01, bevelThickness: .01, bevelSegments: 1, curveSegments: 4 }).translate(0, 0, -depth / 2);
}
function ratchetScene() {
  const section = document.getElementById('ratchet');
  const canvas = document.getElementById('ratchet3d');
  if (!section || !canvas) return;
  const ctx = setup(canvas), { scene, camera, renderer } = ctx, M = materials();
  const rig = new THREE.Group(); scene.add(rig);
  const parts = [];
  const add = (o, off) => { o.userData.base = o.position.clone(); o.userData.off = V(...off); rig.add(o); parts.push(o); return o; };
  const ext = (shape, depth, bevel = .03) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 48 }).translate(0, 0, -depth / 2);

  // handle: ring head + tapered beam
  const handle = new THREE.Group();
  const head = new THREE.Shape(); head.absarc(0, 0, 1.25, 0, TAU, false);
  const hh = new THREE.Path(); hh.absarc(0, 0, .97, 0, TAU, true); head.holes.push(hh);
  handle.add(new THREE.Mesh(ext(head, .4), M.chrome));
  const beam = new THREE.Shape();
  beam.moveTo(1.05, -.5); beam.lineTo(5.0, -.32); beam.absarc(5.0, 0, .32, -Math.PI / 2, Math.PI / 2, false); beam.lineTo(1.05, .5); beam.closePath();
  const bh = new THREE.Path(); bh.absarc(5.0, 0, .13, 0, TAU, true); beam.holes.push(bh);
  handle.add(new THREE.Mesh(ext(beam, .3), M.chrome));
  const grip = new THREE.Shape(); grip.moveTo(2.2, -.36); grip.lineTo(4.5, -.3); grip.lineTo(4.5, .3); grip.lineTo(2.2, .36); grip.closePath();
  handle.add(mesh(ext(grip, .34, .04), M.anod));
  add(handle, [0, 0, -1.1]);

  const gear = new THREE.Group();
  const teeth = mesh(ratchetGear(60, .86, .95, .3), M.steel); gear.add(teeth);
  gear.add(mesh(new THREE.BoxGeometry(.42, .42, .5), M.steel, 0, 0, -.38));
  gear.add(mesh(new THREE.SphereGeometry(.05, 16, 12), M.steel, .21, 0, -.5));
  add(gear, [0, 0, 0]);

  const pawlS = new THREE.Shape();
  pawlS.moveTo(-.95, -.38); pawlS.quadraticCurveTo(-1.12, 0, -.95, .38); pawlS.lineTo(-.9, .3); pawlS.lineTo(-.92, -.3); pawlS.closePath();
  add(mesh(ext(pawlS, .26, .01), M.gold), [-.9, 0, .7]);
  const spr = mesh(new THREE.TubeGeometry(new Helix(.04, .26, 8), 120, .008, 6), M.steel, -1.15, 0, 0); spr.rotation.z = Math.PI / 2; spr.position.y = -.13;
  add(spr, [-1.5, 0, 1.0]);

  const cover = new THREE.Group();
  const plateS = new THREE.Shape(); plateS.absarc(0, 0, 1.12, 0, TAU, false);
  const ph = new THREE.Path(); ph.absarc(0, 0, .26, 0, TAU, true); plateS.holes.push(ph);
  cover.add(mesh(ext(plateS, .05, .015), M.chrome, 0, 0, .26));
  const lever = new THREE.Shape(); lever.moveTo(-.2, .3); lever.lineTo(.2, .3); lever.lineTo(.12, .95); lever.lineTo(-.12, .95); lever.closePath();
  cover.add(mesh(ext(lever, .08, .02), M.accent, 0, 0, .34));
  add(cover, [0, 0, 1.3]);
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * TAU + .5, sc = new THREE.Group();
    sc.add(mesh(new THREE.CylinderGeometry(.07, .07, .04, 20).rotateX(Math.PI / 2), M.steel, 0, 0, .02));
    sc.add(mesh(new THREE.CylinderGeometry(.03, .03, .35, 12).rotateX(Math.PI / 2), M.steel, 0, 0, -.17));
    sc.position.set(Math.cos(a) * .85, Math.sin(a) * .85, .32);
    add(sc, [Math.cos(a) * .15, Math.sin(a) * .15, 2.0]);
  }
  const blob = shadowBlob(); blob.scale.set(6, 2.4, 1); blob.position.y = -1.6; scene.add(blob);

  const steps = stepper(section);
  let p = 0, visible = false, t0 = performance.now();
  new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) loop(); }).observe(section);
  function frame(now) {
    fit(ctx);
    const target = progress(section);
    p = reduce ? target : lerp(p, target, .12);
    const time = reduce ? 0 : (now - t0) / 1000;
    steps(p);
    const e = ss(.25, .55, p) * (1 - ss(.85, .98, p));
    for (const o of parts) o.position.copy(o.userData.base).addScaledVector(o.userData.off, e);
    // the gear clicks forward one tooth at a time
    const step = TAU / 60, k = time * 2.2, frac = k % 1;
    gear.rotation.z = (Math.floor(k) + ss(0, .25, frac)) * step;
    rig.rotation.set(-.95 + e * .35, .5 * Math.sin(time * .3) - .4 + p * 1.2, .55 - p * .5);
    rig.position.set(-2.2 + e * .6, .1, 0);
    const mobile = ctx.w < 760;
    camera.position.set(0, 1.2, mobile ? 24 : lerp(13.5, 15, e));
    camera.lookAt(0, 0, 0);
    if (mobile) camera.setViewOffset(ctx.w, ctx.h, 0, ctx.h * .24, ctx.w, ctx.h);
    else camera.setViewOffset(ctx.w, ctx.h, -ctx.w * .24, 0, ctx.w, ctx.h);
    renderer.render(scene, camera);
  }
  let raf = 0;
  function loop() { cancelAnimationFrame(raf); const tick = now => { frame(now); if (visible) raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); }
}

try { payloadScene(); ratchetScene(); document.documentElement.classList.add('webgl'); }
catch (err) { document.documentElement.classList.add('no-webgl'); console.warn(err); }
