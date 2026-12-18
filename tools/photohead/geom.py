"""Head geometry around the fitted face: face (468 MediaPipe verts) + skull cap (one mesh, shared seam),
ears, hair shell, hair cards. Head coords: metres, +X = his right, +Y up, -Z = front.
UVs are per face corner, in atlas space (u right, v up) for the photo texture, or in strand-texture
space for the hair cards."""
import numpy as np

L = open('mp/canonical_face_model.obj').read().split('\n')
VT = np.array([list(map(float, l.split()[1:])) for l in L if l.startswith('vt')])
_F = [[tuple(int(x) - 1 for x in c.split('/')) for c in l.split()[1:]] for l in L if l.startswith('f ')]
FACE_F = np.array([[c[0] for c in f] for f in _F])
_vt_of = {}
for f in _F:
    for v, t in f:
        _vt_of[v] = t
FACE_UV = np.array([VT[_vt_of[i]] for i in range(468)])  # (u, v) v up
OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150,
        136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
REGIONS = ['face', 'skull', 'earR', 'earL', 'hair']
# atlas rects (x0, y0, x1, y1) as fractions, y down from the top
RECT = {'face': (0, 0, 0.5, 1), 'hair': (0.5, 0, 1, 0.5), 'skull': (0.5, 0.5, 0.75, 1), 'earR': (0.75, 0.5, 0.875, 0.75),
        'earL': (0.875, 0.5, 1.0, 0.75)}

C = np.array([0.0, 0.035, 0.045])
RAD = np.array([0.077, 0.088, 0.098])


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def skull_scale(d):
    """The back of the skull tucks in below the occiput, towards the neck."""
    d = d / np.linalg.norm(d, axis=-1, keepdims=True)
    low = smooth((-d[..., 1] - 0.2) / 0.6)  # below the ears the head narrows into the jaw and neck, all round
    return (1 - 0.2 * smooth((-d[..., 1] + 0.15) / 0.95) * smooth(d[..., 2] / 0.7)) * (1 - 0.16 * low * (1 - smooth(-d[..., 2] / 0.6)))


# the body's neck in head coords (from build_characters: neck radii 0.053 x 0.055 at z 0.004, head placed at scale
# ~0.958 for photoHead scale 1.06, z offset -0.035). Below the back of the skull the head tucks inside it, so the
# neck comes out from under the hair the way a real one does (the hair meeting the neck is the nape hairline).
NECK_A, NECK_B = 0.056, 0.059


def ell_point(d):
    d = d / np.linalg.norm(d, axis=-1, keepdims=True)
    t = 1 / np.sqrt(((d / RAD) ** 2).sum(-1, keepdims=True))
    r = t[..., 0] * skull_scale(d)
    rc = 1 / np.sqrt((d[..., 0] / NECK_A) ** 2 + (d[..., 2] / NECK_B) ** 2 + 1e-9)
    w = smooth((-d[..., 1] - 0.35) / 0.3) * smooth((d[..., 2] + 0.1) / 0.4)
    r = r - w * np.maximum(0, r - (rc - 0.008))
    return C + d * r[..., None]


def slerp(a, b, t):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b)
    om = np.arccos(np.clip(a @ b, -1, 1))
    if om < 1e-6:
        return a
    return (np.sin((1 - t) * om) * a + np.sin(t * om) * b) / np.sin(om)


def to_atlas(uv, rect):
    x0, y0, x1, y1 = rect
    uv = np.asarray(uv, float)
    return np.stack([x0 + uv[..., 0] * (x1 - x0), 1 - (y0 + (1 - uv[..., 1]) * (y1 - y0))], -1)


class Part:
    def __init__(self, name, V, F, CUV, reg, tex='atlas'):
        self.name, self.V, self.F, self.CUV, self.reg, self.tex = name, np.asarray(V, float), np.asarray(F, int), np.asarray(CUV, float), np.asarray(reg, int), tex


def ray_mesh(orig, dirs, V, F):
    """Distance along each ray to the mesh (furthest hit), nan where it misses."""
    v0, v1, v2 = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    e1, e2 = v1 - v0, v2 - v0
    out = np.full(len(dirs), np.nan)
    for i, d in enumerate(dirs):
        p = np.cross(d, e2)
        det = (e1 * p).sum(1)
        ok = np.abs(det) > 1e-12
        inv = np.where(ok, 1 / np.where(ok, det, 1), 0)
        s = orig - v0
        u = (s * p).sum(1) * inv
        q = np.cross(s, e1)
        v = (q * d).sum(1) * inv
        t = (e2 * q).sum(1) * inv
        hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 0)
        if hit.any():
            out[i] = t[hit].max()
    return out


