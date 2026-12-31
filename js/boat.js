/*
 * The boat, modelled in code. Metres, bow towards +x, y up, waterline at 0.
 * Everything you can press is a part of its own, so it can move by itself.
 */
(function () {
  'use strict';

  const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
  const C = Object.fromEntries(Object.entries({
    coral: '#ee5f3c', cream: '#f6ead2', wood: '#a8683a', dark: '#5b3520', deck: '#d9a76c', teal: '#1f6f78', roof: '#27566b',
    brass: '#d9a441', steel: '#c9ced1', iron: '#39434a', green: '#3f9a57', pot: '#c96f45', pink: '#ff8fb0', amber: '#d98a2b', slate: '#24403a', bulb: '#ffe2a0', glass: '#ffd890', mint: '#6cf0c4', black: '#1d2326',
  }).map(([k, v]) => [k, hex(v)]));

  // Surfaces the shader treats differently.
  const M = { plain: 0, hull: 1, deck: 2, window: 3, screen: 4, metal: 5, bulb: 6, cloth: 7 };

  // Where things are painted, in a 2048 by 1024 picture: x, y, w, h.
  const ART = { name: [0, 0, 2048, 300], board: [0, 320, 640, 460], table: [660, 320, 512, 512], dial: [1190, 320, 512, 512] };
  const uv = (r, u, v) => [(r[0] + u * r[2]) / 2048, (r[1] + (1 - v) * r[3]) / 1024];

  // ---- small matrix kit, columns first
  const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const move = (x, y, z) => { const m = I(); m[12] = x; m[13] = y; m[14] = z; return m; };
  const size = (x, y = x, z = x) => { const m = I(); m[0] = x; m[5] = y; m[10] = z; return m; };
  const turn = (axis, a) => { const c = Math.cos(a), s = Math.sin(a), m = I(), [i, j] = { x: [1, 2], y: [2, 0], z: [0, 1] }[axis]; m[i * 5] = c; m[j * 5] = c; m[i * 4 + j] = s; m[j * 4 + i] = -s; return m; };
  const chain = (...ms) => ms.reduce(mul);
  const apply = (m, p) => [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const lerp = (a, b, t) => a + (b - a) * t;

  function build() {
    const V = [], X = [], parts = {}, glows = [];
    let at = I();

    // a grid of points becomes a smooth surface
    function sheet(nu, nv, f, color, mat = 0, paint, out) {
      const base = V.length / 12, P = [], K = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(f(i / nu, j / nv));
      const id = (i, j) => j * (nu + 1) + i;
      const N = P.map(() => [0, 0, 0]);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const q = [id(i, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)];
        for (const [a, b, c] of [[q[0], q[1], q[2]], [q[1], q[3], q[2]]]) {
          const n = cross(sub(P[b], P[a]), sub(P[c], P[a]));
          if (Math.hypot(...n) < 1e-10) continue;
          [a, b, c].forEach(k => n.forEach((x, d) => { N[k][d] += x; }));
          K.push(a, b, c);
        }
      }
      // face outwards, whichever way round the grid was drawn
      const mid = [0, 1, 2].map(d => P.reduce((a, q) => a + q[d], 0) / P.length), way = out || (q => sub(q, mid));
      if (P.reduce((a, q, k) => { const w = way(q); return a + N[k][0] * w[0] + N[k][1] * w[1] + N[k][2] * w[2]; }, 0) < 0) N.forEach(n => n.forEach((x, d) => { n[d] = -x; }));
      // points that share a place share a normal, so seams don't show
      const same = new Map();
      P.forEach((p, k) => { const key = p.map(x => Math.round(x * 2e3)).join(); if (!same.has(key)) same.set(key, [0, 0, 0]); same.get(key).forEach((_, d, s) => { s[d] += N[k][d]; }); });
      P.forEach((p, k) => {
        const n = norm(same.get(p.map(x => Math.round(x * 2e3)).join())), i = k % (nu + 1), j = Math.floor(k / (nu + 1));
        const w = apply(at, p), wn = norm(sub(apply(at, p.map((x, d) => x + n[d])), w));
        const t = paint ? paint(i / nu, j / nv, p) : [-1, -1], c = typeof color === 'function' ? color(p) : color;
        V.push(...w, ...wn, ...c, t[0], t[1], mat);
      });
      K.forEach(k => X.push(base + k));
    }
    const put = (m, f) => { const old = at; at = mul(at, m); f(); at = old; };
    const part = (name, pivot, f) => { const start = X.length; f(); parts[name] = { start, count: X.length - start, pivot }; };

    // a profile [radius, height] spun around y, split where it has a hard corner
    function spin(profile, color, mat = 0, seg = 28, ribs = 0) {
      let run = [profile[0]];
      const ys = profile.map(q => q[1]), my = (Math.min(...ys) + Math.max(...ys)) / 2, out = q => [q[0], q[1] - my, q[2]];
      const flush = () => { if (run.length < 2) return; const r = run; sheet(seg, r.length - 1, (u, v) => { const k = Math.min(r.length - 1, Math.round(v * (r.length - 1))), a = -u * 2 * Math.PI, w = r[k][0] * (ribs ? 1 + 0.07 * Math.cos(a * ribs) : 1); return [w * Math.cos(a), r[k][1], w * Math.sin(a)]; }, color, mat, null, out); };
      for (let i = 1; i < profile.length; i++) {
        run.push(profile[i]);
        if (i === profile.length - 1) break;
        const a = sub(profile[i], profile[i - 1]), b = sub(profile[i + 1], profile[i]), dot = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
        if (dot < 0.72) { flush(); run = [profile[i]]; }
      }
      flush();
    }
    const arc = (cx, cy, r, a0, a1, n = 6) => Array.from({ length: n + 1 }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
    const Q = Math.PI / 2;
    const ball = (r, color, mat, seg = 18) => spin(arc(0, 0, r, -Q, Q, Math.ceil(seg * 0.55)).map(([a, b]) => [Math.max(0, a), b]), color, mat, seg);
    const capsule = (r, h, color, mat, ribs) => spin([...arc(0, r, r, -Q, 0, 4), ...arc(0, h - r, r, 0, Q, 6)].map(([a, b]) => [Math.max(0, a), b]), color, mat, ribs ? 48 : 18, ribs);
    // a cylinder with soft edges
    const drum = (r, h, e, color, mat, seg) => spin([[0, 0], ...arc(r - e, e, e, -Q, 0, 4), ...arc(r - e, h - e, e, 0, Q, 4), [0, h]], color, mat, seg);
    // a box with soft edges, centred on its own middle
    function block(w, h, d, r, color, mat = 0) {
      const half = [w / 2, h / 2, d / 2], S = [0, 0.12, 0.46, 1];
      const line = H => [...S.map(s => -H + r * s), ...S.slice().reverse().map(s => H - r * s)];
      for (let ax = 0; ax < 3; ax++) for (const sg of [-1, 1]) {
        const a = (ax + 1) % 3, b = (ax + 2) % 3, la = line(half[a]), lb = line(half[b]);
        sheet(7, 7, (u, v) => {
          const p = [0, 0, 0]; p[ax] = sg * half[ax]; p[a] = la[Math.round(u * 7)] * sg; p[b] = lb[Math.round(v * 7)];
          const q = p.map((x, i) => Math.max(-half[i] + r, Math.min(half[i] - r, x))), n = norm(sub(p, q));
          return q.map((x, i) => x + n[i] * r);
        }, color, mat);
      }
    }
    // a round rod through points
    function rod(points, r, color, mat = 0, seg = 8, shut = false) {
      const n = points.length, side = [];
      let up = null;
      for (let i = 0; i < n; i++) {
        const a = points[shut ? (i - 1 + n) % n : Math.max(0, i - 1)], b = points[shut ? (i + 1) % n : Math.min(n - 1, i + 1)], t = norm(sub(b, a));
        if (!up) up = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        const s = norm(cross(t, up)); up = norm(cross(s, t)); side.push([s, up]);
      }
      const R = typeof r === 'function' ? r : () => r;
      sheet(seg, shut ? n : n - 1, (u, v) => { const k = Math.round(v * (shut ? n : n - 1)), i = k % n, a = u * 2 * Math.PI, [s, p] = side[i], w = R(k / (n - 1)); return points[i].map((x, d) => x + w * (Math.cos(a) * s[d] + Math.sin(a) * p[d])); }, color, mat);
    }
    const circle = (r, n, f) => Array.from({ length: n }, (_, i) => { const a = i / n * 2 * Math.PI; return f(r * Math.cos(a), r * Math.sin(a)); });
    // a flat painted disc or card facing +y
    const disc = (r, art, mat, color = C.cream, up = 1) => sheet(36, 1, (u, v) => { const a = -u * 2 * Math.PI; return [v * r * Math.cos(a), 0, v * r * Math.sin(a)]; }, color, mat, (u, v) => { const a = -u * 2 * Math.PI; return uv(art, 0.5 + 0.5 * v * Math.cos(a), 0.5 - 0.5 * v * Math.sin(a) * up); }, () => [0, 1, 0]);

    // ---------------------------------------------------------------- hull
    const X0 = -2.55, X1 = 2.75, DRAFT = 0.55, DECK = 0.52;
    const wide = s => 1.16 * Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (s - 0.42) / 0.58), 2.3)), 0.62) * Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (0.2 - s) / 0.2), 2.4)), 0.5);
    const sheer = s => 0.92 + 0.80 * Math.pow(Math.max(0, (s - 0.35) / 0.65), 2.1) + 0.34 * Math.pow(Math.max(0, (0.35 - s) / 0.35), 2);
    const station = i => { const t = 0.5 - 0.5 * Math.cos(Math.PI * i); return lerp(i, t, 0.8); };
    // s along the boat, v from keel to rim, side -1 or 1
    function shell(s, v, side, inset = 0) {
      const a = v * Q, top = sheer(s), keel = -DRAFT * (1 - 0.75 * Math.pow(s, 5)) * (1 - 0.3 * Math.pow(1 - s, 6));
      const y = lerp(keel, top, Math.pow(1 - Math.cos(a), 0.92)), f = (y - keel) / (top - keel);
      const flare = lerp(1, 0.80 + 0.26 * f, Math.pow(s, 1.5));
      const z = Math.max(0, wide(s) * Math.pow(Math.sin(a), 0.62) * flare - inset);
      return [lerp(X0, X1, s) + 0.62 * f * Math.pow(s, 5) - 0.2 * f * Math.pow(1 - s, 8) - inset * (s - 0.5) * 1.4, y, z * side];
    }
    const NW = [-1.62, 1.72, 0.27, 0.80];       // where the greeting sits on the side: x from, to, y from, to
    part('hull', [0, 0, 0], () => {
      for (const side of [-1, 1]) sheet(56, 20, (u, v) => shell(station(side > 0 ? 1 - u : u), v, side), C.coral, M.hull, (u, v, p) => {
        const k = (p[0] - NW[0]) / (NW[1] - NW[0]), y = (p[1] - NW[2]) / (NW[3] - NW[2]);
        return uv(ART.name, side < 0 ? k : 1 - k, y);
      });
      // inside of the bulwark, the deck and the rim
      const vd = s => { let a = 0, b = 1; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (shell(s, m, 1)[1] < DECK) a = m; else b = m; } return a; };
      for (const side of [-1, 1]) sheet(56, 3, (u, v) => { const s = lerp(0.01, 0.985, station(side < 0 ? 1 - u : u)), lo = vd(s); return shell(s, lerp(lo * 0.97, 1, v), side, 0.07); }, C.cream, M.plain, null, q => [0, 0.2, -q[2]]);
      sheet(56, 10, (u, v) => { const s = lerp(0.01, 0.985, station(u)), p = shell(s, vd(s), 1, 0.05); return [p[0], DECK, lerp(1, -1, v) * p[2]]; }, C.deck, M.deck, null, () => [0, 1, 0]);
      const rim = [];
      for (let i = 0; i <= 56; i++) rim.push(shell(station(i / 56), 1, -1, 0.03));
      for (let i = 55; i > 0; i--) rim.push(shell(station(i / 56), 1, 1, 0.03));
      rod(rim, 0.085, C.wood, M.plain, 10, true);
      // a rubbing strip under the rim
      for (const side of [-1, 1]) rod(Array.from({ length: 50 }, (_, i) => { const s = lerp(0.03, 0.97, i / 49), p = shell(s, 0.94, side, -0.015); return p; }), 0.034, C.cream, M.plain, 8);
      // rudder and propeller, for when you look up from below
      put(chain(move(-2.5, -0.38, 0)), () => block(0.34, 0.62, 0.06, 0.028, C.dark));
      for (let i = 0; i < 3; i++) put(chain(move(-2.18, -0.42, 0), turn('x', i * 2.094), move(0, 0.13, 0), turn('y', 0.6)), () => block(0.03, 0.26, 0.13, 0.014, C.brass, M.metal));

      // ---- cabin
      put(move(-1.02, DECK, 0), () => {
        put(move(0, 0.56, 0), () => block(1.46, 1.20, 1.28, 0.20, C.cream));
        put(move(0, 0.10, 0), () => block(1.47, 0.20, 1.27, 0.05, C.teal));
        put(move(0.03, 1.17, 0), () => block(1.84, 0.19, 1.60, 0.092, C.roof));
        const port = (x, y, z, ry, r) => put(chain(move(x, y, z), turn('y', ry), turn('x', Q)), () => { rod(circle(r, 24, (a, b) => [a, 0.02, b]), 0.045, C.brass, M.metal, 7, true); spin([[r, 0.008], [0, 0.03]], C.glass, M.window); });
        for (const z of [-1, 1]) port(0.36, 0.70, z * 0.635, z < 0 ? Math.PI : 0, 0.185);
        // front windows
        for (const z of [-0.29, 0.29]) put(chain(move(0.725, 0.74, z)), () => { block(0.05, 0.40, 0.44, 0.022, C.teal); put(move(0.018, 0, 0), () => block(0.03, 0.31, 0.35, 0.014, C.glass, M.window)); });
        put(chain(move(-0.735, 0.52, 0)), () => { block(0.05, 0.94, 0.5, 0.024, C.wood); put(move(-0.035, 0, 0.17), () => ball(0.03, C.brass, M.metal, 10)); });
        // brass case of the barometer
        put(chain(move(-0.28, 0.68, -0.63), turn('x', -Q)), () => { drum(0.285, 0.07, 0.025, C.brass, M.metal, 36); put(move(0, 0.0705, 0), () => disc(0.238, ART.dial, M.plain, C.cream, -1)); });
      });

      // ---- mast, boom and rigging
      rod([[-0.08, DECK, 0], [-0.08, 2, 0], [-0.08, 3.72, 0]], t => 0.088 - 0.036 * t, C.wood, M.plain, 14);
      put(move(-0.08, 3.74, 0), () => ball(0.085, C.brass, M.metal, 14));
      rod([[-0.08, 2.5, 0], [0.7, 2.62, 0], [1.42, 2.72, 0]], t => 0.058 - 0.014 * t, C.wood, M.plain, 10);
      rod([[-0.08, 3.5, 0], [1.38, 2.74, 0]], 0.009, C.black, M.plain, 5);
      const sag = (a, b, d, n) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return a.map((x, k) => lerp(x, b[k], t) - (k === 1 ? 4 * d * t * (1 - t) : 0)); });
      const lines = [sag([-0.08, 3.66, 0], [3.2, 1.62, 0], 0.26, 22), sag([-0.08, 3.66, 0], [-2.62, 1.18, 0], 0.22, 20)];
      lines.forEach(l => rod(l, 0.008, C.black, M.plain, 5));
      lines.forEach(l => l.forEach((p, i) => { if (i % 2 === 1) glows.push(p[0], p[1] - 0.05, p[2], 0.55, 1.0, 0.72, 0.36); if (i % 2 === 1) put(move(p[0], p[1] - 0.05, p[2]), () => ball(0.052, C.bulb, M.bulb, 10)); }));

      // ---- what the things stand on
      put(move(1.36, DECK, 0), () => {
        spin([[0, 0], [0.24, 0], ...arc(0.22, 0.03, 0.03, 0, Q, 3), [0.06, 0.09], [0.05, 0.2], [0.05, 0.60], [0.12, 0.68], [0, 0.685]], C.wood);
        put(move(0, 0.68, 0), () => drum(0.47, 0.05, 0.02, C.cream, M.plain, 40));
        put(move(0, 0.732, 0), () => disc(0.45, ART.table, M.screen));
      });
      put(move(-2.12, DECK, 0), () => { spin([[0, 0], [0.17, 0], [0.215, 0.12], [0.225, 0.24], [0.215, 0.36], [0.17, 0.48], [0, 0.485]], C.wood); for (const y of [0.1, 0.38]) rod(circle(0.213, 24, (a, b) => [a, y, b]), 0.016, C.iron, M.metal, 6, true); });
      put(move(2.22, DECK, 0), () => put(move(0, 0.2, 0), () => block(0.52, 0.40, 0.52, 0.03, C.wood)));
    });

    // ---------------------------------------------------------------- things to press
    part('lamp', [1.36, 2.71, 0], () => {
      rod([[1.36, 2.71, 0], [1.36, 2.5, 0], [1.36, 2.28, 0]], 0.010, C.black, M.plain, 6);
      put(move(1.36, 1.86, 0), () => {
        spin([[0.34, 0], [0.335, 0.012], [0.11, 0.40], ...arc(0.09, 0.40, 0.02, 0, Q, 3), [0, 0.42]], C.cream, M.plain, 40);
        spin([[0, 0.38], [0.10, 0.38], [0.325, 0.004]], C.mint, M.bulb, 40);
        rod(circle(0.337, 40, (a, b) => [a, 0.004, b]), 0.012, C.brass, M.metal, 6, true);
        put(move(0, 0.42, 0), () => drum(0.045, 0.06, 0.012, C.brass, M.metal, 14));
        put(move(0, 0.2, 0), () => ball(0.06, C.mint, M.bulb, 12));
      });
    });
    part('board', [0.42, DECK, 0], () => {
      put(chain(move(0.42, 1.24, -0.06), turn('x', 0.16)), () => {
        block(0.80, 0.62, 0.05, 0.022, C.wood);
        sheet(1, 1, (u, v) => [lerp(-0.35, 0.35, u), lerp(-0.26, 0.26, v), -0.0262].map((x, i) => i === 1 ? -x : x), C.slate, M.plain, (u, v) => uv(ART.board, u, 1 - v), () => [0, 0, -1]);
        put(move(0, -0.33, -0.05), () => block(0.62, 0.03, 0.09, 0.012, C.wood));
        put(move(0.12, -0.305, -0.06), () => block(0.09, 0.022, 0.022, 0.009, C.cream));
      });
      for (const x of [0.13, 0.71]) rod([[x, DECK, -0.22], [x, 1.0, -0.12], [x, 1.6, 0.0]], 0.022, C.wood, M.plain, 8);
      rod([[0.42, DECK, 0.34], [0.42, 1.5, 0.01]], 0.022, C.wood, M.plain, 8);
    });
    part('cactus', [2.22, DECK + 0.4, 0], () => put(move(2.22, DECK + 0.4, 0), () => {
      spin([[0, 0], [0.14, 0], [0.19, 0.22], ...arc(0.2, 0.245, 0.025, -Q, Q, 5), [0.165, 0.27], [0.16, 0.23], [0, 0.235]], C.pot);
      put(move(0, 0.17, 0), () => capsule(0.105, 0.86, C.green, M.plain, 9));
      const arm = (sx, y, h) => { rod([[0, y, 0], [sx * 0.13, y - 0.005, 0], [sx * 0.19, y + 0.015, 0], [sx * 0.225, y + 0.06, 0], [sx * 0.232, y + 0.12, 0]], 0.058, C.green, M.plain, 12); put(move(sx * 0.232, y + 0.04, 0), () => capsule(0.06, h, C.green, M.plain, 7)); };
      arm(-1, 0.48, 0.30); arm(1, 0.60, 0.26);
      put(move(0, 1.03, 0), () => { ball(0.03, C.brass, M.plain, 10); for (let i = 0; i < 6; i++) put(chain(turn('y', i * 1.047), move(0.042, 0.005, 0), turn('z', 0.5), size(1.5, 0.5, 1)), () => ball(0.026, C.pink, M.plain, 8)); });
    }));
    // a Newton's cradle on a barrel, with the outer balls on their own
    const CR = [-2.10, DECK + 0.485, 0], STEP = 0.116, HANG = 0.52;
    const bob = i => { const x = CR[0] + (i - 2) * STEP; put(move(x, CR[1] + 0.12, 0), () => ball(0.057, C.steel, M.metal, 18)); for (const z of [-1, 1]) rod([[x, CR[1] + 0.13, 0], [x, CR[1] + HANG, z * 0.13]], 0.006, C.iron, M.plain, 4); };
    part('cradle', CR, () => {
      put(move(CR[0], CR[1] + 0.02, 0), () => block(0.70, 0.05, 0.36, 0.02, C.wood));
      for (const z of [-0.13, 0.13]) rod([[-0.31, 0.03], [-0.31, HANG - 0.05], [-0.295, HANG - 0.01], [-0.26, HANG], [0.26, HANG], [0.295, HANG - 0.01], [0.31, HANG - 0.05], [0.31, 0.03]].map(([x, y]) => [CR[0] + x, CR[1] + y, z]), 0.018, C.steel, M.metal, 8);
      [1, 2, 3].forEach(bob);
    });
    part('bobA', [CR[0] - 2 * STEP, CR[1] + HANG, 0], () => bob(0));
    part('bobB', [CR[0] + 2 * STEP, CR[1] + HANG, 0], () => bob(4));
    const RF = DECK + 1.262;                    // top of the cabin roof
    part('scorpion', [-0.62, RF, -0.18], () => put(chain(move(-0.66, RF + 0.10, -0.2), size(1.55)), () => {
      const blob = (x, y, z, a, b, c, col = C.amber) => put(chain(move(x, y, z), size(a, b, c)), () => ball(1, col, M.plain, 14));
      [[0, 0.10, 0.075, 0.085], [-0.09, 0.10, 0.07, 0.092], [-0.18, 0.085, 0.062, 0.078], [0.10, 0.085, 0.068, 0.078]].forEach(([x, a, b, c]) => blob(x, 0, 0, a, b, c));
      const tail = [[-0.26, 0.02, 0.05], [-0.335, 0.075, 0.046], [-0.375, 0.155, 0.043], [-0.365, 0.238, 0.040], [-0.305, 0.300, 0.038], [-0.228, 0.322, 0.036]];
      tail.forEach(([x, y, r]) => blob(x, y, 0, r, r, r));
      rod([[-0.21, 0.322, 0], [-0.155, 0.312, 0], [-0.115, 0.268, 0]], t => 0.024 * (1 - t * 0.93), C.dark, M.plain, 8);
      for (const z of [-1, 1]) {
        rod([[0.13, 0, z * 0.05], [0.21, 0.02, z * 0.13], [0.29, 0.01, z * 0.12]], 0.018, C.amber, M.plain, 7);
        blob(0.335, 0.012, z * 0.115, 0.07, 0.036, 0.042);
        blob(0.405, 0.012, z * 0.135, 0.045, 0.016, 0.014, C.dark); blob(0.400, 0.012, z * 0.088, 0.042, 0.016, 0.014, C.dark);
        blob(0.165, 0.055, z * 0.032, 0.014, 0.014, 0.014, C.black);
        for (let i = 0; i < 4; i++) { const x = 0.08 - i * 0.072; rod([[x, -0.01, z * 0.06], [x - 0.012, 0.045, z * 0.135], [x - 0.03, -0.06, z * 0.19]], 0.010, C.dark, M.plain, 6); }
      }
    }));
    part('funnel', [-1.42, RF, 0.12], () => put(move(-1.42, RF - 0.01, 0.12), () => {
      spin([[0.225, 0], [0.245, 0.44]], C.coral, M.plain, 34); spin([[0.250, 0.44], [0.256, 0.58]], C.cream, M.plain, 34); spin([[0.256, 0.58], [0.268, 0.74], ...arc(0.246, 0.76, 0.03, 0, Math.PI, 7), [0.2, 0.6], [0, 0.6]], C.black, M.plain, 30);
    }));
    part('needle', [-1.30, DECK + 0.68, -0.68], () => put(chain(move(-1.30, DECK + 0.68, -0.715)), () => { put(move(0, 0.07, 0), () => block(0.022, 0.21, 0.012, 0.005, C.coral)); put(chain(turn('x', -Q)), () => drum(0.026, 0.02, 0.006, C.brass, M.metal, 14)); }));
    part('anchor', [2.52, 1.02, -0.60], () => put(chain(move(2.50, 0.70, -0.66), turn('y', 0.42), turn('x', 0.20)), () => {
      rod([[0, -0.24, 0], [0, 0.24, 0]], 0.030, C.iron, M.metal, 10);
      rod(circle(0.055, 18, (a, b) => [a, 0.29 + b, 0]), 0.016, C.iron, M.metal, 7, true);
      rod([[-0.15, 0.16, 0], [0.15, 0.16, 0]], 0.022, C.iron, M.metal, 8);
      rod(Array.from({ length: 13 }, (_, i) => { const a = lerp(-2.75, -0.39, i / 12); return [0.23 * Math.cos(a), -0.02 + 0.23 * Math.sin(a), 0]; }), t => 0.020 + 0.018 * Math.sin(Math.PI * t), C.iron, M.metal, 9);
      for (const s of [-1, 1]) put(chain(move(s * 0.205, -0.085, 0), turn('z', s * -0.35)), () => spin([[0, 0.12], [0.055, 0], [0, -0.01]], C.iron, M.metal, 10));
    }));
    part('flag', [-0.08, 3.6, 0], () => sheet(18, 6, (u, v) => { const h = 0.21 * (1 - u * 0.86); return [-0.12 - u * 0.86, 3.47 + v * 2 * h - h, 0]; }, C.mint, M.cloth, null, () => [0, 0, -1]));
    part('puff', [0, 0, 0], () => ball(1, C.cream, M.plain, 20));

    glows.push(1.36, 1.92, 0, 1.9, 0.30, 0.95, 0.72, 1.36, 1.26, 0, 1.5, 0.12, 0.5, 0.38, -0.66, 1.22, -0.72, 1.0, 1.0, 0.66, 0.28);
    return { glows: new Float32Array(glows), verts: new Float32Array(V), index: new Uint32Array(X), parts };
  }

  // The lettering and drawings, painted once into a picture.
  function paint() {
    const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
    const g = c.getContext('2d'), face = "'Schibsted Grotesk', system-ui, sans-serif";
    const inside = (r, f) => { g.save(); g.translate(r[0], r[1]); f(r[2], r[3]); g.restore(); };
    inside(ART.name, (w, h) => { g.fillStyle = '#fbf1dc'; g.font = `800 262px ${face}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText('Hi, I’m Omkar', w / 2, 226, w * 0.98); });
    inside(ART.board, (w, h) => {
      g.fillStyle = '#24403a'; g.fillRect(0, 0, w, h);
      g.strokeStyle = g.fillStyle = '#f2f5ee'; g.lineWidth = 9; g.lineCap = g.lineJoin = 'round';
      g.beginPath(); g.moveTo(178, 78); g.bezierCurveTo(140, 40, 128, 96, 122, 170); g.bezierCurveTo(116, 246, 106, 302, 62, 266); g.stroke();
      g.font = `italic 500 128px Georgia, 'Times New Roman', serif`; g.fillText('x', 190, 214); g.fillText('dx', 330, 214); g.font = `500 74px Georgia, 'Times New Roman', serif`; g.fillText('2', 258, 150);
      g.lineWidth = 6; g.beginPath(); g.moveTo(330, 420); g.lineTo(330, 270); g.moveTo(330, 420); g.lineTo(560, 420); g.stroke();
      g.strokeStyle = '#6cf0c4'; g.lineWidth = 9; g.beginPath(); g.moveTo(342, 412); g.quadraticCurveTo(470, 404, 532, 282); g.stroke();
    });
    inside(ART.table, (w, h) => {
      const m = w / 2; g.fillStyle = '#0f4a3b'; g.fillRect(0, 0, w, h);
      g.strokeStyle = g.fillStyle = '#6cf0c4'; g.lineWidth = 7;
      for (const r of [236, 196]) { g.beginPath(); g.arc(m, m, r, 0, 7); g.stroke(); }
      for (let i = 0; i < 7; i++) { const x = 118 + i * 40; if (i === 2 || i === 4) g.fillRect(x, 176, 34, 160); else g.strokeRect(x, 176, 34, 160); }
    });
    inside(ART.dial, (w, h) => {
      const m = w / 2; g.fillStyle = '#fbf1dc'; g.fillRect(0, 0, w, h);
      [['#4fb3a0', -2.45], ['#e0a13a', -2.05 + 0.62], ['#d9482f', -0.69 + 0.0]].forEach(([col, a], i) => { const s = Math.PI + 0.35 + i * 0.83; g.strokeStyle = col; g.lineWidth = 46; g.beginPath(); g.arc(m, m, 182, s, s + 0.77); g.stroke(); });
      g.strokeStyle = '#24343a'; g.lineWidth = 10; g.lineCap = 'round';
      for (let i = 0; i < 3; i++) { const a = Math.PI + 0.735 + i * 0.83, x = m + 112 * Math.cos(a), y = m + 112 * Math.sin(a), k = 3 + i * 9; g.beginPath(); for (let j = 0; j <= 24; j++) g.lineTo(x - 30 + j * 2.5, y + Math.sin(j / 24 * 2 * Math.PI) * k); g.stroke(); }
      g.fillStyle = '#24343a'; g.font = `700 54px ${face}`; g.textAlign = 'center'; g.fillText('SEA', m, 400);
    });
    return c;
  }

  // Middle and reach of each thing, for the buttons laid over them.
  const THINGS = {
    lamp: [[1.36, 2.02, 0], 0.42], board: [[0.42, 1.24, 0], 0.42], cactus: [[2.22, 1.5, 0], 0.46], cradle: [[-2.10, 1.30, 0], 0.36],
    scorpion: [[-0.66, 2.04, -0.2], 0.42], funnel: [[-1.42, 2.2, 0.12], 0.38], needle: [[-1.30, 1.20, -0.66], 0.28], anchor: [[2.50, 0.70, -0.66], 0.36],
  };

  // Everything that moves: how the boat sits on the water, and what each thing does when pressed.
  function rig() {
    const at = [0, 0, 0], sp = { y: null, pitch: 0, roll: 0, vy: 0, vp: 0, vr: 0 };
    const kick = {}, hot = {}, puffs = [];
    let swing = 0, vs = 0, needle = 0, lit = 0, drop = 0, clock = 0, cradle = 0.25;
    const KEYS = Object.keys(THINGS);
    const spring = (x, v, goal, k, d, dt) => { v += ((goal - x) * k - v * d) * dt; return [x + v * dt, v]; };
    const state = { at, level: 0, pose: I(), draws: [], lampAt: [0, 0, 0], lampCol: [0, 0, 0], lit: 0 };
    return {
      state,
      point: null,                             // the thing under the pointer
      weather: 0,
      press(k) {
        kick[k] = 1;
        if (k === 'cradle') cradle = 1;
        if (k === 'funnel') for (let i = 0; i < 5; i++) puffs.push({ age: -i * 0.16, x: (i % 3 - 1) * 0.05, r: 0.17 + (i % 2) * 0.05 });
        if (k === 'anchor') drop = 1;
      },
      // x is where along the sea the boat is, water(x, z) the height of the sea there
      update(x, dt, water, night) {
        clock += dt;
        const c = water(x, 0), b = water(x + 2, 0), s = water(x - 2, 0), l = water(x, -0.9), r = water(x, 0.9);
        const gy = c * 0.4 + (b + s) * 0.3 + 0.02, gp = Math.atan2(b - s, 4) * 0.85, gr = Math.atan2(r - l, 1.8) * -0.55;
        if (sp.y === null) { sp.y = gy; sp.pitch = gp; sp.roll = gr; }
        for (let i = 0, n = Math.max(1, Math.ceil(dt / 0.012)); i < n && dt > 0; i++) {
          const h = dt / n;
          [sp.y, sp.vy] = spring(sp.y, sp.vy, gy, 95, 15, h); [sp.pitch, sp.vp] = spring(sp.pitch, sp.vp, gp, 60, 10, h); [sp.roll, sp.vr] = spring(sp.roll, sp.vr, gr, 45, 7, h);
          [swing, vs] = spring(swing, vs, -sp.pitch - sp.vp * 0.10, 30, 1.4, h);
        }
        sp.y = Math.max(gy - 0.3, Math.min(gy + 0.3, sp.y));
        at[0] = x; at[1] = sp.y;
        state.level = c;
        state.pose = chain(move(x, sp.y, 0), turn('z', sp.pitch), turn('x', sp.roll));
        for (const k of KEYS) { hot[k] = (hot[k] || 0) + ((this.point === k ? 1 : 0) - (hot[k] || 0)) * (1 - Math.exp(-dt * 14)); kick[k] = (kick[k] || 0) * Math.exp(-dt * 2.6); }
        lit += ((this.point === 'lamp' || kick.lamp > 0.05 ? 1.6 : 1) - lit) * (1 - Math.exp(-dt * 8));
        needle += ((1 - this.weather) * 0.83 - needle) * (1 - Math.exp(-dt * 4));
        cradle = Math.max(0.22, cradle * Math.exp(-dt * 0.12));
        drop *= Math.exp(-dt * 0.5);
        const beat = Math.sin(clock * 5), wob = k => Math.sin(clock * 22) * (kick[k] || 0) * 0.22, D = state.draws; D.length = 0;
        const add = (name, m, h) => D.push({ part: name, m, hot: h || 0 });
        const about = (p, ...ms) => chain(move(...p), ...ms, move(-p[0], -p[1], -p[2]));
        const grow = k => size(1 + 0.07 * hot[k] + 0.05 * kick[k]);
        add('hull', I()); add('flag', I());
        add('lamp', about([1.36, 2.71, 0], turn('z', swing + wob('lamp')), turn('x', -sp.roll)), hot.lamp);
        add('board', about([0.42, DECK_Y, 0], turn('z', wob('board') * 0.4), grow('board')), hot.board);
        add('cactus', about([2.22, DECK_Y + 0.4, 0], turn('z', wob('cactus') * 0.8 + swing * 0.12), size(1 + 0.04 * hot.cactus, 1 + 0.10 * hot.cactus + 0.10 * kick.cactus * Math.cos(clock * 16), 1 + 0.04 * hot.cactus)), hot.cactus);
        add('cradle', I(), hot.cradle);
        const a = 0.75 * cradle;
        add('bobA', about([-2.332, DECK_Y + 1.005, 0], turn('z', Math.min(0, beat) * a)), hot.cradle); add('bobB', about([-1.868, DECK_Y + 1.005, 0], turn('z', Math.max(0, beat) * a)), hot.cradle);
        add('scorpion', about([-0.66, DECK_Y + 1.27, -0.2], turn('y', Math.sin(clock * 0.5) * 0.25 + wob('scorpion')), turn('z', 0.02), grow('scorpion')), hot.scorpion);
        add('funnel', about([-1.42, DECK_Y + 1.262, 0.12], size(1 + 0.12 * kick.funnel, 1 - 0.14 * kick.funnel * Math.cos(clock * 18), 1 + 0.12 * kick.funnel)), hot.funnel);
        add('needle', about([-1.30, DECK_Y + 0.68, -0.715], turn('z', needle + Math.sin(clock * 9) * 0.02 * (1 + this.weather * 2))), hot.needle);
        add('anchor', chain(move(0, -2.2 * drop, 0), about([2.52, 1.02, -0.6], turn('z', swing * 0.5 + wob('anchor')))), hot.anchor);
        for (let i = puffs.length - 1; i >= 0; i--) {
          const p = puffs[i]; p.age += dt; if (p.age > 2.4) { puffs.splice(i, 1); continue; } if (p.age < 0) continue;
          const u = p.age / 2.4, r = p.r * Math.min(1, u * 7) * (1 - u * u);
          add('puff', chain(move(-1.42 + p.x - u * 1.3, DECK_Y + 2.1 + u * 1.25, 0.12), size(r)));
        }
        state.lampAt = apply(state.pose, apply(D[2].m, [1.36, 1.98, 0]));
        const g = (0.35 + 1.5 * night) * lit; state.lampCol = [0.42 * g, 0.94 * g, 0.77 * g]; state.lit = lit;
        return state;
      },
      where(k) { return apply(state.pose, THINGS[k][0]); },
    };
  }
  const DECK_Y = 0.52;

  window.Boat = { build, paint, rig, art: ART, things: THINGS, m: { I, mul, move, size, turn, chain, apply } };
})();
