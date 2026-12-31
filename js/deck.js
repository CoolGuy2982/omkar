/*
 * The surface and the dive. Scrolling takes the camera from the boat, past the
 * waterline and down. The things on the boat are real buttons that follow the
 * drawing, so they work with a mouse, a finger and a keyboard alike.
 */
(() => {
  'use strict';

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = document.querySelector('#top'), canvas = document.querySelector('#ocean'), deck = document.querySelector('#deck');
  const mix = (a, b, t) => a + (b - a) * t, smooth = t => t * t * (3 - 2 * t), hold = (v, a, b) => Math.min(b, Math.max(a, v));

  // what each thing is called, and where it leads
  const THINGS = {
    cradle: ['Physics research', '#research', 'talk'],
    needle: ['Change the sea', () => set('sea', SEAS[(SEAS.indexOf(picked.sea) + 1) % 3])],
    scorpion: ['Robot scorpion', '#before', 'scorpion'],
    funnel: ['Sound the horn', () => window.OceanSound && OceanSound.horn()],
    board: ['CalcGPT', '#calcgpt', 'board'],
    lamp: ['Prism', '#prism', 'lamp'],
    cactus: ['Saguaro', '#saguaro', 'watch'],
    anchor: ['Everything', '#all'],
  };
  const SEA = { calm: { amp: 0.34, gloom: 0, rain: 0, bright: 1 }, choppy: { amp: 1.1, gloom: 0.12, rain: 0, bright: 1.05 }, stormy: { amp: 2, gloom: 0.92, rain: 1, bright: 1.75 } };
  const SKY = { afternoon: { sun: 0.5, exposure: 0.58, night: 0 }, sunset: { sun: 0.055, exposure: 0.62, night: 0 }, night: { sun: 0.14, exposure: 1.75, night: 1 } };
  const SEAS = Object.keys(SEA);

  // It opens at the time of day it is where you are.
  const hour = new Date().getHours();
  const picked = { sea: 'calm', sky: hour >= 8 && hour < 16 ? 'afternoon' : hour >= 20 || hour < 5 ? 'night' : 'sunset' };
  const goal = { ...SEA.calm, ...SKY[picked.sky] }, now = { ...goal };

  let sea = null, rig = null, id = 0, last = 0, clock = 18, W = 1, H = 1, bottom = 1, touring = 0;
  let drag = null, path = [], going = 0;
  const cam = { y: null, pitch: 0, dist: 9 }, orbit = { a: 0, v: 0 }, mouse = { x: 0, y: 0, sx: 0, sy: 0 }, ride = { y: 0 };

  // ---- the words that set the weather
  const words = kind => [...top.querySelectorAll(`[data-${kind}]`)];
  function set(kind, pick) {
    picked[kind] = pick;
    Object.assign(goal, (kind === 'sea' ? SEA : SKY)[pick]);
    words(kind).forEach(n => mark(n, n.dataset[kind] === pick));
    if (rig) rig.weather = SEAS.indexOf(picked.sea);
    wake();
  }
  const mark = (n, on) => { n.classList.toggle('on', on); n.classList.toggle('full', on); n.setAttribute('aria-pressed', on); };
  for (const kind of ['sea', 'sky']) { words(kind).forEach(n => wordButton(n, () => set(kind, n.dataset[kind]))); set(kind, picked[kind]); }
  words('sound').forEach(n => { wordButton(n, () => mark(n, !!(window.OceanSound && OceanSound.toggle(Math.max(0, -cam.y))))); mark(n, false); });

  // ---- moving down the page
  function dive(to, word) {
    const el = document.querySelector(to), y0 = scrollY, room = Math.max(0, (H - (el.querySelector('.stage') || el).offsetHeight) / 2);
    const y1 = to === '#top' ? 0 : Math.max(0, el.getBoundingClientRect().top + y0 - (innerWidth > 820 && to !== '#all' ? Math.min(room, H * 0.2) : 24));
    const land = () => { if (word) playWord(word); };
    cancelAnimationFrame(going);
    if (still) { scrollTo(0, y1); land(); return; }
    const time = hold(900 + Math.abs(y1 - y0) * 0.22, 1200, 2600), t0 = performance.now();
    const step = t => { const k = hold((t - t0) / time, 0, 1), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; scrollTo(0, mix(y0, y1, e)); if (k < 1) going = requestAnimationFrame(step); else land(); };
    going = requestAnimationFrame(step);
  }
  for (const e of ['wheel', 'touchstart', 'keydown']) addEventListener(e, () => cancelAnimationFrame(going), { passive: true });
  document.querySelector('[data-up]').addEventListener('click', e => { e.preventDefault(); dive('#top'); });

  // ---- the things
  const buttons = {};
  function press(k) {
    stopTour();
    rig.press(k); wake();
    const [, go, word] = THINGS[k];
    if (typeof go === 'function') go(); else setTimeout(() => dive(go, word), still ? 0 : 420);
  }
  function addThings() {
    for (const k in THINGS) {
      const b = document.createElement('button'), s = document.createElement('span');
      b.type = 'button'; b.className = 'thing'; s.textContent = THINGS[k][0]; b.append(s); deck.append(b); buttons[k] = b;
      b.addEventListener('click', () => { if (!drag || !drag.moved) press(k); });
      b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { stopTour(); show(k); } });
      b.addEventListener('pointerleave', () => { if (rig.point === k) show(null); });
      b.addEventListener('focus', () => { if (b.matches(':focus-visible')) { stopTour(); show(k); } });
      b.addEventListener('blur', () => { if (rig.point === k) show(null); });
    }
  }
  function show(k) { rig.point = k; for (const j in buttons) buttons[j].classList.toggle('on', j === k); }

  // Once, each thing says its name, so it's clear that they can be pressed.
  function tour() {
    if (still) return;
    const keys = Object.keys(THINGS); let i = 0;
    const next = () => { if (scrollY > H * 0.2) return stopTour(); if (i === keys.length) { show(null); touring = 0; return; } show(keys[i++]); touring = setTimeout(next, 620); };
    touring = setTimeout(next, 1500);
  }
  function stopTour() { if (touring) { clearTimeout(touring); touring = 0; show(null); } }

  // ---- turn the boat by dragging, touch the water by moving
  const point = e => { mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = 1 - e.clientY / innerHeight * 2; };
  top.addEventListener('pointerdown', e => { if (e.button || e.target.closest('a, #weather')) return; point(e); drag = { x: e.clientX, a: orbit.a, moved: false, id: e.pointerId, water: !e.target.closest('.thing') }; });
  addEventListener('pointermove', e => {
    point(e);
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; stopTour(); show(null); top.classList.add('held'); }
    if (drag.moved) { const a = drag.a + dx / Math.max(500, innerWidth) * 4.2; orbit.v = (a - orbit.a) * 30; orbit.a = a; wake(); }
  }, { passive: true });
  const up = e => { if (!drag || e.pointerId !== drag.id) return; if (!drag.moved && drag.water && e.type === 'pointerup' && sea) { sea.state.drop = true; wake(); } top.classList.remove('held'); const d = drag; setTimeout(() => { if (drag === d) drag = null; }); d.id = null; };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);

  // ---- the camera
  function measure() {
    W = innerWidth; H = top.offsetHeight;
    const first = document.querySelector('#prism').getBoundingClientRect().top + scrollY;
    bottom = Math.max(first + H, document.documentElement.scrollHeight - innerHeight);
    const asp = W / canvas.clientHeight, far = Math.max(9.3, 3.45 * 2 * sea.focal / asp), high = 1.7 + far * 0.105;
    // where the page is, then distance, height, and pitch, or null to keep the boat in view
    path = [
      [0, far, high, null], [H * 0.42, mix(far, 6.4, 0.7), 0.75, null], [H * 0.74, 5.4, -0.30, 0.05], [H * 1.14, 4.0, -3.5, 0.72],
      [first - H * 0.35, 4.6, -13, 0.12], [mix(first, bottom, 0.3), 5, -60, 0], [bottom, 5, -620, -0.03],
    ];
  }
  function place(y) {
    for (let i = 1; i < path.length; i++) if (y <= path[i][0] || i === path.length - 1) {
      const a = path[i - 1], b = path[i], t = smooth(hold((y - a[0]) / Math.max(1, b[0] - a[0]), 0, 1)), aim = p => p[3] === null ? Math.atan2(rig.state.at[1] * 0.6 + 1.62 - cam.y, cam.dist) - 0.012 : p[3];
      return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(aim(a), aim(b), t)];
    }
  }

  function frame(ms) {
    id = document.hidden ? 0 : requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (ms - last) / 1000)); last = ms;
    const step = dt * (still ? 0.25 : 1); clock += step;
    const ease = 1 - Math.exp(-dt * 1.6);
    for (const k in goal) now[k] = Math.abs(goal[k] - now[k]) < 1e-4 ? goal[k] : mix(now[k], goal[k], ease);
    const s = sea.state, x = clock * 0.9, water = (a, b) => sea.waterAt(a, b, clock, now.amp);
    Object.assign(s, { amp: now.amp, gloom: now.gloom, rain: now.rain, sun: now.sun, night: now.night, });
    const above = scrollY < H * 1.9;
    s.boat = above ? rig.update(x, step, water, Math.max(now.night, now.gloom * 0.5)) : null;

    if (!drag || !drag.moved || drag.id === null) { orbit.a += orbit.v * dt; orbit.v *= Math.exp(-dt * 2.6); }
    mouse.sx += (mouse.x - mouse.sx) * 0.05; mouse.sy += (mouse.y - mouse.sy) * 0.05;
    const swing = orbit.a + (still ? 0 : mouse.sx * 0.07 + Math.sin(clock * 0.13) * 0.025);
    if (cam.y === null) { cam.y = path[0][2]; cam.dist = path[0][1]; }
    const [d, y, p] = place(scrollY), go = still ? 1 : 1 - Math.exp(-dt * 8);
    cam.dist = mix(cam.dist, d, go); cam.y = mix(cam.y, y, go); cam.pitch = id && last && cam.set ? mix(cam.pitch, p, go) : p; cam.set = true;
    const cx = x - Math.sin(swing) * cam.dist, cz = -Math.cos(swing) * cam.dist;
    let cy = cam.y;
    if (above) {
      // stay dry on a big sea
      const w = water(cx, cz); ride.y = mix(ride.y, w * 0.5, 1 - Math.exp(-dt * 2));
      const k = hold((cam.y - 0.2) / 1.2, 0, 1); cy += ride.y * k + Math.max(0, now.amp - 0.4) * 0.55 * k;
      if (k === 1) cy = Math.max(cy, w + 0.7);
    }
    // eyes adjust to the dark up here, and settle again below
    s.exposure = mix(now.exposure * mix(1, now.bright, now.gloom), mix(0.6, 0.42, Math.max(now.night, now.gloom)), hold(0.3 - cy, 0, 1));
    s.cam = [cx, cy, cz];
    s.look = [swing, cam.pitch - (cy - cam.y) / cam.dist * 0.8 + (still ? 0 : mouse.sy * 0.015)];
    s.mouse = [mouse.x, mouse.y];
    const drawn = sea.render(clock);
    if (sea.failed) return lost();
    if (drawn && !canvas.classList.contains('on')) { canvas.classList.add('on'); tour(); }
    if (window.OceanSound) OceanSound.setDepth(-cy);
    if (scrollY < H) follow(s);
  }
  function wake() { if (!id && sea && !document.hidden) { last = performance.now(); id = requestAnimationFrame(frame); } }

  // Lay each button over its thing.
  function follow(s) {
    const b = sea.basis(), w = canvas.clientWidth, h = canvas.clientHeight, off = scrollY;
    for (const k in buttons) {
      const v = rig.where(k).map((x, i) => x - s.cam[i]), dot = a => v[0] * a[0] + v[1] * a[1] + v[2] * a[2], z = dot(b.f), r = Boat.things[k][1] * sea.focal * h / Math.max(z, 0.5), el = buttons[k];
      const x = w / 2 + dot(b.r) / z * sea.focal * h, y = h / 2 - dot(b.u) / z * sea.focal * h + off, R = Math.max(r, 21);
      el.style.width = el.style.height = `${(R * 2).toFixed(1)}px`;
      el.style.transform = `translate(${(x - R).toFixed(1)}px, ${(y - R).toFixed(1)}px)`;
      el.style.visibility = z > 0.5 ? '' : 'hidden';
    }
  }

  function lost() { cancelAnimationFrame(id); id = 0; sea = null; canvas.remove(); document.body.classList.add('no-boat'); }

  async function start() {
    try { await Promise.race([document.fonts.load("800 262px 'Schibsted Grotesk'", 'Hi, I’m Omkar'), new Promise(r => setTimeout(r, 2500))]); } catch (e) { /* the system face will do */ }
    sea = window.Ocean && Ocean.create(canvas, { boat: Boat.build(), paint: Boat.paint() });
    if (!sea) return lost();
    rig = Boat.rig(); rig.weather = SEAS.indexOf(picked.sea);
    addThings(); measure();
    addEventListener('resize', measure); addEventListener('load', measure); document.fonts.ready.then(measure);
    new ResizeObserver(measure).observe(document.querySelector('main'));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(id); id = 0; } else wake(); });
    wake();
  }
  start();
})();
