/*
 * Ocean renderer, WebGL2.
 *
 * The sea is a sum of about 200,000 waves taken from a measured wind-sea
 * spectrum (JONSWAP) and added up on the GPU with an FFT every frame. Three
 * tiles of different sizes cover everything from 80 m swell to 3 cm ripples.
 * The result moves a real mesh, so the cost hardly depends on the resolution
 * and the page can draw at the full sharpness of the screen.
 *
 *   spectrum -> FFT (8 passes) -> height, choppy displacement, slope, foam
 *   sky      -> scattering computed once, clouds lit towards the sun
 *   surface  -> Fresnel, filtered sun glitter, light through the crests, foam
 *   below    -> Snell's window, light shafts from the real waves, absorption
 *
 * The pointer leaves ripples. Deep down, where the surface can't be seen, the
 * waves stop and only one cheap pass runs. The camera is driven from the page
 * scroll (see main.js).
 */
(function () {
  'use strict';

  const N = 256;                       // FFT size, a power of 4
  const L = [173, 23.7, 3.9];          // tile sizes in metres
  const CUT = [0, 1.25, 8.2, 190];     // wavenumber bands, one per tile
  const LOOP = 300;                    // seconds until the sea repeats
  const RIP = 256, RIP_SIZE = 18;      // pointer ripples, texels and metres
  const FOCAL = 1.55;
  const G = 9.81;

  // ---------------------------------------------------------------- shaders
  const HEAD = `#version 300 es
  precision highp float;
  precision highp int;
  precision highp sampler2D;
  precision highp sampler2DArray;
  #define PI 3.14159265
  #define N ${N}
  const vec3 TILE = vec3(${L.map(x => x.toFixed(3)).join(',')});
  `;

  const QUAD = `#version 300 es
  in vec2 p;
  void main(){ gl_Position = vec4(p, 1.0, 1.0); }`;

  // --- waves
  const SPECTRUM = HEAD + `
  out vec4 o;
  uniform sampler2D uH0;
  uniform float uT, uChop, uAmp;
  void main(){
    ivec2 px = ivec2(gl_FragCoord.xy);
    int c = px.x / N;
    ivec2 n = ivec2(px.x - c * N, px.y);
    vec2 k = vec2(n - N * ivec2(greaterThanEqual(n, ivec2(N / 2)))) * 2.0 * PI / TILE[c];
    float kl = length(k);
    vec4 h0 = texelFetch(uH0, px, 0) * uAmp;
    if (kl < 1e-5) { o = vec4(0.0); return; }
    float w0 = 2.0 * PI / ${LOOP.toFixed(1)};
    float w = floor(sqrt(${G} * kl * (1.0 + kl * kl * 7.5e-6)) / w0 + 0.5) * w0;
    float cs = cos(w * uT), sn = sin(w * uT);
    vec2 h = vec2(h0.x * cs - h0.y * sn, h0.x * sn + h0.y * cs)
           + vec2(h0.z * cs + h0.w * sn, h0.w * cs - h0.z * sn);
    vec2 d = k / kl * uChop;
    // two real signals ride in each complex number: height + i Dx, and Dz
    o = vec4(h * (1.0 - d.x), vec2(-h.y, h.x) * d.y);
  }`;

  const FFT = HEAD + `
  out vec4 o;
  uniform sampler2D uSrc;
  uniform int uNs, uAxis;
  vec4 mul(vec4 a, vec2 w){ return vec4(a.x*w.x - a.y*w.y, a.x*w.y + a.y*w.x, a.z*w.x - a.w*w.y, a.z*w.y + a.w*w.x); }
  void main(){
    ivec2 px = ivec2(gl_FragCoord.xy);
    int base = uAxis == 0 ? (px.x / N) * N : 0;
    int i = uAxis == 0 ? px.x - base : px.y;
    int span = uNs * 4, m = i % span;
    int j = (i / span) * uNs + i % uNs;
    float a = 2.0 * PI * float(m) / float(span);
    vec2 w1 = vec2(cos(a), sin(a));
    vec2 w2 = vec2(w1.x*w1.x - w1.y*w1.y, 2.0*w1.x*w1.y);
    vec2 w3 = vec2(w2.x*w1.x - w2.y*w1.y, w2.x*w1.y + w2.y*w1.x);
    ivec2 s = uAxis == 0 ? ivec2(N / 4, 0) : ivec2(0, N / 4);
    ivec2 q = uAxis == 0 ? ivec2(base + j, px.y) : ivec2(px.x, j);
    o = texelFetch(uSrc, q, 0) + mul(texelFetch(uSrc, q + s, 0), w1)
      + mul(texelFetch(uSrc, q + 2 * s, 0), w2) + mul(texelFetch(uSrc, q + 3 * s, 0), w3);
  }`;

  // height, displacement, foam and slopes for one tile
  const RESOLVE = HEAD + `
  layout(location = 0) out vec4 oD;
  layout(location = 1) out vec4 oS;
  uniform sampler2D uSrc;
  uniform sampler2DArray uPrev;
  uniform int uC;
  uniform float uDt;
  vec3 f(ivec2 q, int c){ return texelFetch(uSrc, ivec2(c * N + (q.x & (N - 1)), q.y & (N - 1)), 0).yxz; }
  void main(){
    ivec2 q = ivec2(gl_FragCoord.xy);
    float dx = TILE[uC] / float(N);
    vec3 c = f(q, uC);
    vec3 X = (f(q + ivec2(1, 0), uC) - f(q - ivec2(1, 0), uC)) / (2.0 * dx);
    vec3 Z = (f(q + ivec2(0, 1), uC) - f(q - ivec2(0, 1), uC)) / (2.0 * dx);
    vec2 s = vec2(X.y / max(1.0 + X.x, 0.35), Z.y / max(1.0 + Z.z, 0.35));
    float a;
    if (uC < 2){
      // water piles up and breaks where the displacement folds over itself
      float J = (1.0 + X.x) * (1.0 + Z.z) - X.z * Z.x;
      float fresh = clamp((uC == 0 ? 0.74 - J : 0.58 - J) * 2.4, 0.0, 1.0);
      float old = texelFetch(uPrev, ivec3(q, uC), 0).a;
      a = max(fresh, old * exp(-uDt * (uC == 0 ? 0.45 : 0.9)));
    } else {
      // the small tile has no foam, so its spare channel holds how the middle
      // tile focuses sunlight, which draws the shafts below the surface
      float e = TILE.y / float(N) * 2.0, m = f(q, 1).y;
      float xx = (f(q + ivec2(2,0),1).y + f(q - ivec2(2,0),1).y - 2.0*m) / (e*e);
      float zz = (f(q + ivec2(0,2),1).y + f(q - ivec2(0,2),1).y - 2.0*m) / (e*e);
      float xz = (f(q + ivec2(2,2),1).y + f(q - ivec2(2,2),1).y - f(q + ivec2(2,-2),1).y - f(q + ivec2(-2,2),1).y) / (4.0*e*e);
      float d = 0.9;
      a = min(1.0 / max(abs((1.0 + d*xx) * (1.0 + d*zz) - d*d*xz*xz), 0.12), 8.0);
    }
    oD = vec4(c, a);
    oS = vec4(s, s * s);
  }`;

  // --- pointer ripples: the wave equation on a square that travels with the camera
  const RIPPLE = HEAD + `
  out vec4 o;
  uniform sampler2D uSrc;
  uniform ivec2 uShift;
  uniform vec4 uPoke;      // from, to in texels
  uniform float uForce;
  vec4 at(ivec2 q){ return any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, ivec2(${RIP}))) ? vec4(0.0) : texelFetch(uSrc, q, 0); }
  void main(){
    ivec2 q = ivec2(gl_FragCoord.xy) + uShift;
    vec4 c = at(q);
    float l = at(q - ivec2(1,0)).x, r = at(q + ivec2(1,0)).x, d = at(q - ivec2(0,1)).x, u = at(q + ivec2(0,1)).x;
    float h = 2.0 * c.x - c.y + 0.16 * (l + r + d + u - 4.0 * c.x);
    h = mix(h, c.x, 0.012) * 0.992;
    vec2 e = gl_FragCoord.xy / ${RIP}.0;
    vec2 b = smoothstep(vec2(0.0), vec2(0.08), e) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - e);
    h *= mix(0.9, 1.0, b.x * b.y);
    vec2 pa = gl_FragCoord.xy - uPoke.xy, ba = uPoke.zw - uPoke.xy;
    float t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    vec2 g = pa - ba * t;
    h -= uForce * exp(-dot(g, g) / 4.0);
    float dx = ${(RIP_SIZE / RIP).toFixed(6)};
    o = vec4(clamp(h, -0.3, 0.3), c.x, vec2(r - l, u - d) / (2.0 * dx));
  }`;

  // --- baked once: tileable noise for clouds, gusts and foam
  const NOISE = HEAD + `
  out vec4 o;
  uvec3 hash(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; v ^= v >> 16u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; return v; }
  vec2 h2(ivec2 p, int per, int s){ p = ((p % per) + per) % per; return vec2(hash(uvec3(p, s)).xy >> 8u) / 16777216.0; }
  float perlin(vec2 p, int per, int s){
    ivec2 i = ivec2(floor(p)); vec2 f = fract(p), u = f*f*f*(f*(f*6.0-15.0)+10.0);
    vec4 v;
    for (int k = 0; k < 4; k++){ ivec2 c = ivec2(k & 1, k >> 1); float a = h2(i + c, per, s).x * 2.0 * PI; v[k] = dot(vec2(cos(a), sin(a)), f - vec2(c)); }
    return mix(mix(v.x, v.y, u.x), mix(v.z, v.w, u.x), u.y) * 1.4;
  }
  float worley(vec2 p, int per, int s){
    ivec2 i = ivec2(floor(p)); vec2 f = fract(p); float m = 2.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){ vec2 d = vec2(x, y) + h2(i + ivec2(x, y), per, s) - f; m = min(m, dot(d, d)); }
    return sqrt(m);
  }
  float fbm(vec2 u, int f, int s, int oct){ float v = 0.0, a = 0.5; for (int k = 0; k < oct; k++){ v += a * perlin(u * float(f), f, s + k); f *= 2; a *= 0.52; } return v * 0.5 + 0.5; }
  void main(){
    vec2 u = gl_FragCoord.xy / 512.0;
    float puff = 1.0 - (worley(u*6.0, 6, 11) * 0.55 + worley(u*13.0, 13, 12) * 0.28 + worley(u*27.0, 27, 13) * 0.17);
    float cells = min(worley(u*22.0, 22, 21), worley(u*41.0 + 0.3, 41, 22) * 1.15);
    o = vec4(fbm(u, 4, 1, 7), puff, smoothstep(0.02, 0.75, cells) * 0.7 + 0.3 * fbm(u, 24, 41, 3), fbm(u, 3, 31, 6));
  }`;

  // --- sky
  const SKY = `
  uniform vec3 uSun, uSunCol;
  uniform sampler2D uNoise, uAir;
  uniform float uTime, uNight, uGloom;
  vec2 dirUV(vec3 d){ return vec2(atan(d.x, d.z) / (2.0 * PI), sqrt(asin(clamp(d.y, 0.0, 1.0)) / (0.5 * PI))); }
  float hg(float c, float g){ return (1.0 - g*g) / (4.0 * PI * pow(1.0 + g*g - 2.0*g*c, 1.5)); }
  // the same air, dimmed to moonlight at night and greyed under a storm
  vec3 air(vec3 d){
    vec3 c = texture(uAir, dirUV(d)).rgb;
    c = mix(c, (c * 0.25 + dot(c, vec3(0.2, 0.5, 0.3)) * vec3(0.50, 0.85, 1.6)) * 0.040, uNight);
    return mix(c, dot(c, vec3(0.3, 0.5, 0.2)) * vec3(0.62, 0.70, 0.76) * mix(0.55, 0.30, smoothstep(0.0, 0.5, d.y)), uGloom * 0.92);
  }

  const mat2 M1 = mat2(0.80, 0.60, -0.60, 0.80), M2 = mat2(0.28, 0.96, -0.96, 0.28);
  float cumulus(vec2 p, float lod, float fine){
    vec4 a = textureLod(uNoise, M1 * p, lod), b = textureLod(uNoise, M2 * p * 3.1 + 0.31, lod + 1.6);
    float big = textureLod(uNoise, p * 0.21 + 0.17, 0.0).a;
    float d = a.r * 0.50 + a.g * 0.50 - (1.0 - b.g) * 0.22;
    if (fine > 0.5){ vec4 c = textureLod(uNoise, M1 * p * 10.3 + 0.7, lod + 3.3); d -= (1.0 - c.g) * 0.10 + (c.r - 0.5) * 0.05; } else d -= 0.055;
    return clamp((d - mix(0.60, 0.33, smoothstep(0.36, 0.68, big)) + uGloom * 0.17) * 3.8, 0.0, 1.0);
  }
  vec3 skyColor(vec3 d, float lod){
    vec3 col = air(d);
    float mu = dot(d, uSun);
    if (uNight > 0.01 && lod < 1.0 && d.y > 0.0){
      vec2 g = vec2(atan(d.x, d.z), asin(d.y)) * 95.0, id = floor(g), f = fract(g) - 0.5;
      vec3 h = fract(sin(vec3(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)), dot(id, vec2(419.2, 371.9)))) * 43758.5453);
      float tw = 0.75 + 0.25 * sin(uTime * (1.0 + 3.0 * h.x) + h.y * 40.0);
      col += vec3(0.8, 0.9, 1.1) * smoothstep(0.13, 0.02, length(f - (h.xy - 0.5) * 0.7)) * pow(h.z, 9.0) * tw * 0.9 * uNight * (1.0 - uGloom) * smoothstep(0.0, 0.18, d.y);
    }
    if (d.y > 0.002){
      vec2 drift = vec2(uTime * 0.00030, uTime * 0.00012);
      // high thin cirrus, combed by the wind
      vec2 q = d.xz / (d.y + 0.09);
      vec2 c1 = vec2(q.x * 0.035 + q.y * 0.012, q.y * 0.16 - q.x * 0.05) + drift * 0.6;
      float w = textureLod(uNoise, c1, lod).r * 0.6 + textureLod(uNoise, c1 * 2.9 + 0.4, lod).a * 0.4;
      float ci = smoothstep(0.47, 0.78, w) * smoothstep(0.03, 0.3, d.y);
      vec3 cl = uSunCol * (0.020 + 0.30 * hg(mu, 0.55)) + col * 0.55;
      col = mix(col, cl, ci * 0.55);
      // lower broken cloud, lit from the side by the low sun
      vec2 p = d.xz / (d.y + 0.035) * 0.052 + drift;
      float l = lod + max(0.0, log2(0.022 / ((d.y + 0.035) * (d.y + 0.035))));
      float dn = cumulus(p, l, lod < 1.0 && uGloom < 0.5 ? 1.0 : 0.0);
      if (dn > 0.0){
        vec2 sd = normalize(uSun.xz) * 0.010;
        float tau = 0.0;
        for (int i = 1; i <= (uGloom > 0.5 ? 1 : 4); i++) tau += cumulus(p + sd * float(i) * (0.6 + 0.3 * float(i)), l + 0.5, 0.0);
        float beam = exp(-tau * 1.05) + 0.16 * exp(-tau * 0.28);
        float phase = 0.55 * hg(mu, 0.62) + 0.45 * hg(mu, -0.15);
        vec3 amb = air(vec3(0.0, 1.0, 0.0)) * 0.85 + air(normalize(vec3(d.x, 0.10, d.z))) * 0.25;
        vec3 cc = uSunCol * beam * phase * 1.35 * (1.0 - 0.55 * exp(-dn * 3.0)) + amb * (0.75 - 0.35 * dn);
        float al = 1.0 - exp(-dn * 3.4);
        float far = exp(-0.055 / (d.y + 0.004));
        col = mix(col, cc, al * far * (lod < 1.0 ? 1.0 : 0.6));
      }
    }
    return col;
  }`;

  // single scattering through a round atmosphere with ozone, plus a small
  // constant for light that has bounced more than once
  const AIR = HEAD + `
  out vec4 o;
  uniform vec3 uSun;
  const float RG = 6360e3, RT = 6420e3;
  const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6), BO = vec3(0.65e-6, 1.88e-6, 0.085e-6);
  const float BM = 5.0e-6;
  float shell(vec3 p, vec3 d, float R){ float b = dot(p, d); return -b + sqrt(max(b*b - dot(p, p) + R*R, 0.0)); }
  vec3 dens(vec3 p){ float h = max(length(p) - RG, 0.0); return vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25e3) / 15e3)); }
  vec3 ext(vec3 s){ return exp(-(BR * s.x + BM * 1.1 * s.y + BO * s.z)); }
  void main(){
    vec2 u = gl_FragCoord.xy / vec2(256.0, 128.0);
    float az = u.x * 2.0 * PI, el = u.y * u.y * 0.5 * PI;
    vec3 d = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));
    vec3 p = vec3(0.0, RG + 20.0, 0.0);
    float T = shell(p, d, RT), mu = dot(d, uSun);
    float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
    float g = 0.78, pm = 3.0 / (8.0 * PI) * (1.0 - g*g) * (1.0 + mu*mu) / ((2.0 + g*g) * pow(1.0 + g*g - 2.0*g*mu, 1.5));
    vec3 sum = vec3(0.0), od = vec3(0.0); float t0 = 0.0;
    for (int i = 0; i < 48; i++){
      float t1 = T * pow(float(i + 1) / 48.0, 2.2), dt = t1 - t0; vec3 q = p + d * (t0 + 0.5 * dt); t0 = t1;
      vec3 r = dens(q); od += r * dt;
      float S = shell(q, uSun, RT) / 12.0; vec3 os = vec3(0.0);
      for (int j = 0; j < 12; j++) os += dens(q + uSun * S * (float(j) + 0.5)) * S;
      vec3 a = ext(od + os), v = ext(od);
      sum += dt * (a * (BR * r.x * pr + BM * r.y * pm) + v * (BR * r.x + BM * r.y) * vec3(0.0055, 0.0062, 0.0085));
    }
    o = vec4(sum * 22.0 * vec3(1.0, 0.90, 1.12), 1.0);
  }`;

  const ENV = HEAD + SKY + `
  out vec4 o;
  void main(){
    vec2 u = gl_FragCoord.xy / vec2(512.0, 128.0);
    float az = u.x * 2.0 * PI, el = u.y * u.y * 0.5 * PI;
    o = vec4(skyColor(vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el)), 3.0), 1.0);
  }`;

  // --- shared by everything that reaches the screen
  const VIEW = SKY + `
  uniform vec2 uRes;
  uniform vec3 uCam, uFwd, uRight, uUp;
  uniform float uExposure, uCross, uRipOn;
  uniform sampler2DArray uD, uS;
  uniform sampler2D uEnv, uRip;
  uniform vec2 uRipAt;
  float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  vec3 finish(vec3 c){
    // filmic curve that lets bright colours fade towards white, as film does
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c * uExposure);
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    c = clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
    c = pow(c, vec3(1.0 / 2.2));
    vec2 q = gl_FragCoord.xy / uRes;
    c *= 0.62 + 0.38 * pow(16.0 * q.x * q.y * (1.0 - q.x) * (1.0 - q.y), 0.18);
    return c + (hash12(gl_FragCoord.xy + fract(uTime * 13.0) * 100.0) - 0.5) / 160.0;
  }
  vec4 ripple(vec2 p, float lod){
    vec2 u = (p - uRipAt) / ${RIP_SIZE.toFixed(1)} + 0.5;
    return uRipOn < 0.5 || any(greaterThan(abs(u - 0.5), vec2(0.499))) ? vec4(0.0) : textureLod(uRip, u, lod);
  }
  // ray through this pixel, scaled so that its length along the view axis is 1
  vec3 ray(){ vec2 u = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y; return uFwd + (uRight * u.x + uUp * u.y) / ${FOCAL}; }
  // height of the lens above the water at this pixel, in metres
  float lens(vec3 r){
    if (uCross < 0.5) return uCam.y;
    vec3 np = uCam + r * 0.12; vec2 p = np.xz; vec3 d;
    for (int i = 0; i < 4; i++){
      d = textureLod(uD, vec3(p / TILE.x, 0), 0.0).xyz + textureLod(uD, vec3(p / TILE.y, 1), 0.0).xyz + textureLod(uD, vec3(p / TILE.z, 2), 0.0).xyz;
      p = np.xz - d.xz;
    }
    return np.y - d.y - ripple(p, 0.0).x;
  }

  // --- under water
  const vec3 ABSORB = vec3(0.40, 0.065, 0.040);   // per metre, red goes first
  vec3 sunUnder(){ return refract(-uSun, vec3(0.0, 1.0, 0.0), 1.0 / 1.333); }
  vec3 volumeColor(vec3 rd, float d){
    vec3 su = sunUnder();
    float up = rd.y * 0.5 + 0.5;
    vec3 base = mix(vec3(0.000, 0.018, 0.030), vec3(0.010, 0.120, 0.150), pow(up, 1.6));
    base += vec3(0.04, 0.20, 0.20) * pow(max(dot(rd, -su), 0.0), 6.0) * 0.6;
    vec3 tint = exp(-ABSORB * d * 0.35);
    return base * 2.6 * exp(-d * 0.017) * mix(vec3(0.35, 0.8, 1.0), vec3(1.0), tint);
  }`;

  const BACK = HEAD + VIEW + `
  out vec4 o;
  void main(){
    vec3 r = ray(), rd = normalize(r);
    vec3 c;
    if (lens(r) < 0.0) c = volumeColor(rd, max(-uCam.y, 0.0));
    else {
      vec3 d = rd; d.y = abs(d.y);
      c = skyColor(d, 0.0);
      float mu = dot(rd, uSun);
      c += uSunCol * (smoothstep(0.999955, 0.999975, mu) * 60.0 + 0.30 * pow(max(mu, 0.0), 2200.0) + 0.075 * pow(max(mu, 0.0), 420.0) + 0.016 * pow(max(mu, 0.0), 60.0));
    }
    o = vec4(finish(c), 1.0);
  }`;

  const SEA_V = `#version 300 es
  precision highp float;
  precision highp sampler2DArray;
  precision highp sampler2D;
  in vec2 p;               // angle -1..1, distance 0..1
  uniform sampler2DArray uD;
  uniform sampler2D uRip;
  uniform vec2 uApex, uRes, uRipAt;
  uniform vec3 uCam, uFwd, uRight, uUp;
  uniform vec4 uFan;       // heading, half angle, first ring, log of the ratio
  uniform float uStep, uRipOn;
  const vec3 TILE = vec3(${L.map(x => x.toFixed(3)).join(',')});
  out vec2 vP;
  out vec3 vW;
  void main(){
    float a = uFan.x + p.x * uFan.y, r = uFan.z * exp(p.y * uFan.w);
    vec2 q = uApex + r * vec2(sin(a), cos(a));
    vec3 lod = log2(max(vec3(r * uStep) * ${N}.0 / TILE, 1e-3));
    vec3 d = textureLod(uD, vec3(q / TILE.x, 0), lod.x).xyz + textureLod(uD, vec3(q / TILE.y, 1), lod.y).xyz + textureLod(uD, vec3(q / TILE.z, 2), lod.z).xyz;
    vec2 u = (q - uRipAt) / ${RIP_SIZE.toFixed(1)} + 0.5;
    if (uRipOn > 0.5 && all(lessThan(abs(u - 0.5), vec2(0.499)))) d.y += textureLod(uRip, u, 0.0).x;
    vP = q;
    vW = vec3(q.x + d.x, d.y, q.y + d.z);
    vec3 v = vW - uCam;
    v.y -= dot(v.xz, v.xz) / 12.74e6;      // the earth is round
    vec3 e = vec3(dot(v, uRight), dot(v, uUp), dot(v, uFwd));
    const float n = 0.12, f = 9000.0;
    gl_Position = vec4(e.x * ${(2 * FOCAL).toFixed(3)} * uRes.y / uRes.x, e.y * ${(2 * FOCAL).toFixed(3)}, (e.z * (f + n) - 2.0 * f * n) / (f - n), e.z);
  }`;

  // how far the water at q is from the planking, measured along the waterline tools/boat.py draws
  const HULL = `
  float hull(vec2 q){ float x = clamp(q.x, -2.2, 2.1); return max(abs(q.y) - (0.8891 + x * (-0.1306 + x * (-0.2152 + x * (-0.0218 + x * (0.0132 + x * 0.0081))))), max(q.x - 2.10, -2.22 - q.x)); }`;

  // the sea again, only as something that can hide the boat, and with a dry hole where the boat is
  const COVER = `#version 300 es
  precision highp float;
  in vec3 vW;
  uniform vec4 uHull;
  out vec4 o;` + HULL + `
  void main(){ if (!gl_FrontFacing && hull(vW.xz - uHull.xy) < -0.02) discard; o = vec4(0.0); }`;

  const SEA_F = HEAD + VIEW + HULL + `
  in vec2 vP;
  in vec3 vW;
  out vec4 o;
  uniform sampler2D uMirror;
  uniform vec4 uHull;        // where the boat is, and how much of it there is
  uniform vec3 uLamp, uLampCol;

  float fresnel(float c){ return 0.02 + 0.98 * pow(1.0 - c, 5.0); }

  vec3 above(vec3 V, float t, vec2 s, vec2 var, float foam){
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    float nv = dot(n, V);
    if (nv < 0.02){ n = normalize(n + V * (0.02 - nv)); nv = 0.02; }
    float sg = sqrt(0.5 * (var.x + var.y));
    // Fresnel averaged over the waves too small to see (Bruneton et al. 2010)
    float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0 * exp(-2.69 * sg)) / (1.0 + 22.7 * pow(sg, 1.5));
    vec3 r = reflect(-V, n);
    r.y = abs(r.y) + sg * 0.55 * (1.0 - nv);
    r = normalize(r);
    vec3 refl = textureLod(uEnv, dirUV(r), clamp(1.3 + log2(1.0 + sg * 22.0), 0.0, 5.0)).rgb;
    // the boat, seen in the water
    if (uHull.w > 0.5){
      vec2 m = gl_FragCoord.xy / uRes + vec2(dot(s, uRight.xz) * 0.055, -abs(dot(s, uFwd.xz)) * 0.10 - 0.004) * min(1.0, 9.0 / t);
      vec4 b = texture(uMirror, m);
      refl = refl * (1.0 - b.a) + b.rgb;
    }
    // light that went in, scattered and came back out
    vec3 sky = textureLod(uEnv, vec2(0.0, 0.8), 6.0).rgb;
    float back = pow(max(dot(-V, normalize(vec3(uSun.x, 0.12, uSun.z))), 0.0), 3.0);
    float lift = clamp(vW.y * 1.1 + 0.50, 0.0, 1.15);
    float face = pow(clamp(0.5 - 0.5 * dot(uSun, n) + 0.12, 0.0, 1.0), 1.5);
    float sl = dot(uSunCol, vec3(0.30, 0.55, 0.15));
    vec3 body = vec3(0.010, 0.056, 0.066) * dot(sky, vec3(0.4)) * 3.0;
    body += vec3(0.016, 0.125, 0.112) * sl * lift * lift * (0.014 + 1.35 * back * face) * exp(-t * 0.014);
    foam *= mix(1.0, 0.4, smoothstep(12.0, 50.0, t));     // far off it blurs into pale smears
    if (uHull.w > 0.5){
      vec2 q = vW.xz - uHull.xy; float d = hull(q), stir = texture(uNoise, q * vec2(0.35, 0.9) - vec2(uTime * -0.10, 0.0)).a;
      body *= 1.0 - 0.6 * smoothstep(0.9, 0.0, d);
      body += uLampCol * vec3(0.10, 0.9, 0.7) * 0.020 / (1.0 + 0.55 * dot(vW - uLamp, vW - uLamp));
      // a bead of foam along the planking, a curl at the stem, and what the transom leaves behind
      float curl = smoothstep(-0.4, 1.9, q.x), trail = smoothstep(0.34, 0.0, abs(abs(q.y) - 0.30 - 0.13 * max(0.0, -q.x - 2.2))) * smoothstep(-7.0, -2.3, q.x) * step(q.x, -2.15);
      foam = max(foam, smoothstep(0.05 + 0.20 * stir + 0.24 * curl * stir, 0.0, d) * (0.55 + 0.25 * curl) + trail * stir * 0.62);
    }
    vec3 c = mix(body, refl, F);
    // sun glitter: the share of tiny facets that point the sun at the eye
    vec3 h = normalize(uSun + V);
    vec2 z = -h.xz / h.y - s, vv = var + 0.00012;
    float P = exp(-0.5 * dot(z * z, 1.0 / vv)) / (2.0 * PI * sqrt(vv.x * vv.y));
    float hy = h.y * h.y;
    c += uSunCol * min(fresnel(max(dot(V, h), 0.0)) * P / (4.0 * hy * hy * max(nv, 0.06)) * 0.055, 26.0);
    // foam
    if (foam > 0.01){
      float b = texture(uNoise, vP * 0.42).b * 0.45 + texture(uNoise, vP * 1.53 + 0.2).b * 0.35 + texture(uNoise, vP * 3.7 + 0.5).b * 0.20;
      float k = smoothstep(1.0 - foam, 1.35 - foam * 0.75, 1.0 - b);
      vec3 fc = sky * 1.5 + uSunCol * (0.030 + 0.10 * max(dot(n, uSun), 0.0));
      c = mix(c, fc, k * 0.82);
    }
    // haze on the way to the horizon
    vec3 hz = textureLod(uEnv, dirUV(normalize(vec3(-V.x, 0.006, -V.z))), 1.0).rgb;
    return mix(c, hz, 1.0 - exp(-t * 0.00062 - t * t * 1.1e-7));
  }

  vec3 below(vec3 rd, float t, vec2 s){
    float d0 = max(-uCam.y, 0.0);
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    float ci = max(dot(rd, n), 0.0), s2 = 1.777 * (1.0 - ci * ci);
    vec3 mirror = volumeColor(reflect(rd, n), 0.0) * 0.85;
    // Snell's window. Ripples too small to see soften its edge.
    float ct = sqrt(max(1.0 - s2, 0.0)), win = 1.0 - smoothstep(0.72, 1.16, s2);
    vec3 tr = s2 < 1.0 ? refract(rd, -n, 1.333) : normalize(vec3(rd.x, 0.02, rd.z));
    float mu = max(dot(tr, uSun), 0.0);
    vec3 th = textureLod(uEnv, dirUV(vec3(tr.x, abs(tr.y), tr.z)), 2.0).rgb * 1.7 + uSunCol * (pow(mu, 30.0) * 0.10 + pow(mu, 400.0) * 1.2);
    vec3 c = mix(mirror, th, win * (0.98 - 0.45 * pow(1.0 - ct, 5.0)));
    return c * exp(-ABSORB * t) + volumeColor(rd, d0) * (1.0 - exp(-t * 0.06));
  }

  void main(){
    vec3 v = vW - uCam; float t = length(v); vec3 rd = v / t;
    // sharp enough to sparkle, with the rest of the slope kept as roughness
    const float B = -0.7;
    vec4 a = texture(uS, vec3(vP / TILE.x, 0), B), b = texture(uS, vec3(vP / TILE.y, 1), B), c = texture(uS, vec3(vP / TILE.z, 2), B);
    // gusts roughen the water in patches, which also hides the tiling
    float gust = 0.35 + 1.25 * smoothstep(0.30, 0.72, texture(uNoise, vP * 0.0061 + uTime * 0.0006).a);
    vec4 rp = ripple(vP, 0.0);
    vec2 s = a.xy + b.xy + c.xy * gust + rp.zw;
    vec2 var = max(a.zw - a.xy * a.xy, 0.0) + max(b.zw - b.xy * b.xy, 0.0) + max(c.zw - c.xy * c.xy, 0.0) * gust * gust + 0.0011 * gust;
    bool under = uCam.y < -1.4 ? true : uCam.y > 1.4 ? false : gl_FrontFacing;
    vec3 col;
    if (under) col = below(rd, t, a.xy + b.xy * 0.8 + c.xy * 0.3 + rp.zw);
    else {
      float foam = texture(uD, vec3(vP / TILE.x, 0)).a + texture(uD, vec3(vP / TILE.y, 1)).a * 0.5;
      col = above(-rd, t, s, var, clamp(foam, 0.0, 1.0));
    }
    o = vec4(finish(col), 1.0);
  }`;

  // --- the boat
  const BOAT_V = `#version 300 es
  precision highp float;
  in vec3 p;
  layout(location = 1) in vec3 aN;
  layout(location = 2) in vec3 aC;
  layout(location = 3) in vec2 aU;
  layout(location = 4) in float aO;
  layout(location = 5) in float aM;
  uniform mat4 uPart, uPose, uShadeM;
  uniform vec3 uEye, uFwd, uRight, uUp, uLow, uHigh;
  uniform vec2 uRes;
  uniform float uTime, uFlip, uCast, uWind;
  out vec3 vN, vC, vW, vL;
  out vec2 vU;
  out float vO;
  flat out float vM;
  out vec4 vS;
  void main(){
    vec3 l = mix(uLow, uHigh, p), n = aN;
    if (aM > 10.5){                                       // bunting streams from the hoist
      float u = aU.x >= 4.0 ? (aU.x - 4.0) * 2.5 : aU.x >= 2.0 ? aU.x - 2.0 : aU.x, a = uTime * (4.5 + 1.8 * uWind) - u * 7.5;
      l.z += (sin(a) * 0.105 + sin(a * 1.7 + 1.0) * 0.03) * u; l.y += sin(a * 0.8 + aU.y * 1.5) * 0.030 * u - u * u * 0.10 / uWind;
      n.x += cos(a) * 0.9 * (0.3 + u);
    } else if (aM > 3.5 && aM < 4.5){                     // canvas breathes
      float a = uTime * (1.3 + uWind) + aU.x * 3.1 + aU.y * 2.3; l.z += sin(a) * 0.006 * uWind; n.x += cos(a) * 0.045 * uWind;
    }
    vec4 q = uPart * vec4(l, 1.0), w = uPose * q;
    vL = l; vW = w.xyz; vC = aC; vU = aU; vO = aO; vM = aM;
    vN = mat3(uPose) * mat3(uPart) * n;
    vS = uShadeM * vec4(vW + normalize(vN) * 0.02, 1.0);
    if (uCast > 0.5){ gl_Position = uShadeM * w; return; }
    vec3 v = vec3(vW.x, uFlip > -90.0 ? 2.0 * uFlip - vW.y : vW.y, vW.z) - uEye;
    vec3 e = vec3(dot(v, uRight), dot(v, uUp), dot(v, uFwd));
    const float nr = 0.12, f = 9000.0;
    gl_Position = vec4(e.x * ${(2 * FOCAL).toFixed(3)} * uRes.y / uRes.x, e.y * ${(2 * FOCAL).toFixed(3)}, (e.z * (f + nr) - 2.0 * f * nr) / (f - nr), e.z);
  }`;

  const EMPTY = `#version 300 es
  precision mediump float;
  out vec4 o;
  void main(){ o = vec4(0.0); }`;

  const BOAT_F = HEAD + VIEW + `
  precision highp sampler2DShadow;
  in vec3 vN, vC, vW, vL;
  in vec2 vU;
  in float vO;
  flat in float vM;
  in vec4 vS;
  out vec4 o;
  uniform sampler2D uPaint;
  uniform sampler2DShadow uShade;
  uniform vec3 uLamp, uLampCol, uWarm, uWarmCol, uTint;
  uniform float uFlip, uHot, uLit;

  // a line of a given half width at zero, kept from flickering when it gets thin
  float line(float d, float w){ float e = fwidth(d) + 1e-5; return smoothstep(w + e, w - e, abs(d)) * min(1.0, w * 2.0 / e); }
  vec4 art(vec4 r, vec2 u){ if (any(lessThan(u, vec2(0.004))) || any(greaterThan(u, vec2(0.996)))) return vec4(0.0); return texture(uPaint, (r.xy + vec2(u.x, 1.0 - u.y) * r.zw) / vec2(2048.0, 1024.0)); }
  vec3 over(vec3 c, vec4 a){ return a.a > 0.0 ? c * (1.0 - a.a) + pow(a.rgb / a.a, vec3(2.2)) * a.a : c; }

  void main(){
    if (uFlip > -90.0 && vW.y < uFlip - 0.05) discard;
    int m = int(vM + 0.5);
    vec3 n = normalize(vN), eye = uCam;
    if (uFlip > -90.0) eye.y = 2.0 * uFlip - eye.y;
    vec3 V = normalize(eye - vW), alb = pow(vC, vec3(2.2)), self = vec3(0.0), thru = vec3(0.0);
    float gloss = 0.25, tight = 40.0, metal = 0.0, gold = 0.0, face = sign(eye.z - vW.z), dark = max(uNight, uGloom * 0.65);
    if ((m == 4 || m == 11) && dot(n, V) < 0.0) n = -n;

    if (m == 1){                                          // painted planking
      float k = floor(vU.y), f = fract(vU.y);
      vec4 g = texture(uNoise, vec2(vU.x * 0.31, vU.y * 0.27));
      alb *= 0.93 + 0.12 * g.r;                           // laid on with a brush
      float y = vL.y - 0.035 - 0.012 * vL.x * vL.x * 0.2, e = fwidth(y) * 0.7 + 1e-5;
      vec3 red = vec3(0.36, 0.070, 0.045) * (0.8 + 0.4 * g.a), navy = vec3(0.018, 0.045, 0.070);
      if (k > 7.5) alb = navy * (0.9 + 0.3 * g.r);
      vec2 u = vec2(vL.z < 0.0 ? (vL.x + 1.62) / 2.52 : (0.90 - vL.x) / 2.52, (vL.y - 0.085) / 0.410);
      vec4 a = art(vec4(0.0, 0.0, 1536.0, 250.0), u);
      gold = a.a > 0.0 ? smoothstep(0.40, 0.60, a.g / a.a) * smoothstep(0.75, 0.45, a.b / a.a) * a.a : 0.0;
      alb = over(alb, a);
      if (k > 7.5){ float cove = line(f - 0.30, 0.055) * smoothstep(0.12, 0.2, vU.x) * smoothstep(4.62, 4.5, vU.x); alb = mix(alb, vec3(0.80, 0.50, 0.13), cove); gold = max(gold, cove); }
      alb = mix(alb, navy, smoothstep(-e, e, 0.028 - y)); alb = mix(alb, red, smoothstep(-e, e, -0.012 - y));
      gold *= smoothstep(-e, e, y - 0.028);
      alb *= mix(1.0, 0.80 + 0.25 * g.b, smoothstep(0.16, 0.0, y) * 0.7);                                  // where the sea has worked at it
      // rivet heads, stopped and painted over, still telling under the paint
      vec2 r = vec2((fract(vU.x / 0.145) - 0.5) * 0.145, (f - 0.10) * 0.15); float d = length(r), fade = smoothstep(0.012, 0.004, fwidth(vU.x));
      if (k > 0.5){ alb *= 1.0 - 0.22 * smoothstep(0.0075, 0.0055, d) * smoothstep(0.003, 0.0055, d) * fade; n = normalize(n + vec3(r.x, r.y, 0.0) * 40.0 * smoothstep(0.0075, 0.004, d) * fade); }
      gloss = 0.55;
    } else if (m == 2){                                   // oiled and varnished timber
      vec4 a = texture(uNoise, vec2(vU.x * 0.16, vU.y * 2.3)), b = texture(uNoise, vec2(vU.x * 0.55 + 0.3, vU.y * 9.0));
      float g = a.r * 0.6 + b.a * 0.4, ring = smoothstep(0.35, 0.65, fract(g * 7.0));
      alb *= mix(vec3(0.62, 0.52, 0.44), vec3(1.16, 1.12, 1.04), g) * (0.88 + 0.16 * ring); gloss = 0.6; tight = 60.0;
    } else if (m == 3){                                   // laid rope, three strands
      float w = fwidth(vU.x * 62.0), s = fract(vU.x * 62.0 + vU.y * 2.0), h = abs(s - 0.5) * 2.0, k = smoothstep(0.9, 0.35, w);
      alb *= mix(1.0, mix(1.12, 0.50, h * h), k); gloss = 0.03;
    } else if (m == 4){                                   // tanned canvas, cloths seamed up and down
      vec2 q = vU; float c = q.x / 0.36, e = (fract(c) - 0.5) * 0.36, sd = abs(e);
      vec4 g = texture(uNoise, q * 0.21), g2 = texture(uNoise, q * 1.7);
      alb = mix(alb, vec3(dot(alb, vec3(0.4))), 0.16) * vec3(0.66, 0.62, 0.56) * (0.74 + 0.42 * g.r + 0.12 * (g2.a - 0.5) + 0.05 * sin(floor(c) * 12.9));
      float seam = line(sd - 0.016, 0.0022), lap = smoothstep(0.018, 0.012, sd), st = line(sd - 0.010, 0.0014) * step(0.42, fract(q.y * 42.0));
      alb *= 1.0 - 0.34 * seam - 0.14 * lap; alb = mix(alb, vec3(0.55, 0.34, 0.20), st * 0.6 * smoothstep(0.02, 0.004, fwidth(q.y)));
      n = normalize(n + vec3(e * 5.0 * lap, 0.0, 0.0) + (g2.rga - 0.5) * 0.10);
      thru = alb * vec3(1.2, 0.95, 0.75); gloss = 0.03;
    } else if (m == 5){ metal = 1.0; gloss = 1.0; tight = 120.0; alb = mix(alb, vec3(0.16, 0.10, 0.045), (1.0 - vO) * 0.7 + 0.25 * texture(uNoise, vL.xy * 1.9 + vL.z).r); }
    else if (m == 6){ gloss = 0.5; tight = 30.0; }
    else if (m == 7){ alb *= 0.5 + 0.5 * uTint; self = alb * uTint * (0.35 + uLit * 0.9); gloss = 1.0; tight = 120.0; }
    else if (m == 8){
      float k = floor(vU.x); vec2 u = vec2(fract(vU.x), vU.y); gloss = 0.08; if (vU.x > 3.4 && vU.x < 5.6) k = 4.0;
      if (k < 1.5) alb = over(alb, art(vec4(912.0, 256.0, 600.0, 410.0), u));
      else if (k > 5.5){ vec4 a = art(vec4(0.0, 512.0, 600.0, 404.0), u); float rim = smoothstep(0.0, 0.05, min(min(u.x, 1.0 - u.x), min(u.y, 1.0 - u.y))); alb *= 0.55 + 0.5 * texture(uNoise, vec2(vU.x * 0.3, vU.y * 1.3)).r; self = vec3(0.30, 0.95, 0.72) * (a.a * 1.0 + 0.16 * rim) * uLit * mix(0.62, 0.95, dark); }
      else if (k < 3.5) { alb = over(alb, art(vec4(1536.0, 0.0, 512.0, 512.0), vU - vec2(2.0, 0.0))); gloss = 0.9; tight = 200.0; }
      else { vec4 g = texture(uNoise, vec2(vU.x * 0.16, vU.y * 0.62)), g3 = texture(uNoise, vec2(vU.x * 0.5, vU.y * 2.4)); float ring = smoothstep(0.35, 0.65, fract((g.r * 0.6 + g3.a * 0.4) * 7.0)); alb *= mix(vec3(0.62, 0.52, 0.44), vec3(1.16, 1.12, 1.04), g.r * 0.6 + g3.a * 0.4) * (0.88 + 0.16 * ring) * (1.0 - 0.45 * line(fract(vU.y * 1.27 + 0.2) - 0.5, 0.012)); vec4 a = art(vec4(0.0, 256.0, 900.0, 243.0), vec2(vU.x - 4.0, vU.y)); gold = a.a > 0.0 ? smoothstep(0.40, 0.60, a.g / a.a) * smoothstep(0.75, 0.45, a.b / a.a) * a.a : 0.0; alb = over(alb, a); gloss = 0.6; }
    } else if (m == 9){                                   // saguaro: pale spines along each rib
      float r = abs(fract(vU.y) - 0.5) * 2.0; alb *= mix(1.18, 0.42, smoothstep(0.15, 1.0, 1.0 - r));
      float s = smoothstep(0.80, 0.92, r) * smoothstep(0.30, 0.12, abs(fract(vL.y * 34.0) - 0.5)); alb = mix(alb, vec3(0.78, 0.70, 0.48), s * smoothstep(0.02, 0.006, fwidth(vL.y))); gloss = 0.12;
    } else if (m == 10) self = alb * mix(0.6, 1.8, dark);
    else if (m == 11){
      if (vU.x >= 2.0 && vU.x < 3.5){ vec2 c = abs(vec2(vU.x - 2.0, vU.y) - 0.5); alb = mix(alb, vec3(0.010, 0.010, 0.012), step(max(c.x, c.y), 0.19)); }
      alb *= 0.86 + 0.25 * texture(uNoise, vU * 1.3).r; thru = alb; gloss = 0.02;
    }

    // sun, with a soft shadow
    float nl = dot(n, uSun), sh = 0.0;
    vec3 sp = vS.xyz * 0.5 + 0.5;
    for (int i = 0; i < 4; i++) sh += texture(uShade, vec3(sp.xy + (vec2(i % 2, i / 2) - 0.5) * 0.0013, sp.z - 0.0012));
    sh *= 0.25;
    vec3 sun = uSunCol * 0.21 * smoothstep(-0.04, 1.0, nl) * sh;
    // sky from above, sea from below, and a lift on the side facing you
    vec3 up = textureLod(uEnv, vec2(0.0, 0.85), 6.0).rgb, around = textureLod(uEnv, dirUV(normalize(vec3(n.x, max(n.y, 0.0) + 0.12, n.z))), 5.5).rgb;
    vec3 amb = mix(up * vec3(0.18, 0.50, 0.52), mix(around, up, 0.45) * 1.55, smoothstep(-0.9, 0.35, n.y));
    amb += (up * vec3(1.35, 1.0, 0.78) + dot(uSunCol, vec3(0.012))) * (0.35 + 0.65 * max(dot(n, V), 0.0)) * (1.25 + (1.5 + 1.6 * uGloom) * uNight);
    float ao = mix(vO, 1.0, 0.10); amb *= ao * mix(vec3(1.0), vec3(1.10, 0.96, 0.84), 1.0 - ao);     // light that reaches a corner has bounced off timber
    vec3 c = alb * (sun + amb);
    c += thru * uSunCol * 0.135 * smoothstep(0.0, 0.8, max(dot(-n, uSun), 0.0) + 0.12) * mix(0.75, 1.0, sh);
    // lamps
    vec3 L = uLamp - vW; float d2 = dot(L, L); c += alb * uLampCol * max(dot(n, L / sqrt(d2)) * 0.7 + 0.3, 0.0) * 0.05 / (0.06 + d2) * ao;
    L = uWarm - vW; d2 = dot(L, L); c += alb * uWarmCol * max(dot(n, L / sqrt(d2)) * 0.75 + 0.25, 0.0) * 0.62 / (0.30 + d2) * (0.35 + 0.65 * ao);
    // varnish, paint and brass
    vec3 r = reflect(-V, n); metal = max(metal, gold); gloss = max(gloss, gold);
    float F = 0.035 + 0.55 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
    vec3 env = textureLod(uEnv, dirUV(normalize(vec3(r.x, abs(r.y) + 0.02, r.z))), mix(4.2, 2.6, metal)).rgb * (r.y < 0.0 ? vec3(0.45, 0.6, 0.62) : vec3(1.0)) * mix(ao, 1.0, 0.2);
    c = mix(mix(c, env, F * gloss), c * 0.55 + alb * (env * 1.5 + up * 0.6), metal * 0.8);
    c += mix(vec3(1.0), alb * 2.0, metal) * uSunCol * pow(max(dot(r, uSun), 0.0), tight) * sh * 0.11 * gloss;
    c += mix(vec3(1.0), alb * 2.0, metal) * uWarmCol * pow(max(dot(r, normalize(uWarm - vW)), 0.0), 24.0) * 0.30 * gloss / (0.4 + d2);
    c += self;
    c *= 1.0 + uHot * 0.30; c += alb * uHot * up * 0.35;
    if (uFlip > -90.0){ o = vec4(c, 1.0); return; }

    vec3 v = vW - uCam; float t = length(v);
    if (lens(ray()) < 0.0){
      float dp = max(-vW.y, 0.0);
      c = (c * 0.8 + alb * vec3(0.42, 0.40, 0.38) * (0.55 + 0.45 * n.y + 0.5 * max(dot(n, V), 0.0)) * ao) * exp(-ABSORB * (t * 0.35 + dp * 0.6)) + volumeColor(v / t, max(-uCam.y, 0.0)) * (1.0 - exp(-t * 0.075));
    }
    o = vec4(finish(c), 1.0);
  }`;

  // soft halos around the bulbs and the lamp, for the dark
  const GLOW_V = `#version 300 es
  precision highp float;
  in vec3 p;
  layout(location = 1) in vec4 aG;
  uniform vec3 uCam, uFwd, uRight, uUp;
  uniform vec2 uRes;
  uniform float uTime;
  out vec3 vG;
  void main(){
    vec3 v = p - uCam, e = vec3(dot(v, uRight), dot(v, uUp), dot(v, uFwd));
    gl_Position = vec4(e.x * ${(2 * FOCAL).toFixed(3)} * uRes.y / uRes.x, e.y * ${(2 * FOCAL).toFixed(3)}, 0.0, max(e.z, 0.01));
    gl_PointSize = aG.x * ${FOCAL} * uRes.y / max(e.z, 0.3);
    vG = aG.yzw * (0.93 + 0.07 * sin(uTime * 2.3 + p.x * 7.0));
  }`;
  const GLOW_F = `#version 300 es
  precision highp float;
  in vec3 vG;
  out vec4 o;
  uniform float uGlow;
  void main(){ float d = length(gl_PointCoord - 0.5) * 2.0, a = max(0.0, 1.0 - d); o = vec4(vG * a * a * a * uGlow, 0.0); }`;

  const LAYER = HEAD + `
  out vec4 o;
  uniform sampler2D uSrc;
  void main(){ o = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); }`;

  // Which things can be pressed. The things are drawn flat, each in its own number, and then a fine line
  // follows the edge of each one with a little light around it, and turns bolder and green when it is pointed at.
  const PICK = `#version 300 es
  precision mediump float;
  uniform float uHot, uPick;
  out vec4 o;
  void main(){ o = vec4(uPick, uHot, 0.0, 1.0); }`;
  const LINE = HEAD + `
  out vec4 o;
  uniform sampler2D uSrc;
  uniform float uWide, uShow;
  uniform vec2 uRes;
  void main(){
    vec2 q = gl_FragCoord.xy / uRes; vec4 c = texture(uSrc, q);
    if (c.a > 0.99){ o = vec4(0.0); return; }
    float fine = 0.0, bold = 0.0, glow = 0.0, hot = 0.0;
    for (int i = 0; i < 12; i++){
      float a = float(i) * 0.5236; vec2 d = vec2(cos(a), sin(a)) * uWide / uRes;
      vec4 s1 = texture(uSrc, q + d * 0.42), s2 = texture(uSrc, q + d * 0.85), s3 = texture(uSrc, q + d.yx * 1.7), s4 = texture(uSrc, q + d * 2.7);
      fine = max(fine, s1.a); bold = max(bold, s2.a); glow += s2.a * 0.4 + s3.a * 0.35 + s4.a * 0.25;
      hot = max(hot, max(max(s1.g, s2.g), max(s3.g, s4.g)));
    }
    glow /= 12.0; hot = clamp(hot, 0.0, 1.0);
    float line = mix(fine, bold, hot), k = max(line * mix(0.9, 1.0, hot), glow * mix(0.55, 0.95, hot)) * (1.0 - c.a);
    o = vec4(mix(vec3(1.0, 0.965, 0.88), vec3(0.424, 0.941, 0.769), hot), 1.0) * k * uShow;
  }`;

  // a shoal keeping company with the boat. Each fish is one bent quad, drawn from its number alone.
  const FISH = 90;
  const FISH_V = `#version 300 es
  precision highp float;
  uniform vec3 uCam, uFwd, uRight, uUp, uShoal;
  uniform vec2 uRes;
  uniform float uTime;
  out vec2 vQ;
  out vec3 vW, vD;
  out float vK;
  float h(float n){ return fract(sin(n * 127.1 + 3.7) * 43758.5453); }
  void main(){
    float n = float(gl_InstanceID), a = h(n), b = h(n + 91.0), c = h(n + 211.0), t = uTime;
    int v = gl_VertexID; float s = float(v / 2) / 7.0, side = float(v % 2) * 2.0 - 1.0;
    // they hold together loosely, pour round one another, and turn as one now and then
    vec3 o = vec3((a - 0.5) * 4.6, (b - 0.5) * 1.5, (c - 0.5) * 2.4); float w = t * 0.23 + a * 1.1;
    o += vec3(sin(w * 1.7 + b * 6.0) * 0.5, sin(w * 2.3 + c * 6.0) * 0.22, cos(w * 1.3 + a * 6.0) * 0.6); o.y += sin(o.x * 0.9 + t * 0.35) * 0.35; 
    float turn = sin(t * 0.21 + o.x * 0.25) * 0.55, len = 0.17 + 0.09 * b, beat = t * (6.0 + 3.0 * c) + n;
    vec3 f = normalize(vec3(cos(turn), 0.14 * cos(o.x * 0.9 + t * 0.35), sin(turn))), l = normalize(vec3(-f.z, 0.0, f.x)), u = cross(l, f);
    float bend = sin(beat - s * 3.6) * 0.075 * s * s;
    vec3 p = uShoal + o + f * (0.5 - s) * len + l * bend * len * 2.0 + u * side * len * 0.21;
    vQ = vec2(s, side); vW = p; vD = l; vK = a;
    vec3 e = p - uCam; e = vec3(dot(e, uRight), dot(e, uUp), dot(e, uFwd));
    gl_Position = vec4(e.x * ${(2 * FOCAL).toFixed(3)} * uRes.y / uRes.x, e.y * ${(2 * FOCAL).toFixed(3)}, 0.0, max(e.z, 0.05)); if (e.z < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;
  const FISH_F = HEAD + VIEW + `
  in vec2 vQ;
  in vec3 vW, vD;
  in float vK;
  out vec4 o;
  void main(){
    float s = vQ.x, y = vQ.y, body = s < 0.80 ? pow(max(sin(pow(s / 0.86, 0.62) * PI), 0.0), 0.75) * 0.92 : mix(0.13, 0.95, pow((s - 0.80) / 0.20, 0.9)), fork = s > 0.90 ? (s - 0.90) / 0.10 * 0.55 : 0.0;
    float d = body - abs(y), e = fwidth(y) + 0.02; float a = smoothstep(0.0, e, d) * smoothstep(-0.02, e, abs(y) - fork); if (a < 0.02 || lens(ray()) > 0.0) discard;
    vec3 v = vW - uCam; float t = length(v); vec3 rd = v / t; float d0 = max(-uCam.y, 0.0);
    vec3 sky = volumeColor(vec3(0.0, 1.0, 0.0), max(-vW.y, 0.0)), back = volumeColor(rd, d0);
    float flash = pow(abs(dot(normalize(vD), normalize(vec3(0.25, 0.25, 1.0)))), 5.0);
    vec3 c = mix(sky * vec3(0.55, 0.62, 0.66) * (0.75 + 2.6 * flash), sky * 0.07, smoothstep(-0.05, 0.42, y / max(body, 0.1) * 0.8));
    c = mix(c, sky * 0.05, smoothstep(0.045, 0.030, length(vec2(s - 0.12, y * 0.21 - 0.03))));
    c = mix(back, c, exp(-t * 0.075)); a *= smoothstep(1.0, 2.2, t);
    o = vec4(finish(c), 1.0) * a;
  }`;

  // rain, in three sheets
  const RAIN = HEAD + VIEW + `
  out vec4 o;
  uniform float uRain;
  void main(){
    vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
    if (lens(ray()) < 0.0) discard;
    float a = 0.0;
    for (int k = 0; k < 3; k++){
      float f = float(k), sc = 34.0 + f * 26.0;
      vec2 g = vec2(uv.x + uv.y * (0.10 + 0.02 * f), uv.y) * vec2(sc, 2.1 + f * 0.9);
      float col = floor(g.x), r = hash12(vec2(col, f * 7.0));
      g.y += uTime * (4.6 - f * 0.7) + r * 13.0;
      float q = hash12(vec2(col, floor(g.y) + f * 31.0)), x = abs(fract(g.x) - 0.5), y = fract(g.y);
      a += step(q, 0.62 * uRain) * smoothstep(0.16, 0.0, x) * smoothstep(0.0, 0.05, y) * smoothstep(0.42, 0.05, y) * (0.42 - f * 0.10);
    }
    vec3 c = finish(textureLod(uEnv, vec2(0.0, 0.7), 6.0).rgb * 2.2 + 0.02);
    o = vec4(c * a, a);
  }`;

  // light shafts are soft, so a sixteenth of the pixels is plenty
  const SHAFT = HEAD + VIEW + `
  out vec4 o;
  void main(){
    vec3 rd = normalize(ray()), su = sunUnder();
    float d0 = max(-uCam.y, 0.0), far = rd.y > 0.0 ? min(d0 / rd.y, 38.0) : 38.0, sh = 0.0;
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    for (int i = 0; i < 18; i++){
      float tt = (float(i) + j) / 18.0 * far;
      vec3 p = uCam + rd * tt; float dp = max(-p.y, 0.0);
      vec2 q = p.xz - su.xz * (p.y / su.y);
      float k = textureLod(uD, vec3(q * 0.42 / TILE.y, 2), 1.5 + dp * 0.09).a;
      sh += max(k - 0.95, 0.0) * exp(-dp * 0.06 - tt * 0.05);
    }
    o = vec4(sh / 18.0 * (0.35 + 0.65 * pow(max(dot(rd, -su), 0.0), 2.0)));
  }`;

  // light shafts, drifting snow, sparks in the dark and the waterline on the lens
  const HAZE = HEAD + VIEW + `
  out vec4 o;
  uniform vec2 uLook, uMouse;
  uniform sampler2D uShaft;
  uniform float uSolid, uFloor;
  // the bed: ribbed sand, with the light of the surface still moving over it
  vec3 bed(vec3 p, float t){
    vec2 q = p.xz; vec4 n = texture(uNoise, q * 0.045); float w = q.x * 13.0 + q.y * 5.0 + n.r * 26.0 + texture(uNoise, q * 0.21).a * 7.0, e = smoothstep(3.0, 15.0, t);
    float rib = sin(w) * 0.5 + sin(w * 2.0 + 1.0) * 0.18, lee = cos(w);
    vec3 c = mix(vec3(0.30, 0.25, 0.17), vec3(0.42, 0.36, 0.25), n.a) * (1.0 + (rib * 0.20 + lee * 0.30) * (1.0 - e));
    c *= 0.80 + 0.35 * texture(uNoise, q * 0.9).r;
    vec2 g = q * 2.2, id = floor(g), f = fract(g) - 0.5; float r = hash12(id + 4.0);       // pebbles and shell
    if (r > 0.86) c = mix(c, vec3(0.62, 0.58, 0.50) * (0.6 + 3.0 * (r - 0.86)), smoothstep(0.075, 0.045, length(f - (vec2(hash12(id + 1.3), r) - 0.5) * 0.5)) * (1.0 - e));
    float k = textureLod(uD, vec3(q * 0.42 / TILE.y, 2), 1.0 + t * 0.1).a;
    return c * vec3(0.52, 0.86, 1.12) * (1.15 + 2.6 * max(k - 0.9, 0.0));
  }
  void main(){
    vec3 r = ray(), rd = normalize(r);
    float side = lens(r), dark = 0.0;
    vec3 add = vec3(0.0);
    if (uCross > 0.5){
      float m = abs(side);
      dark = 0.7 * smoothstep(0.0045, 0.0, m);
      add += vec3(0.35, 0.5, 0.52) * smoothstep(0.008, 0.003, m) * smoothstep(0.0015, 0.004, m) * 0.35 * step(0.0, side);
    }
    if (side < 0.0){
      float d0 = max(-uCam.y, 0.0);
      if (d0 < 34.0){
        vec2 q = gl_FragCoord.xy / uRes, e = 3.0 / uRes;
        float k = texture(uShaft, q + e).r + texture(uShaft, q - e).r + texture(uShaft, q + vec2(e.x, -e.y)).r + texture(uShaft, q + vec2(-e.x, e.y)).r;
        add += vec3(0.16, 0.44, 0.44) * k * 0.36 * smoothstep(34.0, 20.0, d0) * (0.35 + 0.65 * smoothstep(1.0, 9.0, d0));
      }
      vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
      float snow = 0.0;
      for (int k = 0; k < 3; k++){
        float fl = float(k), sc = 9.0 + fl * 9.0;
        vec2 g = uv * sc + vec2(uLook.x * sc * 0.6, uCam.y * (0.9 - fl * 0.25) + uLook.y * sc * 0.6) + vec2(sin(uTime * 0.07 + fl) * 0.6, uTime * (0.03 + fl * 0.015));
        vec2 id = floor(g), f = fract(g) - 0.5;
        float rn = hash12(id + fl * 17.0);
        if (rn > 0.72){
          vec2 of = vec2(hash12(id + 3.1), hash12(id + 7.7)) - 0.5;
          snow += smoothstep((0.040 + 0.05 * rn) * (1.0 - fl * 0.2), 0.0, length(f - of * 0.7)) * (0.55 - fl * 0.12);
        }
      }
      add += vec3(0.65, 0.8, 0.85) * snow * (0.34 * exp(-d0 * 0.012) + 0.10);
      if (d0 > 18.0){
        vec2 g = uv * 26.0 + vec2(0.0, uCam.y * 1.3) + uTime * vec2(0.05, 0.11);
        vec2 id = floor(g), f = fract(g) - 0.5;
        float rn = hash12(id * 1.37 + 9.0), fk = 0.5 + 0.5 * sin(uTime * (1.0 + rn * 3.0) + rn * 40.0);
        float near = exp(-length(uv - vec2(uMouse.x * uRes.x / uRes.y, uMouse.y) * 0.5) * 3.2);
        float sp = (smoothstep(0.06, 0.0, length(f)) + 0.25 * smoothstep(0.3, 0.0, length(f))) * step(0.93 - near * 0.25, rn) * fk;
        add += vec3(0.25, 0.85, 1.0) * sp * smoothstep(18.0, 34.0, d0) * (0.16 + near);
      }
    }
    vec3 sea = volumeColor(rd, max(-uCam.y, 0.0));
    if (uSolid > 0.5 && rd.y < -0.004){ float t = (uCam.y + uFloor) / -rd.y; if (t < 60.0) sea = mix(sea, bed(uCam + rd * t, t), exp(-t * 0.115)); }
    o = uSolid > 0.5 ? vec4(finish(sea) + add, 1.0) : vec4(add, dark);
  }`;

  // ---------------------------------------------------------------- the sea state
  // Deterministic random numbers, so everyone sees the same sea.
  function rng(a) { return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  function seaState(opt) {
    const { height, wind, heading, fetch } = opt;
    const wp = 22 * Math.pow(G * G / (wind * fetch), 1 / 3), alpha = 0.076 * Math.pow(wind * wind / (fetch * G), 0.22);
    const swell = { w: 0.95, dir: heading + 0.55, share: 0.30 };
    const energy = (kx, kz, k) => {
      const w = Math.sqrt(G * k), dw = 0.5 * Math.sqrt(G / k);
      const sg = w <= wp ? 0.07 : 0.09;
      const S = alpha * G * G / Math.pow(w, 5) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(3.3, Math.exp(-((w - wp) ** 2) / (2 * sg * sg * wp * wp)));
      const th = Math.atan2(kx, kz), c = Math.cos((th - heading) / 2);
      // long waves follow the wind, short ones spread out
      const s = Math.max(1.2, 9.5 * Math.pow(w / wp, w < wp ? 4 : -1.6));
      const D = Math.pow(Math.abs(c), 2 * s) * Math.sqrt(s / Math.PI) * 0.5;
      const q = Math.cos((th - swell.dir) / 2), Sw = Math.exp(-((w - swell.w) ** 2) / 0.006) * swell.share * 6;
      return (S * D + Sw * 0.02 * Math.pow(Math.abs(q), 60)) * dw / k * Math.exp(-k * k * 1.6e-5);
    };
    const W = N * 3, h0 = new Float32Array(W * N * 2), out = new Float32Array(W * N * 4);
    const rand = rng(20261230), gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    let sum = 0; const modes = [];
    for (let c = 0; c < 3; c++) {
      const dk = 2 * Math.PI / L[c];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const a = gauss(), b = gauss();
        const kx = (x < N / 2 ? x : x - N) * dk, kz = (y < N / 2 ? y : y - N) * dk, k = Math.hypot(kx, kz);
        if (k < 1e-5 || k < CUT[c] || k >= CUT[c + 1] || k > dk * N * 0.48) continue;
        const e = Math.sqrt(energy(kx, kz, k)) * dk, i = (y * W + c * N + x) * 2;
        h0[i] = a * e; h0[i + 1] = b * e; sum += 2 * (h0[i] ** 2 + h0[i + 1] ** 2);
        if (c < 2) modes.push([kx, kz, i, k, 0.5 * L[c] / N]);
      }
    }
    const f = height / 4 / Math.sqrt(sum);
    for (let i = 0; i < h0.length; i++) h0[i] *= f;
    for (let c = 0; c < 3; c++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * W + c * N + x, j = ((N - y) % N) * W + c * N + (N - x) % N;
      out[i * 4] = h0[i * 2]; out[i * 4 + 1] = h0[i * 2 + 1]; out[i * 4 + 2] = h0[j * 2]; out[i * 4 + 3] = -h0[j * 2 + 1];
    }
    // the strongest few waves, so the camera can float on them without reading the GPU back
    const mag = m => h0[m[2]] ** 2 + h0[m[2] + 1] ** 2, w0 = 2 * Math.PI / LOOP;
    const all = modes.sort((a, b) => mag(b) - mag(a)).slice(0, 460).map(([kx, kz, i, k, half]) => ({ kx, kz, ux: kx / k * 1.05, uz: kz / k * 1.05, w: Math.floor(Math.sqrt(G * k * (1 + k * k * 7.5e-6)) / w0 + 0.5) * w0, off: -(kx + kz) * half, a: 2 * h0[i], b: 2 * h0[i + 1] }));
    const swellAt = (x, z, t) => { let h = 0; for (let i = 0; i < 48; i++) { const m = all[i], p = m.kx * x + m.kz * z + m.w * t; h += m.a * Math.cos(p) - m.b * Math.sin(p); } return h; };
    // height of the water right at a place, with the sideways pull of the waves undone
    const waterAt = (x, z, t, amp) => {
      let qx = x, qz = z, h = 0;
      for (let n = 0; n < 3; n++) {
        let dx = 0, dz = 0; h = 0;
        for (const m of all) { const p = m.kx * qx + m.kz * qz + m.w * t + m.off, c = Math.cos(p), s = Math.sin(p), d = -(m.a * s + m.b * c); h += m.a * c - m.b * s; dx += d * m.ux; dz += d * m.uz; }
        qx = x - dx * amp; qz = z - dz * amp;
      }
      return h * amp;
    };
    return { h0: out, swellAt, waterAt };
  }

  // colour of the sun after its long way through the air
  function sunColor(sun) {
    const R = 6360e3, T = 6420e3, b = R * sun[1], len = -b + Math.sqrt(b * b - R * R + T * T), n = 200, d = len / n;
    let r = 0, m = 0, z = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * d, h = Math.hypot(sun[0] * t, R + sun[1] * t, sun[2] * t) - R;
      r += Math.exp(-h / 8000) * d; m += Math.exp(-h / 1200) * d; z += Math.max(0, 1 - Math.abs(h - 25e3) / 15e3) * d;
    }
    return [[5.8e-6, 0.65e-6], [13.5e-6, 1.88e-6], [33.1e-6, 0.085e-6]].map(([br, bo], i) => 22 * Math.exp(-(br * r + 5.5e-6 * m + bo * z)) * [1, 0.86, 1][i] + [0, 0.1, 0.45][i]);
  }

  // ---------------------------------------------------------------- setup
  function program(gl, vs, fs) {
    const sh = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; });
    const p = gl.createProgram();
    sh.forEach(s => gl.attachShader(p, s));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    return { p, sh };
  }
  function ready(gl, { p, sh }) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(sh.map(s => gl.getShaderInfoLog(s)).join('') + gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  function create(canvas, opts = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve, failIfMajorPerformanceCaveat: !opts.fixedQuality });
    if (!gl) return null;
    const small = opts.small !== undefined ? opts.small : Math.min(screen.width, screen.height) < 700;
    const NA = small ? 140 : 200, NR = small ? 210 : 270;       // mesh, angle by distance

    // state.sun is the height of the sun in radians. 0.055 is about 4 degrees, a little right of centre.
    const az = 0.32;
    let sun, sunCol, sunAt = null;
    function placeSun() {
      const { sun: el, night, gloom } = state;
      sunAt = [el, night, gloom].join(); sun = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
      // at night the same light stands in for the moon
      sunCol = sunColor(sun).map((c, i) => (c + ([0.42, 0.52, 0.74][i] - c) * night) * (1 - 0.94 * gloom));
    }

    const state = { cam: [0, 1.6, 0], look: [0, -0.06], mouse: [0, 0], exposure: 0.62, sun: 0.055, amp: 1, night: 0, gloom: 0, rain: 0, boat: null, floor: 36.6 };
    placeSun();
    // Resolution follows the frame budget. 1 is the full sharpness of the screen.
    const cap = small ? 1.6e6 : 4.2e6;
    const q = { scale: opts.scale || 1, min: 0.58, lean: false };      // lean: fewer samples and a slower reflection, before giving up much sharpness
    // What suited this machine last time is a good place to start.
    const NOTE = 'sea-pace', keep = () => { try { localStorage.setItem(NOTE, JSON.stringify([q.scale, q.lean, screen.width])); } catch (e) { /* private window */ } };
    if (!opts.fixedQuality) try { const [s, l, at] = JSON.parse(localStorage.getItem(NOTE)); if (at === screen.width && s >= q.min && s <= 1) { q.scale = s; q.lean = !!l; } } catch (e) { /* first visit */ }
    let R = null, w = 0, h = 0;

    let pending = null, sea = null;
    // Compile without blocking the page. The driver works in the background and
    // finish() runs on the first frame after it is done.
    function start() {
      const ok = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
      if (!ok) throw new Error('no float render targets');
      gl.getExtension('EXT_float_blend');
      const src = { spec: [QUAD, SPECTRUM], fft: [QUAD, FFT], res: [QUAD, RESOLVE], rip: [QUAD, RIPPLE], noise: [QUAD, NOISE], air: [QUAD, AIR], env: [QUAD, ENV], back: [QUAD, BACK], sea: [SEA_V, SEA_F], shaft: [QUAD, SHAFT], haze: [QUAD, HAZE] };
      if (opts.boat) Object.assign(src, { boat: [BOAT_V, BOAT_F], cast: [BOAT_V, EMPTY], cover: [SEA_V, COVER], layer: [QUAD, LAYER], glow: [GLOW_V, GLOW_F], pick: [BOAT_V, PICK], line: [QUAD, LINE], rain: [QUAD, RAIN], fish: [FISH_V, FISH_F] });
      const P = {};
      for (const k in src) P[k] = program(gl, src[k][0], src[k][1]);   // start them all, then wait, so they compile side by side
      pending = { P, par: gl.getExtension('KHR_parallel_shader_compile') };
    }

    function finish() {
      const { P, par } = pending;
      if (par && !opts.sync) for (const k in P) if (!gl.getProgramParameter(P[k].p, par.COMPLETION_STATUS_KHR)) return false;
      if (!sea) sea = seaState({ height: 1.2, wind: 9, fetch: 40e3, heading: 0.55 });
      pending = null;
      for (const k in P) P[k] = ready(gl, P[k]);
      const an = gl.getExtension('EXT_texture_filter_anisotropic');

      const tex = (target, min, mag, wrap) => {
        const t = gl.createTexture(); gl.bindTexture(target, t);
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, mag);
        gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
        return t;
      };
      const T2 = gl.TEXTURE_2D, TA = gl.TEXTURE_2D_ARRAY, NE = gl.NEAREST, LI = gl.LINEAR, ML = gl.LINEAR_MIPMAP_LINEAR, CL = gl.CLAMP_TO_EDGE, RE = gl.REPEAT;
      const levels = n => Math.floor(Math.log2(n)) + 1;
      const flat = (W, H, min, mag, wrap, mips, fmt) => { const t = tex(T2, min, mag, wrap); gl.texStorage2D(T2, mips ? levels(Math.max(W, H)) : 1, fmt || gl.RGBA16F, W, H); return t; };
      const stack = aniso => { const t = tex(TA, ML, LI, RE); gl.texStorage3D(TA, levels(N), gl.RGBA16F, N, N, 3); if (an && aniso) gl.texParameterf(TA, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(small ? 4 : 8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT))); return t; };
      const fbo = (...att) => {
        const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        att.forEach(([t, layer], i) => layer === undefined
          ? gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, T2, t, 0)
          : gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, t, 0, layer));
        gl.drawBuffers(att.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer');
        return f;
      };

      const h0 = tex(T2, NE, NE, CL);
      gl.texImage2D(T2, 0, gl.RGBA32F, N * 3, N, 0, gl.RGBA, gl.FLOAT, sea.h0);
      const work = [0, 1].map(() => { const t = flat(N * 3, N, NE, NE, CL); return { t, f: fbo([t]) }; });
      const slope = stack(true);
      const disp = [0, 1].map(() => { const t = stack(false); return { t, f: [0, 1, 2].map(c => fbo([t, c], [slope, c])) }; });
      const rip = [0, 1].map(() => { const t = flat(RIP, RIP, LI, LI, CL); return { t, f: fbo([t]) }; });
      const noise = flat(512, 512, ML, LI, RE, true, gl.RGBA8), airT = flat(256, 128, LI, LI, CL), env = flat(512, 128, ML, LI, CL, true);
      [airT, env].forEach(t => { gl.bindTexture(T2, t); gl.texParameteri(T2, gl.TEXTURE_WRAP_S, RE); });

      const vq = gl.createVertexArray(); gl.bindVertexArray(vq);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const vm = gl.createVertexArray(); gl.bindVertexArray(vm);
      const pts = new Float32Array((NA + 1) * (NR + 1) * 2), idx = new Uint32Array(NA * NR * 6);
      let i = 0;
      for (let r = 0; r <= NR; r++) for (let a = 0; a <= NA; a++) { pts[i++] = a / NA * 2 - 1; pts[i++] = r / NR; }
      i = 0;                                                    // nearest ring first, so hidden water is skipped early
      for (let r = 0; r < NR; r++) for (let a = 0; a < NA; a++) { const k = r * (NA + 1) + a, m = k + NA + 1; idx[i++] = k; idx[i++] = m; idx[i++] = k + 1; idx[i++] = k + 1; idx[i++] = m; idx[i++] = m + 1; }
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, pts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

      R = { P, T2, TA, h0, work, slope, disp, rip, noise, airT, env, vq, vm, count: idx.length, cur: 0, rc: 0, envAge: 1e9, lastT: null, ripAt: null, ripLife: 0, poke: null };
      gl.disable(gl.DITHER);
      if (opts.boat) loadBoat(tex, flat, fbo);

      gl.bindVertexArray(vq);
      const bake = (p, t, W, H, set) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo([t])); gl.viewport(0, 0, W, H); gl.useProgram(p.p); if (set) set(p.u); gl.drawArrays(gl.TRIANGLES, 0, 3); };
      bake(P.noise, noise, 512, 512); gl.bindTexture(T2, noise); gl.generateMipmap(T2);
      bake(P.air, airT, 256, 128, u => gl.uniform3fv(u.uSun, sun));
      R.envF = fbo([env]); R.airF = fbo([airT]); R.fbo = fbo; R.flat = flat;
      w = h = 0;
      return true;
    }

    const SHADE = 1536;
    function loadBoat(tex, flat, fbo) {
      const { verts, index, parts } = opts.boat, vb = gl.createVertexArray();
      gl.bindVertexArray(vb);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
      // place, normal, colour, metres along and across the material, corner shade, material
      [[3, gl.UNSIGNED_SHORT, true, 0], [3, gl.BYTE, true, 8], [3, gl.UNSIGNED_BYTE, true, 12], [2, gl.FLOAT, false, 16], [1, gl.UNSIGNED_SHORT, true, 6], [1, gl.UNSIGNED_BYTE, false, 11]].forEach(([n, type, unit, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, unit, 24, at); });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      const vg = gl.createVertexArray(), glowBuf = gl.createBuffer();
      gl.bindVertexArray(vg); gl.bindBuffer(gl.ARRAY_BUFFER, glowBuf); gl.bufferData(gl.ARRAY_BUFFER, 28 * 16, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      const paint = tex(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), art = opts.paint;
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      if (art.data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, art.width, art.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, art.data); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      const an = gl.getExtension('EXT_texture_filter_anisotropic'); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      const shade = tex(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADE, SHADE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      const shadeF = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadeF);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shade, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
      R.boat = { vb, vg, glowBuf, parts, paint, shade, shadeF, blank: flat(1, 1, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), sized: null };
    }

    // Layers the size of the screen: one with four samples per pixel for clean edges, one for the reflection.
    function boatLayers() {
      const B = R.boat, key = w + 'x' + h + q.lean;
      if (B.sized === key) return;
      B.sized = key;
      (B.old || []).forEach(f => f());
      const T = gl.TEXTURE_2D, FB = gl.FRAMEBUFFER, RB = gl.RENDERBUFFER, n = Math.min(q.lean || w * h > 1.9e6 ? 2 : 4, gl.getParameter(gl.MAX_SAMPLES));
      const rb = (fmt, W, H, s) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(RB, r); if (s) gl.renderbufferStorageMultisample(RB, s, fmt, W, H); else gl.renderbufferStorage(RB, fmt, W, H); return r; };
      const col = rb(gl.RGBA8, w, h, n), dep = rb(gl.DEPTH_COMPONENT24, w, h, n), msF = gl.createFramebuffer();
      gl.bindFramebuffer(FB, msF); gl.framebufferRenderbuffer(FB, gl.COLOR_ATTACHMENT0, RB, col); gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, dep);
      const flatT = R.flat(w, h, gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE, false, gl.RGBA8), flatF = R.fbo([flatT]);
      const mw = Math.ceil(w / 2), mh = Math.ceil(h / 2), mir = R.flat(mw, mh, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), mirF = R.fbo([mir]), md = rb(gl.DEPTH_COMPONENT16, mw, mh);
      gl.bindFramebuffer(FB, mirF); gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, md);
      const pickT = R.flat(w, h, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE, false, gl.RGBA8), pickF = R.fbo([pickT]);
      Object.assign(B, { pickT, pickF, msF, flatT, flatF, mir, mirF, mw, mh });
      B.old = [() => [col, dep, md].forEach(r => gl.deleteRenderbuffer(r)), () => [msF, flatF, mirF, pickF].forEach(f => gl.deleteFramebuffer(f)), () => [flatT, mir, pickT].forEach(t => gl.deleteTexture(t))];
    }

    // One pass over the boat. kind is 'cast' for the shadow, or 'boat'.
    function boatPass(kind, cam, b, t, W, H, flip) {
      const B = R.boat, S = state.boat, P = R.P[kind];
      let u = P.u;
      if (kind === 'boat') {
        common(P, cam, b, t, W, H);
        bind(u, 'uPaint', 8, B.paint); bind(u, 'uShade', 9, B.shade);
        gl.uniform3fv(u.uLamp, S.lampAt); gl.uniform3fv(u.uLampCol, S.lampCol); gl.uniform1f(u.uLit, S.lit); gl.uniform3fv(u.uWarm, S.warmAt); gl.uniform3fv(u.uWarmCol, S.warmCol);
      } else gl.useProgram(P.p);
      if (kind === 'pick') { gl.uniform3fv(u.uFwd, b.f); gl.uniform3fv(u.uRight, b.r); gl.uniform3fv(u.uUp, b.u); gl.uniform2f(u.uRes, W, H); }
      const eye = cam.slice();
      if (u.uEye) gl.uniform3fv(u.uEye, eye);
      if (u.uFlip) gl.uniform1f(u.uFlip, flip === undefined ? -99 : flip);
      if (u.uTime) gl.uniform1f(u.uTime, t % 600);
      gl.uniform3fv(u.uLow, opts.boat.low); gl.uniform3fv(u.uHigh, opts.boat.high); gl.uniform1f(u.uWind, S.wind);
      gl.uniform1f(u.uCast, kind === 'cast' ? 1 : 0);
      gl.uniformMatrix4fv(u.uPose, false, S.pose); gl.uniformMatrix4fv(u.uShadeM, false, S.shadeM);
      gl.bindVertexArray(B.vb);
      for (const d of S.draws) {
        if (d.fine && (flip !== undefined)) continue;                 // too small to tell in the water
        if (d.unseen && kind !== 'pick') continue;
        if (kind === 'pick') { if (!d.pick) continue; gl.uniform1f(u.uPick, d.pick / 8); }
        const p = B.parts[d.part];
        gl.uniformMatrix4fv(u.uPart, false, d.m); if (u.uHot) gl.uniform1f(u.uHot, d.hot || 0); if (u.uTint) gl.uniform3fv(u.uTint, d.tint);
        gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_SHORT, p.start * 2);
      }
    }

    // the light's view of the boat, straight along the sun
    function shadeMatrix(at) {
      const f = sun.map(x => -x), r0 = [f[2], 0, -f[0]], l = Math.hypot(...r0), r = r0.map(x => x / l), up = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]], k = 1 / 3.75, kz = 1 / 7;
      const o = [at[0] + 0.35, at[1] + 2.15, at[2]], row = (v, s) => [v[0] * s, v[1] * s, v[2] * s, -(v[0] * o[0] + v[1] * o[1] + v[2] * o[2]) * s], A = row(r, k), Bb = row(up, k), Cc = row(f, kz);
      return [A[0], Bb[0], Cc[0], 0, A[1], Bb[1], Cc[1], 0, A[2], Bb[2], Cc[2], 0, A[3], Bb[3], Cc[3], 1];
    }

    try { start(); } catch (e) { console.warn('[ocean]', e); return null; }
    if (canvas.addEventListener) {
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); R = pending = null; });
      canvas.addEventListener('webglcontextrestored', () => { try { start(); } catch (e) { console.warn('[ocean]', e); } });
    }

    const bind = (u, name, unit, t, target) => { if (!u[name]) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target || gl.TEXTURE_2D, t); gl.uniform1i(u[name], unit); };
    const tri = (f, W, H) => { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, W, H); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    // ---------------------------------------------------------------- per frame
    function waves(t, dt) {
      const { P, work, disp, TA } = R;
      gl.useProgram(P.spec.p); bind(P.spec.u, 'uH0', 0, R.h0);
      gl.uniform1f(P.spec.u.uT, ((t % LOOP) + LOOP) % LOOP); gl.uniform1f(P.spec.u.uChop, 1.05); gl.uniform1f(P.spec.u.uAmp, state.amp);
      tri(work[0].f, N * 3, N);
      let s = 0;
      gl.useProgram(P.fft.p);
      for (let axis = 0; axis < 2; axis++) for (let ns = 1; ns < N; ns *= 4) {
        bind(P.fft.u, 'uSrc', 0, work[s].t); gl.uniform1i(P.fft.u.uNs, ns); gl.uniform1i(P.fft.u.uAxis, axis);
        s ^= 1; tri(work[s].f, N * 3, N);
      }
      const next = R.cur ^ 1;
      gl.useProgram(P.res.p); bind(P.res.u, 'uSrc', 0, work[s].t); bind(P.res.u, 'uPrev', 1, disp[R.cur].t, TA);
      gl.uniform1f(P.res.u.uDt, dt);
      // the slope stack may still be bound from the last frame, and it is written to now
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(TA, null); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(TA, null);
      for (let c = 0; c < 3; c++) { gl.uniform1i(P.res.u.uC, c); tri(disp[next].f[c], N, N); }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(TA, disp[next].t); gl.generateMipmap(TA); gl.bindTexture(TA, R.slope); gl.generateMipmap(TA);
      R.cur = next;
    }

    function basis() {
      const [yaw, pitch] = state.look, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      return { f: [sy * cp, sp, cy * cp], r: [cy, 0, -sy], u: [-sy * sp, cp, -cy * sp] };
    }

    // ripples follow the pointer across the water
    function ripples(cam, b, dt) {
      const m = state.mouse, asp = w / h, ux = m[0] * 0.5 * asp / FOCAL, uy = m[1] * 0.5 / FOCAL;
      const d = [0, 1, 2].map(i => b.f[i] + b.r[i] * ux + b.u[i] * uy), dx = RIP_SIZE / RIP;
      const snap = v => Math.round(v / dx) * dx, at = [snap(cam[0] + b.f[0] * 7.5), snap(cam[2] + b.f[2] * 7.5)];
      const old = R.ripAt || at; R.ripAt = at;
      const shift = [Math.round((at[0] - old[0]) / dx), Math.round((at[1] - old[1]) / dx)];
      let hit = null;
      if (d[1] < -0.01 && cam[1] > 0.3) { const k = -cam[1] / d[1], x = cam[0] + d[0] * k, z = cam[2] + d[2] * k; if (Math.hypot(x - at[0], z - at[1]) < RIP_SIZE * 0.46) hit = [x, z]; }
      let force = 0, from = [0, 0], to = [0, 0];
      const moved = R.mouse && Math.hypot(m[0] - R.mouse[0], m[1] - R.mouse[1]);
      if (hit && R.hit && moved > 1e-4) {
        const px = p => [(p[0] - at[0]) / dx + RIP / 2, (p[1] - at[1]) / dx + RIP / 2];
        from = px(R.hit); to = px(hit);
        force = 0.017 * Math.min(1, moved * 45);
        R.ripLife = 7;
      }
      R.hit = hit; R.mouse = [m[0], m[1]];
      if (state.drop && hit) { const px = [(hit[0] - at[0]) / dx + RIP / 2, (hit[1] - at[1]) / dx + RIP / 2]; from = to = px; force = 0.30; R.ripLife = 9; }
      state.drop = false;
      R.ripLife -= dt;
      if (R.ripLife <= 0) return;
      const { u, p } = R.P.rip;
      gl.useProgram(p); gl.uniform4f(u.uPoke, from[0], from[1], to[0], to[1]);
      const n = Math.max(1, Math.min(3, Math.round(dt * 60)));
      for (let i = 0; i < n; i++) {
        bind(u, 'uSrc', 0, R.rip[R.rc].t);
        gl.uniform2i(u.uShift, i ? 0 : shift[0], i ? 0 : shift[1]); gl.uniform1f(u.uForce, i ? 0 : force);
        R.rc ^= 1; tri(R.rip[R.rc].f, RIP, RIP);
      }
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.clientWidth || window.innerWidth, ch = canvas.clientHeight || window.innerHeight;
      const s = dpr * Math.min(1, Math.sqrt(cap / (cw * ch * dpr * dpr))) * q.scale * (state.cam[1] < -16 ? 0.62 : 1);     // nothing sharp down there
      const nw = Math.max(2, Math.round(cw * s)), nh = Math.max(2, Math.round(ch * s));
      if (nw !== w || nh !== h) {
        w = canvas.width = nw; h = canvas.height = nh;
        if (R.shaft) { gl.deleteTexture(R.shaft.t); gl.deleteFramebuffer(R.shaft.f); }
        const sw = Math.ceil(w / 4), sh = Math.ceil(h / 4), t = R.flat(sw, sh, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
        R.shaft = { t, f: R.fbo([t]), w: sw, h: sh };
      }
    }

    // Drop resolution when frames run late. Try once to win it back, and stay put if that fails.
    const lag = { n: 0, late: 0, calm: 0, tries: 0, skip: 24, sum: 0, even: 0, steps: 0, from: null, limit: 20, bad: 0 };     // the first frames compete with the page loading
    function adapt(dt) {
      if (opts.fixedQuality || dt > 500 || lag.skip-- > 0) return;
      lag.n++; lag.sum += dt; if (dt > lag.limit) lag.late++; if (dt > 31 && dt < 36) lag.even++;
      if (lag.n < 40 && lag.sum < 900) return;
      const share = lag.late / lag.n, mean = lag.sum / lag.n, slow = mean > 32, even = lag.even / lag.n > 0.9; lag.n = lag.late = lag.sum = lag.even = 0;
      // Some browsers hold every page to 30 a second to save the battery. Fewer pixels won't help there, so give them back.
      if (lag.limit === 20 && lag.steps > 1 && even) { [q.scale, q.lean] = lag.from; lag.limit = 42; lag.from = null; keep(); return; }
      if (share > 0.2 && (q.scale > q.min || !q.lean)) {
        lag.from = lag.from || [q.scale, q.lean]; lag.steps++; lag.calm = 0;
        if (q.scale < 1 && !q.lean) { q.lean = true; if (slow) q.scale = Math.max(q.min, q.scale * 0.8); }
        else q.scale = Math.max(q.min, q.scale * (slow ? 0.76 : 0.87));
        keep(); return;
      }
      lag.from = null; lag.steps = 0;
      // Too much for this machine even so: say it, and the page shows a picture instead.
      if (mean > 80) { if (++lag.bad > 3) api.failed = true; } else lag.bad = 0;
      if (share < 0.05 && q.scale < 1 && lag.tries < 6 && ++lag.calm > 7) { q.scale = Math.min(1, q.scale / 0.87); lag.calm = 0; lag.tries++; keep(); }
    }

    function common(P, cam, b, t, W = w, H = h) {
      const u = P.u;
      gl.useProgram(P.p);
      bind(u, 'uNoise', 0, R.noise); bind(u, 'uAir', 1, R.airT);
      bind(u, 'uD', 2, R.disp[R.cur].t, R.TA); bind(u, 'uS', 3, R.slope, R.TA);
      bind(u, 'uEnv', 4, R.env); bind(u, 'uRip', 5, R.rip[R.rc].t);
      if (u.uSun) gl.uniform3fv(u.uSun, sun); if (u.uSunCol) gl.uniform3fv(u.uSunCol, sunCol);
      gl.uniform1f(u.uTime, t);
      if (u.uNight) gl.uniform1f(u.uNight, state.night); if (u.uGloom) gl.uniform1f(u.uGloom, state.gloom);
      gl.uniform2f(u.uRes, W, H); gl.uniform3fv(u.uCam, cam);
      gl.uniform3fv(u.uFwd, b.f); gl.uniform3fv(u.uRight, b.r); gl.uniform3fv(u.uUp, b.u);
      if (u.uExposure) gl.uniform1f(u.uExposure, state.exposure);
      if (u.uCross) gl.uniform1f(u.uCross, Math.abs(cam[1]) < 1.4 ? 1 : 0);
      if (u.uRipOn) gl.uniform1f(u.uRipOn, R.ripLife > 0 ? 1 : 0);
      if (u.uRipAt) gl.uniform2fv(u.uRipAt, R.ripAt || [0, 0]);
      return u;
    }

    function draw(t) {
      const dt = R.lastT === null ? 0.016 : Math.min(0.1, Math.max(0, t - R.lastT)); R.lastT = t;
      const b = basis(), cam = state.cam.slice();
      // float on the swell while above it
      const ride = Math.min(1, Math.max(0, (cam[1] - 0.1) / 0.9));
      if (!state.boat) cam[1] += sea.swellAt(cam[0], cam[2], t % LOOP) * 0.55 * ride * state.amp;
      const seen = cam[1] > -16;            // can the surface be seen at all?
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false);
      gl.bindVertexArray(R.vq);
      if (R.envAge > 1 && [state.sun, state.night, state.gloom].join() !== sunAt) { placeSun(); gl.useProgram(R.P.air.p); gl.uniform3fv(R.P.air.u.uSun, sun); tri(R.airF, 256, 128); R.envAge = 1e9; }
      if (seen) {
        waves(t, dt); ripples(cam, b, dt);
        if (R.envAge++ > 10) { common(R.P.env, cam, b, t); tri(R.envF, 512, 128); gl.activeTexture(gl.TEXTURE4); gl.bindTexture(R.T2, R.env); gl.generateMipmap(R.T2); R.envAge = 0; }
        if (cam[1] < 1.4) { const S = R.shaft; common(R.P.shaft, cam, b, t, S.w, S.h); tri(S.f, S.w, S.h); }
      }
      const boat = R.boat && state.boat && seen ? state.boat : null, over = cam[1] > -1.4;
      gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      if (boat) {
        boatLayers();
        boat.shadeM = shadeMatrix(boat.at);
        // the boat hardly moves against its own shadow, so every third frame is enough
        if ((R.boat.tick = (R.boat.tick || 0) + 1) % (q.lean ? 6 : 3) === 1) {
          gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, R.boat.shadeF); gl.viewport(0, 0, SHADE, SHADE); gl.clear(gl.DEPTH_BUFFER_BIT);
          boatPass('cast', cam, b, t, SHADE, SHADE);
        }
        gl.clearColor(0, 0, 0, 0);
        if (over && !(q.lean && R.boat.fresh === R.boat.sized && R.boat.tick % 2)) {
          R.boat.fresh = R.boat.sized;
          gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, R.boat.mirF); gl.viewport(0, 0, R.boat.mw, R.boat.mh); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          boatPass('boat', cam, b, t, R.boat.mw, R.boat.mh, boat.level);
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      let fan = null;
      if (seen) {
        // a fan of water that covers just what the camera can see
        const asp = w / h; let half = 0;
        for (const [sx, sy] of [[1, 1], [1, 0], [1, -1]]) {
          const d = [0, 1, 2].map(i => b.f[i] + b.r[i] * sx * 0.5 * asp / FOCAL + b.u[i] * sy * 0.5 / FOCAL);
          const x = d[0] * b.r[0] + d[2] * b.r[2], z = d[0] * Math.sin(state.look[0]) + d[2] * Math.cos(state.look[0]);
          half = Math.max(half, Math.atan2(Math.abs(x), z));
        }
        half = half > 1.35 ? Math.PI : half + 0.12;
        const r0 = 0.35, ln = Math.log(8500 / r0), back = 2.2;
        fan = (P, reach) => {
          const u = common(P, cam, b, t);
          gl.uniform2f(u.uApex, cam[0] - Math.sin(state.look[0]) * back, cam[2] - Math.cos(state.look[0]) * back);
          gl.uniform4f(u.uFan, state.look[0], half, r0, ln);
          gl.uniform1f(u.uStep, Math.max(ln / NR, 2 * half / NA) * 0.7);
          if (u.uHull) gl.uniform4f(u.uHull, boat ? boat.at[0] : 0, boat ? boat.at[2] : 0, 0, boat ? 1 : 0);
          if (u.uMirror) {
            bind(u, 'uMirror', 7, boat ? R.boat.mir : R.env);
            gl.uniform3fv(u.uLamp, boat ? boat.lampAt : [0, 0, 0]); gl.uniform3fv(u.uLampCol, boat ? boat.lampCol : [0, 0, 0]);
          }
          gl.bindVertexArray(R.vm); gl.drawElements(gl.TRIANGLES, reach ? Math.min(NR, Math.ceil(NR * Math.log((reach + back) / r0) / ln)) * NA * 6 : R.count, gl.UNSIGNED_INT, 0);
          gl.bindVertexArray(R.vq);
        };
        fan(R.P.sea);
      }
      if (seen) { common(R.P.back, cam, b, t); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      if (boat) {
        // the water once more, only as something that can hide the boat
        const B = R.boat, box = [w, h, 0, 0];
        for (const x of [-3.0, 3.9]) for (const y of [-1.2, 5.6]) for (const z of [-1.5, 1.7]) {
          const v = [boat.at[0] + x - cam[0], boat.at[1] + y - cam[1], z - cam[2]], on = a => v[0] * a[0] + v[1] * a[1] + v[2] * a[2], d = on(b.f);
          if (d < 0.4) { box[0] = box[1] = 0; box[2] = w; box[3] = h; break; }
          const sx = w / 2 + on(b.r) / d * FOCAL * h, sy = h / 2 + on(b.u) / d * FOCAL * h;
          box[0] = Math.min(box[0], sx); box[1] = Math.min(box[1], sy); box[2] = Math.max(box[2], sx); box[3] = Math.max(box[3], sy);
        }
        const x0 = Math.max(0, Math.floor(box[0])), y0 = Math.max(0, Math.floor(box[1])), x1 = Math.min(w, Math.ceil(box[2])), y1 = Math.min(h, Math.ceil(box[3]));
        gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
        gl.bindFramebuffer(gl.FRAMEBUFFER, B.msF); gl.viewport(0, 0, w, h);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.colorMask(false, false, false, false); fan(R.P.cover, Math.hypot(boat.at[0] - cam[0], cam[2]) + 5); gl.colorMask(true, true, true, true);
        boatPass('boat', cam, b, t, w, h);
        gl.bindVertexArray(R.vq);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, B.msF); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, B.flatF);
        if (x1 > x0 && y1 > y0) gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(R.P.layer.p); bind(R.P.layer.u, 'uSrc', 0, B.flatT); gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (boat.show > 0.01) {
          // only around the deck
          const lo = [w, h], hi = [0, 0], pad = 12 * w / canvas.clientWidth;
          for (const x of [-1.95, 1.8]) for (const y of [0.45, 2.1]) for (const z of [-0.7, 0.5]) {
            const v = [boat.at[0] + x - cam[0], boat.at[1] + y - cam[1], z - cam[2]], on = a => v[0] * a[0] + v[1] * a[1] + v[2] * a[2], d = Math.max(0.4, on(b.f)), s = [w / 2 + on(b.r) / d * FOCAL * h, h / 2 + on(b.u) / d * FOCAL * h];
            for (const i of [0, 1]) { lo[i] = Math.min(lo[i], s[i] - pad); hi[i] = Math.max(hi[i], s[i] + pad); }
          }
          const bx = Math.max(0, Math.floor(lo[0])), by = Math.max(0, Math.floor(lo[1])), bw = Math.min(w, Math.ceil(hi[0])) - bx, bh = Math.min(h, Math.ceil(hi[1])) - by;
          if (bw > 0 && bh > 0) {
            gl.scissor(bx, by, bw, bh); gl.disable(gl.BLEND);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, B.pickF); gl.clear(gl.COLOR_BUFFER_BIT); boatPass('pick', cam, b, t, w, h);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(R.vq); gl.enable(gl.BLEND);
            const L = R.P.line; gl.useProgram(L.p); bind(L.u, 'uSrc', 0, B.pickT); gl.uniform2f(L.u.uRes, w, h); gl.uniform1f(L.u.uShow, boat.show); gl.uniform1f(L.u.uWide, (canvas.clientWidth < 700 ? 3 : 4) * w / canvas.clientWidth);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
        }
        gl.disable(gl.SCISSOR_TEST);
        const dim = Math.max(state.night, state.gloom * 0.6);
        if (dim > 0.02) {
          const u = common(R.P.glow, cam, b, t);
          gl.uniform1f(u.uGlow, 0.42 * dim * boat.lit);
          gl.bindVertexArray(B.vg); gl.bindBuffer(gl.ARRAY_BUFFER, B.glowBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(boat.glows)); gl.drawArrays(gl.POINTS, 0, boat.glows.length / 7); gl.bindVertexArray(R.vq);
        }
        if (state.rain > 0.01 && over) { const u = common(R.P.rain, cam, b, t); gl.uniform1f(u.uRain, state.rain); gl.drawArrays(gl.TRIANGLES, 0, 3); }
        gl.disable(gl.BLEND);
      }
      if (cam[1] < 1.4) {
        gl.disable(gl.DEPTH_TEST); if (seen) gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const u = common(R.P.haze, cam, b, t); bind(u, 'uShaft', 6, R.shaft.t); gl.uniform1f(u.uSolid, seen ? 0 : 1); gl.uniform1f(u.uFloor, state.floor); gl.uniform2fv(u.uLook, state.look); gl.uniform2fv(u.uMouse, state.mouse);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (seen && R.P.fish && cam[1] < 0.5) { gl.enable(gl.BLEND); const f = common(R.P.fish, cam, b, t); gl.uniform3f(f.uShoal, cam[0] + Math.sin(state.look[0]) * 6.5 + Math.sin(t * 0.09) * 1.4 - 0.9, -6.6 + Math.sin(t * 0.13) * 0.5, cam[2] + Math.cos(state.look[0]) * 6.5); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 16, FISH); }
        gl.disable(gl.BLEND);
      }
    }

    // Draws at most about 72 times a second, and 30 when resting in the deep.
    let last = 0, seenY = null, skipped = false;
    function render(t, force) {
      if (pending) try { if (!finish()) return false; } catch (e) { console.warn('[ocean]', e); pending = null; api.failed = true; }
      if (!R) return false;
      const now = performance.now(), gap = now - last;
      const resting = state.cam[1] < -16 && seenY !== null && Math.abs(state.cam[1] - seenY) < 0.02;
      if (!force && gap < (resting ? 30 : 10.5)) { skipped = true; return true; }
      if (!resting && !state.easy) adapt(skipped && gap < 22 ? Math.min(gap, 16) : gap);     // a skipped turn on a fast screen isn't lateness
      last = now; seenY = state.cam[1]; skipped = false;
      resize();
      draw(t);
      return true;
    }

    const api = { state, render, quality: q, failed: false, basis, focal: FOCAL, waterAt: (x, z, t, amp) => sea ? sea.waterAt(x, z, ((t % LOOP) + LOOP) % LOOP, amp) : 0 };
    return api;
  }

  window.Ocean = { create };
})();
