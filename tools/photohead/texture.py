"""Project the video frames onto the head mesh: one 2048x1024 texture atlas."""
import numpy as np, json, cv2, os, sys
import geom, fit, hairmodel

AW, AH = 2048, 1024
BEST = os.environ.get('BEST', 'v03')
W, H = 1080, 1920


def raster(tri, vals, w, h, depth=None, zbuf=None):
    """Rasterise triangles tri (T,3,2 pixel coords). vals (T,3,C) interpolated -> out (h,w,C), mask.
    With depth (T,3) and zbuf (h,w), does a z-test (min) instead and fills zbuf only."""
    C = vals.shape[2] if vals is not None else 0
    out = np.zeros((h, w, C), np.float32) if vals is not None else None
    msk = np.zeros((h, w), bool)
    for t in range(len(tri)):
        p = tri[t]
        x0, y0 = np.floor(p.min(0)).astype(int)
        x1, y1 = np.ceil(p.max(0)).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0)
        x1, y1 = min(x1, w - 1), min(y1, h - 1)
        if x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = p
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-12:
            continue
        l0 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / den
        l1 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / den
        l2 = 1 - l0 - l1
        e = -1e-3
        ins = (l0 >= e) & (l1 >= e) & (l2 >= e)
        if not ins.any():
            continue
        yy, xx = np.nonzero(ins)
        yy += y0; xx += x0
        if depth is not None:
            z = l0[ins] * depth[t, 0] + l1[ins] * depth[t, 1] + l2[ins] * depth[t, 2]
            np.minimum.at(zbuf, (yy, xx), z)
        else:
            v = l0[ins, None] * vals[t, 0] + l1[ins, None] * vals[t, 1] + l2[ins, None] * vals[t, 2]
            out[yy, xx] = v
            msk[yy, xx] = True
    return out, msk


