#!/usr/bin/env python3
"""
Builds public/data/lidar.json from the Environment Agency's open LiDAR data (OGL v3):

  - buildings: the real roof height of every OpenStreetMap building in public/data/map.osm.json,
    from the 1 m composite first-return DSM minus the 1 m composite DTM. Keyed by OSM id:
    [ridge, median, flat] in metres above the ground (ridge = 97th percentile of the roof,
    median = 50th, flat = 1 when the roof is level to within about a metre).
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
    buildings[f"w{w['id']}"] = [round(float(p97), 1), round(float(p50), 1), flat]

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
    '_note': 'Generated by tools/lidar/extract.py from Environment Agency LiDAR (Open Government Licence v3; see docs/lidar.md). buildings: OSM id → [ridge, median roof, flat] metres above ground. trees: [lat, lon, height, crown radius].',
    'buildings': buildings,
    'trees': trees,
}
dest = os.path.join(ROOT, 'public', 'data', 'lidar.json')
with open(dest, 'w') as f:
    json.dump(out, f, separators=(',', ':'))
print(f'{len(buildings)} buildings, {len(trees)} trees → {dest} ({os.path.getsize(dest) // 1024} kB)', file=sys.stderr)
