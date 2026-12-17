// keep the footer year current, and highlight the tab of the section in view
document.getElementById('y').textContent = new Date().getFullYear();
const tabs = [...document.querySelectorAll('.tabbar a, .topbar nav a')];
const io = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  tabs.forEach(t => t.classList.toggle('on', t.getAttribute('href') === '#' + e.target.id));
}), { rootMargin: '-45% 0px -50% 0px' });
document.querySelectorAll('main > section[id], main#top').forEach(s => io.observe(s));
// project videos: load and play only while on screen
const vo = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause()), { threshold: .4 });
document.querySelectorAll('.media video, .gallery video').forEach(v => vo.observe(v));
// fade sections in as they scroll into view
const ro = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); ro.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.reveal').forEach(el => ro.observe(el));
// cards tilt in 3D towards the pointer
if (matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
  document.querySelectorAll('.tilt').forEach(c => {
    c.addEventListener('pointermove', e => {
      const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      c.style.transform = `rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 10).toFixed(2)}deg) translateZ(10px)`;
    });
    c.addEventListener('pointerleave', () => { c.style.transform = ''; });
  });
}
// top bar turns frosted once the page scrolls
const bar = document.querySelector('.topbar');
const onScroll = () => bar.style.borderBottomColor = scrollY > 40 ? 'var(--sep)' : 'transparent';
addEventListener('scroll', onScroll, { passive: true }); onScroll();
