"""Raw projected atlas -> final texture: fill unseen texels per part, white balance, soften the baked lamp light."""
import numpy as np, cv2, sys, json

z = np.load('raw.npz')
TEX, WT, PID = z['tex'].astype(np.float32), z['wt'].astype(np.float32), z['pid'].astype(int)
AH, AW = WT.shape
NAMES = ['face', 'skull', 'earR', 'earL', 'hair']
FACE, SKULL, EARR, EARL, HAIR = range(5)
args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}


def srgb2lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin2srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def push_pull(img, w):
    """Fill texels with w == 0 from their weighted neighbourhood (pyramid)."""
    levels = [(img * w[..., None], w.copy())]
    while min(levels[-1][1].shape) > 1:
        c, ww = levels[-1]
        h, wd = ww.shape
        h2, w2 = (h + 1) // 2, (wd + 1) // 2
        c = cv2.resize(c, (w2, h2), interpolation=cv2.INTER_AREA)
        ww = cv2.resize(ww, (w2, h2), interpolation=cv2.INTER_AREA)
        levels.append((c, ww))
    c, ww = levels[-1]
    cur = c / np.maximum(ww, 1e-9)[..., None]
    for c, ww in reversed(levels[:-1]):
        h, wd = ww.shape
        up = cv2.resize(cur, (wd, h), interpolation=cv2.INTER_LINEAR)
        a = np.clip(ww, 0, 1)[..., None]
        cur = (c / np.maximum(ww, 1e-9)[..., None]) * a + up * (1 - a)
    return cur


def conf(wt, lo, hi):
    return np.clip((wt - lo) / (hi - lo), 0, 1)


out = np.zeros_like(TEX)
lin = srgb2lin(TEX)

# ---- white balance + exposure: the frontal cheek colour -> a natural fair skin tone
fm = (PID == FACE) & (WT > np.percentile(WT[PID == FACE], 60))
cheek = np.median(lin[fm], 0)
target = srgb2lin(np.array(args.get('skin', [0.87, 0.68, 0.60])))
lum = lambda c: c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722
wb = (target / lum(target)) / (cheek / lum(cheek))
wb = wb ** args.get('wb', 0.5)
gain = lum(target) / lum(cheek * wb) * wb
target = cheek * gain
print('cheek lin', cheek.round(3), 'gain', gain.round(2))
lin = lin * gain

# ---- per-part fill
for pid in range(5):
    m = PID == pid
    if not m.any():
        continue
    ys, xs = np.nonzero(m)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    sub = lin[y0:y1, x0:x1]; w = WT[y0:y1, x0:x1] * m[y0:y1, x0:x1]
    lo, hi = {FACE: (0.0, 0.05), HAIR: (0.002, 0.05)}.get(pid, (0.002, 0.04))
    c = conf(w, lo, hi)
    filled = push_pull(sub, c) if c.max() > 0 else np.zeros_like(sub)
    if pid in (SKULL, EARR, EARL):
        skin = target * np.array(args.get('skull_shade', [0.9, 0.88, 0.88]))
        if pid != SKULL:  # ears: plain skin, a darker bowl in the middle and a lit rim
            yy, xx = np.mgrid[y0:y1, x0:x1]
            cxy = np.array([(x0 + x1) / 2, (y0 + y1) / 2]); r = np.hypot((xx - cxy[0]) / ((x1 - x0) / 2), (yy - cxy[1]) / ((y1 - y0) / 2))
            shade_ = (0.8 + 0.2 * np.clip((r - 0.3) / 0.5, 0, 1))[..., None]
            out[y0:y1, x0:x1][m[y0:y1, x0:x1]] = (target * 0.93 * shade_)[m[y0:y1, x0:x1]]
            continue
        cc = c[..., None]
        filled = filled * np.clip(cc * 1.5, 0, 1) + skin * (1 - np.clip(cc * 1.5, 0, 1)) if c.max() > 0 else np.broadcast_to(skin, sub.shape).copy()
    out[y0:y1, x0:x1][m[y0:y1, x0:x1]] = filled[m[y0:y1, x0:x1]]