def head_part(S):
    """Face + skull as one mesh: the skull rings start from the face's own oval vertices."""
    back = np.array([0.0, -0.05, 1.0])
    NR = 12
    V = list(S)
    rings = []
    n = len(OVAL)
    for k, i in enumerate(OVAL):
        b = S[i]
        d0 = b - C
        r_ell = np.linalg.norm(ell_point(d0) - C)
        excess = np.linalg.norm(d0) / r_ell - 1
        col = []
        for j in range(1, NR):
            t = j / NR
            d = slerp(d0, back, t)
            p = ell_point(d)
            p = C + (p - C) * (1 + excess * (1 - smooth(t * 2.2)))
            col.append(len(V)); V.append(p)
        rings.append(col)
    pole = len(V); V.append(ell_point(back))
    F, CUV, reg = [], [], []
    for f in FACE_F:
        F.append(f); CUV.append(to_atlas(FACE_UV[f], RECT['face'])); reg.append(0)

    def add(tri):
        F.append([x[0] for x in tri]); CUV.append(to_atlas([(x[1] / n, x[2]) for x in tri], RECT['skull'])); reg.append(1)
    for a in range(n):
        b = a + 1
        A, B = rings[a], rings[b % n]
        quads = [((OVAL[a], 0.0), (OVAL[b % n], 0.0), (B[0], 1 / NR), (A[0], 1 / NR))]
        for j in range(NR - 2):
            quads.append(((A[j], (j + 1) / NR), (B[j], (j + 1) / NR), (B[j + 1], (j + 2) / NR), (A[j + 1], (j + 2) / NR)))
        for (i0, t0), (i1, t1), (i2, t2), (i3, t3) in quads:
            add(((i0, a, t0), (i1, b, t1), (i2, b, t2)))
            add(((i0, a, t0), (i2, b, t2), (i3, a, t3)))
        add(((A[-1], a, (NR - 1) / NR), (B[-1], b, (NR - 1) / NR), (pole, a + 0.5, 1.0)))
    return Part('head', V, F, CUV, reg)


def ear_part(s):
    nm = 'earR' if s > 0 else 'earL'
    cen = np.array([s * 0.0745, 0.004, 0.046])
    nu, nv = 12, 8
    k = 0.8
    yaw = s * np.radians(20)
    Ry = np.array([[np.cos(yaw), 0, np.sin(yaw)], [0, 1, 0], [-np.sin(yaw), 0, np.cos(yaw)]])
    V, UV = [], []
    for i in range(nv + 1):
        ph = np.pi * i / nv - np.pi / 2
        for j in range(nu):
            th = 2 * np.pi * j / nu
            y = np.sin(ph)
            wz = 0.016 * k * (1 + 0.18 * y)
            loc = np.array([0.006 * np.cos(ph) * np.cos(th), 0.031 * k * y, wz * np.cos(ph) * np.sin(th)])
            V.append(cen + Ry @ (loc + np.array([s * 0.005 * np.cos(ph) ** 2, 0, 0])))
            UV.append((0.5 + 0.5 * (loc[2] / 0.02) * s, 0.5 + 0.5 * y))
    F = []
    for i in range(nv):
        for j in range(nu):
            a, b = i * nu + j, i * nu + (j + 1) % nu
            c, d = a + nu, b + nu
            F += [[a, b, d], [a, d, c]]
    F = np.array(F); UV = np.array(UV)
    return Part(nm, V, F, to_atlas(UV[F], RECT[nm]), [REGIONS.index(nm)] * len(F))


SEG, ROWS = 40, 12


def hair_dirs(line):
    """line: elevations (rad) per azimuth column (index 0 = front); columns start at the back (seam hidden there)."""
    D, meta = [], []
    for j in range(SEG + 1):
        th = np.pi + 2 * np.pi * j / SEG
        e0 = np.interp((th % (2 * np.pi)) / (2 * np.pi) * len(line), np.arange(len(line) + 1), np.r_[line, line[0]])
        for i in range(ROWS + 1):
            t = i / ROWS
            el = e0 + (np.radians(89) - e0) * t ** 0.85
            D.append([np.sin(th) * np.cos(el), np.sin(el), -np.cos(th) * np.cos(el)])
            meta.append((j, i, th, el, t))
    return np.array(D), meta


