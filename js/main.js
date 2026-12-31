(function () {
  'use strict';

  const S = window.SITE;
  const $ = s => document.querySelector(s);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---- content ----
  const link = ([label, href]) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>`;
  const media = m => {
    const alt = esc(m.label);
    let el;
    if (m.video) el = `<video class="film" src="${esc(m.video)}.mp4" poster="${esc(m.video)}.webp" width="1280" height="720" controls playsinline preload="${m.preload || 'none'}" aria-label="${alt}"></video>`;
    else if (m.clip) el = `<video class="clip" src="${esc(m.clip)}.mp4" poster="${esc(m.clip)}.webp" width="720" height="540" muted loop playsinline preload="none" aria-label="${alt}"${reduced ? ' controls' : ''}></video>`;
    else if (m.yt) el = `<a class="yt" data-yt="${esc(m.yt)}" href="https://www.youtube.com/watch?v=${esc(m.yt)}" target="_blank" rel="noopener" aria-label="Play ${alt}"><img src="${esc(m.poster)}" width="1280" height="720" loading="lazy" alt=""><span class="play" aria-hidden="true"></span></a>`;
    else {
      el = `<img src="${esc(m.img)}" width="${m.w}" height="${m.h}" loading="lazy" alt="${alt}">`;
      if (m.href) el = `<a href="${esc(m.href)}" target="_blank" rel="noopener">${el}</a>`;
    }
    return `<figure>${el}${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
  };
  const block = b => `<section id="${esc(b.id)}">
      <h2>${esc(b.name)}</h2>
      ${b.text ? `<p class="line">${esc(b.text)}${b.links ? ` <span class="links">${b.links.map(link).join('')}</span>` : ''}</p>` : ''}
      ${b.rows.map(([kind, ...items]) => `<div class="media ${kind}">${items.map(media).join('')}</div>`).join('')}
    </section>`;
  $('#blocks').innerHTML = S.blocks.map(block).join('');
  $('#also-list').innerHTML = S.also.map(([n, h, t]) => `<li>${link([n, h])}<span>${esc(t)}</span></li>`).join('');
  $('#awards-list').innerHTML = S.awards.map(([y, t]) => `<li><span class="when">${esc(y)}</span><span>${esc(t)}</span></li>`).join('');
  $('#background-list').innerHTML = S.background.map(([y, t]) => `<li><span class="when">${esc(y)}</span><span>${esc(t)}</span></li>`).join('');
  $('#year').textContent = new Date().getFullYear();

  // Clips play only while they are on screen.
  if (!reduced && window.IntersectionObserver) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) e.target.play().catch(() => { e.target.controls = true; });
      else e.target.pause();
    }), { threshold: 0.25 });
    document.querySelectorAll('video.clip').forEach(v => io.observe(v));
  }

  // One film with sound at a time.
  const films = [...document.querySelectorAll('video.film')];
  films.forEach(v => v.addEventListener('play', () => films.forEach(o => { if (o !== v) o.pause(); })));

  // YouTube videos load when pressed. Where embeds are blocked the link opens YouTube.
  document.addEventListener('click', e => {
    const a = e.target.closest('a.yt');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || document.documentElement.hasAttribute('data-no-embed')) return;
    e.preventDefault();
    films.forEach(v => v.pause());
    const f = document.createElement('iframe');
    f.className = 'yt';
    f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(a.dataset.yt)}?autoplay=1&rel=0`;
    f.title = a.getAttribute('aria-label').replace(/^Play /, '');
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    a.replaceWith(f);
    f.focus();
  });

  // ---- smooth scroll ----
  gsap.registerPlugin(ScrollTrigger);
  let lenis = null;
  if (!reduced && window.Lenis) {
    lenis = new Lenis({ lerp: 0.1 });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(t => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href');
    const el = id === '#top' ? 0 : document.querySelector(id);
    if (el === null) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(el, { offset: el === 0 ? 0 : -60, duration: 1.6 });
    else window.scrollTo({ top: el === 0 ? 0 : el.getBoundingClientRect().top + window.scrollY - 60, behavior: reduced ? 'auto' : 'smooth' });
  });

  // ---- ocean camera, driven by scroll ----
  const canvas = $('#ocean');
  const ocean = window.Ocean && Ocean.create(canvas);
  if (!ocean) document.body.classList.add('no-webgl');

  // [scrollY, camera height in metres, pitch in radians]
  let path = [];
  function buildPath() {
    const H = window.innerHeight;
    const contentTop = $('.content').getBoundingClientRect().top + window.scrollY;
    const end = Math.max(document.documentElement.scrollHeight - H, contentTop + H);
    path = [
      [0, 1.6, -0.025],
      [H * 0.55, 0.55, -0.06],
      [H * 0.92, -0.2, 0.04],
      [H * 1.45, -3.2, 0.95],
      [contentTop - H * 0.4, -14, 0.05],
      [end, -900, -0.03],
    ];
  }
  function cameraAt(y) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (y <= b[0]) {
        const t = smooth(clamp((y - a[0]) / Math.max(1, b[0] - a[0]), 0, 1));
        return [lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
      }
    }
    const l = path[path.length - 1];
    return [l[1], l[2]];
  }

  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  window.addEventListener('pointermove', e => {
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -((e.clientY / window.innerHeight) * 2 - 1);
  }, { passive: true });
  // a press on the open water drops a ring into it
  window.addEventListener('pointerdown', e => {
    if (!ocean || e.target.closest('a, button, video')) return;
    ocean.state.mouse[0] = mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    ocean.state.mouse[1] = mouse.y = -((e.clientY / window.innerHeight) * 2 - 1);
    ocean.state.drop = true;
  }, { passive: true });

  const nav = $('#nav'), gauge = $('#gauge'), gDepth = $('#gauge-depth'), gFill = $('#gauge-fill'), scrim = $('.hero-scrim');
  const cam = { y: 1.6, pitch: -0.025, init: false };
  const t0 = performance.now();

  function frame() {
    const sy = window.scrollY, H = window.innerHeight;
    const [ty, tp] = cameraAt(sy);
    if (!cam.init) { cam.y = ty; cam.pitch = tp; cam.init = true; }
    cam.y = lerp(cam.y, ty, reduced ? 1 : 0.12);
    cam.pitch = lerp(cam.pitch, tp, reduced ? 1 : 0.12);
    mouse.sx = lerp(mouse.sx, mouse.x, 0.04);
    mouse.sy = lerp(mouse.sy, mouse.y, 0.04);

    nav.classList.toggle('solid', sy > H * 0.8);
    gauge.classList.toggle('on', sy > H * 0.25);
    scrim.style.opacity = String(1 - clamp(sy / (H * 0.7), 0, 1));
    const d = Math.max(0, -cam.y);
    gDepth.textContent = d < 20 ? `${d.toFixed(1)} m` : `${Math.round(d).toLocaleString('en-US')} m`;
    gFill.style.height = `${clamp(sy / Math.max(1, document.documentElement.scrollHeight - H), 0, 1) * 100}%`;
    if (window.OceanSound) OceanSound.setDepth(-cam.y);

    if (!ocean) return;
    const t = (performance.now() - t0) / 1000 * (reduced ? 0.25 : 1) + 18;
    const st = ocean.state;
    st.cam[0] = Math.sin(t * 0.021) * 3.0;
    st.cam[1] = cam.y;
    st.cam[2] = t * 0.9;
    st.look[0] = mouse.sx * 0.07 + Math.sin(t * 0.05) * 0.015;
    st.look[1] = cam.pitch + mouse.sy * 0.035;
    st.mouse[0] = mouse.x; st.mouse[1] = mouse.y;
    const drawn = ocean.render(t);
    if (ocean.failed) document.body.classList.add('no-webgl');
    if (drawn && !canvas.classList.contains('on')) requestAnimationFrame(() => canvas.classList.add('on'));
  }

  $('#sound').addEventListener('click', e => {
    const on = !!(window.OceanSound && OceanSound.toggle(-cam.y));
    e.currentTarget.setAttribute('aria-pressed', String(on));
    e.currentTarget.textContent = on ? 'Sound on' : 'Sound off';
  });

  ScrollTrigger.addEventListener('refresh', buildPath);
  window.addEventListener('resize', buildPath);
  if (document.fonts) document.fonts.ready.then(() => ScrollTrigger.refresh());
  buildPath();
  gsap.ticker.add(frame);
})();