# ---- soften the baked-in lamp light on the face: per channel, so the lamp's colour cast goes too
m = (PID == FACE).astype(np.float32)
sig = args.get('sigma', 40)
k = args.get('delight', 0.8)
den = np.maximum(cv2.GaussianBlur(m, (0, 0), sig), 1e-6)
fm2 = PID == FACE
for ch in range(3):
    Lc = out[..., ch]
    Lb = cv2.GaussianBlur(Lc * m, (0, 0), sig) / den
    fac = np.clip((np.median(Lc[fm2]) / np.maximum(Lb, 1e-4)) ** k, args.get('dl_lo', 0.75), args.get('dl_hi', 1.35))
    out[..., ch] = np.where(fm2, Lc * fac, Lc)
# blown highlights (the lamp) pulled back to skin
skin0 = np.median(out[fm2], 0)
Lr = (out[..., 0] * 0.2126 + out[..., 1] * 0.7152 + out[..., 2] * 0.0722) / (skin0 @ np.array([0.2126, 0.7152, 0.0722]))
hb = np.clip((Lr - 1.2) / 0.4, 0, 1)[..., None] * fm2[..., None]
hb = cv2.GaussianBlur(hb.squeeze().astype(np.float32), (0, 0), 14)[..., None]
out = out * (1 - hb) + skin0 * 1.08 * hb
# a little local contrast back (the frames were dim and soft)
for ch in range(3):
    Lc = out[..., ch]
    bl = cv2.GaussianBlur(Lc, (0, 0), 3)
    out[..., ch] = np.where(fm2, np.maximum(Lc + args.get('sharp', 0.35) * (Lc - bl), 0), Lc)
