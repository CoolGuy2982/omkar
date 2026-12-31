/*
 * The surface and the dive. Scrolling takes the camera from the boat, past the
 * waterline and down. The things on the boat are real buttons that follow the
 * drawing, so they work with a mouse, a finger and a keyboard alike.
 */
(() => {
  'use strict';

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = document.querySelector('#top'), canvas = document.querySelector('#ocean'), deck = document.querySelector('#deck'), ear = document.querySelector('#sound');
  const hover = matchMedia('(hover: hover)').matches;
  const mix = (a, b, t) => a + (b - a) * t, smooth = t => t * t * (3 - 2 * t), hold = (v, a, b) => Math.min(b, Math.max(a, v)), ramp = (a, b, v) => smooth(hold((v - a) / (b - a), 0, 1));

  // What each thing is called, and where it leads. The bell only rings.
  const THINGS = {
    lamp: ['Prism', '#prism', 'lamp'],
    scorpion: ['Scorpion', '#before', 'scorpion'],
    slate: ['CalcGPT', '#calcgpt', 'board'],
    cradle: ['Physics', '#research', 'poster'],
    cactus: ['Saguaro', '#saguaro', 'watch'],
    bell: ['Bell', strike],
  };
  const SEA = [{ amp: 0.34, gloom: 0, rain: 0, bright: 1 }, { amp: 1.1, gloom: 0.12, rain: 0, bright: 1.05 }, { amp: 2, gloom: 0.92, rain: 1, bright: 1.75 }];

  // Ship's bells: one for every half hour of a four hour watch, struck in pairs.
  // Press it while it's still ringing and it stops counting and gives one stroke a press.
  let due = [], struck = -1e9;
  function ring() { struck = performance.now(); if (rig) { rig.ring(); wake(); } if (window.OceanSound) OceanSound.bell(); }
  function strike() {
    const n = performance.now() - struck < 1600 ? 1 : bells();
    due.forEach(clearTimeout); due = []; ring();
    for (let i = 1; i < n; i++) due.push(setTimeout(ring, Math.floor(i / 2) * 1500 + (i % 2) * 420));
  }
  const bells = () => { const d = new Date(); return Math.floor(((d.getHours() % 4) * 60 + d.getMinutes()) / 30) || 8; };

  // The height of the sun in radians, starting where it is for you now. Below zero the moon has it.
  const hour = new Date().getHours() + new Date().getMinutes() / 60, sky = { sea: 0, up: 0 };
  sky.up = hour > 6 && hour < 18.5 ? 0.02 + 0.25 * Math.sin(Math.PI * (hour - 6) / 12.5) : -0.05 - 0.24 * Math.sin(Math.PI * ((hour + 5.5) % 24) / 11.5);
  const light = up => { const night = ramp(0.02, -0.10, up); return { sun: up > 0 ? Math.max(0.022, up) : 0.022 + Math.max(0, -up - 0.04) * 0.75, night, exposure: mix(0.60, 1.75, night) }; };
  const now = { ...SEA[0], up: sky.up };

  let sea = null, rig = null, id = 0, last = 0, clock = 18, W = 1, H = 1;
  let drag = null, path = [], going = 0, orb = null;
  const cam = { y: null, pitch: 0, dist: 9, side: 0 }, orbit = { a: 0, v: 0 }, mouse = { x: 0, y: 0, sx: 0, sy: 0 }, ride = { y: 0 };

  ear.addEventListener('click', () => ear.setAttribute('aria-pressed', !!(window.OceanSound && OceanSound.toggle(Math.max(0, -cam.y)))));

  // ---- moving down the page
  function dive(to, word) {
    const el = document.querySelector(to), y0 = scrollY, room = Math.max(0, (H - (el.querySelector('.stage') || el).offsetHeight) / 2);
    const y1 = to === '#top' ? 0 : Math.max(0, el.getBoundingClientRect().top + y0 - (innerWidth > 820 && to !== '#all' ? Math.min(room, H * 0.2) : 24));
    const land = () => { if (word) playWord(word); };
    cancelAnimationFrame(going);
    if (still) { scrollTo(0, y1); land(); return; }
    const time = hold(1500 + Math.abs(y1 - y0) * 0.26, 1600, 3600), t0 = performance.now();
    const step = t => { const k = hold((t - t0) / time, 0, 1), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; scrollTo(0, mix(y0, y1, e)); if (k < 1) going = requestAnimationFrame(step); else land(); };
    going = requestAnimationFrame(step);
  }
  for (const e of ['wheel', 'touchstart', 'keydown']) addEventListener(e, () => cancelAnimationFrame(going), { passive: true });
  document.querySelector('[data-up]').addEventListener('click', e => { e.preventDefault(); dive('#top'); });

  // ---- the things
  const buttons = {}, names = Object.keys(THINGS);
  // Until you have tried one, they take turns making a small jump.
  let told = still, turn = 0;
  setInterval(() => {
    if (told || !rig || !id || scrollY > H * 0.3) return;
    rig.hop(names[turn++ % names.length]);
  }, 1700);
  function press(k) {
    told = true; if (rig) { rig.press(k); wake(); }
    if (!hover) { show(k); setTimeout(() => { if (pointed === k) show(null); }, 1400); }
    const [, go, word] = THINGS[k];
    if (typeof go === 'function') go(); else setTimeout(() => dive(go, word), still ? 0 : 420);
  }
  function addSun() {
    orb = document.createElement('button'); orb.type = 'button'; orb.id = 'orb'; orb.setAttribute('role', 'slider'); orb.setAttribute('aria-label', 'Time of day'); orb.setAttribute('aria-valuemin', -100); orb.setAttribute('aria-valuemax', 100); deck.append(orb);
    orb.addEventListener('pointerdown', e => { if (e.button) return; e.stopPropagation(); e.preventDefault(); orb.focus({ preventScroll: true }); orb.setPointerCapture(e.pointerId); orb.held = now.up >= 0 ? 1 : -1; });
    orb.addEventListener('pointermove', e => { if (orb.held) { lift(orb.held * elevation(e.clientY)); wake(); } });
    for (const k of ['pointerup', 'pointercancel']) orb.addEventListener(k, () => { orb.held = 0; });
    orb.addEventListener('keydown', e => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); lift(sky.up + d * 0.04); wake(); } });
    lift(sky.up);
  }
  function addThings() {
    for (const k in THINGS) {
      const b = document.createElement('button');
      const s = document.createElement('span'); s.textContent = THINGS[k][0];
      b.type = 'button'; b.className = 'thing'; b.append(s); deck.append(b); buttons[k] = b;
      b.addEventListener('click', () => { if (!drag || !drag.moved) press(k); });
      b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(k); });
      b.addEventListener('pointerleave', () => { if (pointed === k) show(null); });
      b.addEventListener('focus', () => { if (b.matches(':focus-visible')) show(k); });
      b.addEventListener('blur', () => { if (pointed === k) show(null); });
    }
  }
  let pointed = null;
  function show(k) { if (k) told = true; pointed = k; if (rig) rig.point = k; for (const j in buttons) buttons[j].classList.toggle('on', j === k); }

  // ---- how the sea is, and what time it is: an icon each, that opens to the other choices
  const dials = [...top.querySelectorAll('.dial')].map(el => ({ el, now: el.querySelector('.now'), more: el.querySelector('.more'), choices: [...el.querySelectorAll('.more button')] }));
  const open = d => dials.forEach(o => { o.more.hidden = o !== d; o.now.setAttribute('aria-expanded', o === d); });
  function marks() {
    const at = [sky.sea, sky.up > 0.14 ? 0 : sky.up > -0.05 ? 1 : 2];
    dials.forEach((d, i) => { if (d.at === at[i]) return; d.at = at[i]; d.now.innerHTML = d.choices[at[i]].innerHTML; d.choices.forEach((b, n) => { b.hidden = n === at[i]; }); });
  }
  dials.forEach(d => {
    d.now.addEventListener('click', () => open(d.more.hidden ? d : null));
    d.choices.forEach(b => b.addEventListener('click', () => {
      if (b.dataset.sea) { sky.sea = +b.dataset.sea; if (rig) rig.weather = sky.sea; marks(); } else lift(+b.dataset.sky);
      open(null); d.now.focus({ preventScroll: true }); wake();
    }));
    d.el.addEventListener('keydown', e => { if (e.key === 'Escape' && !d.more.hidden) { open(null); d.now.focus(); } });
  });
  addEventListener('pointerdown', e => { if (!e.target.closest('.dial')) open(null); });

  // Take hold of the sun and pull it through the horizon, and the moon comes up.
  const elevation = y => sea.state.look[1] + Math.atan((canvas.clientHeight / 2 - y) / (sea.focal * canvas.clientHeight));
  function lift(up) {
    sky.up = hold(up, -0.34, 0.28); if (orb && orb.held) now.up = mix(now.up, sky.up, 0.6);
    marks();
    orb.setAttribute('aria-valuenow', Math.round(sky.up * 250)); orb.setAttribute('aria-valuetext', sky.up > 0.2 ? 'Midday' : sky.up > 0.1 ? 'Afternoon' : sky.up > -0.02 ? 'Sunset' : 'Night');
  }

  // ---- turn the boat by dragging, touch the water by moving
  const point = e => { mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = 1 - e.clientY / innerHeight * 2; };
  top.addEventListener('pointerdown', e => { if (e.button || !sea || e.target.closest('nav, #controls')) return; point(e); drag = { x: e.clientX, a: orbit.a, moved: false, id: e.pointerId, water: !e.target.closest('.thing') }; });
  addEventListener('pointermove', e => {
    point(e);
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; show(null); top.classList.add('held'); }
    if (drag.moved) { const a = drag.a + dx / Math.max(500, innerWidth) * 4.2; orbit.v = (a - orbit.a) * 30; orbit.a = a; wake(); }
  }, { passive: true });
  const up = e => { if (!drag || e.pointerId !== drag.id) return; if (!drag.moved && drag.water && e.type === 'pointerup' && sea) { sea.state.drop = true; wake(); } top.classList.remove('held'); const d = drag; setTimeout(() => { if (drag === d) drag = null; }); d.id = null; };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);

  // ---- the camera
  const FATHOM = 1.8288, BED = 20 * FATHOM;
  function measure() {
    W = innerWidth; H = top.offsetHeight;
    const at = el => el.getBoundingClientRect().top + scrollY, first = at(document.querySelector('#prism')), end = Math.max(first + H, document.documentElement.scrollHeight - innerHeight);
    // On a tall screen, come closer and let her bow run out of the picture, so the things on deck stay big enough to press.
    const asp = W / canvas.clientHeight, room = ramp(0.7, 1.2, asp), far = Math.max(7.4, mix(2.15, 3.45, room) * 2 * sea.focal / asp), high = 1.75 + far * 0.10;
    cam.side = -0.12 * (1 - room);
    // Where the page is, then distance, height, and pitch, or null to keep the boat in view.
    // Look up at her keel, come level in open water, and only then does the work arrive.
    const level = first - H * 0.92;
    path = [[0, far, high, null], [H * 0.40, mix(far, 6.0, 0.7), 0.78, null], [H * 0.72, 5.2, -0.30, 0.06], [mix(H * 0.72, level, 0.36), 4.3, -3.4, 0.66], [mix(H * 0.72, level, 0.55), 4.6, -4.8, 0.52], [level, 5.2, -5 * FATHOM + 1.2, 0]];
    // each section hangs at the mark it is named for
    for (const s of document.querySelectorAll('section[data-fathoms]')) path.push([at(s) - H * 0.2, 5.4, -s.dataset.fathoms * FATHOM, 0]);
    path.push([end, 5.4, -BED + 1.6, -0.24]);
    path = path.filter((p, i) => !i || p[0] > path[i - 1][0]);
  }
  function place(y) {
    for (let i = 1; i < path.length; i++) if (y <= path[i][0] || i === path.length - 1) {
      const a = path[i - 1], b = path[i], t = smooth(hold((y - a[0]) / Math.max(1, b[0] - a[0]), 0, 1)), aim = p => p[3] === null ? Math.atan2(rig.state.at[1] * 0.6 + mix(1.5, 1.66, hold((cam.y - 0.8) / 1.4, 0, 1)) - cam.y, cam.dist) - 0.012 : p[3];
      return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(aim(a), aim(b), t)];
    }
  }

  // Left alone, or deep down where little moves, 30 pictures a second are plenty.
  let stirred = 0; for (const e of ['pointermove', 'pointerdown', 'wheel', 'scroll', 'keydown', 'touchmove']) addEventListener(e, () => { stirred = performance.now(); }, { passive: true });
  function frame(ms) {
    id = document.hidden ? 0 : requestAnimationFrame(frame);
    if (sea) { sea.state.easy = ms - stirred > (cam.y < -5 ? 700 : 9000); if (sea.state.easy && ms - last < 30) return; }
    const dt = Math.min(0.05, Math.max(0, (ms - last) / 1000)); last = ms;
    const step = dt * (still ? 0.25 : 1); clock += step;
    const ease = 1 - Math.exp(-dt * 1.6), to = SEA[sky.sea];
    for (const k in to) now[k] = Math.abs(to[k] - now[k]) < 1e-4 ? to[k] : mix(now[k], to[k], ease);
    now.up = Math.abs(sky.up - now.up) < 1e-4 ? sky.up : mix(now.up, sky.up, 1 - Math.exp(-dt * (orb && orb.held ? 12 : 3)));
    const s = sea.state, x = clock * 0.9, water = (a, b) => sea.waterAt(a, b, clock, now.amp), lit = light(now.up);
    Object.assign(s, { amp: now.amp, gloom: now.gloom, rain: now.rain, sun: lit.sun, night: lit.night, floor: BED });
    const above = cam.y === null || cam.y > -14;
    if (above) s.boat = rig.update(x, step, water, Math.max(lit.night, now.gloom * 0.5)); else s.boat = null;

    if (!drag || !drag.moved || drag.id === null) { orbit.a += orbit.v * dt; orbit.v *= Math.exp(-dt * 2.6); }
    mouse.sx += (mouse.x - mouse.sx) * 0.05; mouse.sy += (mouse.y - mouse.sy) * 0.05;
    const swing = orbit.a + (still ? 0 : mouse.sx * 0.07 + Math.sin(clock * 0.13) * 0.025);
    if (cam.y === null) { cam.y = path[0][2]; cam.dist = path[0][1]; }
    const [d, y, p] = place(scrollY), go = still ? 1 : 1 - Math.exp(-dt * 8);
    cam.dist = mix(cam.dist, d, go); cam.y = mix(cam.y, y, go); cam.pitch = id && last && cam.set ? mix(cam.pitch, p, go) : p; cam.set = true;
    const aside = cam.side * hold(cam.y / 2, 0, 1), cx = x - Math.sin(swing) * cam.dist + Math.cos(swing) * aside, cz = -Math.cos(swing) * cam.dist - Math.sin(swing) * aside;
    let cy = cam.y;
    if (above) {
      // stay dry on a big sea
      const w = water(cx, cz); ride.y = mix(ride.y, w * 0.5, 1 - Math.exp(-dt * 2));
      const k = hold((cam.y - 0.2) / 1.2, 0, 1); cy += ride.y * k + Math.max(0, now.amp - 0.4) * 0.55 * k;
      if (k === 1) cy = Math.max(cy, w + 0.7);
    }
    // eyes adjust to the dark up here, and settle again below
    s.exposure = mix(lit.exposure * mix(1, now.bright, now.gloom), mix(0.6, 0.42, Math.max(lit.night, now.gloom)), hold(0.3 - cy, 0, 1));
    s.cam = [cx, cy, cz];
    s.look = [swing, cam.pitch - (cy - cam.y) / cam.dist * 0.8 + (still ? 0 : mouse.sy * 0.015)];
    s.mouse = [mouse.x, mouse.y];
    const drawn = sea.render(clock);
    if (sea.failed) return lost();
    if (drawn && !canvas.classList.contains('on')) canvas.classList.add('on');
    if (window.OceanSound) OceanSound.setDepth(-cy);
    if (scrollY < H) follow(s);
  }
  function wake() { stirred = performance.now(); if (!id && sea && !document.hidden) { last = performance.now(); id = requestAnimationFrame(frame); } }

  // Lay each button over its thing.
  function follow(s) {
    const b = sea.basis(), w = canvas.clientWidth, h = canvas.clientHeight, off = scrollY;
    for (const k in buttons) {
      const v = rig.where(k).map((x, i) => x - s.cam[i]), dot = a => v[0] * a[0] + v[1] * a[1] + v[2] * a[2], z = dot(b.f), px = sea.focal * h / Math.max(z, 0.5), el = buttons[k], [, rx, ry] = Boat.things[k];
      const x = w / 2 + dot(b.r) / z * sea.focal * h, y = h / 2 - dot(b.u) / z * sea.focal * h + off, X = Math.ceil(Math.max(rx * px, 22) / 3) * 3, Y = Math.ceil(Math.max(ry * px, 24) / 3) * 3;
      el.style.width = `${(X * 2).toFixed(1)}px`; el.style.height = `${(Y * 2).toFixed(1)}px`;
      el.style.transform = `translate(${(x - X).toFixed(1)}px, ${(y - Y).toFixed(1)}px)`;
      el.style.visibility = z > 0.5 ? '' : 'hidden';
    }
    const at = [Math.sin(0.32) * Math.cos(s.sun), Math.sin(s.sun), Math.cos(0.32) * Math.cos(s.sun)], on = a => at[0] * a[0] + at[1] * a[1] + at[2] * a[2], z = on(b.f);
    orb.style.visibility = z > 0.1 ? '' : 'hidden';
    orb.style.transform = `translate(${(w / 2 + on(b.r) / z * sea.focal * h).toFixed(1)}px, ${(h / 2 - on(b.u) / z * sea.focal * h + off).toFixed(1)}px)`;
  }

  // Without WebGL, or on a machine that can't keep up, the opening picture stands in. The things on it still work.
  const PICTURE = [{ w: 1800, h: 900, cam: [0, 2.49, 7.4], pitch: -0.115 }, { w: 800, h: 1600, cam: [-0.12, 3.08, 13.33], pitch: -0.118 }];
  function lost() {
    cancelAnimationFrame(id); id = 0; sea = rig = null; canvas.remove(); if (orb) orb.remove(); document.body.classList.add('no-boat'); document.documentElement.classList.add('plain');
    if (!buttons.lamp) addThings();
    const pin = () => {
      const p = PICTURE[+matchMedia('(max-aspect-ratio: 4/5)').matches], w = top.clientWidth, h = top.offsetHeight, k = Math.max(w / p.w, h / p.h), c = Math.cos(p.pitch), t = Math.sin(p.pitch); W = innerWidth; H = h;
      for (const key in buttons) {
        const [at, rx, ry] = Boat.things[key], v = [at[0] - p.cam[0], at[1] - p.cam[1], at[2] + p.cam[2]], z = v[1] * t + v[2] * c, s = 1.55 * p.h * k / z, el = buttons[key], X = Math.max(rx * s, 22), Y = Math.max(ry * s, 24);
        Object.assign(el.style, { width: `${X * 2}px`, height: `${Y * 2}px`, visibility: '', transform: `translate(${w / 2 + v[0] * s - X}px, ${h / 2 - (v[1] * c - v[2] * t) * s - Y}px)` });
      }
    };
    pin(); addEventListener('resize', pin);
  }

  async function start() {
    const [shape] = await Promise.all([Boat.load('assets/boat.json').catch(() => null), Promise.race([Promise.all([500, 600, 800].map(w => document.fonts.load(`${w} 100px 'Schibsted Grotesk'`))), new Promise(r => setTimeout(r, 2500))]).catch(() => 0)]);
    try { sea = shape && window.Ocean && Ocean.create(canvas, { boat: shape, paint: Boat.paint() }); } catch (e) { sea = null; }
    if (!sea) return lost();
    rig = Boat.rig(shape.parts);
    addSun(); addThings(); measure();
    addEventListener('resize', measure); addEventListener('load', measure); document.fonts.ready.then(measure);
    new ResizeObserver(measure).observe(document.querySelector('main'));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(id); id = 0; } else wake(); });
    wake();
  }
  window.Deck = { get live() { return !!sea; }, get night() { return sea ? Math.max(sea.state.night, sea.state.gloom * 0.7) : 0; } };
  start();
})();
