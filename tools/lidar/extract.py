#!/usr/bin/env python3
"""
Builds public/data/lidar.json from the Environment Agency's open LiDAR data (OGL v3):

  - buildings: the real roof height of every OpenStreetMap building in public/data/map.osm.json,
    from the 1 m composite first-return DSM minus the 1 m composite DTM. Keyed by OSM id:
    [ridge, median, flat] in metres above the ground (ridge = 97th percentile of the roof,
    median = 50th, flat = 1 when the roof is level to within about a metre). Houses whose roof
    is clearly gabled get a fourth value, 1 (see roof_is_gable below); the rest stay random.
  - trees: every tree crown in the map area, from the 2022 Vegetation Object Model (vegetation
    heights with buildings already removed): [lat, lon, height, crown radius].

The OSM footprints and the LiDAR grid line up to about half a metre (checked by shifting the
footprints over the height model: overlap peaks at no shift).

Usage (Python 3.10+; needs network for the WCS and for PROJ's OSTN15 grid):
  python3 -m venv /tmp/lidar-venv && /tmp/lidar-venv/bin/pip install numpy scipy pyproj tifffile matplotlib
  PROJ_NETWORK=ON /tmp/lidar-venv/bin/python -I tools/lidar/extract.py [cache-dir]

The downloaded rasters (about 10 MB each) are kept in cache-dir (default: a temp folder), not
in the repo. See docs/lidar.md.
"""
import json
import math
import os
import sys
import tempfile
import urllib.request

import numpy as np
import pyproj
import tifffile
from matplotlib.path import Path
from scipy import ndimage as ndi

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), 'crowwood-lidar')
os.makedirs(CACHE, exist_ok=True)

WCS = 'https://environment.data.gov.uk/spatialdata/{ds}/wcs?service=WCS&version=2.0.1&request=GetCoverage&CoverageId={cov}&format=image/tiff&subset=E({e0},{e1})&subset=N({n0},{n1})'
LAYERS = {
    'dtm': ('lidar-composite-digital-terrain-model-dtm-1m', '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m'),
    'dsm': ('lidar-composite-digital-surface-model-first-return-dsm-1m', 'df4e3ec3-315e-48aa-aaaf-b5ae74d7b2bb__Lidar_Composite_Elevation_FZ_DSM_1m'),
    'vom': ('vegetation-object-model', 'ecae3bef-1e1d-4051-887b-9dc613c928ec__Vegetation_Object_Model_Elevation_2022'),
}

config = json.load(open(os.path.join(ROOT, 'location.config.json')))
osm = json.load(open(os.path.join(ROOT, 'public', 'data', 'map.osm.json')))

# ---- projection: the game's equirectangular frame (src/core/geo.js) and British National Grid ----
R, D = 6378137, math.pi / 180
LAT0, LON0 = config['center']['lat'], config['center']['lon']
M_LAT, M_LON = R * D, R * D * math.cos(LAT0 * D)
TO_BNG = pyproj.Transformer.from_crs(4326, 27700, always_xy=True)
TO_WGS = pyproj.Transformer.from_crs(27700, 4326, always_xy=True)

# the area the game draws (World.mapSize: 1.3 × the play area), plus a margin
half = max(config['halfSizeMeters']['x'], config['halfSizeMeters']['z']) * 1.3 + 40
ce, cn = TO_BNG.transform(LON0, LAT0)
E0, E1 = math.floor(ce - half), math.ceil(ce + half)
N0, N1 = math.floor(cn - half), math.ceil(cn + half)


def layer(name):
    path = os.path.join(CACHE, f'{name}_{E0}_{N0}_{E1}_{N1}.tif')
    if not os.path.exists(path):
        ds, cov = LAYERS[name]
        url = WCS.format(ds=ds, cov=cov, e0=E0, e1=E1, n0=N0, n1=N1)
        print(f'  downloading {name} …', file=sys.stderr)
        with urllib.request.urlopen(url, timeout=300) as r, open(path, 'wb') as f:
            f.write(r.read())
    a = tifffile.imread(path).astype(np.float64)
    assert a.shape == (N1 - N0, E1 - E0), (name, a.shape)
    a[a < -1e30] = np.nan
    return a


