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

  async function load(src) {
    const d = await (await fetch(src)).json(), bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
    return unpack(d, bytes);
  }
  function unpack(d, bytes) {
    const t = bytes(d.triangles);
    return { low: d.low, high: d.high, parts: d.parts, verts: bytes(d.vertices), index: d.wide ? new Uint32Array(t) : Uint32Array.from(new Uint16Array(t)) };
  }

  // Where things are painted, in a 2048 by 1024 picture. The same numbers are in the boat's shader.
  const ART = { name: [0, 0, 1536, 250], port: [0, 256, 900, 243], slate: [912, 256, 600, 410], card: [1536, 0, 512, 512], number: [0, 512, 900, 300], beam: [1536, 512, 512, 512] };

  // Lettering the way a sign painter does it: a block shade falling low and left, a gilded edge, then the letter.
  function letter(g, text, x, y, width, { fall = 13, edge = 9, fill = ['#24485a', '#0d2029'] } = {}) {
    g.save(); g.translate(x, y); g.scale(Math.min(1, width / g.measureText(text).width), 1); g.lineJoin = 'round'; g.textAlign = 'center';
    g.fillStyle = g.strokeStyle = '#a92c17'; g.lineWidth = edge;
    for (let i = fall; i > 0; i--) { if (i < fall * 0.45) g.fillStyle = g.strokeStyle = '#cf4424'; g.fillText(text, -i, i); g.strokeText(text, -i, i); }
    g.strokeStyle = '#e2ab42'; g.strokeText(text, 0, 0);
    const f = g.createLinearGradient(0, -160, 0, 6); f.addColorStop(0, fill[0]); f.addColorStop(1, fill[1]); g.fillStyle = f; g.fillText(text, 0, 0); g.restore();
  }
  function paint() {
    const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
    const g = c.getContext('2d'), face = (w, s, i = '') => `${i} ${w} ${s}px Besley, 'Besley Variable', Georgia, serif`;
    const inside = (r, f) => { g.save(); g.beginPath(); g.rect(...r); g.clip(); g.translate(r[0], r[1]); f(r[2], r[3]); g.restore(); };
    inside(ART.name, (w, h) => { g.font = face(800, 214); letter(g, 'Hi, I’m Omkar', w / 2 + 7, 190, w * 0.965); });
    inside(ART.port, (w, h) => { const fill = ['#fff4d2', '#e9cf94'];                                                                    // her owner to port of the rudder, her home to starboard
      g.font = face(800, 84); letter(g, 'Omkar', 205, 88, 330, { fall: 6, edge: 4, fill }); g.font = face(800, 56); letter(g, 'Mamidpalliwar', 205, 166, 360, { fall: 5, edge: 4, fill });
      g.font = face(800, 66); letter(g, 'Indianapolis', 696, 84, 350, { fall: 5, edge: 4, fill }); g.font = face(800, 56); letter(g, 'Indiana', 696, 166, 230, { fall: 5, edge: 4, fill });
    });
    inside(ART.slate, (w, h) => {
      g.fillStyle = '#263230'; g.fillRect(0, 0, w, h);
      g.globalAlpha = 0.05; g.fillStyle = '#fff'; for (let i = 0; i < 26; i++) g.fillRect((i * 137) % w - 60, (i * 89) % h, 190, 13);     // rubbed out and written over
      g.globalAlpha = 1; g.strokeStyle = g.fillStyle = '#ffffff'; g.lineCap = g.lineJoin = 'round'; g.lineWidth = 8;
      g.beginPath(); g.moveTo(150, 72); g.bezierCurveTo(118, 38, 106, 90, 101, 160); g.bezierCurveTo(96, 232, 88, 284, 48, 250); g.stroke();
      g.font = face(400, 112, 'italic'); g.fillText('x', 166, 196); g.fillText('dx', 296, 196); g.font = face(400, 58, 'italic'); g.fillText('2', 236, 142);
      g.lineWidth = 5; g.beginPath(); g.moveTo(330, 372); g.lineTo(330, 236); g.moveTo(312, 356); g.lineTo(560, 356); g.stroke();
      g.strokeStyle = '#6cf0c4'; g.lineWidth = 8; g.beginPath(); g.moveTo(330, 354); g.quadraticCurveTo(476, 348, 540, 236); g.stroke();
      g.globalAlpha = 0.35; g.lineWidth = 4; for (let i = 1; i < 8; i++) { const x = 330 + i * 25, y = 354 - Math.pow(i / 8.2, 2.4) * 110; g.beginPath(); g.moveTo(x, 354); g.lineTo(x, y); g.stroke(); }
    });
    inside(ART.card, (w) => {                                                                       // 32 points, boxed from north
      const m = w / 2; g.translate(m, m); g.fillStyle = '#f2e8cf'; g.beginPath(); g.arc(0, 0, m, 0, 7); g.fill();
      g.strokeStyle = '#1c2b33'; g.lineWidth = 3; for (const r of [246, 214]) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
      for (let i = 0; i < 72; i++) { g.save(); g.rotate(i * Math.PI / 36); g.beginPath(); g.moveTo(0, -246); g.lineTo(0, i % 2 ? -232 : -214); g.stroke(); g.restore(); }
      [[32, 92, 5.6], [16, 128, 8], [8, 168, 15], [4, 206, 26]].forEach(([n, r, b]) => { for (let i = 0; i < n; i++) { if (n > 4 && i % 2 === 0) continue; g.save(); g.rotate(i * 2 * Math.PI / n); for (const s of [-1, 1]) { g.fillStyle = s > 0 ? '#1c2b33' : n === 4 && i === 0 ? '#c23a20' : '#e4d4ac'; g.beginPath(); g.moveTo(0, -r); g.lineTo(s * b, -b * 1.6); g.lineTo(0, 0); g.closePath(); g.fill(); g.lineWidth = 1.5; g.stroke(); } g.restore(); } });
      g.fillStyle = '#c23a20'; g.beginPath(); g.moveTo(0, -212); g.bezierCurveTo(26, -186, 14, -170, 6, -160); g.lineTo(-6, -160); g.bezierCurveTo(-14, -170, -26, -186, 0, -212); g.fill();
    });
    inside(ART.number, (w, h) => { g.fillStyle = '#f0e4c8'; g.font = face(800, 270); g.textAlign = 'center'; g.fillText('OM 28', w / 2, 240, w * 0.98); });
    inside(ART.beam, (w) => {                                                                       // what Prism is showing on the sail
      const m = w / 2, now = new Date(); g.translate(m, m); g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 5;
      for (const r of [236, 150, 128, 106, 84]) { g.globalAlpha = r > 200 ? 1 : 0.55; g.beginPath(); g.arc(-44, 26, r > 200 ? 0.1 : r, 0, 7); g.stroke(); }
      g.globalAlpha = 1; g.lineWidth = 7; g.beginPath(); g.arc(0, 0, 238, 0, 7); g.stroke(); g.beginPath(); g.arc(-44, 26, 50, 0, 7); g.fill(); g.beginPath(); g.moveTo(128, -84); g.lineTo(120, 40); g.lineTo(62, 92); g.stroke(); g.beginPath(); g.arc(128, -90, 13, 0, 7); g.fill();
      g.font = `500 54px Besley, Georgia, serif`; g.textAlign = 'center'; g.fillText(now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, ''), 0, -148);
    });
    return c;
  }

  // Middle and reach of each thing, for the buttons laid over them.
  const THINGS = {
    scorpion: [[-1.05, 0.86, -0.92], 0.24], lead: [[-1.86, 0.42, -0.86], 0.24], lamp: [[-1.60, 0.78, -0.05], 0.22], compass: [[-0.34, 0.60, -0.30], 0.20],
    slate: [[0.42, 0.66, -0.42], 0.24], bell: [[0.72, 1.36, -0.16], 0.17], cactus: [[1.62, 1.36, -0.04], 0.34], signal: [[0.44, 4.66, -0.08], 0.56],
  };

  // Everything that moves: how the boat sits on the water, and what each part does.
  function rig(parts) {
    const at = [0, 0, 0], sp = { y: null, pitch: 0, roll: 0, vy: 0, vp: 0, vr: 0 }, spring = (x, v, goal, k, d, dt) => { v += ((goal - x) * k - v * d) * dt; return [x + v * dt, v]; };
    const kick = {}, hot = {}, fly = { pennant: 0, storm: 0 }; let swing = 0, vs = 0, lit = 1, drop = 0, clock = 0, ding = 0, vd = 0, walk = 0;
    const KEYS = Object.keys(THINGS), state = { at, level: 0, pose: I(), draws: [], lampAt: [0, 0, 0], lampCol: [0, 0, 0], warmAt: [0, 0, 0], warmCol: [0, 0, 0], lit: 1, wind: 1, glows: [] };
    const piv = n => parts[n].pivot;
    return {
      state, point: null, weather: 0,
      press(k) { kick[k] = 1; if (k === 'lead') drop = 1; if (k === 'scorpion') walk = 1; },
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
        at[0] = x; at[1] = sp.y; state.level = c; state.wind = 1 + W;
        state.pose = chain(move(x, sp.y, 0), turn('z', sp.pitch), turn('x', sp.roll));
        for (const k of KEYS) { hot[k] = (hot[k] || 0) + ((this.point === k ? 1 : 0) - (hot[k] || 0)) * (1 - Math.exp(-dt * 14)); kick[k] = (kick[k] || 0) * Math.exp(-dt * 2.6); }
        lit += ((this.point === 'lamp' || kick.lamp > 0.05 ? 1.7 : 1) - lit) * (1 - Math.exp(-dt * 6));
        drop *= Math.exp(-dt * 0.45); walk = Math.max(0, walk - dt * 0.45);
        for (const [k, on] of [['pennant', W === 1], ['storm', W === 2]]) fly[k] += ((on ? 1 : 0) - fly[k]) * (1 - Math.exp(-dt * 2.4));
        const D = state.draws; D.length = 0;
        const add = (part, m, h, tint, fine) => D.push({ part, m: m || I(), hot: h || 0, tint: tint || [1, 1, 1], fine: !!fine });
        const about = (p, ...ms) => chain(move(...p), ...ms, move(-p[0], -p[1], -p[2]));
        const wob = (k, f = 20) => Math.sin(clock * f) * (kick[k] || 0), yaw = Math.sin(clock * 0.43) * 0.018 * (1 + W) + sp.vr * 0.05, boom = about(piv('main'), turn('y', yaw));
        add('hull'); add('main', boom); add('jib'); add('rudder', about(piv('rudder'), turn('y', Math.sin(clock * 0.6) * 0.07 - sp.vp * 0.2))); add('gear', null, 0, null, true); add('reef', boom, 0, null, true); add('sheet', null, 0, null, true);
        add('burgee');
        for (const k of ['pennant', 'storm']) if (fly[k] > 0.02) add(k, chain(move(0, (fly[k] - 1) * 2.6, 0), about([piv(k)[0], 4.4, piv(k)[2]], size(Math.min(1, fly[k] * 1.4)))), hot.signal);
        add('lamp', about(piv('lamp'), turn('y', wob('lamp', 9) * 0.25)), hot.lamp);
        add('slate', about([piv('slate')[0], piv('slate')[1] - 0.24, piv('slate')[2]], turn('x', swing * 0.25 + wob('slate') * 0.10), turn('z', wob('slate', 17) * 0.05)), hot.slate);
        add('cactus', about(piv('cactus'), turn('z', swing * 0.10 + wob('cactus') * 0.10), size(1, 1 + 0.05 * hot.cactus + 0.07 * wob('cactus', 15), 1)), hot.cactus);
        // the bowl hangs level whatever the boat does, and the card keeps to north
        const level = -sp.pitch + Math.sin(clock * 2.1) * 0.012, across = -sp.roll + Math.cos(clock * 1.7) * 0.012;
        add('ring', about(piv('ring'), turn('x', across)), hot.compass, null, true); const bowl = chain(turn('x', across), turn('z', level));
        add('compass', about(piv('compass'), bowl), hot.compass, null, true); add('card', about(piv('card'), bowl, turn('y', 0.6 + Math.sin(clock * 0.31) * 0.08 + wob('compass', 6) * 0.9)), hot.compass, null, true);
        const go = Math.sin(Math.min(1, walk) * Math.PI) * 0.42;
        add('scorpion', chain(move(go, go * 0.02 + Math.abs(Math.sin(clock * 30)) * 0.012 * (walk > 0 ? 1 : 0), -Math.abs(go) * 0.03), about(piv('scorpion'), turn('y', Math.sin(clock * 0.8) * 0.05 + (walk > 0 ? Math.sin(clock * 26) * 0.05 : 0)), size(1 + 0.05 * hot.scorpion))), hot.scorpion);
        add('bell', about(piv('bell'), turn('z', ding)), hot.bell); add('clapper', about(piv('clapper'), turn('z', ding * 1.7 - vd * 0.02)), hot.bell, null, true);
        add('lead', chain(move(0, -1.3 * drop, 0), about(piv('lead'), turn('z', swing * 0.8), turn('x', -sp.roll * 0.6))), hot.lead);
        // lamps for the dark: one under the boom to see by, and the same warnings in lights
        const dark = night, on = (part, p, scale, tint) => { const q = piv(part); add(part, chain(move(...p), turn('z', -sp.pitch + swing), size(scale), move(-q[0], -q[1], -q[2])), 0, tint); };
        const G = state.glows; G.length = 0; const glow = (p, r, col) => G.push(...apply(state.pose, p), r, ...col);
        const under = [0.12, 1.33, 0.06]; on('lightA', under, 1.15, [1.9 * dark + 0.12, 1.15 * dark + 0.1, 0.5 * dark + 0.08]); glow(under, 1.5, [1.0, 0.62, 0.26]);
        const RED = [1.5, 0.10, 0.05], WHITE = [1.5, 1.25, 0.95], sig = [null, [RED, WHITE], [RED, RED]][W];
        if (dark > 0.3 && sig) sig.forEach((col, i) => { const p = [0.66, 4.30 - i * 0.30, -0.10]; on(i ? 'lightB' : 'lightA', p, 1.15, col.map(v => v * dark * 1.5)); glow(p, 1.1, col); });
        const lens = [-1.56, 0.87, -0.05]; glow(lens, 0.7, [0.25, 0.95, 0.7]);
        state.lampAt = apply(state.pose, lens); const g = (0.30 + 0.9 * night) * lit; state.lampCol = [0.42 * g, 0.94 * g, 0.77 * g]; state.lit = lit;
        state.warmAt = apply(state.pose, under); state.warmCol = [1.0 * dark, 0.56 * dark, 0.22 * dark];
        return state;
      },
      where(k) { return apply(state.pose, k === 'scorpion' ? [THINGS[k][0][0] + Math.sin(Math.min(1, walk) * Math.PI) * 0.42, THINGS[k][0][1], THINGS[k][0][2]] : THINGS[k][0]); },
    };
  }

  window.Boat = { load, unpack, paint, rig, art: ART, things: THINGS };
})();