def hair_part(cfg):
    dirs, meta = cfg['dirs'], cfg['meta']
    P = C + dirs * (cfg['base'] + cfg['thick'])[:, None]
    UV = np.array([(m[0] / SEG, m[4]) for m in meta])
    F = []
    Wr = ROWS + 1
    for j in range(SEG):
        for i in range(ROWS):
            a, b, c, d = j * Wr + i, (j + 1) * Wr + i, (j + 1) * Wr + i + 1, j * Wr + i + 1
            F += [[a, b, c], [a, c, d]]
    F = np.array(F)
    return Part('hair', P, F, to_atlas(UV[F], RECT['hair']), [4] * len(F))


def hair_cards(cfg, n_edge=170, n_top=140, n_wisp=30, n_lock=170, seed=3):
    """Alpha-cut strand cards over the shell: a ragged edge round the hairline and tufts on top."""
    rng = np.random.default_rng(seed)
    Wr = ROWS + 1
    P = (C + cfg['dirs'] * (cfg['base'] + cfg['thick'])[:, None]).reshape(SEG + 1, Wr, 3)
    TH = np.array([m[2] for m in cfg['meta']]).reshape(SEG + 1, Wr)

    def at(j, i):
        j0, i0 = int(np.floor(j)) % SEG, min(int(np.floor(i)), ROWS - 1)
        fj, fi = j - np.floor(j), i - i0
        p = lambda a, b: P[a, b]
        q = (p(j0, i0) * (1 - fj) + p(j0 + 1, i0) * fj) * (1 - fi) + (p(j0, i0 + 1) * (1 - fj) + p(j0 + 1, i0 + 1) * fj) * fi
        dj = (p(j0 + 1, i0) - p(j0, i0)) * (1 - fi) + (p(j0 + 1, i0 + 1) - p(j0, i0 + 1)) * fi
        di = (p(j0, i0 + 1) - p(j0, i0)) * (1 - fj) + (p(j0 + 1, i0 + 1) - p(j0 + 1, i0)) * fj
        th = TH[j0, 0] + (TH[j0 + 1, 0] - TH[j0, 0]) * fj
        return q, dj, di, th
    V, F, CUV = [], [], []

    def card(j, i, L, w, lift, var, segs=3, arch=0.0, curl=None):
        p, dj, di, th = at(j, i)
        n = np.cross(dj, di)
        if n @ (p - C) < 0:
            n = -n
        n /= np.linalg.norm(n)
        f = -di / (np.linalg.norm(di) + 1e-12)  # down the rows: towards the hairline
        a = abs(((th + np.pi) % (2 * np.pi)) - np.pi)
        front = smooth(1 - a / np.radians(65))
        backk = smooth((a - np.radians(65)) / np.radians(45))
        lift = lift * (1 - 0.85 * backk)  # the back lies flat to the head
        L = L * (1 - 0.3 * backk)
        side = np.array([-1.0, 0, 0]); side -= n * (side @ n)
        f = f + 0.85 * front * side / (np.linalg.norm(side) + 1e-12)  # the fringe sweeps to his left
        f += rng.normal(0, 0.18, 3); f -= n * (f @ n); f /= np.linalg.norm(f)
        s = np.cross(n, f); s /= np.linalg.norm(s)
        r0 = p - f * 0.004
        R0 = np.linalg.norm(r0 - C)
        off0 = R0 - np.linalg.norm(ell_point(r0 - C) - C)  # how far the shell stands off the skull here
        curl = rng.normal(0, 0.004) if curl is None else curl
        base = len(V)
        for k in range(segs + 1):
            u = k / segs
            c = r0 + f * L * u + s * curl * np.sin(np.pi * u)
            # bend along the head: keep to the shell's radius (+ a lift towards the tip)
            R = R0 + 0.0015 + lift * u ** 1.5 + arch * np.sin(np.pi * min(1.0, u * 1.15)) ** 1.2
            if front < 0.5:  # past the hairline the strands follow the skull in, rather than standing off it
                R = min(R, np.linalg.norm(ell_point(c - C) - C) + max(off0, 0.0) + 0.0025 + lift * u ** 1.5 + arch)
            c = C + (c - C) / np.linalg.norm(c - C) * R
            hw = w * 0.5 * (1 - 0.4 * u)
            V.append(c - s * hw); V.append(c + s * hw)
        u0, u1 = var / 4, (var + 1) / 4
        for k in range(segs):
            a0, b0, a1, b1 = base + 2 * k, base + 2 * k + 1, base + 2 * k + 2, base + 2 * k + 3
            v0, v1 = 1 - k / segs, 1 - (k + 1) / segs
            F.append([a0, b0, b1]); CUV.append([(u0, v0), (u1, v0), (u1, v1)])
            F.append([a0, b1, a1]); CUV.append([(u0, v0), (u1, v1), (u0, v1)])
    for _ in range(n_edge):
        j = rng.uniform(0, SEG)
        th = np.pi + 2 * np.pi * j / SEG
        a = abs(((th + np.pi) % (2 * np.pi)) - np.pi)
        front = a < np.radians(65)
        if a > np.radians(96):
            continue  # behind the ears and the back: a soft nape under the shell, no ragged edge
        card(j, rng.uniform(1.0, 3.2), rng.uniform(0.035, 0.06) * (1.15 if front else 1.0), rng.uniform(0.016, 0.026),
             rng.uniform(0.001, 0.006), rng.choice([0, 1, 1, 2, 3]))
    for _ in range(70):  # the fringe: long strands falling over the forehead
        th = rng.uniform(-np.radians(62), np.radians(62))
        j = ((th - np.pi) % (2 * np.pi)) / (2 * np.pi) * SEG
        card(j, rng.uniform(1.6, 4.0), rng.uniform(0.03, 0.055), rng.uniform(0.014, 0.024), rng.uniform(-0.002, 0.003),
             rng.choice([0, 1, 1, 3]))
    for _ in range(n_top):
        i = rng.uniform(3.0, ROWS - 2.5)
        jt = rng.uniform(0, SEG)
        at_ = abs(((np.pi + 2 * np.pi * jt / SEG + np.pi) % (2 * np.pi)) - np.pi)
        if i < ROWS - 4 and rng.uniform() < smooth((at_ - np.radians(95)) / np.radians(50)):
            continue  # low on the back the shell's own strands do it; cards there sink into the curve
        card(jt, i, rng.uniform(0.045, 0.075), rng.uniform(0.02, 0.034),
             rng.uniform(0.002, 0.006) * (1 - 0.6 * i / ROWS), rng.choice([0, 1, 2, 2, 3]))
    for _ in range(n_lock):  # wavy locks over the top: they arch off the head and twist, so the top isn't a smooth cap
        jj = rng.uniform(0, SEG)
        th = np.pi + 2 * np.pi * jj / SEG
        a = abs(((th + np.pi) % (2 * np.pi)) - np.pi)
        if rng.uniform() < smooth((a - np.radians(100)) / np.radians(45)):
            continue  # the back stays close (thinning out gradually, no hard line)
        i = rng.uniform(4.0, ROWS - 0.8)
        card(jj, i, rng.uniform(0.05, 0.085), rng.uniform(0.022, 0.036), rng.uniform(0.0, 0.004), rng.choice([0, 1, 2, 3]), segs=5,
             arch=rng.uniform(0.004, 0.012), curl=rng.choice([-1, 1]) * rng.uniform(0.006, 0.016))
    for _ in range(45):  # flicks: lock ends over the ears and the temples kicking outwards
        th = rng.choice([-1, 1]) * rng.uniform(np.radians(55), np.radians(92))
        j = ((th - np.pi) % (2 * np.pi)) / (2 * np.pi) * SEG
        card(j, rng.uniform(1.2, 3.0), rng.uniform(0.035, 0.055), rng.uniform(0.014, 0.022), rng.uniform(0.008, 0.016),
             rng.choice([1, 2, 3]), segs=4, curl=rng.normal(0, 0.008))
    for _ in range(n_wisp):  # flyaways: thin strands standing off the outline
        i = rng.uniform(2.0, ROWS - 3)
        j = rng.uniform(SEG * 0.22, SEG * 0.78)  # not at the back (column 0 is the back of the head)
        card(j, i, rng.uniform(0.04, 0.065), rng.uniform(0.008, 0.014), rng.uniform(0.006, 0.014),
             rng.choice([1, 2, 3]), segs=2)
    return Part('cards', V, F, CUV, [-1] * len(F), tex='strands')


def build(S, hair_cfg=None, cards=True):
    parts = [head_part(S), ear_part(1), ear_part(-1)]
    if hair_cfg:
        parts.append(hair_part(hair_cfg))
        if cards:
            parts.append(hair_cards(hair_cfg))
    return parts


def normals(V, F):
    n = np.zeros_like(V)
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    for k in range(3):
        np.add.at(n, F[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
