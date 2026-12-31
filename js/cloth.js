/*
 * Your work hangs in the sea on sailcloth. Each stage on the page is a sail of
 * cream canvas, hemmed and roped by hand, laced to a wooden yard on the lead
 * line. The picture is thrown onto it, and the current moves it. The real
 * videos, photos and buttons stay in the page, under the drawing.
 */
(function () {
  'use strict';

  const VERT = `#version 300 es
  precision highp float;
  in vec2 p;                          // 0..1 across and down
  uniform vec2 uRes, uPoint;
  uniform vec4 uBox;                  // left, top, width, height, in page pixels
  uniform float uTime, uKind, uSlack, uPull, uTouch, uSeed, uDpr;
  out vec2 vP;
  out vec3 vN;
  out float vZ;
  // how far the cloth stands off, in pixels. It is held along the head and free at the foot.
  float off(vec2 q){
    vec2 m = q * uBox.zw / 420.0; float free = smoothstep(0.0, 0.9, q.y), t = uTime;
    float a = sin(m.x * 2.3 + m.y * 1.1 - t * 1.05 + uSeed) * 9.0 + sin(m.x * 4.9 - m.y * 2.0 + t * 1.5 + uSeed * 2.0) * 3.6 + sin(m.y * 3.4 - t * 1.9 + m.x * 0.8) * 5.0;
    float z = a * (0.22 + 0.95 * free) * uSlack + uPull * 34.0 * free * free * (0.8 + 0.2 * sin(m.x * 3.0 + uSeed));
    vec2 d = (q - uPoint) * uBox.zw; return z - uTouch * 24.0 * exp(-dot(d, d) / 9000.0) * (0.3 + free);
  }
  void main(){
    vec2 q = p, s = uBox.xy + p * uBox.zw; float z = 0.0; vec3 n = vec3(0.0, 0.0, 1.0);
    if (uKind < 0.5){
      z = off(q); float e = 0.004; n = normalize(vec3(-(off(q + vec2(e, 0.0)) - z) / (e * uBox.z), -(off(q + vec2(0.0, e)) - z) / (e * uBox.w), 1.0));
      float free = q.y * q.y;
      s.x += (sin(uTime * 0.62 + uSeed) * 5.0 + n.x * 26.0) * free * uSlack;
      s.y += -abs(uPull) * uBox.w * 0.055 * free + sin(q.x * 3.14159) * 5.0 * free * uSlack + (sin(q.x * 9.0 + uTime * 0.9 + uSeed) * 2.4) * free * uSlack;
      s.y -= sin(clamp(q.x, 0.0, 1.0) * 3.14159) * -3.0 * (1.0 - q.y);           // the head sags a little between its lashings
    } else if (uKind > 2.5 && uKind < 3.5){                                                     // a strip tied to the line
      z = sin(q.x * 5.0 - uTime * 2.1 + uSeed) * 7.0 * q.x; s.y += z * 0.8 + q.x * q.x * 7.0 + uPull * -16.0 * q.x * q.x; n = normalize(vec3(cos(q.x * 5.0 - uTime * 2.1 + uSeed) * -0.6 * q.x, 0.0, 1.0));
    } else if (uKind < 1.5) s.x += sin(s.y * 0.0021 + uTime * 0.33) * 3.0;        // the lead line itself, never quite still
    vec2 c = uRes * 0.5; s = c + (s - c) * (1.0 + z * 0.00055);
    vP = p; vN = n; vZ = z;
    gl_Position = vec4(s.x / uRes.x * 2.0 - 1.0, 1.0 - s.y / uRes.y * 2.0, 0.0, 1.0);
  }`;

  const FRAG = `#version 300 es
  precision highp float;
  precision highp int;
  in vec2 vP;
  in vec3 vN;
  in float vZ;
  out vec4 o;
  uniform vec4 uBox;
  uniform float uTime, uKind, uHem, uFade, uShow, uDeep, uSeed, uDpr, uMark, uTop, uNight;
  uniform sampler2D uA, uB;
  uniform vec4 uFitA, uFitB;          // how each picture is laid on the cloth: scale, then offset

  float h1(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
  float net(vec2 p){ float t = uTime * 0.55; vec2 q = p; float a = 1.0;                             // light through the waves, far above
    for (int i = 0; i < 3; i++){ q += vec2(sin(q.y * 1.3 + t), cos(q.x * 1.2 - t * 0.8)) * 0.8; a = min(a, abs(sin(q.x + q.y * 0.5) * cos(q.y - q.x * 0.3))); q *= 1.35; } return pow(1.0 - a, 7.0); }
  vec4 rope(float along, float across, vec3 tint){                                                   // across runs -1 to 1
    float s = fract(along + across * 0.55), h = abs(s - 0.5) * 2.0, r = sqrt(max(1.0 - across * across, 0.0));
    return vec4(tint * (0.30 + 0.75 * r) * mix(1.12, 0.52, h * h) * (0.85 + 0.3 * h1(vec2(floor(along), 3.0))), smoothstep(1.0, 0.82, abs(across)));
  }

  void main(){
    vec2 px = vP * uBox.zw; vec3 sea = mix(vec3(0.62, 0.90, 0.92), vec3(0.34, 0.66, 0.74), uDeep) * mix(1.0, 0.72, uNight);
    float lit = 0.80 + 0.34 * net((uBox.xy + px) * 0.0085) * (1.0 - 0.45 * uDeep);

    if (uKind < 0.5){                                       // the sail
      vec2 a = min(px, uBox.zw - px); float edge = min(a.x, a.y), hem = uHem;
      vec2 e = vec2(vn(vec2(px.y * 0.05, 1.0)), vn(vec2(px.x * 0.05, 7.0))) * 1.6; if (a.x < e.x || a.y < e.y * 0.6) discard;
      // light on the folds
      float k = dot(vN, normalize(vec3(-0.45, -0.75, 1.15))) / 0.80, shade = clamp(0.34 + 0.70 * k, 0.35, 1.30);
      float weave = (h1(floor(px * uDpr)) - 0.5) * 0.05 + 0.030 * sin(px.x * 2.1) * sin(px.y * 2.1);
      vec3 cloth = vec3(0.86, 0.80, 0.66) * (0.90 + 0.16 * vn(px * 0.018 + uSeed) + weave);
      // tabling round the edge, two rows of stitching, a worked eyelet at every lashing
      float fold = smoothstep(hem * 0.98, hem * 0.90, edge); cloth *= 1.0 - 0.10 * (1.0 - fold) * smoothstep(hem * 1.25, hem, edge) - 0.05 * fold;
      float along = a.x < a.y ? px.y : px.x, dash = step(0.36, fract(along / 6.5));
      for (int i = 0; i < 2; i++){ float d = abs(edge - hem * (i == 0 ? 0.26 : 0.80)); cloth = mix(cloth, vec3(0.47, 0.30, 0.18), smoothstep(1.0, 0.3, d) * dash * 0.75); }
      vec3 c = cloth * sea * shade * lit * 0.60;
      // the picture, thrown onto the weave
      vec2 u = (px - hem) / (uBox.zw - 2.0 * hem);
      vec2 ua = u * uFitA.xy + uFitA.zw, ub = u * uFitB.xy + uFitB.zw;
      vec3 pic = mix(texture(uB, ub).rgb, texture(uA, ua).rgb, uFade);
      float ink = smoothstep(hem - 0.8, hem + 0.8, edge) * uShow;
      float mid = smoothstep(0.0, 0.10, u.x) * smoothstep(1.0, 0.90, u.x);
      vec3 shown = pic * (0.955 + weave * 1.4) * mix(1.0, clamp(0.10 + 0.90 * k, 0.55, 1.18), 0.72) * mix(1.0, lit * 1.12, 0.35);
      c = mix(c, shown, ink);
      float glow = exp(-max(hem - edge, 0.0) / (hem * 0.5)) * (1.0 - ink) * uShow; c += cloth * mix(texture(uB, clamp(ub, 0.02, 0.98), 5.0).rgb, texture(uA, clamp(ua, 0.02, 0.98), 5.0).rgb, uFade) * glow * 0.34;
      if (px.y < hem){ float n = max(3.0, floor(uBox.z / 118.0)), w = uBox.z / n, x = (fract(px.x / w) - 0.5) * w; float d = length(vec2(x, px.y - hem * 0.53)); c = mix(c, vec3(0.78, 0.56, 0.24) * sea * (0.5 + 0.8 * smoothstep(3.0, -3.0, px.y - hem * 0.53 + x)), smoothstep(5.6, 4.6, d)); c = mix(c, vec3(0.02, 0.06, 0.07), smoothstep(3.0, 2.2, d)); }
      o = vec4(clamp(c, 0.0, 1.0), 1.0) * smoothstep(0.0, 1.2, min(a.x - e.x, a.y - e.y * 0.6)); return;
    }
    if (uKind < 1.5){                                       // the lead line
      vec4 r = rope((px.y + uTop) / 9.0, vP.x * 2.0 - 1.0, vec3(0.80, 0.68, 0.47)); float in_ = smoothstep(0.0, 260.0, px.y);
      o = vec4(r.rgb * sea * lit * 0.85, 1.0) * r.a * in_; return;
    }
    if (uKind < 2.5){                                       // a yard, tapered at its arms, or a lashing round it
      if (uMark > 0.5){ vec4 r = rope(px.y / 5.0, vP.x * 2.0 - 1.0, vec3(0.84, 0.74, 0.55)); o = vec4(r.rgb * sea * lit, 1.0) * r.a; return; }
      float end = min(px.x, uBox.z - px.x), half_ = mix(0.62, 1.0, smoothstep(0.0, 130.0, end)) * (end < 5.0 ? sqrt(max(1.0 - (5.0 - end) * (5.0 - end) / 25.0, 0.0)) : 1.0), y = (vP.y * 2.0 - 1.0) / max(half_, 0.05); if (abs(y) > 1.0) discard;
      float g = vn(vec2(px.x * 0.012, y * 5.0 + uSeed)) * 0.6 + vn(vec2(px.x * 0.05, y * 17.0)) * 0.4, ring = smoothstep(0.3, 0.7, fract(g * 6.0)), n = sqrt(1.0 - y * y);
      vec3 c = mix(vec3(0.50, 0.27, 0.12), vec3(0.80, 0.50, 0.25), g) * (0.84 + 0.2 * ring) * (0.24 + 0.86 * clamp(n * 0.75 - y * 0.55, 0.0, 1.0)); c += vec3(0.30, 0.36, 0.34) * pow(max(n * 0.80 - y * 0.60, 0.0), 26.0);
      if (end < 15.0 && end > 11.0) c = vec3(0.82, 0.62, 0.28) * (0.3 + 0.9 * clamp(n * 0.75 - y * 0.55, 0.0, 1.0));
      o = vec4(c * sea * lit * 0.95, 1.0) * smoothstep(1.0, 0.86, abs(y)); return;
    }
    if (uKind > 3.5){                                       // the lead itself, hollow at the foot to bring up a piece of the bottom
      float y = vP.y, x = vP.x * 2.0 - 1.0, w = mix(0.52, 0.96, smoothstep(0.06, 0.80, y)) * (y > 0.94 ? 0.94 : 1.0) * smoothstep(0.0, 0.05, y); if (abs(x) > w) discard;
      float q = x / w, n = sqrt(1.0 - q * q); vec3 c = vec3(0.30, 0.34, 0.37) * (0.35 + 0.85 * clamp(n * 0.8 - q * 0.55, 0.0, 1.0)) * (0.85 + 0.3 * vn(px * 0.22)); o = vec4(c * sea * lit, 1.0) * smoothstep(1.0, 0.85, abs(q)); return;
    }
    // the marks of the lead line: leather, white calico, red bunting, blue serge
    float y = vP.y, x = vP.x; int m = int(uMark + 0.5); vec3 c = m == 5 || m == 15 ? vec3(0.88, 0.85, 0.76) : m == 7 || m == 17 ? vec3(0.72, 0.13, 0.09) : m == 13 ? vec3(0.13, 0.20, 0.42) : vec3(0.36, 0.20, 0.11);
    float cut = 0.0; if (m == 2 && x > 0.3) cut = smoothstep(0.045, 0.03, abs(y - 0.5)); if (m == 3 && x > 0.3) cut = max(smoothstep(0.045, 0.03, abs(y - 0.33)), smoothstep(0.045, 0.03, abs(y - 0.67)));
    if (m == 10) cut = smoothstep(4.6, 3.8, length(px - vec2(uBox.z * 0.62, uBox.w * 0.5)));
    float ragged = vn(vec2(y * 9.0, uSeed)) * 0.05; if (cut > 0.5 || x > 0.97 - ragged) discard;
    bool stuff = m != 2 && m != 3 && m != 10; c *= stuff ? 0.92 + 0.12 * sin(px.x * 2.4) * sin(px.y * 2.4) : 0.8 + 0.4 * vn(px * 0.35);
    o = vec4(c * sea * lit * clamp(0.55 + 0.55 * dot(vN, normalize(vec3(-0.45, -0.4, 1.0))), 0.3, 1.1), 1.0) * smoothstep(0.0, 0.06, y) * smoothstep(1.0, 0.94, y);
  }`;

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) return null;
    const NX = 56, NY = 34; let u, vao, strip, blank, w = 0, h = 0, dpr = 1;
    function start() {
      const sh = [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].map(([k, src]) => { const s = gl.createShader(k); gl.shaderSource(s, src); gl.compileShader(s); return s; }), p = gl.createProgram();
      sh.forEach(s => gl.attachShader(p, s)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(sh.map(s => gl.getShaderInfoLog(s)).join('') + gl.getProgramInfoLog(p));
      gl.useProgram(p); u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
      gl.uniform1i(u.uA, 0); gl.uniform1i(u.uB, 1);
      const mesh = (nx, ny) => {
        const v = [], t = []; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { v.push(i / nx, j / ny); if (i < nx && j < ny) { const a = j * (nx + 1) + i; t.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1); } }
        const o = gl.createVertexArray(); gl.bindVertexArray(o); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(t), gl.STATIC_DRAW); return { o, n: t.length };
      };
      vao = mesh(NX, NY); strip = mesh(24, 24); blank = texture(); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    function texture() {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([9, 26, 31, 255]));
      for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    }
    // Photos keep smaller copies of themselves, so they stay clean when shrunk. A video is sent afresh for every frame.
    function put(t, src, keep) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      if (keep) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    }
    try { start(); } catch (e) { console.warn('[cloth]', e); return null; }

    const one = (name, v) => u[name] && gl.uniform1f(u[name], v), box = (x, y, bw, bh) => gl.uniform4f(u.uBox, x, y, bw, bh);
    function piece(kind, x, y, bw, bh, mark = 0, seed = 0) { one('uKind', kind); one('uMark', mark); one('uSeed', seed); box(x, y, bw, bh); gl.bindVertexArray(strip.o); gl.drawElements(gl.TRIANGLES, strip.n, gl.UNSIGNED_SHORT, 0); }
    return {
      gl, texture, put, drop: t => gl.deleteTexture(t),
      begin(t, W, H, deep, night) {
        dpr = Math.min(window.devicePixelRatio || 1, 2); dpr = Math.min(dpr, Math.sqrt(5.5e6 / (W * H)));
        const nw = Math.round(W * dpr), nh = Math.round(H * dpr); if (nw !== w || nh !== h) { w = canvas.width = nw; h = canvas.height = nh; }
        gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(u.uRes, W, H); one('uTime', t % 3600); one('uDeep', deep); one('uNight', night); one('uDpr', dpr); one('uPull', 0);
      },
      line(x, y0, y1, page) { one('uTop', page); piece(1, x - 2.6, y0, 5.2, y1 - y0); },
      mark(x, y, m, pull) { one('uPull', pull); piece(3, x, y, m === 5 || m === 7 || m === 13 || m === 15 || m === 17 ? 54 : 42, 24, m, m); piece(2, x - 4.5, y + 2, 9, 5, 1); piece(2, x - 4.5, y + 7, 9, 5, 1); },
      lead(x, y) { for (const d of [-2.4, 2.4]) piece(2, x + d - 2, y - 16, 4, 26, 1); piece(4, x - 13, y, 26, 92); },
      // a sail on its yard. s holds left, top, width, height of the picture, and what is on it
      sail(s, yard0) {
        const hem = s.hem, x = s.x - hem, y = s.y - hem, W = s.w + hem * 2, H = s.h + hem * 2, thick = s.thick;
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.a || blank); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, s.b || blank);
        gl.uniform4fv(u.uFitA, s.fitA || [1, 1, 0, 0]); gl.uniform4fv(u.uFitB, s.fitB || [1, 1, 0, 0]);
        one('uKind', 0); one('uSeed', s.seed); one('uHem', hem); one('uFade', s.fade); one('uShow', s.show); one('uSlack', s.slack); one('uPull', s.pull); one('uTouch', s.touch); gl.uniform2fv(u.uPoint, s.point); box(x, y, W, H);
        gl.bindVertexArray(vao.o); gl.drawElements(gl.TRIANGLES, vao.n, gl.UNSIGNED_SHORT, 0);
        const top = y - thick - 5; piece(2, yard0, top, x + W + 16 - yard0, thick, 0, s.seed);
        const n = Math.max(3, Math.floor(W / 118)); for (let i = 0; i < n; i++) piece(2, x + (i + 0.5) * W / n - 2.4 + (i % 2 ? 0.8 : -0.6), top - 1.5, 4.8, thick + 6.5 + hem * 0.5, 1);
        if (yard0 < x) for (const d of [-5, 0, 5]) piece(2, s.line + d - 2.4, top - 2, 4.8, thick + 4, 1);
      },
    };
  }

  window.Cloth = { create };
})();
