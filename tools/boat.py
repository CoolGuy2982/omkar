"""
Builds the boat and writes assets/boat.json.

A small clinker boat with a gaff rig, the kind that was worked off beaches.
Each plank is its own piece, laps over the one below and closes flush at the
stem. Run with a Python that has Blender's bpy:  python3 tools/boat.py

Metres. x is forward, y is away from the viewer, z is up, 0 is the waterline.
"""
import base64, json, math, sys
from pathlib import Path
import numpy as np
import bpy, bmesh
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent.parent
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = np.random.default_rng(7)
PAINT, HULL, WOOD, ROPE, SAIL, BRASS, IRON, GLASS, ART, CACTUS, GLOW, FLAG = range(12)

def srgb(h): return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
C = {k: srgb(v) for k, v in dict(
    cream='#efe4cc', larch='#b9783f', oak='#9a6234', dark='#6d4122', pale='#cf9a5b', hemp='#c9aa77', tarred='#4a3626', tan='#a9502c',
    brass='#d8a640', iron='#2b2f31', lead='#6f7678', black='#17191a', red='#c8321f', green='#4f8f4a', pot='#b9623a', pink='#f08aa6',
    mint='#6cf0c4', steel='#c9d1d6', matte='#30373a', mesh='#2f3638', lens='#16222b', glow='#a9d4ff', yellow='#e3b322', copper='#b5683c', slate='#2a3433', ash='#e0c08c').items()}

# ---------------------------------------------------------------- collecting pieces
P = dict(v=[], uv=[], c=[], m=[], p=[]); F = []; PARTS = []; PIVOT = {}; count = 0; part_now = 'hull'
def part(name, pivot=(0, 0, 0)):
    global part_now
    part_now = name
    if name not in PARTS: PARTS.append(name); PIVOT[name] = pivot
def add(V, faces, uv, color, mat, M=None, closed=False, toward=None):
    global count
    V = np.asarray(V, float)
    # a closed shape faces outwards, whichever way it was wound
    E = {}
    for f in faces:
        for a, b in zip(f, [*f[1:], f[0]]): E[(a, b)] = 1
    if closed or all((b, a) in E for a, b in E):
        c = V.mean(0); vol = sum(np.dot(V[f[0]] - c, np.cross(V[f[i]] - c, V[f[i + 1]] - c)) for f in faces for i in range(1, len(f) - 1))
        if vol < 0: faces = [list(f)[::-1] for f in faces]
    if toward is not None and sum(np.dot(toward, np.cross(V[f[1]] - V[f[0]], V[f[2]] - V[f[0]])) for f in faces) < 0: faces = [list(f)[::-1] for f in faces]
    if M is not None: V = (np.c_[V, np.ones(len(V))] @ np.asarray(M).T)[:, :3]
    P['v'].append(V); P['uv'].append(np.asarray(uv, float)); n = len(V)
    col = np.asarray(color, float); P['c'].append(np.broadcast_to(col, (n, 3)) if col.ndim == 1 else col)
    P['m'].append(np.full(n, mat)); P['p'].append(np.full(n, PARTS.index(part_now)))
    F.extend([[i + count for i in f] for f in faces]); count += n

def T(x, y, z): return Matrix.Translation((x, y, z))
def R(axis, deg): return Matrix.Rotation(math.radians(deg), 4, axis.upper())
def tone(color, by=0.06): return tuple(np.clip(np.array(color) * (1 + rng.uniform(-by, by)), 0, 1))

def grid(fn, nu, nv, color, mat, uv=None, closeu=False, M=None, flip=False, toward=None):
    """a surface from fn(i, j)"""
    V = [fn(i, j) for j in range(nv + 1) for i in range(nu + (0 if closeu else 1))]
    w = nu if closeu else nu + 1
    U = [uv(i, j) for j in range(nv + 1) for i in range(w)] if uv else [(0, 0)] * len(V)
    q = [[j * w + i, j * w + (i + 1) % w, (j + 1) * w + (i + 1) % w, (j + 1) * w + i] for j in range(nv) for i in range(nu)]
    add(V, [f[::-1] for f in q] if flip else q, U, color, mat, M, closeu, toward)

def tube(pts, r, color, mat, seg=8, close=False, M=None, flat=1.0, caps=True):
    """a rod or rope through points. uv is metres along, turns around"""
    pts = [Vector(p) for p in pts]; n = len(pts)
    rad = r if callable(r) else (lambda t: r)
    L = np.r_[0, np.cumsum([(pts[i + 1] - pts[i]).length for i in range(n - 1)])]
    V, U, up = [], [], None
    for i, p in enumerate(pts):
        t = ((pts[(i + 1) % n] if close or i < n - 1 else p) - (pts[i - 1] if close or i else p)).normalized()
        if up is None: up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        s = t.cross(up).normalized(); up = s.cross(t).normalized()
        for k in range(seg):
            a = 2 * math.pi * k / seg; w = rad(L[i] / (L[-1] or 1))
            V.append(p + s * (w * math.cos(a)) + up * (w * flat * math.sin(a))); U.append((L[i], k / seg))
    q = [[i * seg + k, i * seg + (k + 1) % seg, ((i + 1) % n) * seg + (k + 1) % seg, ((i + 1) % n) * seg + k] for i in range(n if close else n - 1) for k in range(seg)]
    if not close and caps: q += [list(range(seg))[::-1], [(n - 1) * seg + k for k in range(seg)]]
    add(V, q, U, color, mat, M)

def spin(prof, color, mat, seg=24, M=None, wob=None):
    """a turned piece, profile of (radius, height)"""
    L = np.r_[0, np.cumsum(np.hypot(*np.diff(np.array(prof), axis=0).T))]
    def fn(i, j):
        a = 2 * math.pi * i / seg; r = max(prof[j][0], 1e-4) * (wob(a, prof[j][1]) if wob else 1); return (r * math.cos(a), r * math.sin(a), prof[j][1])
    grid(fn, seg, len(prof) - 1, color, mat, lambda i, j: (L[j], i / seg), True, M)

def arc(cx, cy, r, a0, a1, n=5): return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

def block(w, d, h, color, mat=WOOD, r=0.008, M=None, seg=2, grain='x', shape=None):
    """a sawn piece with eased edges. grain runs along x, y or z"""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector((v.co.x * w, v.co.y * d, v.co.z * h))
        if shape: v.co = Vector(shape(v.co))
    if r: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=r, segments=seg, profile=0.5, affect='EDGES')
    bm.verts.ensure_lookup_table()
    V = [tuple(v.co) for v in bm.verts]; o = rng.uniform(0, 40)
    ax = 'xyz'.index(grain); b, c = [i for i in range(3) if i != ax]
    add(V, [[v.index for v in f.verts] for f in bm.faces], [(p[ax] + o, p[b] + p[c] * 0.7 + o * 0.3) for p in V], tone(color) if mat == WOOD else color, mat, M); bm.free()