def sample(a, e, n):
    """Bilinear sample; cell (j, i) has its centre at (E0 + i + 0.5, N1 - j - 0.5)."""
    fx = np.asarray(e) - E0 - 0.5
    fy = N1 - 0.5 - np.asarray(n)
    i = np.clip(np.floor(fx).astype(int), 0, a.shape[1] - 2)
    j = np.clip(np.floor(fy).astype(int), 0, a.shape[0] - 2)
    tx, ty = fx - i, fy - j
    return a[j, i] * (1 - tx) * (1 - ty) + a[j, i + 1] * tx * (1 - ty) + a[j + 1, i] * (1 - tx) * ty + a[j + 1, i + 1] * tx * ty


dtm, dsm, vom = layer('dtm'), layer('dsm'), layer('vom')

# ---- buildings ----
nodes = {e['id']: (e['lat'], e['lon']) for e in osm['elements'] if e['type'] == 'node' and 'lat' in e}


def ring_of(w):
    pts = [nodes[k] for k in w['nodes'] if k in nodes]
    if len(pts) < 4:
        return None
    e, n = TO_BNG.transform(np.array([p[1] for p in pts]), np.array([p[0] for p in pts]))
    return np.c_[e, n]


# every closed building outline, to tell a semi's or terrace's party wall from a free end wall
rings = {w['id']: r for w in osm['elements']
         if w['type'] == 'way' and w.get('tags', {}).get('building') and w['nodes'][0] == w['nodes'][-1]
         for r in [ring_of(w)] if r is not None}
