/*
 * The boat. Its shape comes from assets/boat.json, which tools/boat.py builds
 * plank by plank. This file paints the lettering and moves the parts.
 */
(function () {
  'use strict';

  // ---- small matrix kit, columns first
  const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const move = (x, y, z) => { const m = I(); m[12] = x; m[13] = y; m[14] = z; return m; };
  const size = (x, y = x, z = x) => { const m = I(); m[0] = x; m[5] = y; m[10] = z; return m; };
  const turn = (axis, a) => { const c = Math.cos(a), s = Math.sin(a), m = I(), [i, j] = { x: [1, 2], y: [2, 0], z: [0, 1] }[axis]; m[i * 5] = c; m[j * 5] = c; m[i * 4 + j] = s; m[j * 4 + i] = -s; return m; };
  const chain = (...ms) => ms.reduce(mul);
  const apply = (m, p) => [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);

  async function load(src) { return unpack(await (await fetch(src)).json()); }
  // The file is packed small, see the end of tools/boat.py. This lays it out the way the graphics card wants it.
  function unpack(d) {
    const raw = atob(d.data), n = d.vertices, m = d.triangles * 3, buf = new ArrayBuffer(n * 24), v = new DataView(buf); let at = 0;
    const column = (bytes, put) => { let x = 0; for (let i = 0; i < n; i++) { let z = 0; for (let b = 0; b < bytes; b++) z |= raw.charCodeAt(at + b * n + i) << (8 * b); x += z & 1 ? -(z + 1 >> 1) : z >> 1; put(i * 24, x); } at += bytes * n; };
    const step = put => { let x = 0; for (let i = 0; i < n; i++) { x = x + raw.charCodeAt(at + i) & 255; put(i * 24, x); } at += n; };
    for (let k = 0; k < 3; k++) column(2, (o, x) => v.setUint16(o + k * 2, Math.round(x * 65535 / 16383), true));
    for (let k = 0; k < 3; k++) step((o, x) => v.setUint8(o + 8 + k, x));
    step((o, x) => v.setUint16(o + 6, x * 257, true));
    for (let i = 0; i < n; i++) { const [r, g, b, kind] = d.kinds[raw.charCodeAt(at + i)], o = i * 24; v.setUint8(o + 11, kind); v.setUint8(o + 12, r); v.setUint8(o + 13, g); v.setUint8(o + 14, b); } at += n;
    for (let k = 0; k < 2; k++) column(3, (o, x) => v.setFloat32(o + 16 + k * 4, x / 2048, true));
    const index = new Uint16Array(m); for (let i = 0, top = 0; i < m; i++) { const c = raw.charCodeAt(at + i) | raw.charCodeAt(at + m + i) << 8; index[i] = top - c; if (!c) top++; }
    return { low: d.low, high: d.high, parts: d.parts, verts: buf, index };
  }

  // Where things are painted, in a 2048 by 1024 picture. The same numbers are in the boat's shader.
  const ART = { name: [0, 0, 1536, 250], port: [0, 256, 900, 243], slate: [912, 256, 600, 410], desk: [0, 512, 600, 404] };

  function paint() {
    const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
    const g = c.getContext('2d'), face = (w, s) => `${w} ${s}px 'Schibsted Grotesk', system-ui, sans-serif`;
    const inside = (r, f) => { g.save(); g.beginPath(); g.rect(...r); g.clip(); g.translate(r[0], r[1]); f(r[2], r[3]); g.restore(); };
    g.textAlign = 'center';
    inside(ART.name, (w, h) => { g.font = face(800, 232); g.fillStyle = '#12303d'; g.fillText('Hi, I’m Omkar', w / 2, 196, w * 0.98); });
    inside(ART.port, (w, h) => {                                                                    // her owner to port of the rudder, her home to starboard
      g.fillStyle = '#fff2d2'; g.font = face(800, 82); g.fillText('Omkar', 205, 92, 350); g.font = face(600, 54); g.fillText('Mamidpalliwar', 205, 162, 370);
      g.font = face(800, 62); g.fillText('Indianapolis', 696, 92, 360); g.font = face(600, 54); g.fillText('Indiana', 696, 162, 260);
    });
    inside(ART.slate, (w, h) => {
      g.fillStyle = '#20302d'; g.fillRect(0, 0, w, h);
      g.strokeStyle = g.fillStyle = '#ffffff'; g.lineCap = g.lineJoin = 'round'; g.lineWidth = 13;
      g.beginPath(); g.moveTo(150, 66); g.bezierCurveTo(112, 26, 100, 82, 94, 166); g.bezierCurveTo(88, 250, 78, 306, 36, 266); g.stroke();
      g.textAlign = 'left'; g.font = face(500, 158); g.fillText('x', 170, 220); g.fillText('dx', 336, 220); g.font = face(500, 84); g.fillText('2', 262, 146);
      g.lineWidth = 8; g.beginPath(); g.moveTo(300, 378); g.lineTo(300, 262); g.moveTo(280, 362); g.lineTo(572, 362); g.stroke();
      g.strokeStyle = '#6cf0c4'; g.lineWidth = 12; g.beginPath(); g.moveTo(300, 360); g.quadraticCurveTo(470, 354, 552, 246); g.stroke();
    });
    inside(ART.desk, (w, h) => {                                                                    // what Prism is showing on the desk: piano keys, with the next one lit
      g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 9; const x0 = 40, y0 = 60, kw = (w - 80) / 8, kh = h - 120;
      for (let i = 0; i < 8; i++) { if (i === 4) { g.globalAlpha = 1; g.fillRect(x0 + i * kw, y0, kw, kh); } g.globalAlpha = 0.9; g.strokeRect(x0 + i * kw, y0, kw, kh); }
      g.globalAlpha = 1; for (const i of [1, 2, 4, 5, 6]) { g.fillStyle = '#fff'; g.fillRect(x0 + i * kw - kw * 0.27, y0, kw * 0.54, kh * 0.58); }
    });
    return c;
  }

  // Where each thing's name sits, and how far around it you can press. In metres: middle, half width, half height.
  const THINGS = {
    lamp: [[-1.52, 1.17, -0.10], 0.34, 0.50], scorpion: [[-0.86, 0.96, -0.30], 0.31, 0.35], slate: [[-0.20, 1.01, -0.28], 0.34, 0.41],
    cradle: [[0.43, 0.98, -0.30], 0.29, 0.37], cactus: [[1.40, 1.36, -0.12], 0.32, 0.42], bell: [[0.80, 1.45, -0.16], 0.13, 0.17],
  };

  // Everything that moves: how the boat sits on the water, and what each part does.
  function rig(parts) {
    const at = [0, 0, 0], sp = { y: null, pitch: 0, roll: 0, vy: 0, vp: 0, vr: 0 }, spring = (x, v, goal, k, d, dt) => { v += ((goal - x) * k - v * d) * dt; return [x + v * dt, v]; };
    const kick = {}, hot = {}, air = {}, fly = { pennant: 0, storm: 0 }; let swing = 0, vs = 0, lit = 1, clock = 0, ding = 0, vd = 0, walk = 0, tick = 0, knock = 0;
    const KEYS = Object.keys(THINGS), state = { at, level: 0, show: 1, pose: I(), draws: [], lampAt: [0, 0, 0], lampCol: [0, 0, 0], warmAt: [0, 0, 0], warmCol: [0, 0, 0], lit: 1, wind: 1, glows: [] };
    const piv = n => parts[n].pivot;
    return {
      state, point: null, weather: 0,
      press(k) { kick[k] = 1; if (k === 'cradle') knock = 1; if (k === 'scorpion') walk = 1; },
      // a small jump, so it is plain that a thing can be pressed
      hop(k) { air[k] = 1; },
      ring() { vd += 5.5; kick.bell = 1; },
      // x is where along the sea the boat is, water(x, z) the height of the sea there
      update(x, dt, water, night) {
        clock += dt;
        const W = this.weather, c = water(x, 0), b = water(x + 1.9, 0), s = water(x - 1.9, 0), l = water(x, -0.8), r = water(x, 0.8);
        const heel = [0.045, 0.085, 0.14][W] + Math.sin(clock * 0.7) * 0.012 * (1 + W), gy = c * 0.4 + (b + s) * 0.3, gp = Math.atan2(b - s, 3.8) * 0.85, gr = Math.atan2(r - l, 1.6) * -0.55 - heel;
        if (sp.y === null) { sp.y = gy; sp.pitch = gp; sp.roll = gr; }
        for (let i = 0, n = Math.max(1, Math.ceil(dt / 0.012)); i < n && dt > 0; i++) {
          const h = dt / n;
          [sp.y, sp.vy] = spring(sp.y, sp.vy, gy, 95, 15, h); [sp.pitch, sp.vp] = spring(sp.pitch, sp.vp, gp, 60, 10, h); [sp.roll, sp.vr] = spring(sp.roll, sp.vr, gr, 45, 7, h);
          [swing, vs] = spring(swing, vs, -sp.pitch - sp.vp * 0.10, 30, 1.4, h); [ding, vd] = spring(ding, vd, -sp.pitch, 60, 1.6, h);
        }
        sp.y = Math.max(gy - 0.25, Math.min(gy + 0.25, sp.y));
        at[0] = x; at[1] = sp.y; state.level = c; state.wind = 1 + W; state.show = 0.82 + 0.18 * Math.sin(clock * 1.9);
        state.pose = chain(move(x, sp.y, 0), turn('z', sp.pitch), turn('x', sp.roll));
        for (const k of KEYS) { hot[k] = (hot[k] || 0) + ((this.point === k ? 1 : 0) - (hot[k] || 0)) * (1 - Math.exp(-dt * 14)); kick[k] = (kick[k] || 0) * Math.exp(-dt * 2.6); air[k] = Math.max(0, (air[k] || 0) - dt * 1.35); }
        lit += ((this.point === 'lamp' || kick.lamp > 0.05 ? 1.7 : 1) - lit) * (1 - Math.exp(-dt * 6));
        tick += dt; knock *= Math.exp(-dt * 0.5); walk = Math.max(0, walk - dt * 0.45);
        for (const [k, on] of [['pennant', W === 1], ['storm', W === 2]]) fly[k] += ((on ? 1 : 0) - fly[k]) * (1 - Math.exp(-dt * 2.4));
        const D = state.draws; D.length = 0;
        const OF = { desk: 1, lamp: 1, scorpion: 2, crate: 2, fillS: 2, slate: 3, cradle: 4, fillC: 4, ballM: 4, ballL: 4, ballR: 4, cactus: 5, bell: 6, clapper: 6 };       // what belongs together, for the outlines
        const add = (part, m, h, tint, fine) => D.push({ part, m: m || I(), hot: h || 0, tint: tint || [1, 1, 1], fine: !!fine, pick: OF[part] || 0, unseen: part.startsWith('fill') });
        const about = (p, ...ms) => chain(move(...p), ...ms, move(-p[0], -p[1], -p[2]));
        const up = k => move(0, 0.03 * hot[k] + 0.10 * Math.abs(Math.sin(air[k] * Math.PI * 2)) * air[k], 0);
        const wob = (k, f = 20) => Math.sin(clock * f) * (kick[k] || 0), yaw = Math.sin(clock * 0.43) * 0.018 * (1 + W) + sp.vr * 0.05, boom = about(piv('main'), turn('y', yaw));
        add('hull'); add('main', boom); add('jib'); add('rudder', about(piv('rudder'), turn('y', Math.sin(clock * 0.6) * 0.07 - sp.vp * 0.2))); add('gear', null, 0, null, true); add('sheet', null, 0, null, true);
        add('burgee');
        for (const k of ['pennant', 'storm']) if (fly[k] > 0.02) add(k, chain(move(0, (fly[k] - 1) * 2.6, 0), about([piv(k)[0], 3.85, piv(k)[2]], size(Math.min(1, fly[k] * 1.4)))));
        add('desk', null, hot.lamp); add('lamp', about(piv('lamp'), up('lamp'), turn('y', wob('lamp', 9) * 0.25)), hot.lamp);
        add('slate', about([piv('slate')[0], piv('slate')[1] - 0.24, piv('slate')[2]], up('slate'), turn('x', swing * 0.25 + wob('slate') * 0.10), turn('z', wob('slate', 17) * 0.05)), hot.slate);
        add('cactus', about(piv('cactus'), up('cactus'), turn('z', swing * 0.10 + wob('cactus') * 0.10), size(1, 1 + 0.05 * hot.cactus + 0.07 * wob('cactus', 15), 1)), hot.cactus);
        // the end balls take turns, as they do
        const beat = Math.sin(tick * 4.4), far = 0.42 + 0.35 * knock; add('cradle', up('cradle'), hot.cradle); add('fillC', up('cradle'), hot.cradle); add('crate', null, hot.scorpion); add('fillS', null, hot.scorpion); add('ballM', up('cradle'), hot.cradle); add('ballL', about(piv('ballL'), up('cradle'), turn('z', -Math.max(0, beat) * far)), hot.cradle); add('ballR', about(piv('ballR'), up('cradle'), turn('z', Math.max(0, -beat) * far)), hot.cradle);
        const go = Math.sin(Math.min(1, walk) * Math.PI) * 0.09;
        add('scorpion', chain(up('scorpion'), move(go, Math.abs(Math.sin(clock * 30)) * 0.012 * (walk > 0 ? 1 : 0), -Math.abs(go) * 0.03), about(piv('scorpion'), turn('y', Math.sin(clock * 0.8) * 0.05 + (walk > 0 ? Math.sin(clock * 26) * 0.05 : 0)), size(1 + 0.05 * hot.scorpion))), hot.scorpion);
        add('bell', about(piv('bell'), turn('z', ding)), hot.bell); add('clapper', about(piv('clapper'), turn('z', ding * 1.7 - vd * 0.02)), hot.bell, null, true);
        // lamps for the dark: one under the boom to see by, and the same warnings in lights
        const dark = night, on = (part, p, scale, tint) => { const q = piv(part); add(part, chain(move(...p), turn('z', -sp.pitch + swing), size(scale), move(-q[0], -q[1], -q[2])), 0, tint); };
        const G = state.glows; G.length = 0; const glow = (p, r, col) => G.push(...apply(state.pose, p), r, ...col);
        const under = [-0.55, 1.675, 0.10]; on('lightA', under, 1.15, [1.9 * dark + 0.12, 1.15 * dark + 0.1, 0.5 * dark + 0.08]); glow(under, 1.5, [1.0, 0.62, 0.26]);
        const RED = [1.5, 0.10, 0.05], WHITE = [1.5, 1.25, 0.95], sig = [null, [RED, WHITE], [RED, RED]][W];
        if (dark > 0.3 && sig) sig.forEach((col, i) => { const p = [0.66, 3.74 - i * 0.30, -0.10]; on(i ? 'lightB' : 'lightA', p, 1.15, col.map(v => v * dark * 1.5)); glow(p, 1.1, col); });
        const lens = [-1.576, 1.388, 0.151]; glow(lens, 0.36, [0.55, 0.80, 1.0]);
        state.lampAt = apply(state.pose, lens); const g = (0.30 + 0.9 * night) * lit; state.lampCol = [0.42 * g, 0.94 * g, 0.77 * g]; state.lit = lit;
        state.warmAt = apply(state.pose, under); state.warmCol = [1.0 * dark, 0.56 * dark, 0.22 * dark];
        return state;
      },
      where: k => apply(state.pose, THINGS[k][0]),
    };
  }

  window.Boat = { load, unpack, paint, rig, art: ART, things: THINGS };
})();