def rmap(img, mx, my):
    n = len(mx); m = -(-n // 1024) * 1024
    X = np.zeros(m, np.float32); Y = np.zeros(m, np.float32); X[:n] = mx; Y[:n] = my
    o = cv2.remap(np.ascontiguousarray(img, dtype=np.float32), X.reshape(-1, 1024), Y.reshape(-1, 1024), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return o.reshape(m, -1)[:n].squeeze()


def atlas_cxy(part):
    return np.stack([part.CUV[..., 0] * AW, (1 - part.CUV[..., 1]) * AH], -1)


def oriented(part):
    """Faces wound so normals point away from the head centre (ears: away from the ear centre)."""
    V, F, CUV = part.V, part.F.copy(), part.CUV.copy()
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    ref = V.mean(0) if part.name.startswith('ear') else geom.C
    c = V[F].mean(1)
    flip = (fn * (c - ref)).sum(1) < 0
    if part.name == 'cards':
        flip[:] = False
    F[flip] = F[flip][:, ::-1]; CUV[flip] = CUV[flip][:, ::-1]
    part.F, part.CUV = F, CUV
    return part


def main(out_dir):
    S = np.load('S.npy')
    parts = [oriented(p) for p in geom.build(S, hairmodel.hair_cfg(S))]
    views = fit.load_views(step=1)
    cams = {os.path.basename(c['name'])[:-4]: c for c in json.load(open('cams.json'))}
    # texel -> 3D position / normal / part id
    POS = np.zeros((AH, AW, 3), np.float32); NRM = np.zeros((AH, AW, 3), np.float32)
    PID = -np.ones((AH, AW), int)
    parts = [p for p in parts if p.tex == 'atlas']
    for p in parts:
        N = geom.normals(p.V, p.F)
        vals = np.concatenate([p.V[p.F], N[p.F], np.repeat(p.reg[:, None, None], 3, 1).astype(float)], 2)
        o, m = raster(atlas_cxy(p), vals, AW, AH)
        POS[m] = o[m, :3]; NRM[m] = o[m, 3:6]; PID[m] = np.round(o[m, 6]).astype(int)
    NRM /= np.maximum(np.linalg.norm(NRM, axis=2, keepdims=True), 1e-9)
    valid = PID >= 0
    hair_id = geom.REGIONS.index('hair')
    Xs, Ns, ids = POS[valid], NRM[valid], PID[valid]
    acc = np.zeros((len(Xs), 3)); wsum = np.zeros(len(Xs))
    # per-view exposure: match each view's median face colour to the frontal reference
    allV = [(p.V, p.F) for p in parts]
    ref_col = None
    vs = sorted(views, key=lambda v: abs(v['yaw']))
    for v in vs:
        P = v['P']
        img = cv2.imread('dense/%s.jpg' % v['name']).astype(np.float32) / 255.0
        img = np.ascontiguousarray(img[..., ::-1])  # RGB
        # depth buffer at half res
        zb = np.full((H // 2, W // 2), np.inf, np.float32)
        for V_, F_ in allV:
            Y = np.c_[V_, np.ones(len(V_))] @ P.T
            uv = Y[:, :2] / Y[:, 2:] / 2
            raster(uv[F_], None, W // 2, H // 2, depth=Y[:, 2][F_], zbuf=zb)
        Y = np.c_[Xs, np.ones(len(Xs))] @ P.T
        z = Y[:, 2]; uv = Y[:, :2] / Y[:, 2:]
        xi = np.clip((uv[:, 0] / 2).astype(int), 0, W // 2 - 1); yi = np.clip((uv[:, 1] / 2).astype(int), 0, H // 2 - 1)
        vis = z <= zb[yi, xi] + 0.006
        inside = (uv[:, 0] > 2) & (uv[:, 0] < W - 3) & (uv[:, 1] > 2) & (uv[:, 1] < H - 3)
        c = np.array(cams[v['name']]['center'])
        vd = c - Xs; vd /= np.linalg.norm(vd, axis=1, keepdims=True)
        facing = np.clip((Ns * vd).sum(1), 0, 1)
        mx, my = uv[:, 0].astype(np.float32), uv[:, 1].astype(np.float32)
        col = rmap(img, mx, my)
        hairp = rmap(v['hair'], mx, my)
        pers = rmap(v['person'], mx, my)
        is_hair = ids == hair_id
        mterm = np.where(is_hair, np.clip((hairp - 0.3) / 0.5, 0, 1), np.clip((pers - 0.3) / 0.5, 0, 1))
        w = (facing ** np.where(ids == 0, 12, 6)) * mterm * vis * inside * (v['sharp'] / 14.0)
        if v['name'] == BEST:  # one sharp frontal frame owns the face (blending frames blurs the eyes: the gaze moves)
            w = w * np.where(ids == 0, 1 + 39 * geom.smooth((facing - 0.65) / 0.3), 1.0)
        w *= np.clip((0.88 - col.max(1)) / 0.25, 0.03, 1.0)  # lamp glare: blown-out samples count for little
        # exposure: match this view to what's been gathered so far, on the skin both have seen well
        ov = (ids != hair_id) & (w > 0.15) & (wsum > 0.5)
        if ov.sum() > 800:
            cur = acc[ov] / wsum[ov, None]
            gain = np.clip(np.median(cur, 0) / np.maximum(np.median(col[ov], 0), 1e-3), 0.6, 1.6)
            col = col * gain
        acc += w[:, None] * col; wsum += w
        print(v['name'], 'yaw %5.1f' % v['yaw'], 'texels %d' % (w > 0.05).sum(), flush=True)
    TEX = np.zeros((AH, AW, 3), np.float32); WT = np.zeros((AH, AW), np.float32)
    TEX[valid] = acc / np.maximum(wsum, 1e-9)[:, None]; WT[valid] = wsum
    np.savez_compressed(os.path.join(out_dir, 'raw.npz'), tex=TEX, wt=WT, pid=PID.astype(np.int8), pos=POS, nrm=NRM)
    print('saved raw')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '.')
