// Text behaves like a camera lens: lines are sharp near the middle of the
// screen and drift out of focus towards the top and bottom edges.
(() => {
  const els = [...document.querySelectorAll('.f')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;

  // a little grain on the paper
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d');
  const img = g.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = n;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const grain = document.querySelector('.grain');
  if (grain) grain.style.backgroundImage = `url(${c.toDataURL()})`;

  let ticking = false;
  function update() {
    ticking = false;
    const h = innerHeight;
    const focus = h * 0.48;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.bottom < -100 || r.top > h + 100) continue;
      const d = Math.abs(r.top + r.height / 2 - focus) / (h * 0.5);
      const k = Math.min(Math.max((d - 0.62) / 0.38, 0), 1);
      const e = k * k;
      el.style.filter = e > 0.01 ? `blur(${(e * 7).toFixed(2)}px)` : 'none';
      el.style.opacity = (1 - e * 0.85).toFixed(3);
    }
  }
  const request = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  addEventListener('scroll', request, { passive: true });
  addEventListener('resize', request);
  update();
})();
