#!/usr/bin/env python3
"""
Builds public/data/terrain.bin: the real shape of the ground under the whole map, from the
Environment Agency's open LiDAR Composite DTM 2022 at 1 m (Open Government Licence v3).

The DTM is lightly smoothed (Gaussian, sigma 1 m: kerbs and garden edges go, banks and mounds
stay), then sampled on a regular grid in the game's frame (src/core/geo.js): x east, z south,
STEP metres apart, covering World.mapSize (1.3 x the play area) and centred on the map centre.
Heights are stored relative to the ground at the spawn point, so the park's plateau by the
pavilion stays at y = 0.

File layout (little-endian), gzip-compressed as a whole:
  'CWT1' | int32 n (samples per side) | float32 step | float32 min x | float32 min z
  | float32 datum (metres above Ordnance Datum at y = 0)
  | n * n int16: height in centimetres above the datum, row by row (z), each row delta-coded
    along x (first value absolute, then differences), which gzip packs far smaller.

Usage (Python 3.10+; needs network for the WCS and PROJ's OSTN15 grid):
  python3 -m venv /tmp/lidar-venv && /tmp/lidar-venv/bin/pip install numpy scipy pyproj tifffile
  PROJ_NETWORK=ON /tmp/lidar-venv/bin/python -I tools/lidar/terrain.py [cache-dir]
See docs/lidar.md.
"""
import gzip
import json
import math
import os
import struct
import sys
import tempfile
import urllib.request

import numpy as np
import pyproj
import tifffile
from scipy import ndimage as ndi

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), 'crowwood-lidar')
os.makedirs(CACHE, exist_ok=True)
STEP = 2.0

config = json.load(open(os.path.join(ROOT, 'location.config.json')))
R, D = 6378137, math.pi / 180
LAT0, LON0 = config['center']['lat'], config['center']['lon']
M_LAT, M_LON = R * D, R * D * math.cos(LAT0 * D)
TO_BNG = pyproj.Transformer.from_crs(4326, 27700, always_xy=True)

# World.mapSize: the ground plane, minimap and texture cover 1.3 x the play area
map_size = max(config['halfSizeMeters']['x'], config['halfSizeMeters']['z']) * 2 * 1.3
map_min = -map_size / 2
n = int(round(map_size / STEP)) + 1

# raster bounds: every grid point plus a margin, in British National Grid
corners = [TO_BNG.transform(LON0 + x / M_LON, LAT0 - z / M_LAT) for x in (map_min, -map_min) for z in (map_min, -map_min)]
E0 = math.floor(min(c[0] for c in corners)) - 20
E1 = math.ceil(max(c[0] for c in corners)) + 20
N0 = math.floor(min(c[1] for c in corners)) - 20
N1 = math.ceil(max(c[1] for c in corners)) + 20

path = os.path.join(CACHE, f'dtm_{E0}_{N0}_{E1}_{N1}.tif')
if not os.path.exists(path):
    url = ('https://environment.data.gov.uk/spatialdata/lidar-composite-digital-terrain-model-dtm-1m/wcs'
           '?service=WCS&version=2.0.1&request=GetCoverage'
           '&CoverageId=13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m'
           f'&format=image/tiff&subset=E({E0},{E1})&subset=N({N0},{N1})')
    print('  downloading the DTM …', file=sys.stderr)
    with urllib.request.urlopen(url, timeout=600) as r, open(path, 'wb') as f:
        f.write(r.read())
a = tifffile.imread(path).astype(np.float64)
assert a.shape == (N1 - N0, E1 - E0), a.shape
a[(a < -100) | (a > 1000)] = np.nan
missing = np.isnan(a)
if missing.any():
    # fill gaps (water, survey holes) from the nearest measured cell
    idx = ndi.distance_transform_edt(missing, return_distances=False, return_indices=True)
    a = a[tuple(idx)]
    print(f'  filled {missing.sum()} missing cells', file=sys.stderr)
a = ndi.gaussian_filter(a, 1.0)

coords = np.arange(n) * STEP + map_min
X, Z = np.meshgrid(coords, coords)
e, nn = TO_BNG.transform(LON0 + X / M_LON, LAT0 - Z / M_LAT)
fx = np.asarray(e) - E0 - 0.5
fy = N1 - 0.5 - np.asarray(nn)
i = np.clip(np.floor(fx).astype(int), 0, a.shape[1] - 2)
j = np.clip(np.floor(fy).astype(int), 0, a.shape[0] - 2)
tx, ty = fx - i, fy - j
H = a[j, i] * (1 - tx) * (1 - ty) + a[j, i + 1] * tx * (1 - ty) + a[j + 1, i] * (1 - tx) * ty + a[j + 1, i + 1] * tx * ty

sp = TO_BNG.transform(config['spawn']['lon'], config['spawn']['lat'])
datum = float(np.round(a[int(N1 - 0.5 - sp[1]), int(sp[0] - E0 - 0.5)], 2))
cm = np.round((H - datum) * 100).astype(np.int32)
assert np.abs(cm).max() < 32000
rows = cm.copy()
rows[:, 1:] = cm[:, 1:] - cm[:, :-1]
body = rows.astype('<i2').tobytes()
head = b'CWT1' + struct.pack('<iffff', n, STEP, map_min, map_min, datum)
out = os.path.join(ROOT, 'public', 'data', 'terrain.bin')
with open(out, 'wb') as f:
    f.write(gzip.compress(head + body, 9, mtime=0))
print(f'{out}: {n}x{n} at {STEP} m, datum {datum} m AOD, heights {cm.min() / 100:+.2f} … {cm.max() / 100:+.2f} m, '
      f'{os.path.getsize(out) / 1024:.0f} KB', file=sys.stderr)