ring_grid = {}
for wid, r in rings.items():
    for p in r:
        ring_grid.setdefault((int(p[0] // 5), int(p[1] // 5)), set()).add(wid)


def seg_dist(p, a, b):
    ab = b - a
    t = np.clip(np.dot(p - a, ab) / max(1e-9, np.dot(ab, ab)), 0, 1)
    return np.linalg.norm(p - (a + t * ab))


def wall_shared(wid, pa, pb):
    """Do both points (just inside the ends of an end wall) lie on another outline's edge?"""
    near = set()
    for p in (pa, pb):
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                near |= ring_grid.get((int(p[0] // 5) + dx, int(p[1] // 5) + dy), set())
    near.discard(wid)
    for nb in near:
        rr = rings[nb]
        if all(min(seg_dist(p, rr[k], rr[k + 1]) for k in range(len(rr) - 1)) < 0.8 for p in (pa, pb)):
            return True
    return False


def min_rect(r):
    """Smallest rectangle around the outline: u = long axis, v = across, centre, length, width, area."""
    best = None
    for k in range(len(r) - 1):
        d = r[k + 1] - r[k]
        L = np.hypot(*d)
        if L < 0.5:
            continue
        u = d / L
        v = np.array([-u[1], u[0]])
        pu, pv = r @ u, r @ v
        A = (pu.max() - pu.min()) * (pv.max() - pv.min())
        if best is None or A < best[0]:
            best = (A, u, v, pu.min(), pu.max(), pv.min(), pv.max())
    A, u, v, u0, u1, v0, v1 = best
    if u1 - u0 < v1 - v0:
        u, v, u0, u1, v0, v1 = v, -u, -v1, -v0, u0, u1
    return u, v, (u0 + u1) / 2, (v0 + v1) / 2, u1 - u0, v1 - v0, A


def roof_is_gable(wid, r, path):
    """
    True when a house-sized pitched roof is clearly gabled at every free end. The DSM cells over
    the roof are fitted, in the house's own frame (u along the ridge, v across), with
      h = top - drop * max(|v| / (W/2), t1 / e1, t2 / e2)
    where t is how far in from where each end's slope starts: e = 0 is a gable end (a vertical
    wall) and e = W/2 a hipped end. e1 and e2 are grid-searched, top and drop by least squares;
    a party wall counts as a gable. Hipped and mixed calls aren't trusted (checked by eye against
    hillshades, they were right only about two times in three), so only gables are kept.
    """
    e0, n0 = r.min(0)
    e1, n1 = r.max(0)
    u, v, cu, cv, L, W, A = min_rect(r)
    area = abs(np.sum(r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1])) / 2
    if not (5.5 <= W <= 11 and L >= 5.5 and L * W <= 420 and area / A > 0.8):
        return False
    ii, jj = np.meshgrid(np.arange(int(e0 - E0), int(e1 - E0) + 1), np.arange(int(N1 - n1), int(N1 - n0) + 1))
    ii, jj = ii.ravel(), jj.ravel()
    ce, cn = E0 + ii + 0.5, N1 - jj - 0.5
    pu, pv = np.c_[ce, cn] @ u - cu, np.c_[ce, cn] @ v - cv
    m = path.contains_points(np.c_[ce, cn]) & (np.abs(pu) < L / 2 - 0.6) & (np.abs(pv) < W / 2 - 0.6)
    m &= (ii < dsm.shape[1]) & (jj < dsm.shape[0])
    if m.sum() < 25:
        return False
    jj, ii, pu, pv = jj[m], ii[m], pu[m], pv[m]
    h = dsm[jj, ii] - float(np.nanmedian(dtm[jj, ii]))
    ok = np.isfinite(h) & ~(np.nan_to_num(vom[jj, ii]) >= 1.0)
    h, pu, pv = h[ok], pu[ok], pv[ok]
    if h.size < 25 or not (3.5 < np.percentile(h, 95) < 11) or np.percentile(h, 95) - np.percentile(h, 10) < 0.8:
        return False
    hw = W / 2

    def fit(ea, eb):
        mm = np.abs(pv) / hw
        if ea > 0.05:
            mm = np.maximum(mm, (-pu - (L / 2 - ea)) / ea)
        if eb > 0.05:
            mm = np.maximum(mm, (pu - (L / 2 - eb)) / eb)
        X = np.c_[np.ones_like(mm), -mm]
        coef, *_ = np.linalg.lstsq(X, h, rcond=None)
        return float(np.sqrt(np.mean((X @ coef - h) ** 2))), coef

    shared = [wall_shared(wid, u * (cu + s * L / 2) + v * (cv - W / 2 + 1), u * (cu + s * L / 2) + v * (cv + W / 2 - 1)) for s in (-1, 1)]
    es = np.arange(0, hw + 0.51, 0.5)
    best = None
    for ea in ([0] if shared[0] else es):
        for eb in ([0] if shared[1] else es):
            rms, coef = fit(ea, eb)
            if best is None or rms < best[0]:
                best = (rms, ea, eb, coef)
    _, ea, eb, (_, drop) = best
    free = [e / hw for e, sh in ((ea, shared[0]), (eb, shared[1])) if not sh]
    return drop >= 0.8 and bool(free) and all(f < 0.2 for f in free)


buildings = {}
for w in osm['elements']:
    if w['type'] != 'way':
        continue
    t = w.get('tags', {})
    if not (t.get('building') or t.get('building:part')) or t.get('building') == 'no':
        continue
    if w['nodes'][0] != w['nodes'][-1]:
        continue
    pts = [nodes[k] for k in w['nodes'] if k in nodes]
    if len(pts) < 4:
        continue
    e, n = TO_BNG.transform(np.array([p[1] for p in pts]), np.array([p[0] for p in pts]))
    ring = np.c_[e, n]
    (e0, n0), (e1, n1) = ring.min(0), ring.max(0)
    if e0 < E0 + 2 or e1 > E1 - 2 or n0 < N0 + 2 or n1 > N1 - 2:
        continue
    step = 0.5
    ee, nn = np.meshgrid(np.arange(e0, e1, step) + step / 2, np.arange(n0, n1, step) + step / 2)
    q = np.c_[ee.ravel(), nn.ravel()]
    path = Path(ring)
    full = path.contains_points(q)
    if full.sum() < 3:
        continue
    # keep away from the walls, where the 1 m cells mix roof and ground (the radius sign that
    # shrinks the outline depends on its winding, so take whichever set is smaller)
    a, b = path.contains_points(q, radius=-1.2), path.contains_points(q, radius=1.2)
    inner = a if a.sum() <= b.sum() else b
    if inner.sum() < 6:
        inner = full
    ground = float(np.nanmedian(sample(dtm, q[full, 0], q[full, 1])))
    h = sample(dsm, q[inner, 0], q[inner, 1]) - ground
    # leave out branches hanging over the roof (cells the vegetation model calls trees)
    h = h[np.isfinite(h) & ~(sample(np.nan_to_num(vom), q[inner, 0], q[inner, 1]) > 1.0)]
    if h.size < 3:
        continue
    p15, p50, p97 = np.percentile(h, [15, 50, 97])
    flat = 1 if (p97 - p15 < 1.0 and p97 - p50 < 0.6) else 0
    row = [round(float(p97), 1), round(float(p50), 1), flat]
    if not flat and w['id'] in rings and roof_is_gable(w['id'], rings[w['id']], Path(rings[w['id']])):
        row.append(1)
    buildings[f"w{w['id']}"] = row

# ---- trees: local maxima of the smoothed vegetation model ----
H, W = vom.shape
v = np.nan_to_num(vom)
c = ndi.gaussian_filter(v, 1.0)
canopy = c > 2.5
peaks = canopy & (c >= ndi.maximum_filter(c, size=5)) & ((c < 9) | (c >= ndi.maximum_filter(c, size=9)))
lab, nl = ndi.label(v > 2.0)
areas = ndi.sum(np.ones_like(c), lab, index=np.arange(1, nl + 1))
trees = []
for j, i in zip(*np.nonzero(peaks)):
    if lab[j, i] == 0 or areas[lab[j, i] - 1] < 6:  # posts, vans, specks
        continue
    h = float(v[max(0, j - 1):j + 2, max(0, i - 1):i + 2].max())
    if h < 3.0:
        continue
    rs = []  # crown radius: median reach along 8 rays to where the canopy drops below ~half height
    for dj, di in ((0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
        s, r = (1.414 if dj and di else 1.0), 0
        while r < 12:
            y, x = j + dj * (r + 1), i + di * (r + 1)
            if not (0 <= y < H and 0 <= x < W) or c[y, x] < max(1.5, 0.45 * c[j, i]):
                break
            r += 1
        rs.append((r + 0.5) * s)
    trees.append((E0 + i + 0.5, N1 - j - 0.5, h, float(np.median(rs))))

# one crown often has two or three peaks: keep the tallest, drop peaks well inside its crown
trees.sort(key=lambda t: -t[2])
kept, cell = [], {}
for e, n, h, r in trees:
    k = (int(e // 10), int(n // 10))
    near = [t for a in (-1, 0, 1) for b in (-1, 0, 1) for t in cell.get((k[0] + a, k[1] + b), ())]
    if any(math.hypot(t[0] - e, t[1] - n) < max(2.5, 0.7 * t[3]) for t in near):
        continue
    kept.append((e, n, h, r))
    cell.setdefault(k, []).append((e, n, h, r))
trees = []
for e, n, h, r in kept:
    lon, lat = TO_WGS.transform(e, n)
    trees.append([round(lat, 6), round(lon, 6), round(h, 1), round(r, 1)])

out = {
    '_note': 'Generated by tools/lidar/extract.py from Environment Agency LiDAR (Open Government Licence v3; see docs/lidar.md). buildings: OSM id → [ridge, median roof, flat(, 1 = clearly gabled)] metres above ground. trees: [lat, lon, height, crown radius].',
    'buildings': buildings,
    'trees': trees,
}
dest = os.path.join(ROOT, 'public', 'data', 'lidar.json')
with open(dest, 'w') as f:
    json.dump(out, f, separators=(',', ':'))
print(f'{len(buildings)} buildings, {len(trees)} trees → {dest} ({os.path.getsize(dest) // 1024} kB)', file=sys.stderr)