def ball(r, color, mat, seg=16, M=None, s=(1, 1, 1)):
    M2 = Matrix.Diagonal((*s, 1)); spin([(max(0, a), b) for a, b in arc(0, 0, r, -90, 90, max(5, seg // 2))], color, mat, seg, (M @ M2) if M else M2)

def spline(xs, ys):
    """a fair curve through points, as a batten would lie"""
    xs, ys = np.array(xs, float), np.array(ys, float); n = len(xs); h = np.diff(xs); A = np.eye(n); b = np.zeros(n)
    for i in range(1, n - 1): A[i, i - 1:i + 2] = h[i - 1], 2 * (h[i - 1] + h[i]), h[i]; b[i] = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1])
    m = np.linalg.solve(A, b)
    def f(x):
        x = min(max(x, xs[0]), xs[-1]); i = min(np.searchsorted(xs, x, 'right') - 1, n - 2); t = x - xs[i]
        return float(ys[i] + t * ((ys[i + 1] - ys[i]) / h[i] - h[i] * (2 * m[i] + m[i + 1]) / 6) + t * t * m[i] / 2 + t ** 3 * (m[i + 1] - m[i]) / (6 * h[i]))
    return f

# ---------------------------------------------------------------- the lines of the hull, s from transom 0 to stem 1
beam = spline([0, .12, .28, .46, .62, .76, .88, .95, 1], [.62, .80, .94, .99, .93, .74, .45, .23, .035])
sheer = spline([0, .15, .35, .52, .70, .85, 1], [.93, .80, .70, .70, .82, 1.02, 1.30])
rabbet = spline([0, .10, .25, .45, .65, .82, .93, 1], [-.02, -.17, -.29, -.35, -.35, -.30, -.20, -.06])
floor_ = spline([0, .2, .45, .7, .88, 1], [.72, .86, .95, .62, .30, .2])
flare = spline([0, .2, .45, .7, .9, 1], [.62, .66, .66, .52, .34, .3])
STEM = spline([-.06, .1, .35, .7, 1.0, 1.30], [2.02, 2.17, 2.28, 2.36, 2.42, 2.52])     # x of the stem at a height
def stern_x(z): return -2.18 - 0.20 * (z + .02)
def section(s, n=40):
    b, h, r = beam(s), sheer(s), rabbet(s); a = np.linspace(0, 1, n + 1)[:, None]
    p0, p3 = np.array([.032, r]), np.array([b, h]); p1 = p0 + np.array([(b - .032) * floor_(s), (h - r) * .06]); p2 = p3 - np.array([(b - .032) * .04 * (1 - s), (h - r) * flare(s)])
    q = (1 - a) ** 3 * p0 + 3 * (1 - a) ** 2 * a * p1 + 3 * (1 - a) * a * a * p2 + a ** 3 * p3
    L = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]; return q, L / L[-1]
_cache = {}
def hull(s, v):
    """a point on the inside of the planking, half breadth and height by girth"""
    k = round(s, 5)
    if k not in _cache: _cache[k] = section(s)
    q, L = _cache[k]; y, z = np.interp(v, L, q[:, 0]), np.interp(v, L, q[:, 1])
    x = stern_x(z) * (1 - s) + STEM(z) * s; return np.array([x, y, z])
def normal(s, v):
    e = 2e-3; a = hull(min(1, s + e), v) - hull(max(0, s - e), v); b = hull(s, min(1, v + e)) - hull(s, max(0, v - e)); n = np.cross(b, a); n = n / (np.linalg.norm(n) + 1e-9)
    return n if n[1] > 0 else -n
def skin(s, v, off, side): p = hull(s, v) + normal(s, v) * off; return (p[0], side * max(p[1], .0), p[2])

# ---------------------------------------------------------------- planking
part('hull')
NS, LAP, TH = 9, .022, .030
SS = np.r_[np.linspace(0, .86, 34), np.linspace(.885, 1, 9)]
edge = np.linspace(0, 1, NS + 1); edge = edge + .02 * np.sin(edge * math.pi * 2) * -1
for side in (-1, 1):
    for k in range(NS):
        lo, hi = edge[k], min(1, edge[k + 1] + (LAP if k < NS - 1 else 0))
        # across the plank: outer face with an eased lower edge, then round to the inside
        ring = [(hi, 0, 1), (lo + (hi - lo) * .62, .38, 1), (lo + (hi - lo) * .28, .72, 1), (lo + .010, .95, 1), (lo + .003, 1, .92), (lo, 1, .72), (lo, 1, 0), (lo + (hi - lo) * .5, .5, 0), (hi, 0, 0), (hi, 0, 1)]
        def pt(i, j):
            s = SS[i]; v, lift, out = ring[j]; gain = 1 - np.clip((s - .86) / .12, 0, 1) ** 1.5      # laps close flush at the stem
            return skin(s, v, TH * ((lift * gain if k else 0) + out), side)
        L = 4.7
        grid(pt, len(SS) - 1, 5, C['cream'], HULL, lambda i, j: (SS[i] * L, k + (ring[j][0] - lo) / (edge[k + 1] - lo)), toward=(0, side, 0))

# keel, stem and sternpost, one line of timber
def timber(pts, wide, deep, color, up):
    n = len(pts); V, U = [], []
    for i, p in enumerate(pts):
        p = np.array(p); t = np.array(pts[min(i + 1, n - 1)]) - np.array(pts[max(i - 1, 0)]); t = t / np.linalg.norm(t); o = np.cross([0, 1, 0], t) * up; d = deep(i / (n - 1)); w = wide(i / (n - 1)) / 2; e = .012
        for y, z in [(-w, 0), (w, 0), (w, d - e), (w - e, d), (-w + e, d), (-w, d - e)]: V.append(p + o * z + np.array([0, y, 0])); U.append((i * .12, z + y))
    f = [[i * 6 + k, i * 6 + (k + 1) % 6, (i + 1) * 6 + (k + 1) % 6, (i + 1) * 6 + k] for i in range(n - 1) for k in range(6)] + [[5, 4, 3, 2, 1, 0], [(n - 1) * 6 + k for k in range(6)]]
    add(V, f, U, color, WOOD if color != 'hull' else HULL)
line = [(hull(s, 0)[0], 0, rabbet(s) + .02) for s in np.linspace(0, .93, 24)]
stem = [(STEM(z) - .02, 0, z) for z in np.linspace(-.2, 1.42, 18)]
timber(line + stem[1:], lambda t: .075, lambda t: .12 + .04 * math.sin(t * math.pi), C['oak'], 1)
timber([(-2.17 - .20 * (z + .02) - .035, 0, z) for z in np.linspace(-.16, .90, 10)], lambda t: .07, lambda t: .10 - .035 * t, C['oak'], -1)

# transom, four boards let into the plank ends, with the name of her port
q, L = section(0); zs = np.linspace(q[0, 1], q[-1, 1], 30); ys = np.interp(zs, q[:, 1], q[:, 0]) + .012
# (the outer face carries the lettering, so its measure runs 4 to 5 across a metre)
for face, off in ((-1, -.04), (1, 0)):
    grid(lambda i, j: (stern_x(zs[j]) + off, (i / 12 * 2 - 1) * ys[j], zs[j] + .10 * (j == 29) * (1 - (i / 12 * 2 - 1) ** 2)), 12, 29, C['larch'], ART if face < 0 else WOOD, lambda i, j: (4.5 - (i / 12 * 2 - 1) * ys[j] / 1.04, (zs[j] - .50) / .281) if face < 0 else (i * .1 + 3 * (j // 8), zs[j]), toward=(face, 0, 0))
# a fashion piece closes over the ends of the planks
for side in (-1, 1): tube([(stern_x(z) - .012, side * (y + .012), z) for z, y in zip(np.linspace(q[0, 1] + .02, q[-1, 1], 26), np.interp(np.linspace(q[0, 1] + .02, q[-1, 1], 26), q[:, 1], q[:, 0]))], .031, C['oak'], WOOD, 8)
tube([(stern_x(.93 + .1 * (1 - t * t)) - .02, t * (ys[-1] + .02), .935 + .10 * (1 - t * t)) for t in np.linspace(-1, 1, 21)], .026, C['oak'], WOOD, 8, flat=.8)

# rail, rubbing strake and inwale
for side in (-1, 1):
    top = [np.array(skin(s, 1, TH * .5, side)) for s in np.linspace(0, 1, 46)]
    tube([p + [0, 0, .012] for p in top], .038, C['oak'], WOOD, 10, flat=.55)
    tube([np.array(skin(s, .985, TH * 1.7, side)) - [0, 0, .035] for s in np.linspace(.004, .992, 46)], .022, C['oak'], WOOD, 8, flat=1.2)
    tube([np.array(skin(s, 1, -.03, side)) - [0, 0, .03] for s in np.linspace(.01, .95, 40)], .020, C['larch'], WOOD, 6, flat=1.3)

# she is decked over at the height of her rail, so everything aboard stands in plain sight
SX = lambda s: stern_x(1) * (1 - s) + STEM(1) * s
AT = lambda x: (x - stern_x(1)) / (STEM(1) - stern_x(1))
deck = lambda s, y=0: sheer(s) - .035 + .055 * (1 - min(1, abs(y) / max(.05, beam(s))) ** 2)
for k in range(-9, 10):
    a = np.linspace(.004, .985, 30); o = rng.uniform(0, 9); col = C['oak'] if k == 0 else tone(C['pale'], .07)
    def dk(i, j):
        lim = max(.01, beam(a[i]) - .012); y = max(-lim, min(lim, (k + (j - .5) * .94) * .108)); return (SX(a[i]), y, deck(a[i], y))
    grid(dk, 29, 1, col, WOOD, lambda i, j: (a[i] * 4.6 + o, j * .10 + k * .3), toward=(0, 0, 1))
grid(lambda i, j: (SX(.004 + .981 * i / 24), (j / 6 * 2 - 1) * max(.01, beam(.004 + .981 * i / 24) - .012), deck(.004 + .981 * i / 24, (j / 6 * 2 - 1) * max(.01, beam(.004 + .981 * i / 24) - .012)) - .006), 24, 6, C['black'], PAINT, toward=(0, 0, 1))      # pitch in the seams

# ---------------------------------------------------------------- spars and standing rigging
MX = hull(.665, .8)[0]; TOP = 4.14; HOUND = 3.46; FORE = (MX, 0, deck(.665)); FORE = (MX, deck(.665))
tube([(MX, 0, z) for z in np.linspace(-.3, TOP, 26)], lambda t: .056 * (1 - .45 * max(0, t - .35) ** 1.3 * 1.5), C['ash'], WOOD, 16)
spin([(.0, 0), (.03, .0), (.05, .015), *arc(.028, .03, .024, -20, 90, 4), (0, .056)], C['brass'], BRASS, 18, T(MX, 0, TOP - .01))
spin([(.057, 0), (.085, .0), (.085, .03), (.062, .045)], C['oak'], WOOD, 20, T(MX, 0, FORE[1]))
for z in (HOUND, 3.62): spin([(.05, 0), (.064, .004), (.064, .04), (.05, .044)], C['iron'], IRON, 16, T(MX, 0, z))
SPRIT = [(1.72, 0, 1.03), (2.5, 0, 1.36), (3.42, 0, 1.70)]
tube([np.array(SPRIT[0]) * (1 - t) + np.array(SPRIT[2]) * t for t in np.linspace(0, 1, 10)], lambda t: .045 - .015 * t, C['ash'], WOOD, 12)
tube([(2.47 + .062 * math.cos(a) * .4, .062 * math.sin(a), 1.35 + .062 * math.cos(a)) for a in np.linspace(0, 6.283, 16, endpoint=False)], .010, C['iron'], IRON, 6, True)
def rope(a, b, r=.008, sag=0, n=2, color='hemp', seg=5):
    a, b = np.array(a, float), np.array(b, float); tube([a + (b - a) * t - np.array([0, 0, 4 * sag * t * (1 - t)]) for t in np.linspace(0, 1, n if not sag else 9)], r, C[color], ROPE, seg)
def pulley(at, r=.036, turnz=0, tilt=0):
    M = T(*at) @ R('z', turnz) @ R('x', tilt)
    spin([(0, -.030), (r * .75, -.028), (r, -.018), (r, -.006), (r * .82, -.004), (r * .82, .004), (r, .006), (r, .018), (r * .75, .028), (0, .030)], C['dark'], WOOD, 16, M @ R('x', 90) @ Matrix.Diagonal((1, 1.3, 1, 1)))
    ball(.010, C['brass'], BRASS, 8, M @ T(0, -.031, 0)); ball(.010, C['brass'], BRASS, 8, M @ T(0, .031, 0))
def deadeye(at, M0):
    M = T(*at) @ M0
    spin([(0, -.017), (.028, -.017), (.037, -.010), (.032, 0), (.037, .010), (.028, .017), (0, .017)], C['dark'], WOOD, 16, M @ R('x', 90))
    for a in (90, 210, 330): spin([(0, .0185), (.0065, .0185), (.0065, .016)], C['black'], PAINT, 8, M @ T(.017 * math.cos(math.radians(a)), 0, .017 * math.sin(math.radians(a))) @ R('x', 90)); spin([(0, .0185), (.0065, .0185), (.0065, .016)], C['black'], PAINT, 8, M @ T(.017 * math.cos(math.radians(a)), 0, .017 * math.sin(math.radians(a))) @ R('x', -90))
for side in (-1, 1):
    for s in (.705, .665):
        foot = np.array(skin(s, .97, TH * 2.4, side)); head = np.array([MX, 0, HOUND + .01]); d = (head - foot) / np.linalg.norm(head - foot)
        lo, hi = foot + d * .12, foot + d * .36; tilt = R('x', -side * 12)
        tube([foot - [0, 0, .20], foot - [0, 0, .02], foot + d * .085], .009, C['iron'], IRON, 6); deadeye(lo, tilt); deadeye(hi, tilt)
        for k in (-1, 0, 1): rope(lo + [k * .016, 0, .012 if k == 0 else -.004], hi + [k * .016, 0, -.012 if k == 0 else .004], .0045, 0, 2, 'hemp', 4)
        rope(hi + d * .02, head, .009, 0, 2, 'tarred', 6)
        for h in (.05, .09, .13): tube([hi + d * h + np.array([math.cos(a), math.sin(a), 0]) * .012 for a in np.linspace(0, 6.283, 8, endpoint=False)], .005, C['hemp'], ROPE, 4, True)
rope((MX + .05, 0, HOUND), (SPRIT[2][0] - .10, 0, 1.70), .008, 0, 2, 'tarred')
rope((SPRIT[2][0] - .06, 0, 1.64), (STEM(.12) + .1, 0, .12), .009, 0, 2, 'tarred')

part('gear')
# belaying pins and the coils that hang from them
def coil(at, r=.10, turns=5, M=None, squash=1.7):
    pts = []
    for i in range(turns * 14 + 1):
        a = i / 14 * 2 * math.pi; w = r * (1 + .05 * math.sin(i * 1.7)); pts.append((w * math.cos(a), -.012 * (i / 14) + .006 * math.sin(i * 2.3), w * squash * math.sin(a) - r * squash))
    tube(pts, .0085, C['hemp'], ROPE, 5, M=T(*at) @ (M or Matrix()))
for dx, dy in ((-.02, -.12), (.03, .12)):
    at = (MX + dx, dy, FORE[1] + .20)
    tube([(MX + dx, 0, at[2] - .03), (MX + dx, dy * 1.2, at[2] - .03)], .014, C['oak'], WOOD, 8)
    spin([(0, -.13), (.008, -.125), (.009, 0), (.015, .01), (.011, .035), (.016, .065), (.010, .085), (0, .09)], C['larch'], WOOD, 10, T(*at))
    coil((at[0], at[1] - .02 * np.sign(-dy), at[2] - .005), .062, 4)
    rope((at[0], at[1], at[2] + .02), (MX + dx, dy * .5, HOUND - .05), .006)

# ---------------------------------------------------------------- mainsail, boom and gaff, swung a little to leeward
part('main', (MX, 0, 0)); SW = T(MX, 0, 0) @ R('z', -11) @ T(-MX, 0, 0)
TACK, THROAT, PEAK, CLEW = [np.array(p, float) for p in ((MX - .085, 0, 1.94), (MX - .085, 0, 3.10), (MX - 1.72, 0, 4.10), (MX - 2.92, 0, 2.06))]
def cloth(corners, n, belly, seed, pins):
    """lets real canvas hang between its spars and fill"""
    a, b, c, d = corners; nu, nv = n
    V = [tuple((a * (1 - u) + d * u) * (1 - v) + (b * (1 - u) + c * u) * v + np.array([0, belly * math.sin(math.pi * min(1, u * 1.0)) ** .8 * math.sin(math.pi * v) ** .8, 0]) * .6) for v in np.linspace(0, 1, nv + 1) for u in np.linspace(0, 1, nu + 1)]
    fs = [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i) for j in range(nv) for i in range(nu)]
    me = bpy.data.meshes.new('sail'); me.from_pydata(V, [], fs); ob = bpy.data.objects.new('sail', me); bpy.context.collection.objects.link(ob); bpy.context.view_layer.objects.active = ob
    g = ob.vertex_groups.new(name='pin')
    for j in range(nv + 1):
        for i in range(nu + 1):
            if pins(i / nu, j / nv): g.add([j * (nu + 1) + i], 1, 'REPLACE')
    md = ob.modifiers.new('c', 'CLOTH'); st = md.settings; st.vertex_group_mass = 'pin'; st.quality = 8; st.mass = .35; st.tension_stiffness = st.compression_stiffness = 40; st.shear_stiffness = 14; st.bending_stiffness = .9; st.air_damping = 2; st.tension_damping = st.compression_damping = 12
    bpy.ops.object.effector_add(type='WIND', location=(0, -6, 2)); w = bpy.context.object; w.rotation_euler = (math.radians(-90), 0, 0); w.field.strength = 95 * belly / .3; w.field.flow = .4; w.field.noise = .4; w.field.seed = seed
    sc = bpy.context.scene; sc.frame_end = 60
    for f in range(1, 46): sc.frame_set(f)
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); out = np.array([v.co[:] for v in ev.vertices]); bpy.data.objects.remove(w); bpy.data.objects.remove(ob); return out.reshape(nv + 1, nu + 1, 3)
def sew(X, corners, M, flipuv=False):
    nv, nu = X.shape[0] - 1, X.shape[1] - 1; w = np.linalg.norm(corners[3] - corners[0]); h = np.linalg.norm(corners[1] - corners[0]); flat = lambda u, v: (corners[0] * (1 - u) + corners[3] * u) * (1 - v) + (corners[1] * (1 - u) + corners[2] * u) * v
    uv = lambda i, j: (-(flat(i / nu, j / nv) - corners[0])[0] + 10, (flat(i / nu, j / nv) - corners[0])[2])
    grid(lambda i, j: X[j, i], nu, nv, C['tan'], SAIL, uv, M=M)
main = cloth((TACK, THROAT, PEAK, CLEW), (34, 34), .30, 3, lambda u, v: v == 1 or u == 0 or (v == 0 and u in (0, 1)))
sew(main, (TACK, THROAT, PEAK, CLEW), SW)
at_sail = lambda u, v: main[int(round(v * 34)), int(round(u * 34))]
# bolt rope sewn round the edge, cringles in the corners
edge_pts = [main[0, i] for i in range(0, 35, 2)] + [main[j, 34] for j in range(2, 35, 2)] + [main[34, i] for i in range(32, -1, -2)] + [main[j, 0] for j in range(32, 0, -2)]
tube(edge_pts, .012, C['hemp'], ROPE, 6, True, SW)
part('main')
BOOM = [TACK + [.05, 0, -.10], CLEW + [-.16, 0, -.13]]; GAFF = [THROAT + [.03, 0, .055], PEAK + [-.12, 0, .16]]
for (a, b), r in ((BOOM, .040), (GAFF, .034)):
    tube([a + (b - a) * t for t in np.linspace(0, 1, 12)], lambda t, r=r: r * (1 - .30 * abs(t - .4)), C['ash'], WOOD, 12, M=SW)
    d = (b - a) / np.linalg.norm(b - a); ball(r * .8, C['brass'], BRASS, 10, SW @ T(*(b + d * .005)), (.6, 1, 1))
    for y in (-1, 1): tube([a + d * .16 + [0, y * .026, 0], a + d * .02 + [0, y * .058, 0], a - d * .10 + [0, y * .064, 0]], lambda t: .021 - .006 * t, C['oak'], WOOD, 7, M=SW)
    if r < .036:                                    # the head laced to the gaff
        for i in range(1, 34, 2): p = main[34, i]; q = a + d * max(.1, np.dot(p - a, d)); tube([p, (p + q) / 2 + [0, -.036, .0], q + [0, 0, .036], (p + q) / 2 + [0, .036, 0], p], .0055, C['hemp'], ROPE, 4, M=SW, caps=False)
rope_ = lambda a, b, r=.0065: tube([a, b], r, C['hemp'], ROPE, 5, M=SW)
tube([CLEW, CLEW + [-.05, 0, -.07], CLEW + [-.03, 0, -.13]], .010, C['hemp'], ROPE, 6, M=SW)
gm, ge = GAFF[0] + (GAFF[1] - GAFF[0]) * .52, GAFF[0] + (GAFF[1] - GAFF[0]) * .80
mast_hi = np.array([MX - .06, 0, TOP - .12]); 
for g in (gm, ge): rope_(g + [0, 0, .03], mast_hi)
rope_(GAFF[0] + [0, 0, .04], np.array([MX - .05, 0, HOUND + .08]))
part('gear'); pulley(mast_hi + [.02, 0, .0]); pulley((MX - .07, 0, HOUND + .10), .032)
# hoops of bent ash hold the luff to the mast
for v in (.10, .28, .46, .64, .82, .97): p = TACK * (1 - v) + THROAT * v; tube([(MX + .078 * math.cos(a) - .012, .078 * math.sin(a), p[2] + .014 * math.cos(a)) for a in np.linspace(0, 6.283, 18, endpoint=False)], .0095, C['ash'], WOOD, 6, True, flat=1.7)
# mainsheet
bl = Vector(BOOM[0] + (BOOM[1] - BOOM[0]) * .86); bl = np.array((SW @ bl)[:]); hs = np.array([-2.18, .10, .98])
part('sheet'); pulley(bl + [0, 0, -.10], .036, 20); pulley(hs + [0, 0, .07], .036, 20)
for d in (-.022, .0, .022): rope(bl + [d, 0, -.11], hs + [d, 0, .09], .0065)
part('gear'); tube([(stern_x(.95), -.42, .92), (stern_x(1) , -.38, 1.03), (stern_x(1), .38, 1.03), (stern_x(.95), .42, .92)], .012, C['iron'], IRON, 8)

# jib
part('jib', (3.3, 0, 1.7)); JT, JH, JC = np.array([3.28, 0, 1.76]), np.array([MX + .16, 0, 3.32]), np.array([MX + .42, -.10, 1.72])
def jp(u, v): b = JT * (1 - v) + JH * v; e = JC * (1 - v) + (JH + [-.0, 0, 0]) * v; p = b * (1 - u) + e * u; p[1] += .17 * math.sin(math.pi * u ** .8) * math.sin(math.pi * min(1, v * .9 + .06)) * (1 - v * .5) + .010 * math.sin(u * 9 + v * 6) * (1 - v); return p
grid(lambda i, j: jp(i / 14, j / 26), 14, 26, C['tan'], SAIL, lambda i, j: (30 + (jp(i / 14, j / 26)[0]) * -1, jp(i / 14, j / 26)[2]))
tube([jp(0, t) for t in np.linspace(0, 1, 16)] , .010, C['hemp'], ROPE, 6); tube([jp(t, 0) for t in np.linspace(0, 1, 9)] + [jp(1, t) for t in np.linspace(.08, 1, 14)], .009, C['hemp'], ROPE, 6)
for t in np.linspace(.05, .93, 9): p = jp(0, t); tube([p + [.016 * math.cos(a), .016 * math.sin(a), 0] for a in np.linspace(0, 6.283, 9, endpoint=False)], .004, C['brass'], BRASS, 5, True)
rope(JC, (MX - .10, .34, FORE[1] + .02), .007, .05)

# rudder on its pintles, and the tiller
part('rudder', (-2.36, 0, .4))
prof = [(-.0, 1.06), (-.05, 1.10), (-.16, 1.06), (-.17, .70), (-.22, .35), (-.36, .02), (-.38, -.20), (-.30, -.34), (.0, -.34)]
rx = lambda z: -2.30 - .20 * z * .98 - .02
V = [(rx(z) + x, y, z) for y in (-.020, .020) for x, z in prof]; n = len(prof)
add(V, [list(range(n)), [n + i for i in range(n)][::-1]] + [[i, i + n, (i + 1) % n + n, (i + 1) % n] for i in range(n)], [(p[2] * 1.0, p[0]) for p in V], C['oak'], WOOD)
for z in (.12, .72): block(.20, .062, .032, C['brass'], BRASS, .006, T(rx(z) - .02, 0, z) @ R('y', -11)); tube([(rx(z) + .045, 0, z - .05), (rx(z) + .045, 0, z + .05)], .012, C['brass'], BRASS, 8)
tube([(-2.62, 0, 1.03), (-2.46, 0, 1.075), (-2.26, 0, 1.09), (-2.06, .02, 1.07), (-1.96, .02, 1.075)], lambda t: .026 - .010 * t + .006 * max(0, t - .85) / .15, C['ash'], WOOD, 10)

part('gear')
coil((-1.98, .34, deck(AT(-1.98), .34) + .02), .12, 6, R('x', -90), 1.0); coil((.98, .30, FORE[1] + .02), .12, 6, R('x', -90), 1.0)

# ---------------------------------------------------------------- the things you can press
# each stands on the deck, well clear of the next, with its face to you
def stand(x, y=-.30): return T(x, y, deck(AT(x), y) - .006)
def crate(M, w, d, h):
    for i in range(3): z = h * (i + .5) / 3
    for i in range(3):
        for sy in (-1, 1): block(w, .018, h / 3 - .008, C['larch'], WOOD, .003, M @ T(0, sy * d / 2, h * (i + .5) / 3))
        for sx in (-1, 1): block(.018, d - .02, h / 3 - .008, C['larch'], WOOD, .003, M @ T(sx * (w / 2 - .009), 0, h * (i + .5) / 3), grain='y')
    for i in range(4): block(w + .02, d / 4 - .005 + .006, .018, C['pale'], WOOD, .004, M @ T(0, d * ((i + .5) / 4 - .5), h + .004))
    for sx in (-1, 1): block(.045, .014, h, C['oak'], WOOD, .003, M @ T(sx * (w / 2 - .026), -d / 2 - .014, h / 2), grain='z')
# Prism over a desk, with its light on the desk top
part('desk', (-1.52, -.38, 1.0)); DK = stand(-1.52, -.38); TP = DK @ T(0, -.02, .235) @ R('x', 34)
for sx in (-1, 1): block(.034, .036, .27, C['oak'], WOOD, .005, DK @ T(sx * .235, .12, .135), grain='z'); block(.034, .036, .12, C['oak'], WOOD, .005, DK @ T(sx * .235, -.16, .06), grain='z'); block(.028, .30, .03, C['oak'], WOOD, .004, DK @ T(sx * .235, -.02, .06), grain='y')
block(.58, .40, .026, C['larch'], WOOD, .006, TP)
grid(lambda i, j: (-.275 + .55 * i, -.185 + .37 * j, .0145), 1, 1, C['larch'], ART, lambda i, j: (6 + i * .9999, j), M=TP, toward=(0, 0, 1))
part('lamp', (-1.52, .30, 1.0)); LP = stand(-1.52, .24)
# The head is the one that was built and filmed: 8.4 inches across, 4.9 deep and 8.1 long, in millimetres here.
# x runs to the lens, y across towards the camera, z through the thickness.
def outline(inset, x, n=40):
    r = 62.4 - inset; return [(x, 57.6 + r * math.cos(a), r * math.sin(a)) for a in np.linspace(-math.pi / 2, math.pi / 2, n)] + [(x, -30 + r * math.cos(a), r * math.sin(a)) for a in np.linspace(math.pi / 2, 3 * math.pi / 2, n)]
def loft(rings):
    me = bpy.data.meshes.new('l'); n = len(rings[0]); f = [[a * n + i, a * n + (i + 1) % n, (a + 1) * n + (i + 1) % n, (a + 1) * n + i] for a in range(len(rings) - 1) for i in range(n)] + [list(range(n))[::-1], [(len(rings) - 1) * n + i for i in range(n)]]
    me.from_pydata([v for r in rings for v in r], [], f); bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free(); ob = bpy.data.objects.new('l', me); bpy.context.collection.objects.link(ob); return ob
def cut(ob, *tools):
    for t in tools:
        m = ob.modifiers.new('b', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.solver = 'EXACT'; m.object = t
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get())); V = [v.co[:] for v in me.vertices]; F_ = [list(p.vertices) for p in me.polygons]
    for o in (ob, *tools): bpy.data.objects.remove(o)
    return V, F_
def pill(x0, x1, y, w, z0, z1, n=6):                   # a slot running along the head
    r = w / 2; P_ = [(x1 - r + r * math.cos(a), y + r * math.sin(a)) for a in np.linspace(-math.pi / 2, math.pi / 2, n)] + [(x0 + r + r * math.cos(a), y + r * math.sin(a)) for a in np.linspace(math.pi / 2, 3 * math.pi / 2, n)]
    return loft([[(a, b, z) for a, b in P_] for z in (z0, z1)])
def disc(y, r, x0, x1, n=48): return loft([[(x, y + r * math.cos(a), r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, n, endpoint=False)] for x in (x0, x1)])
def slab(x0, x1, y0, y1, z0, z1): return loft([[(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)] for x in (x0, x1)])
BX, RX = -55, 151
head = loft([outline(5, BX), outline(1.5, BX + 1.5), outline(0, BX + 5), outline(0, RX - 2), outline(1.2, RX - .6), outline(3, RX)])
slots = [pill(-55 + 15.2 + 21 * i - 9, -55 + 15.2 + 21 * i + 9, y, 3.5, 55, 70) for i in range(8) for y in (22, 32, 42)] + [pill(118, 144, y, 3.5, 40, 70) for y in (55, 62, 69)]
HV, HF = cut(head, loft([outline(4, RX - 5), outline(4, RX + 5)]), disc(0, 43, RX - 40, RX + 5), slab(RX - 16, RX + 5, 52, 74, -43, 43), *slots)
TL = 56
HD = LP @ T(0, .02, .68) @ R('z', -16) @ Matrix(((0, 1, 0, 0), (-math.sin(math.radians(TL)), 0, -math.cos(math.radians(TL)), 0), (-math.cos(math.radians(TL)), 0, math.sin(math.radians(TL)), 0), (0, 0, 0, 1))) @ Matrix.Scale(.00172, 4) @ T(-55, -14, 0)
add(HV, HF, [(0, 0)] * len(HV), C['matte'], IRON, HD)
AX = HD @ Matrix.Rotation(math.pi / 2, 4, 'Y')          # turned pieces along the lens
spin([(0, 128), (42.6, 128)], C['mesh'], IRON, 48, AX)
for r in range(20, 42, 4): tube([(r * math.cos(a), r * math.sin(a), 128.6) for a in np.linspace(0, 6.283, 40, endpoint=False)], .8, C['black'], IRON, 4, True, AX)
spin([(17.5, 128), (17.5, 136), (14.8, 137.5), (14.8, 131)], C['black'], IRON, 32, AX)
spin([(0, 139), (8, 137.6), (14.6, 132)], C['glow'], GLASS, 28, AX)
tube([(40.2 * math.cos(a), 40.2 * math.sin(a), 141) for a in np.radians(np.linspace(190, 296, 20))], 1.6, C['cream'], PAINT, 5, M=AX)
for z in (-27.6, 0, 27.6): spin([(0, 142), (5.4, 141.2), (6.6, 139), (6.6, 135)], C['lens'], IRON, 20, HD @ T(0, 62, z) @ Matrix.Rotation(math.pi / 2, 4, 'Y'))
# the ball head on its back, with the red ring, and the stand
bk = np.array((HD @ Vector((84, -6, -62)))[:]); IL = np.array(LP.inverted() @ Vector(bk)); pz = IL[2] - .10
ball(.030, C['black'], IRON, 18, T(*(bk + np.array([0, .030, -.012])))); PB = LP @ T(IL[0], IL[1] + .035, 0)
tube([tuple(bk), tuple(bk + np.array([0, .035, -.020]))], .017, C['black'], IRON, 12)
spin([(0, pz + .075), (.026, pz + .065), (.028, pz + .010), (.028, pz + .004)], C['black'], IRON, 22, PB); spin([(.0285, pz + .004), (.0285, pz - .004)], C['red'], PAINT, 22, PB); spin([(.028, pz - .004), (.028, pz - .05), (.019, pz - .06), (.018, .02), (.09, .014), (.095, 0)], C['black'], IRON, 26, PB)
# the robot scorpion on its crate
part('crate'); crate(stand(-.86), .52, .30, .20)
part('fillS'); block(.30, .10, .10, C['dark'], WOOD, .004, stand(-.86) @ T(-.05, 0, .25)); block(.50, .28, .18, C['dark'], WOOD, .004, stand(-.86) @ T(0, 0, .10))      # never seen, it only closes the gaps between the legs for the outline
# CalcGPT, a chalkboard on an easel
part('slate', (-.20, -.30, 1.1)); EA = stand(-.20); SL = EA @ T(0, 0, .15) @ R('x', -11)      # it leans back, and everything that holds it stays behind it
for sx in (-1, 1): tube([(sx * .27, .033, -.146), (sx * .20, .033, .54)], .014, C['ash'], WOOD, 8, M=SL); tube([(sx * .235, -.045, -.030), (sx * .235, .036, -.030)], .009, C['brass'], BRASS, 8, M=SL)
block(.50, .016, .034, C['ash'], WOOD, .004, SL @ T(0, .054, .36)); tube([(0, .36, 0), (0, .172, .60)], .013, C['ash'], WOOD, 8, M=EA)
block(.60, .014, .42, C['slate'], PAINT, .002, SL @ T(0, .0, .22))
grid(lambda i, j: (-.29 + .58 * i, -.011, .02 + .40 * j), 1, 1, C['slate'], ART, lambda i, j: (1 + i * .9999, j), M=SL, toward=(0, -1, 0))
for x in (-.305, .305): block(.036, .030, .404, C['larch'], WOOD, .004, SL @ T(x, 0, .22), grain='z')
for z in (0, .44): block(.646, .032, .036, C['larch'], WOOD, .005, SL @ T(0, 0, z))
block(.56, .06, .014, C['larch'], WOOD, .003, SL @ T(0, -.035, -.014)); tube([(-.10, -.045, 0), (-.03, -.045, 0)], .007, C['cream'], PAINT, 7, M=SL); tube([(.02, -.05, 0), (.07, -.04, 0)], .007, C['mint'], PAINT, 7, M=SL)
# a Newton's cradle for the physics
CR = stand(.43); part('cradle', tuple((CR @ T(0, 0, .11)).translation)); crate(CR, .46, .30, .10); CR = CR @ T(0, 0, .11)
for y in (-.095, .095):
    tube([(-.19, y, 0), (-.19, y, .40), (-.175, y, .425), (.175, y, .425), (.19, y, .40), (.19, y, 0)], .0095, C['brass'], BRASS, 8, M=CR)
block(.44, .25, .022, C['dark'], WOOD, .005, CR @ T(0, 0, .008))
part('fillC'); block(.35, .15, .39, C['dark'], WOOD, .004, CR @ T(0, 0, .21)); block(.44, .28, .09, C['dark'], WOOD, .004, CR @ T(0, 0, -.055))
R0 = .040
def balls(ids):
    for k in ids:
        x = (k - 2) * R0 * 2; ball(R0, C['steel'], BRASS, 20, CR @ T(x, 0, .115))
        for y in (-.095, .095): tube([(x, 0, .153), (x, y, .425)], .0020, C['cream'], PAINT, 4, M=CR)
part('ballM'); balls((1, 2, 3))
for n_, k in (('ballL', 0), ('ballR', 4)): part(n_, tuple((CR @ Vector(((k - 2) * R0 * 2, 0, .425)))[:])); balls((k,))
# the saguaro
CT = stand(1.40, -.12) @ Matrix.Scale(1.12, 4); part('cactus', tuple(CT.translation))
spin([(0, 0), (.088, 0), (.095, .008), (.118, .125), (.130, .128), *arc(.128, .143, .013, -60, 120, 4), (.112, .150), (.108, .130), (0, .132)], C['pot'], PAINT, 28, CT)
def ribbed(pts, r, M, ribs, seg):
    n = len(pts); grid_r = [Vector(p) for p in pts]; V, U = [], []; up = None
    for i, p in enumerate(grid_r):
        t = (grid_r[min(i + 1, n - 1)] - grid_r[max(i - 1, 0)]).normalized()
        if up is None: up = Vector((1, 0, 0)) if abs(t.x) < .8 else Vector((0, 1, 0))
        s = t.cross(up).normalized(); up = s.cross(t).normalized()
        for k in range(seg): a = 2 * math.pi * k / seg; w = r(i / (n - 1)) * (1 + .13 * math.cos(a * ribs)); V.append(p + s * w * math.cos(a) + up * w * math.sin(a)); U.append((i / (n - 1), a * ribs / (2 * math.pi)))
    add(V, [[i * seg + k, i * seg + (k + 1) % seg, (i + 1) * seg + (k + 1) % seg, (i + 1) * seg + k] for i in range(n - 1) for k in range(seg)], U, C['green'], CACTUS, M)
dome = lambda r, base=1, cut=.86: (lambda t: r * (base + (1 - base) * min(1, t / .25)) * math.sqrt(max(1e-4, 1 - max(0, (t - cut) / (1 - cut)) ** 2)))
zz = np.r_[np.linspace(.12, .60, 9), .625, .645, .660, .670, .675]
ribbed([(0, 0, z) for z in zz], lambda t: .066 * math.sqrt(max(1e-4, 1 - max(0, (.12 + t * 0 + (zz[int(round(t * (len(zz) - 1)))] - .60 - .12) / .075) if zz[int(round(t * (len(zz) - 1)))] > .60 else 0) ** 2)), CT, 11, 66)
for sx, z, up_ in ((-1, .30, .20), (1, .38, .16)):
    path = [(sx * .05, 0, z), (sx * .10, 0, z - .004), (sx * .137, 0, z + .012), (sx * .155, 0, z + .045)] + [(sx * .157, 0, z + .045 + up_ * k / 5) for k in range(1, 6)] + [(sx * .157, 0, z + .045 + up_ + e) for e in (.018, .030, .036)]
    ribbed(path, lambda t, n=len(path): .036 * [1, 1, 1, 1, 1, 1, 1, 1, 1, .86, .55, .1][min(11, int(round(t * (n - 1))))], CT, 9, 54)
for k in range(3):
    fl = CT @ T(.026 * math.cos(k * 2.1), .026 * math.sin(k * 2.1), .672) @ R('z', k * 120) @ R('y', 22)
    for i in range(7): spin([(0, 0), (.010, .012), (.008, .026), (0, .034)], C['cream'], PAINT, 6, fl @ R('z', i * 51.4) @ R('y', 52) @ Matrix.Diagonal((1, .45, 1, 1)))
    ball(.008, C['yellow'], PAINT, 8, fl @ T(0, 0, .010))
# the robot scorpion, plated and jointed, walking the rail
SC = stand(-.86) @ T(-.10, -.01, .213 + .052 * 1.32) @ R('z', -12) @ Matrix.Scale(1.32, 4); part('scorpion', tuple(SC.translation))
for i, (x, w, h) in enumerate(((.075, .034, .024), (.040, .043, .030), (.003, .046, .032), (-.034, .043, .030), (-.069, .034, .025))):
    block(.032, w * 2, h * 1.3, C['yellow'] if i % 2 == 0 else C['black'], PAINT, .009, SC @ T(x, 0, 0)); 
    if 0 < i < 4: block(.020, w * .9, .012, C['mint'], GLOW, .004, SC @ T(x, 0, h * .72))
block(.05, .052, .034, C['yellow'], PAINT, .011, SC @ T(.112, 0, .002))
for y in (-1, 1): ball(.0075, C['mint'], GLOW, 8, SC @ T(.135, y * .014, .014))
tail = [(-.10, .012), (-.142, .036), (-.170, .078), (-.172, .125), (-.148, .165), (-.106, .184)]
for i, (x, z) in enumerate(tail): d = np.array(tail[min(i + 1, 5)]) - np.array(tail[max(i - 1, 0)]); a = math.degrees(math.atan2(d[1], d[0])); block(.040, .036 - i * .002, .030 - i * .001, C['yellow'] if i % 2 else C['black'], PAINT, .009, SC @ T(x, 0, z) @ R('y', -a)); tube([(x - d[0] * .24, -.021, z - d[1] * .24), (x - d[0] * .24, .021, z - d[1] * .24)], .0065, C['lead'], IRON, 7, M=SC)
tube([(-.090, 0, .184), (-.062, 0, .176), (-.045, 0, .150), (-.046, 0, .130)], lambda t: .013 * (1 - t) + .0015, C['black'], IRON, 9, M=SC)
for y in (-1, 1):
    tube([(.115, y * .026, .002), (.150, y * .064, .010), (.185, y * .066, .008)], .0095, C['black'], IRON, 7, M=SC); ball(.013, C['lead'], IRON, 8, SC @ T(.150, y * .064, .010))
    block(.050, .036, .026, C['yellow'], PAINT, .009, SC @ T(.205, y * .066, .008))
    for q, l in ((.012, .055), (-.012, .048)): tube([(.225, y * .066 + q, .008), (.225 + l * .6, y * .066 + q * 1.7, .008), (.225 + l, y * .066 + q * .5, .008)], lambda t: .0085 * (1 - t * .75), C['black'], IRON, 7, M=SC)
    for i in range(4): x = .055 - i * .037; tube([(x, y * .038, -.006), (x + .004 - i * .004, y * .075, .022), (x + .010 - i * .008, y * .092, -.028), (x + .012 - i * .010, y * .096, -.052)], lambda t: .0062 - .003 * t, C['black'], IRON, 6, M=SC); ball(.0075, C['lead'], IRON, 7, SC @ T(x + .004 - i * .004, y * .075, .022))
# the bell on the mast
part('bell', (MX, -.155, 1.545)); BL = T(MX, -.155, 1.36)
spin([(0, .160), (.022, .158), (.040, .145), (.047, .110), (.054, .060), (.068, .022), (.084, .0), (.080, -.006), (.066, .010), (.046, .060), (.036, .120), (0, .135)], C['brass'], BRASS, 36, BL)
for z, r in ((.050, .0575), (.040, .0610), (.118, .0465)): tube([(r * math.cos(a), r * math.sin(a), z) for a in np.linspace(0, 6.283, 28, endpoint=False)], .0022, C['brass'], BRASS, 4, True, BL)
tube([(0, 0, .155), (0, 0, .185)], .009, C['brass'], BRASS, 8, M=BL)
part('clapper', (MX, -.155, 1.50)); tube([(0, 0, .12), (0, 0, .01)], .004, C['iron'], IRON, 6, M=BL); ball(.015, C['iron'], IRON, 10, BL @ T(0, 0, .002))
for z, r in ((-.015, .006), (-.03, .011), (-.05, .008), (-.07, .012), (-.09, .008), (-.115, .013), (-.14, .009), (-.165, .015)): ball(r, C['hemp'], ROPE, 8, BL @ T(0, 0, z))
tube([(0, 0, -.01), (0, 0, -.17)], .005, C['hemp'], ROPE, 6, M=BL)
part('gear'); tube([(MX, -.03, 1.46), (MX, -.09, 1.56), (MX, -.155, 1.557)], .010, C['iron'], IRON, 8)
# signal halyard and the two warnings
FL = np.array([MX - .02, -.09, 0]); rope((FL[0], FL[1], FORE[1] + .2), (FL[0], FL[1] + .05, TOP - .06), .0045)
part('pennant', (FL[0], FL[1], 0)); 
for f in (0, 1): grid(lambda i, j: (FL[0] - .015 - i / 18 * .92, FL[1] + .001 * f, 3.90 + (j / 5 * 2 - 1) * .19 * (1 - i / 18 * .97)), 18, 5, C['red'], FLAG, lambda i, j: (i / 18, j / 5), flip=bool(f))
part('storm', (FL[0], FL[1], 0))
for f in (0, 1): grid(lambda i, j: (FL[0] - .015 - i / 16 * .66, FL[1] + .001 * f, 3.62 + j / 16 * .60), 16, 16, C['red'], FLAG, lambda i, j: (i / 16 + 2, j / 16), flip=bool(f))
for name, z in (('lightA', 3.80), ('lightB', 3.52)):
    part(name, (FL[0] - .07, FL[1], z)); LM = T(FL[0] - .07, FL[1], z)
    spin([(0, -.085), (.048, -.085), *arc(.052, -.079, .006, -90, 60, 3), (.040, -.062)], C['brass'], BRASS, 20, LM)
    spin([(.034, -.063), (.040, -.050), (.0445, -.030), (.046, -.006), (.0445, .018), (.040, .038), (.035, .051)], C['cream'], GLASS, 22, LM)
    spin([(.044, .048), (.052, .052), (.050, .062), (.030, .078), (.026, .096), (.032, .100), (.018, .112), (0, .114)], C['brass'], BRASS, 20, LM)
    for a in (0, 120, 240): tube([(.049 * math.cos(math.radians(a)), .049 * math.sin(math.radians(a)), -.076), (.055 * math.cos(math.radians(a)), .055 * math.sin(math.radians(a)), -.006), (.049 * math.cos(math.radians(a)), .049 * math.sin(math.radians(a)), .056)], .0035, C['brass'], BRASS, 5, M=LM)
    tube([(.028 * math.cos(a), 0, .100 + .048 * math.sin(a)) for a in np.linspace(0, math.pi, 9)], .0035, C['brass'], BRASS, 5, M=LM)
part('burgee', (MX, 0, TOP)); tube([(MX, 0, TOP + .03), (MX, 0, TOP + .34)], .006, C['iron'], IRON, 6)
for f in (0, 1): grid(lambda i, j: (MX - .008 - i / 10 * .34, .001 * f, TOP + .25 + (j / 4 * 2 - 1) * .075 * (1 - i / 10 * .55)), 10, 4, C['mint'], FLAG, lambda i, j: (i / 10 * .4 + 4, j / 4), flip=bool(f))

# ---------------------------------------------------------------- join, shade the corners, write
V = np.concatenate(P['v']); UV = np.concatenate(P['uv']); COL = np.concatenate(P['c']); MAT = np.concatenate(P['m']); PRT = np.concatenate(P['p'])
me = bpy.data.meshes.new('boat'); me.from_pydata(V.tolist(), [], F); me.validate(verbose=False)
ob = bpy.data.objects.new('boat', me); bpy.context.collection.objects.link(ob); bpy.context.view_layer.objects.active = ob; ob.select_set(True)
me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(TL))
ao = np.ones(len(V))
if '--fast' not in sys.argv:
    me.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT'); me.color_attributes.active_color = me.color_attributes['ao']
    mt = bpy.data.materials.new('m'); me.materials.append(mt); sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 48; sc.world = sc.world or bpy.data.worlds.new('w'); sc.world.light_settings.distance = .9
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    a = np.zeros(len(me.color_attributes['ao'].data) * 4); me.color_attributes['ao'].data.foreach_get('color', a); ao = a.reshape(-1, 4)[:, 0]
    ao[MAT == FLAG] = 1; ao[MAT == ART] = np.maximum(ao[MAT == ART], .72); ao[MAT == SAIL] = np.maximum(ao[MAT == SAIL], .86)
