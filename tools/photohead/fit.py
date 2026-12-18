"""Fit the hair shell to the video: hairline from the hair masks, outer surface from the silhouettes."""
import numpy as np, json, os
import geom

W, H = 1080, 1920


def load_views(step=1):
    cams = json.load(open('cams.json'))
    views = []
    for c in cams[::step]:
        nm = os.path.basename(c['name'])[:-4]
        m = np.load('masks/%s.npy' % nm).astype(np.float32).squeeze()
        views.append(dict(name=nm, P=np.array(c['P']), yaw=c['yaw'], sharp=c['sharp'], hair=m[..., 1], person=1 - m[..., 0],
                          skin=m[..., 3] + m[..., 2]))
    return views


def project(P, X):
    Y = np.c_[X, np.ones(len(X))] @ P.T
    return Y[:, :2] / Y[:, 2:]


def cam_center(P):
    _, _, Vt = np.linalg.svd(P)
    c = Vt[-1]
    return c[:3] / c[3]


def sample(img, uv):
    x = np.clip(np.round(uv[:, 0]).astype(int), 0, W - 1)
    y = np.clip(np.round(uv[:, 1]).astype(int), 0, H - 1)
    inside = (uv[:, 0] >= 0) & (uv[:, 0] < W) & (uv[:, 1] >= 0) & (uv[:, 1] < H)
    return np.where(inside, img[y, x], 0.0)


def base_radius(S, dirs):
    hit = geom.ray_mesh(geom.C, dirs, S, geom.FACE_F)
    r_ell = np.linalg.norm(geom.ell_point(dirs) - geom.C, axis=1)
    return np.fmax(r_ell, np.nan_to_num(hit, nan=0.0))


def surface_normal(S, dirs, r, eps=0.02):
    """Numerical normal of the base surface r(d) (approx: radial normal blended with the ellipsoid gradient)."""
    p = geom.C + dirs * r[:, None]
    g = (p - geom.C) / geom.RAD ** 2
    return g / np.linalg.norm(g, axis=1, keepdims=True)


def fit_hairline(S, views, thetas):
    els = np.radians(np.arange(70, -55, -1.0))
    line = []
    for th in thetas:
        dirs = np.array([[np.sin(th) * np.cos(e), np.sin(e), -np.cos(th) * np.cos(e)] for e in els])
        r = base_radius(S, dirs) + 0.006
        X = geom.C + dirs * r[:, None]
        n = surface_normal(S, dirs, r)
        num = np.zeros(len(els)); den = np.zeros(len(els))
        for v in views:
            c = cam_center(v['P'])
            vd = c - X; vd /= np.linalg.norm(vd, axis=1, keepdims=True)
            w = np.clip((n * vd).sum(1) - 0.35, 0, 1)
            h = sample(v['hair'], project(v['P'], X))
            num += w * h; den += w
        score = np.where(den > 0.05, num / np.maximum(den, 1e-9), np.nan)
        # walk down from the crown while it's hair
        low = None
        for e, s in zip(els, score):
            if np.isnan(s):
                if low is not None:
                    break
                continue
            if s > 0.5:
                low = e
            elif low is not None:
                break
        line.append(np.nan if low is None else low)
    return np.array(line)


def fit_hull(dirs, base, views, maxoff=0.07, step=0.001, frac=0.92, dil=4):
    """For each direction, the largest offset (from base) whose point projects inside the person
    silhouette in at least `frac` of the views."""
    import cv2
    pers = []
    for v in views:
        m = (v['person'] > 0.5).astype(np.uint8)
        m = cv2.dilate(m, np.ones((2 * dil + 1, 2 * dil + 1), np.uint8))
        pers.append(m.astype(np.float32))
    offs = np.arange(0, maxoff + 1e-9, step)
    ok = np.ones((len(dirs), len(offs)), bool)
    cnt = np.zeros((len(dirs), len(offs)))
    for v, m in zip(views, pers):
        for k, o in enumerate(offs):
            X = geom.C + dirs * (base + o)[:, None]
            cnt[:, k] += sample(m, project(v['P'], X))
    ok = cnt >= frac * len(views)
    # first offset that fails, minus one
    best = np.zeros(len(dirs))
    for i in range(len(dirs)):
        bad = np.where(~ok[i])[0]
        best[i] = offs[bad[0] - 1] if len(bad) and bad[0] > 0 else (0.0 if len(bad) else maxoff)
    return best