# eyes: the lamp and the soft frames left the irises pale; deepen what's darker than the whites
import geom as _g
EYES = [[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
        [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]]
for ring in EYES:
    pts = np.array([[_g.FACE_UV[i][0] * 0.5 * AW, (1 - _g.FACE_UV[i][1]) * AH] for i in ring], np.int32)
    em = np.zeros((AH, AW), np.uint8); cv2.fillPoly(em, [pts], 1)
    em = cv2.GaussianBlur(em.astype(np.float32), (0, 0), 2) > 0.5
    Le = out[..., 0] * 0.2126 + out[..., 1] * 0.7152 + out[..., 2] * 0.0722
    ref = np.percentile(Le[em], 80)
    dark = np.clip((ref - Le) / (ref * 0.6), 0, 1) * em
    k_ = (1 - args.get('iris', 0.55) * dark)[..., None]
    # and warm them towards brown (his eyes are dark brown; the lamp greyed them)
    Lk = (Le[..., None] * k_)
    brown = np.array([1.5, 0.95, 0.6])
    tint = Lk * brown
    out = np.where(em[..., None], out * k_ * (1 - 0.5 * dark[..., None]) + tint * 0.5 * dark[..., None], out)
# the skull and ears take the face's average skin so the seams don't show
skin_face = np.median(out[fm2 & (WT > np.percentile(WT[fm2], 30))], 0)
# the skin round the edge of the face is what the skull/ears/neck must match
_fm = (PID == FACE).astype(np.uint8)
_d = cv2.distanceTransform(_fm, cv2.DIST_L2, 5)
band = (_d > 25) & (_d < 70)
skin_face = np.median(out[band], 0) / args.get('side_skin', 0.9)
for pid in (SKULL, EARR, EARL):
    pm = PID == pid
    if pm.any():
        cur = np.median(out[pm], 0)
        out[pm] = out[pm] * (skin_face * args.get('side_skin', 0.9) / np.maximum(cur, 1e-4))
        if pid == SKULL:  # no photo on the skull: plain skin (the projections there were mostly lamp glare)
            out[pm] = skin_face * args.get('side_skin', 0.9)
# feather the face's outer edge into that skin so the seam disappears
fmask = (PID == FACE).astype(np.uint8)
dist = cv2.distanceTransform(fmask, cv2.DIST_L2, 5)
fe = (1 - np.clip(dist / args.get('feather', 45), 0, 1))[..., None] * fmask[..., None] * 0.9
out = out * (1 - fe) + skin_face * args.get('side_skin', 0.9) * fe
side = skin_face * args.get('side_skin', 0.9)
print('side skin (body) srgb #%02x%02x%02x' % tuple((lin2srgb(side) * 255 + 0.5).astype(int)))

# ---- hair: strand detail where the photos didn't reach, and a little everywhere
hm = PID == HAIR
rng = np.random.default_rng(7)
n = rng.standard_normal((AH, AW)).astype(np.float32)
n = cv2.GaussianBlur(n, (0, 0), sigmaX=0.8, sigmaY=9)
n /= n[hm].std() + 1e-9
n2 = cv2.GaussianBlur(rng.standard_normal((AH, AW)).astype(np.float32), (0, 0), sigmaX=6, sigmaY=30)
n2 /= n2[hm].std() + 1e-9
hc = conf(WT, 0.002, 0.05)
amp = 0.07 + 0.13 * (1 - hc)
mod = np.exp(amp * n + 0.08 * n2)
out = np.where(hm[..., None], out * mod[..., None], out)
# unseen hair: pull towards the seen hair's median colour (no blotches from the push-pull)
hair_med = np.median(out[hm & (hc > 0.8)], 0)
hair_target = srgb2lin(np.array(args.get('hair', [0.30, 0.215, 0.15])))
out = np.where(hm[..., None], out * (hair_target / hair_med), out)
# the lamp made it warmer than it is: take some saturation out, and darken the shell under the strand cards
hl = (out[..., 0] * 0.2126 + out[..., 1] * 0.7152 + out[..., 2] * 0.0722)[..., None]
out = np.where(hm[..., None], (hl + (out - hl) * args.get('hair_sat', 0.75)) * args.get('shell', 0.8), out)
hair_med = hair_target
print('hair median lin', hair_med.round(3))
blend = np.clip(1 - hc * 1.3, 0, 1)[..., None]
out = np.where(hm[..., None], out * (1 - blend) + hair_med * mod[..., None] * blend, out)
# even out blotches (lamp shadows, glare) at a large scale, keeping the strand-level detail
hl = out[..., 0] * 0.2126 + out[..., 1] * 0.7152 + out[..., 2] * 0.0722
hmf = hm.astype(np.float32)
lb = cv2.GaussianBlur(hl * hmf, (0, 0), 18) / (cv2.GaussianBlur(hmf, (0, 0), 18) + 1e-6)
lm = float(np.median(hl[hm]))
out = np.where(hm[..., None], out * (np.clip(lm / (lb + 1e-6), 0.4, 2.5) ** args.get('hair_even', 0.75))[..., None], out)
# skin seen through thin hair (the nape, behind the ears) and lamp glare: anything much brighter than hair is replaced by hair
hl = out[..., 0] * 0.2126 + out[..., 1] * 0.7152 + out[..., 2] * 0.0722
tl = float((hair_med * args.get('shell', 0.8)) @ np.array([0.2126, 0.7152, 0.0722]))
ex = cv2.GaussianBlur(np.clip((hl / tl - 1.35) / 0.6, 0, 1).astype(np.float32), (0, 0), 3)[..., None]
out = np.where(hm[..., None], out * (1 - ex) + hair_med * args.get('shell', 0.8) * mod[..., None] * ex, out)

# the made-up hair (crown, back) takes the photographed hair's exact tone, so the strand cards don't show as dark patches on it
seen = hm & (hc > 0.8); unseen = hm & (hc < 0.2)
if seen.sum() > 100 and unseen.sum() > 100:
    ms, mu = np.median(out[seen], 0), np.median(out[unseen], 0)
    g = (1 - hc)[..., None]
    out = np.where(hm[..., None], out * ((ms / mu) ** g), out)
    print('hair fill matched', (ms / mu).round(3))
# ---- bleed everything outward for mipmaps
valid = (PID >= 0).astype(np.float32)
full = push_pull(out, valid)
full = np.where((PID >= 0)[..., None], out, full)
srgb = lin2srgb(full)
cv2.imwrite(args.get('out', 'head.jpg'), (srgb[..., ::-1] * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 90])
print('skin srgb', lin2srgb(target).round(3), 'wrote', args.get('out', 'head.jpg'))
