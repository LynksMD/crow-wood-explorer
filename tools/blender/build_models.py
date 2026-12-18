"""
Crow Wood Explorer: builds the park's landmark props in Blender, bakes realistic materials onto
them and exports them as GLB.

    /Applications/Blender.app/Contents/MacOS/Blender -b --python tools/blender/build_models.py
    (or: npm run models; needs the source textures: npm run fetch:bake-textures)

    CROW_QUICK=1   quarter-size atlases and fewer samples (for iterating; don't ship these)
    CROW_ONLY=a,b  build only these models (the others' GLBs are left alone)

Writes public/models/<name>.glb (what the game loads), the baked maps to assets/blender/bake/
and assets/blender/crow_wood_props.blend (the models with their source materials, one
collection each, for hand-editing).

Pipeline, per model:
  1. Geometry from the numbers below (game coordinates, metres), with real bevels on the edges of
     boxes and bars (bevel weights + a Bevel modifier with hardened normals), so edges catch the
     light the way rolled steel, brick and timber do.
  2. A UV atlas (smart project + pack).
  3. Cycles bakes the source materials into the atlas: base colour, ORM (R ambient occlusion,
     G roughness, B metalness) and a tangent-space normal map. The source materials are
     procedural layers over CC0 photo textures from Poly Haven (assets/textures-src): paint
     with chipped edges showing galvanised steel or rust, dirt where surfaces are sheltered
     (ambient occlusion) and splashed near the ground, galvanised spangle and patina, sheet
     seams and bolt heads on the skate ramps, wheel marks where they're ridden, and so on.
  4. One glTF material per model using the baked maps (WebP, embedded in the GLB).

Conventions (shared with src/world/models.js):
  - Coordinates in this file are GAME coordinates: x right, y up, z towards the model's front.
    They're converted to Blender's Z-up on the way in (G()), and the glTF exporter converts back
    to Y-up, so the game sees exactly these numbers.
  - One empty per model, named after the model, carries its metadata as custom properties
    (exported as glTF extras): native size, so the game can fit it to the configured size.
  - Collision: unit cubes / cylinders named COL_box_* / COL_cyl_*, scaled and placed in the
    model. The game turns boxes into wall segments (thin boxes into one centre line) and
    cylinders into circles, up to the shape's top; they aren't drawn. A custom property
    "climb" = 1 lets the player vault it.
"""
import bpy, bmesh, json, math, os, time
import numpy as np
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_GLB = os.path.join(ROOT, 'public', 'models')
OUT_BLEND = os.path.join(ROOT, 'assets', 'blender', 'crow_wood_props.blend')
BAKE_DIR = os.path.join(ROOT, 'assets', 'blender', 'bake')
SRC = os.path.join(ROOT, 'assets', 'textures-src')
QUICK = os.environ.get('CROW_QUICK') == '1'
ONLY = [s for s in os.environ.get('CROW_ONLY', '').split(',') if s]

# Atlas size per model: about 200-400 texels per metre on the surfaces you walk up to.
ATLAS = {'youth_shelter': 2048, 'skate_quarter': 2048, 'skate_kicker': 1024, 'cage_goal': 1024,
         'gate_pier': 1024, 'park_bench': 1024, 'swing_gate_leaf': 512,
         'cage_rail': 512, 'cage_post': 512, 'cage_post_tall': 512, 'litter_bin': 512, 'court_sign': 512}
SAMPLES = 4 if QUICK else 24     # per pixel; the AO and bevel nodes take 8 rays each on top
BEVEL_W = 0.015                  # widest bevel (m); boxes and bars get a share of it by size

# ---------------------------------------------------------------- source materials
# Colours are sRGB hex, matched to the references (see docs/visual-reference.md).
MATS = {
    'navy_steel':    ('paint', dict(col='#1c2a42', rough=0.46, wear=0.30, dirt=0.75)),  # hut frame + panels (2015 Street View: dark blue)
    'shelter_blue':  ('paint', dict(col='#2f5aa8', rough=0.38, wear=0.12, dirt=0.45)),  # hut roof
    'shelter_under': ('paint', dict(col='#24467f', rough=0.6, wear=0.04, dirt=0.9)),
    'bench_dark':    ('paint', dict(col='#3a4a3f', rough=0.55, wear=0.55, dirt=0.6)),
    'galv':          ('galv', dict(col='#b2b7b9', dirt=0.5)),
    'galv_ride':     ('galv', dict(col='#bcc0c2', dirt=0.3, ride=True, seams=True)),
    'galv_dark':     ('galv', dict(col='#9ca1a3', dirt=0.7, seams=True)),
    'deck_plate':    ('plate', dict(col='#b4b8ba')),
    'coping':        ('steel', dict(col='#d0d4d6')),
    'yellow_paint':  ('paint', dict(col='#e2b21f', rough=0.42, wear=0.42, dirt=0.55)),  # cage goals, playground gate
    'board_white':   ('paint', dict(col='#e9ece9', rough=0.55, wear=0.10, dirt=0.65)),
    'target_red':    ('paint', dict(col='#c42a26', rough=0.5, wear=0.08, dirt=0.4, under='#e9ece9')),
    'hoop_orange':   ('paint', dict(col='#d2481e', rough=0.4, wear=0.6, dirt=0.3)),
    'net_white':     ('paint', dict(col='#dcdcd6', rough=0.7, wear=0.0, dirt=0.9)),
    'brick':         ('brick', dict(tint=1.0)),
    'brick_dark':    ('brick', dict(tint=0.6)),
    'stone':         ('stone', dict(col='#cfc8b6')),
    'black_iron':    ('paint', dict(col='#1d1f21', rough=0.42, wear=0.22, dirt=0.4, under='#5a3424')),
    'timber':        ('wood', dict(col='#8a6b4c')),
    'timber_light':  ('wood', dict(col='#94744f')),
    # park detail pass (cage railing and posts, goal, bin, court sign, ramp graffiti)
    'paint_blue':    ('paint', dict(col='#2f5fae', rough=0.42, wear=0.38, dirt=0.6)),   # goal back mesh
    'cage_navy':     ('paint', dict(col='#26457a', rough=0.42, wear=0.38, dirt=0.6)),   # cage railing frame (Dec 2026 player photo: dark navy)
    'cap_black':     ('paint', dict(col='#202224', rough=0.62, wear=0.0, dirt=0.35)),   # plastic post caps
    'concrete':      ('stone', dict(col='#b3b0a8')),                                     # shelter base, sign footing
    'chain':         ('galv', dict(col='#a7acae', dirt=0.25)),                           # chain net
    'scuff':         ('paint', dict(col='#c4c6bf', rough=0.75, wear=0.0, dirt=0.3)),     # ball marks on the backboard
    'bin_green':     ('paint', dict(col='#22382b', rough=0.42, wear=0.28, dirt=0.65)),   # litter bin (matches the old prop)
    'bin_gold':      ('paint', dict(col='#b99a4c', rough=0.32, wear=0.35, dirt=0.35)),
    'bin_black':     ('paint', dict(col='#111213', rough=0.65, wear=0.0, dirt=0.4)),
    'sign_white':    ('paint', dict(col='#eef0ee', rough=0.32, wear=0.03, dirt=0.55)),
    'sign_red':      ('paint', dict(col='#c8201e', rough=0.32, wear=0.0, dirt=0.3)),
    'sign_black':    ('paint', dict(col='#161616', rough=0.4, wear=0.0, dirt=0.2)),
    'tag_black':     ('paint', dict(col='#1a1a1c', rough=0.55, wear=0.25, dirt=0.3, under='#bcc0c2')),  # graffiti on the quarter pipe
    'tag_pink':      ('paint', dict(col='#c8467e', rough=0.55, wear=0.3, dirt=0.3, under='#bcc0c2')),
}
GRIME = '#3a352c'
BARE_STEEL = '#8e9396'


