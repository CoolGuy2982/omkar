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

  const SEA_F = HEAD + VIEW + `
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
      vec2 q = (vW.xz - uHull.xy) / vec2(2.75, 1.12);
      float e = length(q);
      body *= 1.0 - 0.6 * smoothstep(1.5, 0.9, e);
      body += uLampCol * vec3(0.10, 0.9, 0.7) * 0.020 / (1.0 + 0.55 * dot(vW - uLamp, vW - uLamp));
      // water pushed aside by the hull, and what it leaves behind
      float wake = smoothstep(0.55, 0.05, abs(abs(q.y) - 0.35 - 0.16 * max(0.0, -q.x - 0.8))) * smoothstep(-3.4, -0.9, q.x) * step(q.x, -0.7);
      foam = max(foam, 0.62 * smoothstep(1.22, 1.02, e) + 0.36 * wake);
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
      float b = texture(uNoise, vP * 0.42).b * 0.6 + texture(uNoise, vP * 1.53 + 0.2).b * 0.4;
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
  layout(location = 3) in vec3 aT;
  uniform mat4 uPart, uPose, uShadeM;
  uniform vec3 uEye, uFwd, uRight, uUp;
  uniform vec2 uRes;
  uniform float uTime, uFlip, uCast;
  out vec3 vN, vC, vT, vW, vL;
  out vec4 vS;
  void main(){
    vec3 l = p;
    if (aT.z > 6.5){ float k = max(0.0, -l.x - 0.09); l.z += sin(uTime * 7.0 + l.x * 9.0) * 0.16 * k; l.y += sin(uTime * 5.0 + l.x * 6.0) * 0.05 * k; }
    vec4 q = uPart * vec4(l, 1.0), w = uPose * q;
    vL = q.xyz; vW = w.xyz; vC = aC; vT = aT;
    vN = mat3(uPose) * mat3(uPart) * aN;
    vS = uShadeM * vec4(vW + normalize(vN) * 0.03, 1.0);
    if (uCast > 0.5){ gl_Position = uShadeM * w; return; }
    vec3 v = vec3(vW.x, uFlip > -90.0 ? 2.0 * uFlip - vW.y : vW.y, vW.z) - uEye;
    vec3 e = vec3(dot(v, uRight), dot(v, uUp), dot(v, uFwd));
    const float n = 0.12, f = 9000.0;
    gl_Position = vec4(e.x * ${(2 * FOCAL).toFixed(3)} * uRes.y / uRes.x, e.y * ${(2 * FOCAL).toFixed(3)}, (e.z * (f + n) - 2.0 * f * n) / (f - n), e.z);
  }`;

  const EMPTY = `#version 300 es
  precision mediump float;
  out vec4 o;
  void main(){ o = vec4(0.0); }`;

  const BOAT_F = HEAD + VIEW + `
  precision highp sampler2DShadow;
  in vec3 vN, vC, vT, vW, vL;
  in vec4 vS;
  out vec4 o;
  uniform sampler2D uPaint;
  uniform sampler2DShadow uShade;
  uniform vec3 uLamp, uLampCol;
  uniform float uFlip, uHot, uLit;
  void main(){
    if (uFlip > -90.0 && vW.y < uFlip - 0.05) discard;
    float mat = floor(vT.z + 0.5);
    vec3 n = normalize(vN), eye = uCam;
    if (uFlip > -90.0) eye.y = 2.0 * uFlip - eye.y;
    vec3 V = normalize(eye - vW), alb = vC;
    float glow = 0.0, gloss = 0.35;
    if (mat == 1.0){                                      // hull, painted by height
      float e = fwidth(vL.y) * 0.7;
      alb = mix(alb, vec3(0.965, 0.918, 0.824), smoothstep(-e, e, 0.175 - vL.y));
      alb = mix(alb, vec3(0.13, 0.27, 0.31), smoothstep(-e, e, 0.095 - vL.y));
      alb = mix(alb, vec3(0.80, 0.36, 0.26), smoothstep(-e, e, -0.05 - vL.y));
    }
    if (vT.x >= 0.0 && vT.x <= 1.0 && (mat != 1.0 || (vT.y > 0.001 && vT.y < 0.292))){
      vec4 a = texture(uPaint, vT.xy); if (a.a > 0.0) alb = mix(alb, a.rgb / a.a, a.a);
    }
    if (mat == 2.0){ float g = abs(fract(vL.z / 0.135) - 0.5); alb *= 0.62 + 0.38 * smoothstep(0.5, 0.455, g); gloss = 0.1; }
    alb = pow(alb, vec3(2.2));
    if (mat == 5.0) gloss = 1.0;
    float dark = max(uNight, uGloom * 0.65);
    vec3 self = vec3(0.0);
    if (mat == 3.0){ self = alb * mix(0.22, 1.5, dark); gloss = 1.0; }
    if (mat == 4.0) self = alb * uLit * mix(1.1, 1.6, dark);
    if (mat == 6.0) self = alb * mix(0.55, 2.6, max(dark, uLit * step(vC.r, 0.6)));

    // sun, with a soft shadow
    float nl = dot(n, uSun), sh = 0.0;
    vec3 sp = vS.xyz * 0.5 + 0.5;
    for (int i = 0; i < 4; i++) sh += texture(uShade, vec3(sp.xy + (vec2(i % 2, i / 2) - 0.5) * 0.0019, sp.z - 0.0016));
    sh *= 0.25;
    vec3 sun = uSunCol * 0.21 * smoothstep(-0.08, 1.0, nl) * sh;
    // sky from above, sea from below, and a lift on the side facing you
    vec3 up = textureLod(uEnv, vec2(0.0, 0.85), 6.0).rgb, around = textureLod(uEnv, dirUV(normalize(vec3(n.x, max(n.y, 0.0) + 0.12, n.z))), 5.5).rgb;
    vec3 water = up * vec3(0.18, 0.50, 0.52);
    vec3 amb = mix(water, mix(around, up, 0.45) * 1.55, smoothstep(-0.9, 0.35, n.y));
    amb += (up * vec3(1.35, 1.0, 0.78) + dot(uSunCol, vec3(0.012))) * (0.35 + 0.65 * max(dot(n, V), 0.0)) * (1.35 + (1.5 + 1.6 * uGloom) * uNight);
    float hem = mix(0.62, 1.0, smoothstep(0.0, 0.5, vL.y));
    vec3 c = alb * (sun + amb * hem);
    // the lamp's own light
    vec3 L = uLamp - vW; float d2 = dot(L, L);
    c += alb * uLampCol * max(dot(n, L / sqrt(d2)) * 0.75 + 0.25, 0.0) * 0.085 / (0.12 + d2);
    // varnish
    vec3 r = reflect(-V, n);
    float F = 0.035 + 0.55 * pow(1.0 - max(dot(n, V), 0.0), 4.0);
    vec3 env = textureLod(uEnv, dirUV(normalize(vec3(r.x, abs(r.y) + 0.02, r.z))), mat == 5.0 ? 2.5 : 4.0).rgb * (r.y < 0.0 ? vec3(0.45, 0.6, 0.62) : vec3(1.0));
    if (mat == 5.0) c = c * 0.35 + alb * env * 1.5; else c = mix(c, env, F * gloss);
    c += uSunCol * pow(max(dot(r, uSun), 0.0), mat == 5.0 ? 90.0 : 40.0) * sh * 0.10 * gloss;
    c += self;
    c *= 1.0 + uHot * 0.35; c += alb * uHot * up * 0.35;
    if (uFlip > -90.0){ o = vec4(c, 1.0); return; }

    vec3 v = vW - uCam; float t = length(v);
    if (lens(ray()) < 0.0){
      float dp = max(-vW.y, 0.0);
      c = (c * 0.8 + alb * vec3(0.10, 0.34, 0.36) * (0.55 + 0.45 * n.y + 0.5 * max(dot(n, V), 0.0))) * exp(-ABSORB * (t * 0.7 + dp)) + volumeColor(v / t, max(-uCam.y, 0.0)) * (1.0 - exp(-t * 0.075));
    }
    o = vec4(finish(c), 1.0);
  }`;

  // soft halos around the bulbs and the lamp, for the dark
  const GLOW_V = `#version 300 es
  precision highp float;
  in vec3 p;
  layout(location = 1) in vec4 aG;
  uniform mat4 uPose;
  uniform vec3 uCam, uFwd, uRight, uUp;
  uniform vec2 uRes;
  uniform float uTime;
  out vec3 vG;
  void main(){
    vec3 v = (uPose * vec4(p, 1.0)).xyz - uCam, e = vec3(dot(v, uRight), dot(v, uUp), dot(v, uFwd));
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
  uniform float uSolid;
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
      if (d0 < 70.0){
        vec2 q = gl_FragCoord.xy / uRes, e = 3.0 / uRes;
        float k = texture(uShaft, q + e).r + texture(uShaft, q - e).r + texture(uShaft, q + vec2(e.x, -e.y)).r + texture(uShaft, q + vec2(-e.x, e.y)).r;
        add += vec3(0.16, 0.44, 0.44) * k * 0.36 * smoothstep(70.0, 45.0, d0) * (0.35 + 0.65 * smoothstep(1.0, 9.0, d0));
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
      if (d0 > 120.0){
        vec2 g = uv * 26.0 + vec2(0.0, uCam.y * 1.3) + uTime * vec2(0.05, 0.11);
        vec2 id = floor(g), f = fract(g) - 0.5;
        float rn = hash12(id * 1.37 + 9.0), fk = 0.5 + 0.5 * sin(uTime * (1.0 + rn * 3.0) + rn * 40.0);
        float near = exp(-length(uv - vec2(uMouse.x * uRes.x / uRes.y, uMouse.y) * 0.5) * 3.2);
        float sp = (smoothstep(0.06, 0.0, length(f)) + 0.25 * smoothstep(0.3, 0.0, length(f))) * step(0.93 - near * 0.25, rn) * fk;
        add += vec3(0.25, 0.85, 1.0) * sp * smoothstep(120.0, 400.0, d0) * (0.22 + near);
      }
    }
    o = uSolid > 0.5 ? vec4(finish(volumeColor(rd, max(-uCam.y, 0.0))) + add, 1.0) : vec4(add, dark);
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
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
    if (!gl) return null;
    const small = opts.small !== undefined ? opts.small : matchMedia('(max-width: 700px)').matches;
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

    const state = { cam: [0, 1.6, 0], look: [0, -0.06], mouse: [0, 0], exposure: 0.62, sun: 0.055, amp: 1, night: 0, gloom: 0, rain: 0, boat: null };
    placeSun();
    // Resolution follows the frame budget. 1 is the full sharpness of the screen.
    const cap = small ? 1.6e6 : 4.2e6;
    const q = { scale: opts.scale || 1, min: 0.58 };
    let R = null, w = 0, h = 0;

    let pending = null, sea = null;
    // Compile without blocking the page. The driver works in the background and
    // finish() runs on the first frame after it is done.
    function start() {
      const ok = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
      if (!ok) throw new Error('no float render targets');
      gl.getExtension('EXT_float_blend');
      const src = { spec: [QUAD, SPECTRUM], fft: [QUAD, FFT], res: [QUAD, RESOLVE], rip: [QUAD, RIPPLE], noise: [QUAD, NOISE], air: [QUAD, AIR], env: [QUAD, ENV], back: [QUAD, BACK], sea: [SEA_V, SEA_F], shaft: [QUAD, SHAFT], haze: [QUAD, HAZE] };
      if (opts.boat) Object.assign(src, { boat: [BOAT_V, BOAT_F], cast: [BOAT_V, EMPTY], cover: [SEA_V, EMPTY], layer: [QUAD, LAYER], glow: [GLOW_V, GLOW_F], rain: [QUAD, RAIN] });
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

    const SHADE = 1024;
    function loadBoat(tex, flat, fbo) {
      const { verts, index, parts } = opts.boat, vb = gl.createVertexArray();
      gl.bindVertexArray(vb);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
      for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i * 12); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      const vg = gl.createVertexArray(), glows = opts.boat.glows;
      gl.bindVertexArray(vg); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, glows, gl.STATIC_DRAW);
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
      R.boat = { vb, vg, glows: glows.length / 7, parts, paint, shade, shadeF, blank: flat(1, 1, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), sized: null };
    }

    // Layers the size of the screen: one with four samples per pixel for clean edges, one for the reflection.
    function boatLayers() {
      const B = R.boat, key = w + 'x' + h;
      if (B.sized === key) return;
      B.sized = key;
      (B.old || []).forEach(f => f());
      const T = gl.TEXTURE_2D, FB = gl.FRAMEBUFFER, RB = gl.RENDERBUFFER, n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
      const rb = (fmt, W, H, s) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(RB, r); if (s) gl.renderbufferStorageMultisample(RB, s, fmt, W, H); else gl.renderbufferStorage(RB, fmt, W, H); return r; };
      const col = rb(gl.RGBA8, w, h, n), dep = rb(gl.DEPTH_COMPONENT24, w, h, n), msF = gl.createFramebuffer();
      gl.bindFramebuffer(FB, msF); gl.framebufferRenderbuffer(FB, gl.COLOR_ATTACHMENT0, RB, col); gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, dep);
      const flatT = R.flat(w, h, gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE, false, gl.RGBA8), flatF = R.fbo([flatT]);
      const mw = Math.ceil(w / 2), mh = Math.ceil(h / 2), mir = R.flat(mw, mh, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), mirF = R.fbo([mir]), md = rb(gl.DEPTH_COMPONENT16, mw, mh);
      gl.bindFramebuffer(FB, mirF); gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, md);
      Object.assign(B, { msF, flatT, flatF, mir, mirF, mw, mh });
      B.old = [() => [col, dep, md].forEach(r => gl.deleteRenderbuffer(r)), () => [msF, flatF, mirF].forEach(f => gl.deleteFramebuffer(f)), () => [flatT, mir].forEach(t => gl.deleteTexture(t))];
    }

    // One pass over the boat. kind is 'cast' for the shadow, or 'boat'.
    function boatPass(kind, cam, b, t, W, H, flip) {
      const B = R.boat, S = state.boat, P = R.P[kind];
      let u = P.u;
      if (kind === 'boat') {
        common(P, cam, b, t, W, H);
        bind(u, 'uPaint', 8, B.paint); bind(u, 'uShade', 9, B.shade);
        gl.uniform3fv(u.uLamp, S.lampAt); gl.uniform3fv(u.uLampCol, S.lampCol); gl.uniform1f(u.uLit, S.lit);
      } else gl.useProgram(P.p);
      const eye = cam.slice();
      if (u.uEye) gl.uniform3fv(u.uEye, eye);
      if (u.uFlip) gl.uniform1f(u.uFlip, flip === undefined ? -99 : flip);
      if (u.uTime) gl.uniform1f(u.uTime, t % 600);
      gl.uniform1f(u.uCast, kind === 'cast' ? 1 : 0);
      gl.uniformMatrix4fv(u.uPose, false, S.pose); gl.uniformMatrix4fv(u.uShadeM, false, S.shadeM);
      gl.bindVertexArray(B.vb);
      for (const d of S.draws) {
        const p = B.parts[d.part];
        gl.uniformMatrix4fv(u.uPart, false, d.m); if (u.uHot) gl.uniform1f(u.uHot, d.hot || 0);
        gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, p.start * 4);
      }
    }

    // the light's view of the boat, straight along the sun
    function shadeMatrix(at) {
      const f = sun.map(x => -x), r0 = [f[2], 0, -f[0]], l = Math.hypot(...r0), r = r0.map(x => x / l), up = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]], k = 1 / 3.7, kz = 1 / 6;
      const o = [at[0] + 0.1, at[1] + 1.5, at[2]], row = (v, s) => [v[0] * s, v[1] * s, v[2] * s, -(v[0] * o[0] + v[1] * o[1] + v[2] * o[2]) * s], A = row(r, k), Bb = row(up, k), Cc = row(f, kz);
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
      const s = dpr * Math.min(1, Math.sqrt(cap / (cw * ch * dpr * dpr))) * q.scale * (state.cam[1] < -60 ? 0.6 : 1);     // nothing sharp down there
      const nw = Math.max(2, Math.round(cw * s)), nh = Math.max(2, Math.round(ch * s));
      if (nw !== w || nh !== h) {
        w = canvas.width = nw; h = canvas.height = nh;
        if (R.shaft) { gl.deleteTexture(R.shaft.t); gl.deleteFramebuffer(R.shaft.f); }
        const sw = Math.ceil(w / 4), sh = Math.ceil(h / 4), t = R.flat(sw, sh, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
        R.shaft = { t, f: R.fbo([t]), w: sw, h: sh };
      }
    }

    // Drop resolution when frames run late. Try once to win it back, and stay put if that fails.
    const lag = { n: 0, late: 0, calm: 0, tries: 0, skip: 150 };     // the first frames compete with the page loading
    function adapt(dt) {
      if (opts.fixedQuality || dt > 120 || lag.skip-- > 0) return;
      lag.n++; if (dt > 20) lag.late++;
      if (lag.n < 40) return;
      const share = lag.late / lag.n; lag.n = lag.late = 0;
      if (share > 0.2 && q.scale > q.min) { q.scale = Math.max(q.min, q.scale * 0.87); lag.calm = 0; }
      else if (share < 0.05 && q.scale < 1 && lag.tries < 6 && ++lag.calm > 7) { q.scale = Math.min(1, q.scale / 0.87); lag.calm = 0; lag.tries++; }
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
      const seen = cam[1] > -45;            // can the surface be seen at all?
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false);
      gl.bindVertexArray(R.vq);
      if (R.envAge > 1 && [state.sun, state.night, state.gloom].join() !== sunAt) { placeSun(); gl.useProgram(R.P.air.p); gl.uniform3fv(R.P.air.u.uSun, sun); tri(R.airF, 256, 128); R.envAge = 1e9; }
      if (seen) {
        waves(t, dt); ripples(cam, b, dt);
        if (R.envAge++ > 10) { common(R.P.env, cam, b, t); tri(R.envF, 512, 128); gl.activeTexture(gl.TEXTURE4); gl.bindTexture(R.T2, R.env); gl.generateMipmap(R.T2); R.envAge = 0; }
        if (cam[1] < 1.4) { const S = R.shaft; common(R.P.shaft, cam, b, t, S.w, S.h); tri(S.f, S.w, S.h); }
      }
      const boat = R.boat && state.boat && cam[1] > -30 ? state.boat : null, over = cam[1] > -1.4;
      gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      if (boat) {
        boatLayers();
        boat.shadeM = shadeMatrix(boat.at);
        // the boat hardly moves against its own shadow, so every third frame is enough
        if ((R.boat.tick = (R.boat.tick || 0) + 1) % 3 === 1) {
          gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, R.boat.shadeF); gl.viewport(0, 0, SHADE, SHADE); gl.clear(gl.DEPTH_BUFFER_BIT);
          boatPass('cast', cam, b, t, SHADE, SHADE);
        }
        gl.clearColor(0, 0, 0, 0);
        if (over) {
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
          if (u.uMirror) {
            bind(u, 'uMirror', 7, boat ? R.boat.mir : R.env);
            gl.uniform4f(u.uHull, boat ? boat.at[0] : 0, boat ? boat.at[2] : 0, 0, boat ? 1 : 0);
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
        for (const x of [-3.9, 3.6]) for (const y of [-0.9, 4.6]) for (const z of [-1.4, 1.4]) {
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
        gl.disable(gl.SCISSOR_TEST);
        const dim = Math.max(state.night, state.gloom * 0.6);
        if (dim > 0.02) {
          const u = common(R.P.glow, cam, b, t);
          gl.uniformMatrix4fv(u.uPose, false, boat.pose); gl.uniform1f(u.uGlow, 0.42 * dim * boat.lit);
          gl.bindVertexArray(B.vg); gl.drawArrays(gl.POINTS, 0, B.glows); gl.bindVertexArray(R.vq);
        }
        if (state.rain > 0.01 && over) { const u = common(R.P.rain, cam, b, t); gl.uniform1f(u.uRain, state.rain); gl.drawArrays(gl.TRIANGLES, 0, 3); }
        gl.disable(gl.BLEND);
      }
      if (cam[1] < 1.4) {
        gl.disable(gl.DEPTH_TEST); if (seen) gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const u = common(R.P.haze, cam, b, t); bind(u, 'uShaft', 6, R.shaft.t); gl.uniform1f(u.uSolid, seen ? 0 : 1); gl.uniform2fv(u.uLook, state.look); gl.uniform2fv(u.uMouse, state.mouse);
        gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
      }
    }

    // Draws at most about 72 times a second, and 30 when resting in the deep.
    let last = 0, seenY = null, skipped = false;
    function render(t, force) {
      if (pending) try { if (!finish()) return false; } catch (e) { console.warn('[ocean]', e); pending = null; api.failed = true; }
      if (!R) return false;
      const now = performance.now(), gap = now - last;
      const resting = state.cam[1] < -60 && seenY !== null && Math.abs(state.cam[1] - seenY) < 0.02;
      if (!force && gap < (resting ? 30 : 10.5)) { skipped = true; return true; }
      if (!resting) adapt(skipped ? Math.min(gap, 16) : gap);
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
