// The 3D stage for the ice skate end effector. Source file: after editing, rebuild with
//   npx esbuild src/scene.js --bundle --minify --format=esm --outfile=js/scene.js
// The meshes in media/skate/*.bin are simplified copies of the real STL files
// (16-bit positions + triangle indices), converted from the CAD exports with trimesh.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

async function loadMesh(name) {
  const buf = await (await fetch(`media/skate/${name}.bin`)).arrayBuffer();
  const dv = new DataView(buf), nv = dv.getUint32(0, true), nt = dv.getUint32(4, true);
  const lo = [0, 1, 2].map(i => dv.getFloat32(8 + i * 4, true)), hi = [0, 1, 2].map(i => dv.getFloat32(20 + i * 4, true));
  const q = new Uint16Array(buf, 32, nv * 3), pos = new Float32Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) pos[i] = lo[i % 3] + q[i] / 65535 * (hi[i % 3] - lo[i % 3]);
  const off = 32 + nv * 6, idx = nv < 65536 ? new Uint16Array(buf, off, nt * 3) : new Uint32Array(buf.slice(off), 0, nt * 3);
  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo = toCreasedNormals(geo, 0.7);
  geo.computeBoundingBox();
  return geo;
}

function init() {
  const section = document.getElementById('skate'), canvas = document.getElementById('skate3d');
  if (!section || !canvas) return;
  const animated = document.documentElement.classList.contains('fx');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .82;
  renderer.localClippingEnabled = true;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(28, 1, .1, 100);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; pm.dispose();
  const key = new THREE.DirectionalLight(0xffffff, 1.2); key.position.set(3, 5, 4); scene.add(key);
  const rim = new THREE.DirectionalLight(0x6ab8ff, 2.6); rim.position.set(-5, 1.5, -4); scene.add(rim);
  const warm = new THREE.DirectionalLight(0xffb27a, .5); warm.position.set(4, -3, -2); scene.add(warm);

  const rig = new THREE.Group(); scene.add(rig);
  const mats = {
    print: () => new THREE.MeshPhysicalMaterial({ color: 0xd6d2c8, roughness: .72, metalness: 0, side: THREE.DoubleSide }),
    skate: () => new THREE.MeshPhysicalMaterial({ color: 0x8e99a8, roughness: .32, metalness: .85 }),
    wheels: () => new THREE.MeshPhysicalMaterial({ color: 0x17191d, roughness: .55, clearcoat: .4 }),
    hardware: () => new THREE.MeshPhysicalMaterial({ color: 0xd5dae2, roughness: .2, metalness: 1 }),
  };
  const kinds = { skate: 'skate', wheels: 'wheels', hardware: 'hardware' };
  const M = {};  // name -> mesh, filled in as the files arrive
  const clipA = new THREE.Plane(), clipB = new THREE.Plane();
  const add = async name => {
    const mesh = new THREE.Mesh(await loadMesh(name), mats[kinds[name] || 'print']());
    mesh.visible = false; rig.add(mesh); M[name] = mesh; dirty = true;
  };
  // the light sheet that sweeps across when one version turns into the next
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(.95, 1.5).rotateY(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x7cc8ff, transparent: true, opacity: .07, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  sheet.add(new THREE.LineSegments(new THREE.EdgesGeometry(sheet.geometry), new THREE.LineBasicMaterial({ color: 0x9fd8ff })));
  sheet.visible = false; rig.add(sheet);

  // ---- text steps and labels ----
  const steps = [...section.querySelectorAll('.step')].map(el => ({ el, a: +el.dataset.from, b: +el.dataset.to }));
  const showSteps = p => steps.forEach(({ el, a, b }) => {
    const fi = a <= 0 ? 1 : ss(a, a + .025, p), fo = b >= 1 ? 1 : 1 - ss(b - .025, b, p), o = Math.min(fi, fo);
    el.style.opacity = o.toFixed(3); el.style.translate = `0 ${((1 - fi) * 40 - (1 - fo) * 40).toFixed(1)}px`;
    el.style.pointerEvents = o > .5 ? 'auto' : 'none';
  });
  const LABELS = [
    { on: 'v5', at: [.86, .1, 0], title: 'End effector', text: '3D-printed in one piece' },
    { on: 'v5', at: [-.25, .43, 0], title: 'Quick-release interface', text: 'Clicks onto the Voliro T' },
    { on: 'v5', at: [-.82, -.4, .12], title: '10 threaded inserts', text: 'The blade bolts on here', down: true },
    { on: 'skate', at: [.55, -.98, 0], title: 'Ice skate blade', text: '3D-scanned, so the mount fits exactly', down: true },
  ];
  const layer = document.getElementById('skateLabels');
  LABELS.forEach(l => {
    l.el = document.createElement('div'); l.el.className = 'lbl3d' + (l.down ? ' down' : '');
    l.el.innerHTML = `<div class="t"><b>${l.title}</b><span>${l.text}</span></div>`; layer.appendChild(l.el);
  });
  const v3 = new THREE.Vector3();

  // ---- frame ----
  let W = 0, H = 0, p = 0, dirty = true, visible = false, raf = 0, mx = 0, smx = 0, t0 = performance.now(), last = t0;
  const show = (name, on) => { if (M[name]) M[name].visible = on; return M[name]; };
  const clip = (name, plane) => { if (M[name]) M[name].material.clippingPlanes = plane ? [plane] : null; };
  const SEQ = ['v2', 'v4', 'solid', 'v5'];            // the versions, in the order they are shown
  const CUTS = [.655, .735, .80];                       // scroll positions of the three sweeps

  function frame(now) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w !== W || h !== H) { W = w; H = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true; }
    const r = section.getBoundingClientRect();
    const target = animated ? clamp(-r.top / Math.max(1, r.height - innerHeight)) : .1;
    const dt = Math.min(.1, (now - last) / 1000); last = now;
    const prev = p; p = animated ? lerp(p, target, 1 - Math.exp(-dt * 9)) : target; if (Math.abs(p - target) < 2e-4) p = target;
    const time = animated ? (now - t0) / 1000 : 0;
    smx = lerp(smx, mx, .06);
    if (animated) showSteps(p);
    const mobile = W < 760;

    const explode = ss(.17, .27, p) * (1 - ss(.44, .5, p));
    const solo = ss(.44, .52, p);                      // skate leaves, the bracket is alone
    const wheelsIn = ss(.88, .93, p);
    const hold = ss(.15, .2, p) * (1 - ss(.44, .5, p));  // steady view while the labels are up

    // which meshes are showing
    Object.values(M).forEach(m => { m.visible = false; m.material.clippingPlanes = null; });
    sheet.visible = false;
    const sk = show('skate', solo < 1);
    if (sk) { sk.position.y = -explode * .85 - solo * 2.2; sk.material.transparent = solo > 0; sk.material.opacity = 1 - solo; }
    if (p < CUTS[0] - .05) show('v5', true);
    else if (p >= .86) {
      const out = 1 - ss(.86, .9, p);
      if (out > 0) { const m = show('v5', true); if (m) m.scale.setScalar(out); }
      const m6 = show('v6', true); if (m6) m6.scale.setScalar(ss(.87, .92, p));
      for (const n of ['wheels', 'hardware']) { const m = show(n, wheelsIn > 0); if (m) { m.position.y = -(1 - wheelsIn) * 1.4; m.scale.setScalar(ss(.87, .92, p)); } }
    } else {
      // v5 -> v2 jump happens before the first sweep, then sweeps v2 -> v4 -> solid -> v5
      const pre = ss(CUTS[0] - .05, CUTS[0] - .02, p);
      if (pre < 1) { const m = show('v5', true); if (m) m.scale.setScalar(1 - pre); }
      let i = 0, t = 0;
      CUTS.forEach((c, k) => { const u = clamp((p - c) / .05); if (u > 0) { i = k; t = u; } });
      if (pre >= 1 || t > 0) {
        const a = SEQ[i], b = SEQ[i + 1], x = lerp(1.2, -1.2, ss(0, 1, t));
        if (t < 1) show(a, true); if (t > 0) show(b, true);
        if (M[a]) M[a].scale.setScalar(1); if (M[b]) M[b].scale.setScalar(1);
        if (t > 0 && t < 1) {
          rig.updateMatrixWorld();
          clipA.set(new THREE.Vector3(-1, 0, 0), x).applyMatrix4(rig.matrixWorld);   // keeps x < cut: the old version
          clipB.set(new THREE.Vector3(1, 0, 0), -x).applyMatrix4(rig.matrixWorld);   // keeps x > cut: the new one
          clip(a, clipA); clip(b, clipB);
          sheet.visible = true; sheet.position.set(x, .1, 0);
        }
      } else if (pre > 0) { const m = show('v2', true); if (m) m.scale.setScalar(pre); }
    }
    if (p < CUTS[0] - .05 && M.v5) M.v5.scale.setScalar(1);

    // pose: slow spin, a steady three-quarter view while exploded, upright close-up for the versions
    const steady = Math.max(hold, solo);              // no full turns while there is something to read
    const spin = time * .18;
    rig.rotation.y = lerp(-.55 + spin + p * 3.2, -.62 + Math.sin(time * .35) * .3 * solo, steady) + smx * .35;
    rig.rotation.x = lerp(.16, .1, hold);
    rig.rotation.z = lerp(-.1, 0, Math.max(hold, solo));
    rig.position.y = lerp(.32, .02, solo) + explode * .42 + Math.sin(time * .9) * .025 * (1 - hold);

    const dist = mobile ? lerp(11.5, 13.5, explode) : lerp(7.4, 9.6, explode);
    camera.position.set(0, .25, lerp(dist, mobile ? 12.5 : 6.8, solo));
    camera.lookAt(0, 0, 0);
    if (mobile) camera.setViewOffset(W, H, 0, H * .16, W, H);
    else camera.setViewOffset(W, H, -W * .2, 0, W, H);
    renderer.render(scene, camera);

    const la = ss(.24, .28, p) * (1 - ss(.41, .44, p));
    rig.updateMatrixWorld();
    LABELS.forEach(l => {
      const m = M[l.on]; if (!m) return;
      v3.set(...l.at).add(m.position); rig.localToWorld(v3); v3.project(camera);
      l.el.style.transform = `translate(${((v3.x * .5 + .5) * W).toFixed(1)}px,${((-v3.y * .5 + .5) * H).toFixed(1)}px)`;
      l.el.style.opacity = la.toFixed(3);
    });
    dirty = false;
    return animated || p !== prev;
  }
  const loop = () => { cancelAnimationFrame(raf); const tick = now => { const more = frame(now); if (visible && (more || dirty)) raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); };
  new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) loop(); }, { rootMargin: '200px' }).observe(section);
  addEventListener('pointermove', e => { mx = e.clientX / innerWidth - .5; }, { passive: true });
  addEventListener('resize', () => { dirty = true; if (visible) loop(); });

  // first what you see first, the rest in the background
  Promise.all([add('v5'), add('skate')]).then(() => {
    section.classList.add('ready'); if (visible) loop();
    if (animated) ['v2', 'v4', 'solid', 'v6', 'wheels', 'hardware'].reduce((q, n) => q.then(() => add(n)), Promise.resolve());
  });
}

try { init(); } catch (err) { document.getElementById('skate')?.classList.add('no-webgl'); console.warn(err); }
