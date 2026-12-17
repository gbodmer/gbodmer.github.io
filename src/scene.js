// The 3D stage for the ice-skateable payload. Source file: after editing, rebuild with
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
  };
  const kinds = { skate: 'skate' };
  const M = {};  // name -> mesh, filled in as the files arrive
  const add = async name => {
    const mesh = new THREE.Mesh(await loadMesh(name), mats[kinds[name] || 'print']());
    mesh.visible = false; rig.add(mesh); M[name] = mesh; dirty = true;
  };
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

    const explode = ss(.3, .44, p) * (1 - ss(.7, .8, p));
    const hold = ss(.28, .36, p) * (1 - ss(.7, .8, p));   // steady view while the labels are up
    show('v5', true);
    const sk = show('skate', true); if (sk) sk.position.y = -explode * .85;

    // pose: slow spin, and a steady three-quarter view while exploded
    const spin = time * .18;
    const end = ss(.78, .88, p);                       // last step: the other side, tilted to show the cut-outs
    rig.rotation.y = lerp(lerp(-.55 + spin + p * 3.2, -.62, hold), 2.45 + Math.sin(time * .4) * .3, end) + smx * .35;
    rig.rotation.x = lerp(lerp(.16, .1, hold), .34, end);
    rig.rotation.z = lerp(-.1, 0, hold);
    rig.position.y = .32 + explode * .42 + Math.sin(time * .9) * .025 * (1 - hold);

    const dist = mobile ? lerp(11.5, 13.5, explode) : lerp(7.4, 9.6, explode);
    camera.position.set(0, .25, dist);
    camera.lookAt(0, 0, 0);
    if (mobile) camera.setViewOffset(W, H, 0, H * .16, W, H);
    else camera.setViewOffset(W, H, -W * .2, 0, W, H);
    renderer.render(scene, camera);

    const la = ss(.42, .47, p) * (1 - ss(.66, .7, p));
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
  });
}

try { init(); } catch (err) { document.getElementById('skate')?.classList.add('no-webgl'); console.warn(err); }