me.calc_loop_triangles(); nl = len(me.loops)
LV = np.zeros(nl, int); me.loops.foreach_get('vertex_index', LV); LN = np.zeros(nl * 3); me.corner_normals.foreach_get('vector', LN); LN = LN.reshape(-1, 3)
TR = np.zeros(len(me.loop_triangles) * 3, int); me.loop_triangles.foreach_get('loops', TR)
key = np.c_[LV, np.round(LN * 60).astype(int)]; _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
vi, nn, tri = LV[first], LN[first], inv[TR].reshape(-1, 3); order = np.argsort(PRT[vi[tri[:, 0]]], kind='stable'); tri = tri[order]; tp = PRT[vi[tri[:, 0]]]
swap = lambda a: a[:, [0, 2, 1]]                      # z up here, y up there
pos = swap(V[vi]); lo, hi = pos.min(0), pos.max(0)
parts = {n: dict(start=int(np.argmax(tp == i)) * 3, count=int((tp == i).sum()) * 3, pivot=[PIVOT[n][0], PIVOT[n][2], PIVOT[n][1]]) for i, n in enumerate(PARTS)}
# Packed small: vertices in the order the triangles use them, each number as its step from the one before,
# the low bytes of a column and then the high ones, so that the server's compression finds the repeats. js/boat.js unpacks it.
flat = tri.reshape(-1); used, at = np.unique(flat, return_index=True); order = used[np.argsort(at)]; rank = np.empty(len(vi), int); rank[order] = np.arange(len(order)); flat = rank[flat]; vi = vi[order]
def column(a, n): a = np.diff(np.asarray(a, int), prepend=0); a = np.where(a < 0, -2 * a - 1, 2 * a); return b''.join(((a >> (8 * b)) & 255).astype('u1').tobytes() for b in range(n))
step = lambda a: (np.diff(np.asarray(a, int), prepend=0) & 255).astype('u1').tobytes()
pq = np.round((pos[order] - lo) / (hi - lo) * 16383); nq = np.round(swap(nn[order]) * 127).astype(int); uq = np.round(UV[vi] * 2048).astype(int)
kinds, kind = np.unique(np.c_[np.round(COL[vi] * 255), MAT[vi]].astype(int), axis=0, return_inverse=True); kind = kind.reshape(-1)
newest = np.maximum.accumulate(flat); back = np.r_[0, newest[:-1] + 1] - flat                  # 0 is a new vertex, 1 the newest one, and so on
data = b''.join([column(pq[:, k], 2) for k in range(3)] + [step(nq[:, k]) for k in range(3)] + [step(np.clip(ao[vi], 0, 1) * 255), kind.astype('u1').tobytes()] + [column(uq[:, k], 3) for k in range(2)] + [(back & 255).astype('u1').tobytes(), (back >> 8).astype('u1').tobytes()])
assert len(kinds) < 256 and back.max() < 65536 and len(vi) < 65536
out = dict(low=lo.tolist(), high=hi.tolist(), parts=parts, kinds=kinds.tolist(), vertices=len(vi), triangles=len(tri), data=base64.b64encode(data).decode())
(HERE / 'assets/boat.json').write_text(json.dumps(out, separators=(',', ':'))); print(len(vi), 'vertices', len(tri), 'triangles', {k: v['count'] // 3 for k, v in parts.items()}, 'size', (HERE / 'assets/boat.json').stat().st_size, 'lo', lo, 'hi', hi)
if '--blend' in sys.argv: cc = me.color_attributes.new('col', 'FLOAT_COLOR', 'POINT'); cc.data.foreach_set('color', np.c_[COL ** 2.2, np.ones(len(COL))].ravel()); bpy.ops.wm.save_as_mainfile(filepath='/tmp/boat.blend')