def lin(hexcol):
    c = [int(hexcol[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c) + (1.0,)


_images = {}


def src_image(rel, noncolor=False, transpose=False):
    """A source texture from assets/textures-src (optionally turned 90°, e.g. to run wood grain along x)."""
    key = (rel, transpose)
    if key in _images:
        return _images[key]
    path = os.path.join(SRC, rel)
    if not os.path.exists(path):
        raise SystemExit(f'missing source texture {path}: run  npm run fetch:bake-textures')
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    if transpose:
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape(h, w, 4).transpose(1, 0, 2).copy()
        t = bpy.data.images.new(os.path.basename(os.path.dirname(rel)) + '_' + os.path.basename(rel) + '_T', h, w, alpha=False)
        t.colorspace_settings.name = img.colorspace_settings.name
        t.pixels.foreach_set(px.ravel())
        t.filepath_raw = os.path.splitext(path)[0] + '_T.png'  # next to the source, so the .blend stays small
        t.file_format = 'PNG'
        t.save()
        img = t
    _images[key] = img
    return img


def mean_linear(img):
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    rgb = px.reshape(-1, 4)[::7, :3]
    return float(np.mean(rgb ** 2.2))


class Nodes:
    """Tiny helper for building shader node trees in code."""

    def __init__(self, mat):
        self.nt = mat.node_tree
        self.N, self.L = self.nt.nodes, self.nt.links
        self.N.clear()
        self._coords = None

    def new(self, kind, ins=None, **props):
        n = self.N.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (ins or {}).items():
            self.set(n.inputs[k], v)
        return n

    def set(self, sock, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.L.new(v, sock)
        elif isinstance(v, tuple) and len(v) == 4 and len(sock.default_value) == 3:
            sock.default_value = v[:3]  # an RGBA colour into a vector socket
        else:
            sock.default_value = v

    def coords(self):
        if not self._coords:
            self._coords = self.new('ShaderNodeTexCoord').outputs['Object']
        return self._coords

    def xyz(self, v):
        n = self.new('ShaderNodeSeparateXYZ')
        self.set(n.inputs[0], v)
        return n.outputs

    def vscale(self, v, sx, sy, sz):
        n = self.new('ShaderNodeVectorMath', operation='MULTIPLY')
        self.set(n.inputs[0], v)
        n.inputs[1].default_value = (sx, sy, sz)
        return n.outputs[0]

    def m(self, op, a, b=0.0, clamp=False):
        n = self.new('ShaderNodeMath', operation=op, use_clamp=clamp)
        self.set(n.inputs[0], a)
        self.set(n.inputs[1], b)
        return n.outputs[0]

    def add(self, a, b, clamp=False):
        return self.m('ADD', a, b, clamp)

    def mul(self, a, b, clamp=False):
        return self.m('MULTIPLY', a, b, clamp)

    def remap(self, v, a, b, c=0.0, d=1.0, smooth=True):
        n = self.new('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP' if smooth else 'LINEAR', clamp=True)
        self.set(n.inputs[0], v)
        n.inputs[1].default_value, n.inputs[2].default_value = a, b
        n.inputs[3].default_value, n.inputs[4].default_value = c, d
        return n.outputs[0]

    def mixc(self, fac, a, b, blend='MIX'):
        n = self.new('ShaderNodeMix', data_type='RGBA', blend_type=blend, clamp_factor=True)
        self.set(n.inputs[0], fac)
        self.set(n.inputs[6], a)
        self.set(n.inputs[7], b)
        return n.outputs[2]

    def mixf(self, fac, a, b):
        n = self.new('ShaderNodeMix', data_type='FLOAT', clamp_factor=True)
        self.set(n.inputs[0], fac)
        self.set(n.inputs[2], a)
        self.set(n.inputs[3], b)
        return n.outputs[0]

    def cscale(self, col, k):
        n = self.new('ShaderNodeVectorMath', operation='SCALE')
        self.set(n.inputs[0], col)
        self.set(n.inputs['Scale'], k)
        return n.outputs[0]

    def noise(self, v, scale, detail=4.0, rough=0.5):
        n = self.new('ShaderNodeTexNoise', ins={'Scale': scale, 'Detail': detail, 'Roughness': rough})
        self.set(n.inputs['Vector'], v)
        return n.outputs['Fac']

    def image(self, img, size, v=None, blend=0.3):
        n = self.new('ShaderNodeTexImage', projection='BOX', projection_blend=blend, interpolation='Cubic')
        n.image = img
        self.set(n.inputs['Vector'], self.vscale(v or self.coords(), 1 / size, 1 / size, 1 / size))
        return n.outputs['Color']

    def lum(self, col):
        n = self.new('ShaderNodeRGBToBW')
        self.set(n.inputs[0], col)
        return n.outputs[0]

    def ao(self, dist, samples=8):
        n = self.new('ShaderNodeAmbientOcclusion', ins={'Distance': dist}, samples=samples)
        return n.outputs['AO']

    def edges(self, radius=0.012):
        """1 on convex and concave edges (bevel-node normal vs. the surface normal), 0 on flats."""
        bev = self.new('ShaderNodeBevel', ins={'Radius': radius}, samples=8)
        geo = self.new('ShaderNodeNewGeometry')
        d = self.new('ShaderNodeVectorMath', operation='DOT_PRODUCT')
        self.set(d.inputs[0], bev.outputs['Normal'])
        self.set(d.inputs[1], geo.outputs['Normal'])
        return self.remap(d.outputs['Value'], 0.995, 0.93)

    def bump(self, height, strength, distance, normal=None):
        n = self.new('ShaderNodeBump', ins={'Strength': strength, 'Distance': distance})
        self.set(n.inputs['Height'], height)
        if normal is not None:
            self.set(n.inputs['Normal'], normal)
        return n.outputs['Normal']

    def grime(self, col, rough, amount, splash=0.35):
        """Dirt in sheltered corners (ambient occlusion), splash-back near the ground, faint rain streaks."""
        if amount <= 0:
            return col, rough
        P = self.coords()
        z = self.xyz(P)[2]
        occl = self.remap(self.ao(0.3), 0.95, 0.45)
        low = self.mul(self.remap(z, splash, 0.0), self.remap(self.noise(P, 4.0, 6, 0.6), 0.35, 0.7))
        streak = self.remap(self.noise(self.vscale(P, 12, 12, 0.7), 1.0, 5, 0.55), 0.55, 0.78)
        blot = self.remap(self.noise(P, 1.3, 4, 0.5), 0.5, 0.8)
        d = self.add(self.add(self.mul(occl, 0.85), self.mul(low, 0.8)), self.add(self.mul(streak, 0.2), self.mul(blot, 0.15)))
        d = self.mul(d, amount, clamp=True)
        return self.mixc(self.mul(d, 0.7), col, lin(GRIME)), self.add(rough, self.mul(d, 0.18), clamp=True)


def paint(nd, col, rough=0.5, wear=0.3, dirt=0.5, under=None):
    """Painted steel: slightly mottled, real scratch roughness, chips on edges showing bare steel/rust."""
    P = nd.coords()
    base = lin(col)
    dark = tuple(c * 0.86 for c in base[:3]) + (1,)
    light = tuple(min(1, c * 1.08) for c in base[:3]) + (1,)
    c = nd.mixc(nd.remap(nd.noise(P, 2.2, 3, 0.5), 0.3, 0.7), dark, light)
    scratch = nd.lum(nd.image(src_image('blue_metal_plate/rough.jpg', noncolor=True), 1.6))
    r = nd.add(rough, nd.mul(nd.add(scratch, -0.45), 0.3), clamp=True)
    metal = 0.0
    height = nd.mul(nd.noise(P, 450, 2, 0.5), 0.15)  # orange peel
    if wear > 0:
        edge = nd.edges()
        n = nd.noise(P, 16, 8, 0.65)
        t = 1 - wear * 0.75
        chip = nd.remap(nd.add(nd.mul(edge, 0.8), nd.mul(nd.add(n, -0.5), 1.3)), t, t + 0.05)
        spots = nd.remap(nd.noise(P, 5, 10, 0.7), 0.83 - wear * 0.12, 0.85 - wear * 0.12)
        chip = nd.m('MAXIMUM', chip, nd.mul(spots, wear))
        rust = nd.remap(nd.noise(P, 30, 4), 0.5, 0.7)
        bare = nd.mixc(rust, lin(BARE_STEEL), lin('#5b3523')) if under is None else lin(under)
        c = nd.mixc(chip, c, bare)
        r = nd.mixf(chip, r, 0.55 if under is None else 0.6)
        metal = nd.mul(chip, 0.0 if under else nd.add(0.75, nd.mul(rust, -0.7)))
        height = nd.add(height, nd.add(1.0, nd.mul(chip, -1.0)))
    c, r = nd.grime(c, r, dirt)
    return c, r, metal, nd.bump(height, 0.35, 0.0006)


def galv(nd, col, dirt=0.5, ride=False, seams=False):
    """Hot-dip galvanised steel: spangle, dull patina patches, white-rust streaks. Optionally the
    ramp details: sheet seams every 1.22 m with bolt heads, and rubber wheel marks along the ride."""
    P = nd.coords()
    X, Y, Z = nd.xyz(P)
    base = lin(col)
    vor = nd.new('ShaderNodeTexVoronoi', ins={'Scale': 55})
    nd.set(vor.inputs['Vector'], P)
    sp = nd.lum(vor.outputs['Color'])
    c = nd.mixc(sp, tuple(v * 0.9 for v in base[:3]) + (1,), tuple(min(1, v * 1.07) for v in base[:3]) + (1,))
    patina = nd.remap(nd.noise(P, 1.1, 6, 0.62), 0.45, 0.75)
    c = nd.mixc(nd.mul(patina, 0.55), c, lin('#7a8080'))
    white = nd.remap(nd.noise(nd.vscale(P, 14, 14, 0.8), 1.0, 5, 0.55), 0.62, 0.8)
    c = nd.mixc(nd.mul(white, 0.3), c, lin('#d5d7d2'))
    r = nd.add(nd.add(0.34, nd.mul(sp, 0.12)), nd.mul(patina, 0.22))
    metal = nd.add(0.85, nd.mul(patina, -0.3))
    height = nd.mul(sp, 0.15)
    if seams:
        s = nd.mul(nd.m('ABSOLUTE', nd.add(nd.m('FRACT', nd.add(nd.mul(X, 1 / 1.22), 0.5)), -0.5)), 1.22)
        groove = nd.remap(s, 0.005, 0.0015)
        t = nd.add(Z, nd.mul(Y, -1.0))  # roughly arc length along the ride (towards the back and up)
        u = nd.mul(nd.m('ABSOLUTE', nd.add(nd.m('FRACT', nd.add(nd.mul(t, 1 / 0.22), 0.5)), -0.5)), 0.22)
        dvec = nd.new('ShaderNodeCombineXYZ')
        nd.set(dvec.inputs[0], nd.add(s, -0.018))
        nd.set(dvec.inputs[1], u)
        ln = nd.new('ShaderNodeVectorMath', operation='LENGTH')
        nd.set(ln.inputs[0], dvec.outputs[0])
        dvec2 = nd.new('ShaderNodeCombineXYZ')
        nd.set(dvec2.inputs[0], s)
        nd.set(dvec2.inputs[1], u)
        bolt = nd.remap(ln.outputs['Value'], 0.008, 0.005)
        c = nd.mixc(nd.mul(groove, 0.8), c, lin('#4d5153'))
        c = nd.mixc(nd.mul(bolt, 0.5), c, lin('#a9aeb0'))
        height = nd.add(nd.add(height, nd.mul(groove, -1.0)), nd.mul(bolt, 1.6))
    if ride:
        marks = nd.remap(nd.noise(nd.vscale(P, 34, 0.45, 0.45), 1.0, 6, 0.6), 0.56, 0.74)
        lane = nd.remap(nd.noise(nd.vscale(P, 1.6, 0.2, 0.2), 1.0, 2), 0.35, 0.65)
        m = nd.mul(marks, nd.add(0.35, nd.mul(lane, 0.65)))
        c = nd.mixc(nd.mul(m, 0.55), c, lin('#2c2d2e'))
        r = nd.add(r, nd.mul(m, 0.25))
        metal = nd.add(metal, nd.mul(m, -0.55))
        polish = nd.mul(lane, 0.12)
        r = nd.add(r, nd.mul(polish, -1.0))
    c, r = nd.grime(c, r, dirt, splash=0.25)
    return c, nd.m('MINIMUM', r, 1.0), nd.m('MAXIMUM', metal, 0.0), nd.bump(height, 0.3, 0.0008)


def plate(nd, col):
    """Diamond tread plate (ramp deck), from the Poly Haven metal_plate scan, re-toned to galvanised."""
    img = lambda m, nc=False: nd.image(src_image(f'metal_plate/{m}.jpg', noncolor=nc), 0.5)
    diff = img('diff')
    grey = nd.lum(diff)
    c = nd.mixc(0.8, diff, nd.cscale(lin(col), nd.mul(grey, 4.0)))
    r = nd.mul(nd.lum(img('rough', True)), 0.85)
    metal = nd.lum(img('metal', True))
    c, r = nd.grime(c, r, 0.5, splash=0.0)
    return c, r, metal, nd.bump(nd.lum(img('disp', True)), 1.0, 0.003)


def steel(nd, col):
    """Bright steel worn smooth by grinding (ramp coping)."""
    P = nd.coords()
    scr = nd.remap(nd.noise(nd.vscale(P, 0.25, 70, 70), 1.0, 4), 0.4, 0.75)
    r = nd.add(0.14, nd.mul(scr, 0.22))
    c = nd.mixc(nd.mul(scr, 0.3), lin(col), lin('#9da2a5'))
    c, r = nd.grime(c, r, 0.25)
    return c, r, 1.0, nd.bump(nd.mul(scr, 0.2), 0.2, 0.0003)


def brick(nd, tint=1.0):
    """Red brick in a lime mortar (Poly Haven red_brick scan, 1.4 m tile: true UK brick size)."""
    img = lambda m, nc=False: nd.image(src_image(f'red_brick/{m}.jpg', noncolor=nc), 1.4, blend=0.05)
    c = nd.cscale(img('diff'), tint)
    r = nd.lum(img('rough', True))
    c, r = nd.grime(c, r, 0.55)
    P = nd.coords()
    algae = nd.mul(nd.remap(nd.xyz(P)[2], 0.45, 0.0), nd.remap(nd.noise(P, 6, 6), 0.4, 0.7))
    c = nd.mixc(nd.mul(algae, 0.45), c, lin('#2f3524'))
    return c, r, 0.0, nd.bump(nd.lum(img('disp', True)), 1.0, 0.006)


def stone(nd, col):
    """Sandstone/reconstituted-stone coping: a concrete scan re-toned, with lichen and dirt."""
    diff = nd.image(src_image('brushed_concrete/diff.jpg'), 1.2)
    k = 1 / max(0.05, mean_linear(src_image('brushed_concrete/diff.jpg')))
    c = nd.mixc(1.0, lin(col), nd.cscale(diff, k), 'MULTIPLY')
    r = nd.lum(nd.image(src_image('brushed_concrete/rough.jpg', noncolor=True), 1.2))
    P = nd.coords()
    lichen = nd.remap(nd.noise(P, 9, 8, 0.7), 0.62, 0.7)
    c = nd.mixc(nd.mul(lichen, 0.5), c, lin('#e4e2d6'))
    c, r = nd.grime(c, r, 0.8, splash=0.0)
    return c, r, 0.0, nd.bump(nd.lum(diff), 0.4, 0.002)


def wood(nd, col):
    """Weathered hardwood slats; grain runs along x."""
    d_img = src_image('fine_grained_wood/diff.jpg', transpose=True)
    diff = nd.image(d_img, 0.6, blend=0.1)
    k = 1 / max(0.02, mean_linear(d_img))
    c = nd.mixc(1.0, lin(col), nd.cscale(diff, k * 0.85), 'MULTIPLY')
    c = nd.mixc(0.25, c, lin('#7d776c'))  # silvering in the weather
    rimg = nd.image(src_image('fine_grained_wood/rough.jpg', noncolor=True, transpose=True), 0.6, blend=0.1)
    r = nd.add(nd.mul(nd.lum(rimg), 0.4), 0.5)
    c, r = nd.grime(c, r, 0.5)
    return c, nd.m('MINIMUM', r, 1.0), 0.0, nd.bump(nd.lum(rimg), 0.5, 0.0015)


def sky_occlusion(nd):
    """The AO channel. The game lights shaded surfaces with a blurred sky map, which leaks the bright
    horizon onto surfaces facing down (a roof's underside comes out pale). So this is 'how much
    open sky does the surface see': shelter by the model itself within 2.5 m (the hut's roof
    over its bench), contact with the ground, and less for surfaces facing down."""
    own = nd.new('ShaderNodeAmbientOcclusion', ins={'Distance': 2.5}, samples=16, only_local=True).outputs['AO']
    ground = nd.ao(0.35, samples=8)
    nz = nd.xyz(nd.new('ShaderNodeNewGeometry').outputs['Normal'])[2]
    facing = nd.add(0.4, nd.mul(nd.remap(nz, -0.9, 0.15), 0.6))
    return nd.mul(nd.mul(nd.add(0.25, nd.mul(own, 0.75)), ground), facing)


RECIPES = {'paint': paint, 'galv': galv, 'plate': plate, 'steel': steel, 'brick': brick, 'stone': stone, 'wood': wood}
INFO = {}  # material name -> sockets/nodes used when baking


def material(name):
    key = 'crow_' + name
    m = bpy.data.materials.get(key)
    if m:
        return m
    kind, params = MATS[name]
    m = bpy.data.materials.new(key)
    m.use_nodes = True
    m.use_fake_user = True
    nd = Nodes(m)
    col, rough, metal, normal = RECIPES[kind](nd, **params)
    bsdf = nd.new('ShaderNodeBsdfPrincipled')
    nd.set(bsdf.inputs['Base Color'], col)
    nd.set(bsdf.inputs['Roughness'], rough)
    nd.set(bsdf.inputs['Metallic'], metal)
    nd.set(bsdf.inputs['Normal'], normal)
    out = nd.new('ShaderNodeOutputMaterial')
    nd.L.new(bsdf.outputs[0], out.inputs['Surface'])
    orm = nd.new('ShaderNodeCombineColor')
    nd.set(orm.inputs[0], sky_occlusion(nd))
    nd.set(orm.inputs[1], rough)
    nd.set(orm.inputs[2], metal)
    emit = nd.new('ShaderNodeEmission', ins={'Strength': 1.0})
    target = nd.new('ShaderNodeTexImage')
    INFO[m.name] = dict(nd=nd, out=out, bsdf=bsdf, emit=emit, col=col, orm=orm.outputs[0], target=target)
    m.diffuse_color = lin(params.get('col', '#888888'))
    return m


def route(mat, which):
    """Point a source material's output at what's being baked: 'col', 'orm' (via emission) or 'bsdf'."""
    i = INFO[mat.name]
    L = mat.node_tree.links
    for l in list(i['out'].inputs['Surface'].links):
        L.remove(l)
    if which == 'bsdf':
        L.new(i['bsdf'].outputs[0], i['out'].inputs['Surface'])
        return
    for l in list(i['emit'].inputs['Color'].links):
        L.remove(l)
    src = i[which]
    if isinstance(src, bpy.types.NodeSocket):
        L.new(src, i['emit'].inputs['Color'])
    else:
        i['emit'].inputs['Color'].default_value = src
    L.new(i['emit'].outputs[0], i['out'].inputs['Surface'])


def G(x, y, z):
    """Game (x, y-up, z-front) -> Blender (x, y-back, z-up)."""
    return Vector((x, -z, y))


# ---------------------------------------------------------------- mesh builder
class Builder:
    """Collects faces in game coordinates with a material each; makes one mesh object.
    Winding is explicit: every face is turned to point towards a hint (outwards), so open
    surfaces such as a ramp face or a roof come out the right way round. Boxes and bars get bevel
    weights on their edges; tubes and other smooth surfaces stay smooth, everything else is
    flat-shaded with sharp edges."""

    def __init__(self):
        self.bm = bmesh.new()
        self.mats = []
        self.fw = {}  # face -> bevel weight

    def mi(self, name):
        if name not in self.mats:
            self.mats.append(name)
        return self.mats.index(name)

    def v(self, p):
        return self.bm.verts.new(G(*p))

    def face(self, pts, mat, toward=None, smooth=False):
        """pts: game-space tuples or BMVerts. toward: game-space direction the face should face."""
        vs = [p if isinstance(p, bmesh.types.BMVert) else self.v(p) for p in pts]
        if toward is not None:
            n = Vector((0, 0, 0))
            for i in range(len(vs)):
                a, b = vs[i].co, vs[(i + 1) % len(vs)].co
                n += Vector(((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y)))
            if n.dot(G(*toward)) < 0:
                vs = vs[::-1]
        f = self.bm.faces.new(vs)
        f.material_index = self.mi(mat)
        f.smooth = smooth
        return f

    def solid(self, rings, mat, caps=(True, True), smooth=False):
        """Side faces between successive rings of game points (a prism or tube), plus end caps.
        Faces point away from the solid's centre. Returns the faces."""
        R = [[self.v(p) for p in ring] for ring in rings]
        cen = sum((Vector(p) for ring in rings for p in ring), Vector()) / sum(len(r) for r in rings)
        out = lambda pts: tuple(sum((Vector(p) for p in pts), Vector()) / len(pts) - cen)
        faces = []
        for ra, rb, pa, pb in zip(R, R[1:], rings, rings[1:]):
            n = len(ra)
            for i in range(n):
                j = (i + 1) % n
                faces.append(self.face([ra[i], ra[j], rb[j], rb[i]], mat, toward=out([pa[i], pa[j], pb[j], pb[i]]), smooth=smooth))
        if caps[0]:
            faces.append(self.face(R[0], mat, toward=out(rings[0]) if len(rings) > 1 else None))
        if caps[1] and len(rings) > 1:
            faces.append(self.face(R[-1], mat, toward=out(rings[-1])))
        return faces

    def bevel(self, faces, size):
        w = min(1.0, size * 0.12 / BEVEL_W)
        for f in faces:
            self.fw[f] = w

    def box(self, cx, y0, cz, w, h, d, mat, rot=0.0):
        c, s = math.cos(rot), math.sin(rot)
        P = lambda lx, ly, lz: (cx + lx * c + lz * s, y0 + ly, cz - lx * s + lz * c)
        hw, hd = w / 2, d / 2
        f = self.solid([[P(-hw, 0, -hd), P(hw, 0, -hd), P(hw, 0, hd), P(-hw, 0, hd)],
                        [P(-hw, h, -hd), P(hw, h, -hd), P(hw, h, hd), P(-hw, h, hd)]], mat)
        self.bevel(f, min(w, h, d))
        return f

    def _frame(self, a, b):
        A, B = Vector(a), Vector(b)
        d = (B - A).normalized()
        up = Vector((0, 1, 0)) if abs(d.y) < 0.9 else Vector((1, 0, 0))
        u = d.cross(up).normalized()
        return A, B, u, d.cross(u).normalized()

    def bar(self, a, b, t, mat):
        """Square bar of thickness t between game points a and b (ends left open: too small to see)."""
        A, B, u, v = self._frame(a, b)
        u, v = u * (t / 2), v * (t / 2)
        ring = lambda P: [tuple(P + u + v), tuple(P - u + v), tuple(P - u - v), tuple(P + u - v)]
        self.bevel(self.solid([ring(A), ring(B)], mat, caps=(False, False)), t)

    def tube(self, a, b, r, mat, seg=12, caps=False):
        A, B, u, v = self._frame(a, b)
        ring = lambda P: [tuple(P + (u * math.cos(k / seg * math.tau) + v * math.sin(k / seg * math.tau)) * r) for k in range(seg)]
        f = self.solid([ring(A), ring(B)], mat, caps=(caps, caps), smooth=True)
        if caps:
            self.bevel([x for x in f if not x.smooth] + [x for x in f if x.smooth], min(r, 0.05))

    def finish(self, name, collection):
        bm = self.bm
        bm.normal_update()
        bw = bm.edges.layers.float.get('bevel_weight_edge') or bm.edges.layers.float.new('bevel_weight_edge')
        for e in bm.edges:
            fs = e.link_faces
            e.smooth = len(fs) == 2 and fs[0].smooth and fs[1].smooth
            if len(fs) == 2 and not e.smooth:
                w = min(self.fw.get(fs[0], 0), self.fw.get(fs[1], 0))
                if w > 0 and fs[0].normal.angle(fs[1].normal, 0) > math.radians(30):
                    e[bw] = w
        for f in bm.faces:
            f.smooth = True
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(material(m))
        ob = bpy.data.objects.new(name, me)
        collection.objects.link(ob)
        return ob


# ---------------------------------------------------------------- collision helpers
def col_box(coll, parent, name, cx, cz, w, d, h, rot=0.0, y0=0.0, climb=False):
    me = bpy.data.meshes.get('unit_cube')
    if not me:
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        me = bpy.data.meshes.new('unit_cube')
        bm.to_mesh(me)
        bm.free()
    ob = bpy.data.objects.new('COL_box_' + name, me)
    ob.location = G(cx, y0 + h / 2, cz)
    ob.rotation_euler = (0, 0, rot)  # Blender Z = game Y
    ob.scale = (w, d, h)
    ob.display_type = 'WIRE'
    ob.hide_render = True
    if climb:
        ob['climb'] = 1
    coll.objects.link(ob)
    ob.parent = parent
    return ob


def col_cyl(coll, parent, name, cx, cz, r, h):
    me = bpy.data.meshes.get('unit_cyl')
    if not me:
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.5, radius2=0.5, depth=1.0)
        me = bpy.data.meshes.new('unit_cyl')
        bm.to_mesh(me)
        bm.free()
    ob = bpy.data.objects.new('COL_cyl_' + name, me)
    ob.location = G(cx, h / 2, cz)
    ob.scale = (2 * r, 2 * r, h)
    ob.display_type = 'WIRE'
    ob.hide_render = True
    coll.objects.link(ob)
    ob.parent = parent
    return ob


def new_model(name, meta):
    coll = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(coll)
    root = bpy.data.objects.new(name, None)
    root.empty_display_type = 'ARROWS'
    root['crow'] = json.dumps(meta)
    coll.objects.link(root)
    return coll, root


# ================================================================ the models

def lathe(b, prof, mat, seg=16, smooth=True, caps=(False, False), cx=0.0, cz=0.0):
    """Surface of revolution round the vertical axis through (cx, cz); prof = [(radius, y), ...] (radius > 0)."""
    rings = [[(cx + math.cos(k / seg * math.tau) * r, y, cz + math.sin(k / seg * math.tau) * r) for k in range(seg)] for r, y in prof]
    return b.solid(rings, mat, caps=caps, smooth=smooth)


def ridge(b, a, c, nrm, tan, h, w, mat):
    """A raised rib lying on a surface from a to c: triangular profile, height h along nrm, width w along tan."""
    A, C, N, T = Vector(a), Vector(c), Vector(nrm), Vector(tan)
    top = lambda P: tuple(P + N * h)
    l = lambda P: tuple(P - T * (w / 2) + N * 0.002)
    r = lambda P: tuple(P + T * (w / 2) + N * 0.002)
    b.face([l(A), l(C), top(C), top(A)], mat, toward=tuple(N - T))
    b.face([r(A), top(A), top(C), r(C)], mat, toward=tuple(N + T))


def bolts(b, pts, r, h, mat='galv', seg=6):
    """Hex nuts / bolt heads: plain prisms, no bevel (too small for one to show)."""
    for x, y, z in pts:
        ring = lambda yy: [(x + math.cos(k / 6 * math.tau) * r, yy, z + math.sin(k / 6 * math.tau) * r) for k in range(6)]
        b.solid([ring(y), ring(y + h)], mat, caps=(False, True))


# ---------------------------------------------------------------- football cage
CAGE_RAIL_W, CAGE_RAIL_H = 2.5, 1.1


def cage_rail():
    """One bay of the cage railing, post to post: a dark navy welded frame (end stiles, flat top
    rail, bottom rail ~0.1 m up) filled with plain galvanised round bars ~110 mm apart (Dec 2026
    player photo, close up: the frame is painted, the bars are bare galvanised steel). Native 2.5 m
    long, centred on x; the game stretches it to each bay."""
    W, H = CAGE_RAIL_W, CAGE_RAIL_H
    coll, root = new_model('cage_rail', {'width': W, 'height': H, 'collision': 'game', 'source': 'Dec 2026 player photo + 2021 Street View (playground railing)'})
    b = Builder()
    hw = W / 2
    for s in (-1, 1):
        b.box(s * (hw - 0.022), 0.04, 0, 0.04, H - 0.04, 0.04, 'cage_navy')           # end stile (bolts to the post's fin plates)
    b.box(0, H - 0.04, 0, W, 0.04, 0.055, 'cage_navy')                                 # flat top rail
    b.box(0, 0.09, 0, W, 0.04, 0.04, 'cage_navy')                                      # bottom rail
    n = round((W - 0.09) / 0.11)
    for i in range(1, n):
        x = -hw + 0.045 + (W - 0.09) * i / n
        b.tube((x, 0.13, 0), (x, H - 0.04, 0), 0.0105, 'galv', seg=6)                  # 21 mm galvanised round bars
    ob = b.finish('cage_rail_mesh', coll)
    ob.parent = root
    return coll


def _cage_post(name, h):
    """Chunky yellow 120 mm box-section post on a bolted base plate with a rounded yellow top,
    fin plates the railing bolts to (2026 photo: yellow posts, taller at the corners; Dec 2026
    player photo: the tops are rounded and painted yellow, no black cap)."""
    coll, root = new_model(name, {'height': h, 'collision': 'game', 'source': '2026 photo'})
    b = Builder()
    b.box(0, 0, 0, 0.12, h, 0.12, 'yellow_paint')
    b.box(0, 0, 0, 0.22, 0.014, 0.22, 'yellow_paint')
    bolts(b, [(sx * 0.082, 0.014, sz * 0.082) for sx in (-1, 1) for sz in (-1, 1)], 0.013, 0.018)
    b.tube((-0.06, h, 0), (0.06, h, 0), 0.06, 'yellow_paint', seg=12, caps=True)              # rounded top across the post
    for y in (0.1, CAGE_RAIL_H - 0.1):                                                 # fin plates, both sides
        b.box(0, y - 0.04, 0, 0.2, 0.08, 0.01, 'yellow_paint')
    ob = b.finish(name + '_mesh', coll)
    ob.parent = root
    return coll


def cage_post():
    return _cage_post('cage_post', 1.25)


def cage_post_tall():
    return _cage_post('cage_post_tall', 2.0)


def cage_goal():
    """Goal set into the cage railing: yellow posts, crossbar at 2 m, top bar at 3.85 m, a
    backboard with a red target square and an orange ring with a chain net towards the court (-z).
    2026 photo: yellow posts and basketball posts at the courts; layout as the game's.
    Detail: bolted base plates, domed post caps, a support frame behind the board, the ring's
    bracket and braces, a galvanised chain net, ball marks on the board.
    Collision is done by the game (the goal mouth, exit and back mesh are gameplay)."""
    w, h, top = 3.0, 2.0, 3.85
    coll, root = new_model('cage_goal', {'width': w, 'crossbar': h, 'top': top, 'collision': 'game', 'source': '2026 photo + user description'})
    b = Builder()
    for s in (-1, 1):
        x = s * w / 2
        b.tube((x, 0, 0), (x, top, 0), 0.065, 'yellow_paint', seg=16)
        lathe(b, [(0.07, top), (0.07, top + 0.03), (0.055, top + 0.06), (0.03, top + 0.08)], 'cap_black', seg=16, caps=(False, True))
        b.box(x, 0, 0, 0.3, 0.016, 0.3, 'yellow_paint')
        bolts(b, [(x + sx * 0.11, 0.016, sz * 0.11) for sx in (-1, 1) for sz in (-1, 1)], 0.014, 0.02)
        b.box(x - s * 0.08, h - 0.07, 0, 0.1, 0.14, 0.012, 'yellow_paint')              # crossbar gusset
    b.tube((-w / 2, h, 0), (w / 2, h, 0), 0.055, 'yellow_paint', seg=14)
    b.tube((-w / 2, top - 0.06, 0), (w / 2, top - 0.06, 0), 0.05, 'yellow_paint', seg=14)
    for s in (-1, 1):                                                                    # board support frame
        b.tube((s * 0.62, h, 0.0), (s * 0.62, top - 0.06, 0.0), 0.03, 'yellow_paint', seg=10)
    b.box(0, 2.95, -0.02, 1.4, 0.06, 0.05, 'yellow_paint')
    # backboard: yellow rim, white face, red target outline, ball marks, corner bolts
    b.box(0, 2.22, -0.05, 1.8, 1.12, 0.06, 'yellow_paint')
    b.box(0, 2.26, -0.085, 1.7, 1.04, 0.012, 'board_white')
    b.box(0, 2.5, -0.094, 0.6, 0.46, 0.006, 'target_red')
    b.box(0, 2.555, -0.098, 0.48, 0.35, 0.006, 'board_white')
    for x, y, r in ((-0.36, 2.88, 0.085), (0.52, 2.58, 0.095), (-0.58, 2.46, 0.065)):
        pts = [(x + math.cos(a / 12 * math.tau) * r, y + math.sin(a / 12 * math.tau) * r * 0.92, -0.0985) for a in range(12)]
        b.face(pts, 'scuff', toward=(0, 0, -1))
    for x in (-0.78, 0.78):
        for y in (2.32, 3.26):
            b.tube((x, y, -0.092), (x, y, -0.104), 0.012, 'galv', seg=6, caps=True)
    # ring: bracket plate, arm and two braces down to the board
    cy, cz, rr, tr = 2.64, -0.47, 0.23, 0.019
    b.box(0, cy - 0.12, -0.1, 0.26, 0.2, 0.012, 'hoop_orange')
    b.bar((0, cy, -0.1), (0, cy, cz + rr - 0.01), 0.05, 'hoop_orange')
    for s in (-1, 1):
        b.bar((s * 0.09, cy - 0.2, -0.105), (s * 0.06, cy - 0.01, cz + rr - 0.02), 0.022, 'hoop_orange')
    seg, side = 18, 6
    ring = []
    for i in range(seg):
        a = i / seg * math.tau
        cx_, cz_ = math.cos(a) * rr, cz + math.sin(a) * rr
        ring.append([(cx_ + math.cos(a) * math.cos(j / side * math.tau) * tr, cy + math.sin(j / side * math.tau) * tr, cz_ + math.sin(a) * math.cos(j / side * math.tau) * tr) for j in range(side)])
    for i in range(seg):
        for j in range(side):
            i2, j2 = (i + 1) % seg, (j + 1) % side
            am = (i + 0.5) / seg * math.tau
            q = [ring[i][j], ring[i2][j], ring[i2][j2], ring[i][j2]]
            c = [sum(p[k] for p in q) / 4 for k in range(3)]
            b.face(q, 'hoop_orange', toward=(c[0] - math.cos(am) * rr, c[1] - cy, c[2] - cz - math.sin(am) * rr), smooth=True)
    # galvanised chain net: zig-zag strands in two tiers and a bottom chain ring
    P = lambda a, r, y: (math.cos(a) * r, y, cz + math.sin(a) * r)
    ns = 12
    for i in range(ns):
        a0, a1, a2 = i / ns * math.tau, (i + 0.5) / ns * math.tau, (i + 1) / ns * math.tau
        b.bar(P(a0, rr, cy - 0.015), P(a1, 0.19, cy - 0.2), 0.009, 'chain')
        b.bar(P(a2, rr, cy - 0.015), P(a1, 0.19, cy - 0.2), 0.009, 'chain')
        b.bar(P(a1, 0.19, cy - 0.2), P(a0 + math.tau / ns, 0.15, cy - 0.38), 0.009, 'chain')
        b.bar(P(a1, 0.19, cy - 0.2), P(a0, 0.15, cy - 0.38), 0.009, 'chain')
        b.bar(P(a0, 0.15, cy - 0.38), P(a2, 0.15, cy - 0.38), 0.009, 'chain')
    ob = b.finish('cage_goal_mesh', coll)
    ob.parent = root
    return coll


# ---------------------------------------------------------------- the hut
def youth_shelter():
    """'The hut': octagonal youth shelter by the skate pad, open towards +z.
    Aerial: octagon about 4.6 m across, blue roof. 2015 Street View (zoom-5 crop): shallow blue
    roof with wide eaves on dark-blue posts, barred panels round the back.
    Construction detail (typical of steel youth shelters, not individually visible in the
    references): profiled roof sheet with hip cappings, rafters and a purlin ring under the roof,
    knee braces, round posts on bolted base plates, a concrete base, slatted steel benches.
    Bench and panel heights estimated. Collision is unchanged from the first model."""
    R, H, n = 2.3, 2.4, 8
    coll, root = new_model('youth_shelter', {'radius': R, 'height': H, 'source': 'aerial 2025-05 + Street View 2015-07'})
    b = Builder()
    ang = lambda k: (k / n) * math.tau + math.pi / n
    at = lambda k, r: (math.cos(ang(k)) * r, math.sin(ang(k)) * r)
    # concrete base with a chamfered edge (low, so feet don't sink into it)
    lathe(b, [(R + 0.42, 0.0), (R + 0.4, 0.022), (R + 0.37, 0.03)], 'concrete', seg=n, smooth=False, caps=(False, True))
    for k in range(n):
        x, z = at(k, R - 0.1)
        b.tube((x, 0.03, z), (x, H, z), 0.057, 'navy_steel', seg=12)
        b.box(x, 0.03, z, 0.22, 0.014, 0.22, 'navy_steel', rot=-ang(k))
        c, s = math.cos(-ang(k)), math.sin(-ang(k))
        bolts(b, [(x + (u * c + v * s) * 0.08, 0.044, z + (-u * s + v * c) * 0.08) for u in (-1, 1) for v in (-1, 1)], 0.012, 0.016)
        col_cyl(coll, root, f'post{k}', x, z, 0.1, H)
    # eaves ring beam, knee braces
    for k in range(n):
        (ax, az), (bx, bz) = at(k, R - 0.1), at(k + 1, R - 0.1)
        L = math.hypot(bx - ax, bz - az)
        b.box((ax + bx) / 2, H - 0.16, (az + bz) / 2, L + 0.06, 0.16, 0.08, 'navy_steel', rot=math.atan2(-(bz - az), bx - ax))
        ux, uz = (bx - ax) / L, (bz - az) / L
        b.bar((ax + ux * 0.06, H - 0.5, az + uz * 0.06), (ax + ux * 0.42, H - 0.16, az + uz * 0.42), 0.045, 'navy_steel')
        b.bar((bx - ux * 0.06, H - 0.5, bz - uz * 0.06), (bx - ux * 0.42, H - 0.16, bz - uz * 0.42), 0.045, 'navy_steel')
    # barred panels round the back five sides (front three open), slatted bench inside them
    for k in range(3, n):
        (ax, az), (bx, bz) = at(k, R - 0.1), at(k + 1, R - 0.1)
        L = math.hypot(bx - ax, bz - az)
        rot = math.atan2(-(bz - az), bx - ax)
        mx, mz = (ax + bx) / 2, (az + bz) / 2
        for y in (0.12, 1.86):
            b.box(mx, y, mz, L - 0.1, 0.06, 0.05, 'navy_steel', rot=rot)
        nb = max(2, round(L / 0.11))
        for i in range(1, nb):
            t = i / nb
            b.tube((ax + (bx - ax) * t, 0.18, az + (bz - az) * t), (ax + (bx - ax) * t, 1.86, az + (bz - az) * t), 0.0125, 'navy_steel', seg=6)
        col_box(coll, root, f'panel{k}', mx, mz, L, 0.06, 1.92, rot=rot)
        (sx, sz), (ex, ez) = at(k, R - 0.48), at(k + 1, R - 0.48)
        Ls = math.hypot(ex - sx, ez - sz)
        cx, cz = (sx + ex) / 2, (sz + ez) / 2
        inx, inz = -cx / math.hypot(cx, cz), -cz / math.hypot(cx, cz)
        for j in range(3):                                                              # three seat slats
            o = (j - 1) * 0.12
            b.box(cx + inx * o, 0.43, cz + inz * o, Ls - 0.05, 0.035, 0.1, 'bench_dark', rot=rot)
        for t in (0.2, 0.8):                                                            # cantilever brackets off the panel
            px, pz = sx + (ex - sx) * t - inx * 0.2, sz + (ez - sz) * t - inz * 0.2
            b.bar((px, 0.2, pz), (px + inx * 0.36, 0.42, pz + inz * 0.36), 0.04, 'navy_steel')
            b.bar((px, 0.42, pz), (px + inx * 0.38, 0.42, pz + inz * 0.38), 0.04, 'navy_steel')
    # roof: shallow octagonal cone, profiled sheet ribs, hip cappings, deep fascia, finial
    eave, rise, y0 = R + 0.32, 0.72, H + 0.02
    apex = (0, y0 + rise, 0)
    A = Vector(apex)
    for k in range(n):
        (ax, az), (bx, bz) = at(k, eave), at(k + 1, eave)
        Pa, Pb = Vector((ax, y0, az)), Vector((bx, y0, bz))
        b.face([apex, (bx, y0, bz), (ax, y0, az)], 'shelter_blue', toward=((ax + bx) / 2, 1.5, (az + bz) / 2))
        b.face([(ax, y0 - 0.001, az), (bx, y0 - 0.001, bz), (0, y0 - 0.001, 0)], 'shelter_under', toward=(0, -1, 0))
        b.face([(ax, y0 - 0.16, az), (bx, y0 - 0.16, bz), (bx, y0, bz), (ax, y0, az)], 'shelter_blue', toward=(ax + bx, 0, az + bz))
        b.face([(ax, y0 - 0.16, az), (bx, y0 - 0.16, bz), (bx * 0.985, y0 - 0.16, bz * 0.985), (ax * 0.985, y0 - 0.16, az * 0.985)], 'shelter_blue', toward=(0, -1, 0))
        M = (Pa + Pb) / 2
        nrm = (Pb - Pa).cross(A - Pa).normalized()
        if nrm.y < 0:
            nrm = -nrm
        tan = (Pb - Pa).normalized()
        for u in (-0.75, -0.5, -0.25, 0.0, 0.25, 0.5, 0.75):
            S = M + (Pb - M) * u
            E = S + (A - M) * (1 - abs(u)) * 0.97
            ridge(b, tuple(S), tuple(E), tuple(nrm), tuple(tan), 0.022, 0.05, 'shelter_blue')
        # hip capping along the line from this facet's corner to the apex
        hn = Vector((ax, 0, az)).normalized()
        hip_n = (Vector((0, 1, 0)) + hn * (rise / eave)).normalized()
        ridge(b, (ax, y0 + 0.005, az), apex, tuple(hip_n), tuple(hn.cross(Vector((0, 1, 0))).normalized()), 0.04, 0.09, 'shelter_blue')
        # rafter along the hip, purlin ring between rafters
        px, pz = at(k, R - 0.1)
        b.bar((px, H + 0.03, pz), (0, y0 + rise - 0.09, 0), 0.06, 'navy_steel')
        (qx, qz), (rx, rz) = at(k, 1.2), at(k + 1, 1.2)
        yp = y0 + rise * (1 - 1.2 / eave) - 0.06
        b.bar((qx, yp, qz), (rx, yp, rz), 0.05, 'navy_steel')
    lathe(b, [(0.05, y0 + rise - 0.02), (0.075, y0 + rise + 0.05), (0.08, y0 + rise + 0.1), (0.06, y0 + rise + 0.15), (0.025, y0 + rise + 0.18)], 'navy_steel', seg=10, caps=(False, True))
    ob = b.finish('youth_shelter_mesh', coll)
    ob.parent = root
    return coll


# ---------------------------------------------------------------- skate ramps
def quarter_pipe():
    """Galvanised quarter pipe ('mini ramp') with a mesh guard rail round the deck.
    2015 Street View: steel box with tall mesh rail on the deck, graffiti on one unit's face.
    Aerial: about 4.5 x 2.2 m, face to the south. Height 1.2 m and transition radius 1.6 m
    estimated; the riding profile matches the platform in landmarks.js.
    Detail: riding sheet overhanging recessed side cheeks, steel toe plate, angle-iron frame and
    braces on the cheeks, skid runners, a diamond-plate deck, 60 mm coping, a guard rail of 48 mm
    tube with bar infill on flanged posts, and a few graffiti tags."""
    W, L, H, R = 4.5, 2.2, 1.2, 1.6
    front, back = L / 2, -L / 2
    run = math.sqrt(R * R - (R - H) ** 2)
    coll, root = new_model('skate_quarter', {'width': W, 'length': L, 'height': H, 'radius': R, 'source': 'Street View 2015-07 + aerial 2025-05'})
    b = Builder()
    N = 20
    prof = [(front - run * i / N, R - math.sqrt(R * R - (run * i / N) ** 2)) for i in range(N + 1)]
    lip = prof[-1][0]
    hw, cw = W / 2, W / 2 - 0.02
    for i in range(N):
        (z0, y0), (z1, y1) = prof[i], prof[i + 1]
        b.face([(-hw, y0, z0), (hw, y0, z0), (hw, y1, z1), (-hw, y1, z1)], 'galv_ride', toward=(0, 1, 1), smooth=True)
    # sheet edge thickness along both sides of the ride
    for s in (-1, 1):
        for i in range(N):
            (z0, y0), (z1, y1) = prof[i], prof[i + 1]
            b.face([(s * hw, y0, z0), (s * hw, y1, z1), (s * hw, y1 - 0.008, z1 - 0.004), (s * hw, y0 - 0.008, z0)], 'galv', toward=(s, 0, 0))
    # toe plate
    b.face([(-hw, 0.001, front + 0.16), (hw, 0.001, front + 0.16), (hw, 0.004, front), (-hw, 0.004, front)], 'galv', toward=(0, 1, 0))
    b.face([(-hw, 0.0, front + 0.16), (hw, 0.0, front + 0.16), (hw, 0.001, front + 0.16), (-hw, 0.001, front + 0.16)], 'galv', toward=(0, 0, 1))
    # deck: diamond plate with a fascia at the back
    b.face([(-hw, H, lip - 0.03), (hw, H, lip - 0.03), (hw, H, back), (-hw, H, back)], 'deck_plate', toward=(0, 1, 0))
    # side cheeks (recessed under the sheet edge) and their angle-iron frame
    for s in (-1, 1):
        x = s * cw
        pts = [(x, 0, front - 0.02)] + [(x, y - 0.006, z) for z, y in prof[1:]] + [(x, H - 0.006, back), (x, 0, back)]
        b.face(pts, 'galv_dark', toward=(s, 0, 0))
        xo = s * (cw + 0.012)
        for z in (back + 0.03, back + 0.5, lip, (lip + front) / 2 + 0.15):
            ytop = H if z <= lip else next(y for zz, y in prof if zz <= z)
            b.box(xo, 0.06, z, 0.024, ytop - 0.07, 0.05, 'galv')
        b.box(xo, 0.0, (back + front) / 2 - 0.1, 0.03, 0.06, L - 0.25, 'galv')            # skid runner
        b.bar((xo, 0.1, back + 0.06), (xo, H - 0.08, lip - 0.03), 0.03, 'galv')             # brace
        b.bar((xo, 0.1, lip), (xo, H - 0.1, back + 0.5), 0.03, 'galv')
        for i in range(0, N, 2):                                                            # edge angle following the curve
            (z0, y0), (z1, y1) = prof[i], prof[min(N, i + 2)]
            b.bar((xo, y0 - 0.025, z0), (xo, y1 - 0.025, z1), 0.026, 'galv')
    b.face([(hw, 0, back), (hw, H, back), (-hw, H, back), (-hw, 0, back)], 'galv_dark', toward=(0, 0, -1))
    for x in (-hw + 0.03, -0.75, 0.75, hw - 0.03):
        b.box(x, 0.0, back - 0.012, 0.05, H, 0.024, 'galv')
    b.box(0, H - 0.05, back - 0.014, W, 0.05, 0.028, 'galv')
    # coping (60 mm pipe) on its welded support
    b.tube((-hw, H + 0.026, lip), (hw, H + 0.026, lip), 0.0305, 'coping', seg=12, caps=True)
    b.box(0, H - 0.01, lip - 0.03, W - 0.04, 0.02, 0.03, 'galv')
    # guard rail: flanged posts, top / mid / bottom rails, vertical bar infill
    rh = H + 1.05
    rail = [(-hw + 0.05, lip - 0.05), (-hw + 0.05, back + 0.05), (-0.75, back + 0.05), (0.75, back + 0.05), (hw - 0.05, back + 0.05), (hw - 0.05, lip - 0.05)]
    for x, z in rail:
        b.tube((x, H, z), (x, rh, z), 0.024, 'galv', seg=10, caps=True)
        b.box(x, H, z, 0.13, 0.01, 0.13, 'galv')
    for (ax, az), (bx, bz) in zip(rail, rail[1:]):
        b.tube((ax, rh - 0.015, az), (bx, rh - 0.015, bz), 0.024, 'galv', seg=10)
        for y in (H + 0.12, H + 0.6):
            b.tube((ax, y, az), (bx, y, bz), 0.015, 'galv', seg=6)
        Ls = math.hypot(bx - ax, bz - az)
        nb = max(2, round(Ls / 0.1))
        for i in range(1, nb):
            t = i / nb
            x, z = ax + (bx - ax) * t, az + (bz - az) * t
            b.bar((x, H + 0.12, z), (x, rh - 0.02, z), 0.012, 'galv')
    # graffiti tags on the riding face (2015 Street View: tags on one unit's face; shapes invented)
    def on_face(x, t):
        """Point on the riding surface: x across, t = 0..1 along the profile, lifted 4 mm."""
        f = t * N
        i = min(N - 1, int(f))
        (z0, y0), (z1, y1) = prof[i], prof[i + 1]
        u = f - i
        z, y = z0 + (z1 - z0) * u, y0 + (y1 - y0) * u
        nz, ny = (y1 - y0), -(z1 - z0)
        l = math.hypot(nz, ny) or 1
        return (x, y + ny / l * 0.004 * (1 if ny > 0 else -1), z + abs(nz / l) * 0.004)

    def stroke(pts, wdt, mat):
        for (x0, t0), (x1, t1) in zip(pts, pts[1:]):
            dx, dt = x1 - x0, (t1 - t0) * 1.8
            l = math.hypot(dx, dt) or 1
            ox, ot = -dt / l * wdt / 2, dx / l * wdt / 2 / 1.8
            q = [on_face(x0 - ox, t0 - ot), on_face(x1 - ox, t1 - ot), on_face(x1 + ox, t1 + ot), on_face(x0 + ox, t0 + ot)]
            b.face(q, mat, toward=(0, 1, 1))
    def tag(x0, t0, length, height, loops, wdt, mat, tilt=0.12):
        """A cursive scribble: a trochoid (loops like joined-up handwriting) with an underline flick."""
        pts = []
        steps = loops * 10
        for i in range(steps + 1):
            u = i / steps * loops * math.tau
            x = x0 + length * i / steps - 0.035 * math.sin(u)
            t = t0 + height * (0.5 - 0.5 * math.cos(u)) + tilt * i / steps * height
            pts.append((x, t))
        stroke(pts, wdt, mat)
        stroke([(x0 - 0.05, t0 - 0.04), (x0 + length * 0.6, t0 - 0.06), (x0 + length + 0.08, t0 - 0.01)], wdt * 0.8, mat)
    tag(-1.5, 0.34, 0.75, 0.2, 5, 0.022, 'tag_black')
    tag(0.95, 0.46, 0.5, 0.16, 4, 0.03, 'tag_pink', tilt=-0.1)
    tag(1.05, 0.28, 0.3, 0.09, 3, 0.016, 'tag_black')
    # collision: solid back and sides (the curved face is ridden, handled as a platform in the game)
    col_box(coll, root, 'back', 0, back, W, 0.06, rh)
    for s in (-1, 1):
        col_box(coll, root, f'side{s:+d}'.replace('+', 'p').replace('-', 'm'), s * W / 2, (back + front - 0.4) / 2, 0.06, front - 0.4 - back, H)
    ob = b.finish('skate_quarter_mesh', coll)
    ob.parent = root
    return coll


def kicker():
    """Small galvanised kicker (launch ramp) rising towards -z. Size estimated from the aerial.
    Detail: riding sheet with a toe plate, recessed cheeks with an angle frame, skids, coping."""
    W, L, H = 1.6, 2.0, 0.45
    coll, root = new_model('skate_kicker', {'width': W, 'length': L, 'height': H, 'source': 'aerial 2025-05 (estimated)'})
    b = Builder()
    f, k = L / 2, -L / 2
    hw, cw = W / 2, W / 2 - 0.02
    b.face([(-hw, 0, f), (hw, 0, f), (hw, H, k), (-hw, H, k)], 'galv_ride', toward=(0, 1, 0.3))
    for s in (-1, 1):
        b.face([(s * hw, 0, f), (s * hw, H, k), (s * hw, H - 0.008, k), (s * hw, 0, f - 0.03)], 'galv', toward=(s, 0, 0))
        b.face([(s * cw, 0, f - 0.03), (s * cw, H - 0.008, k), (s * cw, 0, k)], 'galv_dark', toward=(s, 0, 0))
        xo = s * (cw + 0.012)
        b.box(xo, 0, (f + k) / 2, 0.026, 0.05, L - 0.06, 'galv')
        b.bar((xo, 0.03, k + 0.04), (xo, H - 0.03, k + 0.04), 0.026, 'galv')
        b.bar((xo, 0.03, k + 0.9), (xo, H * 0.52, k + 0.9), 0.026, 'galv')
        b.bar((xo, 0.03, k + 0.04), (xo, H * 0.5, k + 0.9), 0.022, 'galv')
    b.face([(-hw, 0.001, f + 0.14), (hw, 0.001, f + 0.14), (hw, 0.004, f), (-hw, 0.004, f)], 'galv', toward=(0, 1, 0))
    b.face([(W / 2, 0, k), (W / 2, H, k), (-W / 2, H, k), (-W / 2, 0, k)], 'galv_dark', toward=(0, 0, -1))
    b.tube((-W / 2, H + 0.02, k + 0.02), (W / 2, H + 0.02, k + 0.02), 0.03, 'coping', seg=10, caps=True)
    col_box(coll, root, 'back', 0, k, W, 0.06, H, climb=True)
    for s in (-1, 1):
        col_box(coll, root, f'side{"p" if s > 0 else "m"}', s * W / 2, (k + f - 0.6) / 2, 0.06, f - 0.6 - k, H * 0.5, climb=True)
    ob = b.finish('skate_kicker_mesh', coll)
    ob.parent = root
    return coll


# ---------------------------------------------------------------- furniture
def park_bench():
    """Park bench: black cast-iron ends with a scrolled armrest, hardwood slats held by
    coach bolts; sits facing -z. Same footprint as the game's old bench so the seat and
    collision radius still fit."""
    coll, root = new_model('park_bench', {'length': 1.8, 'collision': 'game'})
    b = Builder()
    for sx in (-0.82, 0.82):
        X = lambda y, z: (sx, y, z)
        t = 0.055
        b.bar(X(0.02, -0.25), X(0.44, -0.2), t, 'black_iron')                 # front leg, splayed
        b.bar(X(0.02, 0.26), X(0.44, 0.17), t, 'black_iron')                  # rear leg
        b.bar(X(0.2, -0.22), X(0.2, 0.21), 0.035, 'black_iron')               # leg stretcher
        b.bar(X(0.44, -0.25), X(0.44, 0.19), t, 'black_iron')                 # seat rail
        b.bar(X(0.42, 0.17), X(0.66, 0.215), t, 'black_iron')                 # back upright, leaning back
        b.bar(X(0.66, 0.215), X(0.9, 0.28), t * 0.95, 'black_iron')
        b.bar(X(0.44, -0.21), X(0.62, -0.24), t * 0.9, 'black_iron')          # arm post
        b.bar(X(0.63, -0.27), X(0.66, -0.02), t * 0.9, 'black_iron')          # armrest
        b.bar(X(0.66, -0.02), X(0.68, 0.19), t * 0.9, 'black_iron')
        b.bar(X(0.63, -0.27), X(0.58, -0.31), t * 0.85, 'black_iron')         # scroll
        b.bar(X(0.58, -0.31), X(0.53, -0.285), t * 0.8, 'black_iron')
        b.box(sx, 0, -0.25, 0.1, 0.03, 0.12, 'black_iron')                    # feet
        b.box(sx, 0, 0.26, 0.1, 0.03, 0.12, 'black_iron')
    for i in range(4):
        z = -0.2 + i * 0.112
        b.box(0, 0.465, z, 1.82, 0.04, 0.09, 'timber' if i % 2 else 'timber_light')
    for i in range(3):
        y, z = 0.6 + i * 0.12, 0.2 + i * 0.026
        b.box(0, y, z, 1.82, 0.095, 0.03, 'timber')
    ob = b.finish('park_bench_mesh', coll)
    ob.parent = root
    return coll


def litter_bin():
    """Dark-green hooded litter bin with a gold band (as the old procedural bin, which the game
    used everywhere): fluted body, hood with a posting opening, base ring. Collision: the game's."""
    coll, root = new_model('litter_bin', {'radius': 0.27, 'height': 1.06, 'collision': 'game'})
    b = Builder()
    lathe(b, [(0.21, 0.0), (0.235, 0.02), (0.235, 0.06), (0.225, 0.075)], 'bin_green', seg=20, smooth=True)
    lathe(b, [(0.225, 0.075), (0.245, 0.78)], 'bin_green', seg=20)
    for i in range(16):                                                                 # flutes
        a = (i + 0.5) / 16 * math.tau
        r0, r1 = 0.2275 + 0.002, 0.2438 + 0.002   # body radius at y 0.12 and 0.74, plus a little
        b.bar((math.cos(a) * r0, 0.12, math.sin(a) * r0), (math.cos(a) * r1, 0.74, math.sin(a) * r1), 0.016, 'bin_green')
    lathe(b, [(0.252, 0.645), (0.256, 0.65), (0.256, 0.705), (0.252, 0.71)], 'bin_gold', seg=20)
    lathe(b, [(0.245, 0.78), (0.272, 0.8), (0.274, 0.95), (0.25, 1.0), (0.17, 1.04), (0.06, 1.06)], 'bin_green', seg=20, caps=(False, True))
    # posting opening in the hood, facing -z, with a lip
    b.box(0, 0.815, -0.262, 0.26, 0.11, 0.03, 'bin_black')
    b.box(0, 0.925, -0.258, 0.3, 0.02, 0.04, 'bin_green')
    b.box(0, 0.8, -0.258, 0.3, 0.016, 0.04, 'bin_green')
    # small gold crest plate on the body
    b.box(0, 0.42, -0.247, 0.11, 0.13, 0.01, 'bin_gold')
    ob = b.finish('litter_bin_mesh', coll)
    ob.parent = root
    return coll


def court_sign():
    """'No dogs' plate on the cage railing (2026 photo: a no-dogs sign at the courts; mounting
    and size estimated). White plate, red ring and bar over a black dog, a black text band
    (lettering not legible at this size), strapped to the top and bottom rails. Faces -z.
    Origin on the railing's centre line at ground level."""
    coll, root = new_model('court_sign', {'width': 0.36, 'height': 0.48, 'collision': 'game', 'source': '2026 photo (position estimated)'})
    b = Builder()
    W, Hh, y0, z = 0.36, 0.48, 0.52, -0.04
    b.box(0, y0, z, W, Hh, 0.006, 'sign_white')
    f = z - 0.0035
    cy, r0, r1 = y0 + Hh - 0.2, 0.15, 0.12
    seg = 24
    for i in range(seg):
        a0, a1 = i / seg * math.tau, (i + 1) / seg * math.tau
        b.face([(math.cos(a0) * r0, cy + math.sin(a0) * r0, f), (math.cos(a1) * r0, cy + math.sin(a1) * r0, f),
                (math.cos(a1) * r1, cy + math.sin(a1) * r1, f), (math.cos(a0) * r1, cy + math.sin(a0) * r1, f)], 'sign_red', toward=(0, 0, -1))
    # dog (facing left), from convex pieces: body, neck, head, ear, legs, tail
    parts = [
        [(-0.06, -0.02), (0.05, -0.02), (0.055, 0.03), (-0.065, 0.03)],                   # body
        [(-0.065, 0.005), (-0.05, 0.03), (-0.075, 0.07), (-0.09, 0.055)],                 # neck
        [(-0.065, 0.045), (-0.07, 0.085), (-0.1, 0.09), (-0.13, 0.072), (-0.132, 0.056), (-0.1, 0.046)],  # head + muzzle
        [(-0.074, 0.082), (-0.06, 0.104), (-0.056, 0.074)],                               # ear
        [(-0.055, -0.02), (-0.04, -0.02), (-0.042, -0.08), (-0.056, -0.08)],              # front legs
        [(-0.03, -0.02), (-0.017, -0.02), (-0.02, -0.08), (-0.033, -0.08)],
        [(0.03, -0.02), (0.045, -0.02), (0.05, -0.08), (0.036, -0.08)],                   # back legs
        [(0.045, -0.01), (0.055, 0.01), (0.04, -0.08), (0.055, -0.08)],
        [(0.05, 0.02), (0.058, 0.03), (0.095, 0.065), (0.088, 0.072)],                    # tail
    ]
    for poly in parts:
        b.face([(x, cy + y, f - 0.0005) for x, y in poly], 'sign_black', toward=(0, 0, -1))
    a = math.radians(-45)
    ux, uy = math.cos(a), math.sin(a)
    vx, vy = -uy, ux
    hw = 0.016
    b.face([(-ux * r1 - vx * hw, cy - uy * r1 - vy * hw, f - 0.001), (ux * r1 - vx * hw, cy + uy * r1 - vy * hw, f - 0.001),
            (ux * r1 + vx * hw, cy + uy * r1 + vy * hw, f - 0.001), (-ux * r1 + vx * hw, cy - uy * r1 + vy * hw, f - 0.001)], 'sign_red', toward=(0, 0, -1))
    for i, (ww, yy) in enumerate(((0.24, y0 + 0.085), (0.18, y0 + 0.045))):
        b.box(0, yy - 0.012, f - 0.0015, ww, 0.024, 0.001, 'sign_black')
    for y in (y0 + 0.06, y0 + Hh - 0.06):                                                # straps round the rails
        for s in (-1, 1):
            b.box(s * 0.12, y - 0.012, z + 0.03, 0.02, 0.024, 0.07, 'galv')
    ob = b.finish('court_sign_mesh', coll)
    ob.parent = root
    return coll


def gate_pier():
    """Red-brick gate pier with a stone cap (Bongs and south entrances; 2015 + 2025 Street View).
    A darker plinth course and a stepped, slightly peaked cap read better than a plain block."""
    coll, root = new_model('gate_pier', {'height': 2.05, 'source': 'Street View 2015-07, 2025-07'})
    b = Builder()
    b.box(0, 0, 0, 0.62, 0.32, 0.62, 'brick_dark')
    b.box(0, 0.32, 0, 0.56, 1.73, 0.56, 'brick')
    # a recessed panel on each face (one brick deep) to break up the shaft
    for rot in (0, math.pi / 2, math.pi, -math.pi / 2):
        c, s = math.cos(rot), math.sin(rot)
        b.box(0.281 * s, 0.6, 0.281 * c, 0.34, 1.1, 0.004, 'brick_dark', rot=rot)
    b.box(0, 2.05, 0, 0.72, 0.09, 0.72, 'stone')
    b.box(0, 2.14, 0, 0.6, 0.06, 0.6, 'stone')
    y, hw, peak = 2.2, 0.3, 0.16
    for (ax, az), (bx, bz) in [((-hw, -hw), (hw, -hw)), ((hw, -hw), (hw, hw)), ((hw, hw), (-hw, hw)), ((-hw, hw), (-hw, -hw))]:
        b.face([(ax, y, az), (bx, y, bz), (0, y + peak, 0)], 'stone', toward=((ax + bx) / 2, 1, (az + bz) / 2))
    col_cyl(coll, root, 'pier', 0, 0, 0.4, 2.36)
    ob = b.finish('gate_pier_mesh', coll)
    ob.parent = root
    return coll


def swing_gate_leaf():
    """Yellow self-closing playground gate leaf; hinge at the origin, leaf along +x, 1.2 x 1.0 m.
    Collision follows the leaf in the game (it swings)."""
    w, h = 1.2, 1.0
    coll, root = new_model('swing_gate_leaf', {'width': w, 'height': h, 'collision': 'game'})
    b = Builder()
    W = w - 0.06
    b.box(0.03 + W / 2, 0.08, 0, W, 0.05, 0.045, 'yellow_paint')
    b.box(0.03 + W / 2, h - 0.05, 0, W, 0.05, 0.045, 'yellow_paint')
    b.box(0.03, 0.04, 0, 0.055, h - 0.04, 0.055, 'yellow_paint')
    b.box(w - 0.03, 0.04, 0, 0.05, h - 0.06, 0.05, 'yellow_paint')
    x = 0.15
    while x < W - 0.05:
        b.bar((x, 0.1, 0), (x, h - 0.04, 0), 0.024, 'yellow_paint')
        x += 0.12
    for y in (0.2, h - 0.2):
        b.tube((0.03, y - 0.05, 0), (0.03, y + 0.05, 0), 0.04, 'galv', seg=12, caps=True)  # hinge collars
    b.box(w - 0.04, h * 0.72, 0, 0.12, 0.14, 0.09, 'galv')  # latch box
    ob = b.finish('swing_gate_leaf_mesh', coll)
    ob.parent = root
    return coll


MODELS = [youth_shelter, quarter_pipe, kicker, cage_goal, gate_pier, park_bench, swing_gate_leaf,
          cage_rail, cage_post, cage_post_tall, litter_bin, court_sign]


# ================================================================ bevel, unwrap, bake, export
def activate(ob):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)


def bevel_and_unwrap(ob, size):
    activate(ob)
    mod = ob.modifiers.new('bevel', 'BEVEL')
    mod.limit_method = 'WEIGHT'
    mod.width = BEVEL_W
    mod.segments = 2
    mod.harden_normals = True
    mod.use_clamp_overlap = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    tri = ob.modifiers.new('tri', 'TRIANGULATE')  # n-gons only: glTF tangents need tris/quads
    tri.min_vertices = 5
    bpy.ops.object.modifier_apply(modifier=tri.name)
    margin = 4 / size
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=margin, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(rotate=True, margin=margin)
    bpy.ops.object.mode_set(mode='OBJECT')


def setup_cycles():
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        if any(d.type == 'METAL' for d in prefs.devices):
            for d in prefs.devices:
                d.use = True
            sc.cycles.device = 'GPU'
    except Exception as err:  # no GPU: CPU is fine, just slower
        print('cycles: CPU only', err)
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = False
    sc.render.bake.margin = 8
    sc.render.bake.margin_type = 'EXTEND'
    sc.render.bake.use_clear = True
    print('cycles device', sc.cycles.device)


def ground_plane():
    """A ground for the bakes to occlude against (removed again before saving)."""
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=20)
    me = bpy.data.meshes.new('BAKE_ground')
    bm.to_mesh(me)
    bm.free()
    m = bpy.data.materials.new('BAKE_ground')
    m.diffuse_color = (0.2, 0.2, 0.2, 1)
    me.materials.append(m)
    ob = bpy.data.objects.new('BAKE_ground', me)
    ob.location.z = -0.002
    bpy.context.scene.collection.objects.link(ob)
    return ob


