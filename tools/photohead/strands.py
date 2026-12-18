"""Strand texture for the hair cards: 4 variants side by side (128 x 256 each), roots at the top, RGBA."""
import numpy as np, cv2, sys, json
args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
base = np.array(args.get('hair', [0.30, 0.215, 0.15]))  # sRGB, the hair texture's median
rng = np.random.default_rng(5)
TW, TH, S = 64, 128, 6  # supersample
img = np.zeros((TH * S, TW * 4 * S, 3), np.float32); alpha = np.zeros((TH * S, TW * 4 * S), np.float32)
tone = {0: (0.7, 1.0), 1: (0.85, 1.12), 2: (0.95, 1.28), 3: (0.6, 1.2)}
for v in range(4):
    lo, hi = tone[v]
    for _ in range(60):
        x0 = rng.uniform(0.08, 0.92) * TW
        L = rng.uniform(0.55, 1.0) * TH
        wob = rng.uniform(2, 7); ph = rng.uniform(0, 6.28); dx = rng.normal(0, 6)
        ys = np.linspace(0, L, 24)
        xs = x0 + dx * (ys / TH) + wob * np.sin(ys / TH * rng.uniform(2, 5) + ph)
        col = np.clip(base * rng.uniform(lo, hi), 0, 1)
        th = rng.choice([1, 1, 2])
        for k in range(len(ys) - 1):
            a = 1.0 - smooth_k if (smooth_k := (k / (len(ys) - 1)) ** 2.2) else 1.0
            p0 = (int((xs[k] + v * TW) * S), int(ys[k] * S)); p1 = (int((xs[k + 1] + v * TW) * S), int(ys[k + 1] * S))
            cv2.line(img, p0, p1, tuple(float(c) for c in col[::-1]), th * S, cv2.LINE_AA)
            cv2.line(alpha, p0, p1, float(a), th * S, cv2.LINE_AA)
# root band fully opaque (it's buried in the shell anyway) so cards never show see-through roots
img_ds = cv2.resize(img, (TW * 4, TH), interpolation=cv2.INTER_AREA)
a_ds = cv2.resize(alpha, (TW * 4, TH), interpolation=cv2.INTER_AREA)
cov = cv2.resize((alpha > 0).astype(np.float32), (TW * 4, TH), interpolation=cv2.INTER_AREA)
img_ds = img_ds / np.maximum(cov, 1e-3)[..., None]
# fill transparent texels with the base colour (no dark fringes when filtered)
empty = cov < 0.01
img_ds[empty] = base[::-1]
out = np.dstack([np.clip(img_ds, 0, 1), np.clip(a_ds, 0, 1)[..., None]])
cv2.imwrite(args.get('out', 'strands.png'), (out * 255 + 0.5).astype(np.uint8))
print('strands', out.shape, 'coverage', (a_ds > 0.5).mean().round(3))