def gltf_output_group():
    g = bpy.data.node_groups.get('glTF Material Output')
    if not g:
        g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        g.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
        g.nodes.new('NodeGroupInput')
    return g


def new_image(name, size, noncolor):
    old = bpy.data.images.get(name)
    if old:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name, size, size, alpha=False)
    img.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    return img


def bake(ob, name, size):
    mats = [s.material for s in ob.material_slots]
    maps = {'col': new_image(f'{name}_col', size, False), 'orm': new_image(f'{name}_orm', size, True), 'nrm': new_image(f'{name}_nrm', size, True)}
    t0 = time.time()
    activate(ob)
    for key, kind in (('col', 'EMIT'), ('orm', 'EMIT'), ('nrm', 'NORMAL')):
        for m in mats:
            i = INFO[m.name]
            i['target'].image = maps[key]
            m.node_tree.nodes.active = i['target']
            route(m, 'bsdf' if key == 'nrm' else key)
        if kind == 'NORMAL':
            bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT', margin=8, use_clear=True)
        else:
            bpy.ops.object.bake(type='EMIT', margin=8, use_clear=True)
    for m in mats:
        route(m, 'bsdf')
    os.makedirs(BAKE_DIR, exist_ok=True)
    for key, img in maps.items():
        img.filepath_raw = os.path.join(BAKE_DIR, f'{name}_{key}.png')
        img.file_format = 'PNG'
        img.save()
    return maps, time.time() - t0


def baked_material(name, maps):
    m = bpy.data.materials.new(name + '_baked')
    m.use_nodes = True
    m.use_backface_culling = True  # closed solids: exported single-sided
    nd = Nodes(m)
    bsdf = nd.new('ShaderNodeBsdfPrincipled')
    out = nd.new('ShaderNodeOutputMaterial')
    nd.L.new(bsdf.outputs[0], out.inputs['Surface'])
    tc = nd.new('ShaderNodeTexImage')
    tc.image = maps['col']
    nd.L.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
    to = nd.new('ShaderNodeTexImage')
    to.image = maps['orm']
    sep = nd.new('ShaderNodeSeparateColor')
    nd.L.new(to.outputs['Color'], sep.inputs[0])
    nd.L.new(sep.outputs[1], bsdf.inputs['Roughness'])
    nd.L.new(sep.outputs[2], bsdf.inputs['Metallic'])
    occ = nd.new('ShaderNodeGroup')
    occ.node_tree = gltf_output_group()
    nd.L.new(sep.outputs[0], occ.inputs['Occlusion'])
    tn = nd.new('ShaderNodeTexImage')
    tn.image = maps['nrm']
    nm = nd.new('ShaderNodeNormalMap', space='TANGENT')
    nd.L.new(tn.outputs['Color'], nm.inputs['Color'])
    nd.L.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(OUT_GLB, exist_ok=True)
    os.makedirs(os.path.dirname(OUT_BLEND), exist_ok=True)
    setup_cycles()
    ground = ground_plane()
    report = {}
    for fn in MODELS:
        coll = fn()
        name = coll.name
        for other in bpy.data.collections:  # every model is built at the origin: bake each on its own
            for o in other.objects:
                o.hide_render = other is not coll or o.name.startswith('COL_')
        if ONLY and name not in ONLY:
            continue
        size = ATLAS[name] // (4 if QUICK else 1)
        ob = next(o for o in coll.objects if o.type == 'MESH' and not o.name.startswith('COL_'))
        bevel_and_unwrap(ob, size)
        maps, secs = bake(ob, name, size)
        ob.data.materials.clear()
        ob.data.materials.append(baked_material(name, maps))
        for p in ob.data.polygons:
            p.material_index = 0
        bpy.ops.object.select_all(action='DESELECT')
        for o in coll.objects:
            o.select_set(True)
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        path = os.path.join(OUT_GLB, name + '.glb')
        bpy.ops.export_scene.gltf(
            filepath=path, export_format='GLB', use_selection=True, export_extras=True, export_yup=True,
            export_apply=True, export_materials='EXPORT', export_texcoords=True, export_normals=True, export_tangents=True,
            export_image_format='WEBP', export_image_quality=92,
            export_animations=False, export_cameras=False, export_lights=False,
        )
        report[name] = {'triangles': tris, 'atlas': size, 'bytes': os.path.getsize(path), 'bake_s': round(secs, 1)}
        print('CROW_MODEL', name, json.dumps(report[name]), flush=True)
    bpy.data.objects.remove(ground)
    bpy.context.preferences.filepaths.save_version = 0
    if not ONLY:
        bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True, relative_remap=True)
    print('CROW_MODELS ' + json.dumps(report))


main()
