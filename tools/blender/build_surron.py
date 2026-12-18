"""
Crow Wood Explorer: builds the Sur-Ron (an electric off-road bike in the Light Bee X's shape) in
Blender and exports it as public/models/surron.glb.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python tools/blender/build_surron.py -- [--render DIR] [--scheme crowy] [--no-glb]
    (or: npm run surron -- --render /some/dir)

    --render DIR    also render a side view, a 3/4 view and close-ups to DIR/surron-*.png
    --scheme NAME   the colours the renders use (default crowy; see SCHEMES)
    --no-glb        don't write the GLB (renders only)

What's in the GLB (the game's contract, src/game/bikes/surron.js):
  - glTF binary, +Y up, tyres on y = 0, facing -Z, metres. Built here in three.js coordinates and
    converted with G(), as tools/blender/build_characters.py does.
  - Four nodes, each one mesh whose primitives are split by material:
      surron_frame        everything that doesn't move: frame, battery, seat, swingarm, motor, chain
      surron_steer        the fork, bars, number board and front mudguard, in bike coordinates
                          (the game turns it into the steering axis' frame from FIT.surron)
      surron_wheel_front  the front wheel about its own axle (node at the axle)
      surron_wheel_rear   the back wheel about its own axle (node at the axle)
  - Material names are ROLES, not colours: the game paints each bike from its colour scheme
    (SCHEMES here and in src/game/bikes/surron.js must agree on the role names). No maker's
    lettering or logos anywhere.
  - The touch points (seat, grips, steering head, rake, footpegs, tail light) are FIT.surron in
    src/game/bikes/types.js: the numbers below are built round them, so change both together.

The shape follows the Light Bee X (sur-ron.co.uk specs: 1.87 m long, 1.26 m wheelbase, 19" spoked
wheels on 70/100-19 knobblies, ~83 cm seat, 78 cm bars) and the user's own photos of a blue one
with orange anodised parts (crowy scheme).
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'models', 'surron.glb')

# ---------------------------------------------------------------- the numbers (keep in step with FIT.surron)
WHEELBASE, WHEEL_R = 1.255, 0.31
RAKE = 0.42                                   # rad the steering axis leans back
HEAD = Vector((0, 0.90, -0.33))               # top of the steering axis (FIT.surron.head)
AX = Vector((0, -math.cos(RAKE), -math.sin(RAKE)))   # down the steering axis
FWD = Vector((0, math.sin(RAKE), -math.cos(RAKE)))   # square to it, forwards
FA = Vector((0, WHEEL_R, -WHEELBASE / 2))     # front axle
RA = Vector((0, WHEEL_R, WHEELBASE / 2))      # back axle
FORK_LEN = (FA - HEAD).dot(AX)                # along the axis, head to axle
FORK_OFF = (FA - HEAD).dot(FWD)               # the axle's offset in front of the axis
PIVOT = Vector((0, 0.40, 0.10))               # swingarm pivot
SEAT_TOP = 0.865
PEG = Vector((0, 0.375, 0.06))                # footpeg middle (FIT.surron.crank), pegs out to x = 0.2
TAIL = Vector((0, 0.865, 0.90))               # tail light's back face (FIT.surron.tail)

# ---------------------------------------------------------------- colour schemes (sRGB), by role
# Every role the model uses must be in every scheme. src/game/bikes/surron.js has the same table.
SCHEMES = {
    # the user's photos: a blue frame, blue rims, orange anodised bits, orange/white/blue graphics
    'crowy': dict(frame='#203f97', panel='#16245a', livA='#ee6a1c', livB='#f1f1ec', livC='#59a7dc', anod='#ec6a1e', hub='#ec6a1e',
                  rim='#2346a6', fork='#161719', spring='#1c1d1f', caliper='#c9361c', swing='#18191b', stripe='#ec6a1e', spoke='#3b3e43'),
    # as they come: a bare alloy frame, black covers with red and white, gold forks and spring
    'raw': dict(frame='#b4b9bf', panel='#17181a', livA='#d0262c', livB='#eeeeea', livC='#4a4d52', anod='#c9a227', hub='#2a2c30',
                rim='#17181a', fork='#c9a227', spring='#c9a227', caliper='#2a2c30', swing='#202124', stripe='#d0262c', spoke='#a6abb0'),
    # all black, red anodising
    'stealth': dict(frame='#1b1c1f', panel='#151618', livA='#4b4e54', livB='#2a2c30', livC='#7d8289', anod='#c4232b', hub='#1d1e21',
                    rim='#1a1b1d', fork='#1a1b1d', spring='#c4232b', caliper='#c4232b', swing='#18191b', stripe='#c4232b', spoke='#2e3034'),
    # black, lime green graphics and anodising
    'acid': dict(frame='#1d1e21', panel='#1a1b1e', livA='#9ad21e', livB='#f0f0ec', livC='#3a3d42', anod='#9ad21e', hub='#1d1e21',
                 rim='#1a1b1d', fork='#1a1b1d', spring='#9ad21e', caliper='#1d1e21', swing='#1a1b1d', stripe='#9ad21e', spoke='#a6abb0'),
    # a red frame, white covers with black and red, silver anodising
    'red': dict(frame='#b3191f', panel='#eeeeea', livA='#18191b', livB='#c4232b', livC='#8a8f96', anod='#b9bec4', hub='#18191b',
                rim='#18191b', fork='#18191b', spring='#eeeeea', caliper='#18191b', swing='#18191b', stripe='#c4232b', spoke='#a6abb0'),
    # a grey frame, purple covers with teal, purple anodised rims and hubs
    'purple': dict(frame='#3b3e44', panel='#4d2380', livA='#2fc2c0', livB='#f0f0ec', livC='#18191b', anod='#7b3fbd', hub='#7b3fbd',
                   rim='#7b3fbd', fork='#18191b', spring='#2fc2c0', caliper='#18191b', swing='#18191b', stripe='#2fc2c0', spoke='#2e3034'),
}
# role -> (surface class, fixed colour or None for the scheme's). Classes: paint (metallic paint and
# anodising), gloss (shiny plastic), matte (black plastics), metal (bare steel and alloy), rubber
# (tyres, grips, the seat), lamp (lenses that glow)
ROLES = {
    'frame': ('paint', None), 'swing': ('paint', None), 'anod': ('paint', None), 'hub': ('paint', None), 'rim': ('paint', None),
    'fork': ('paint', None), 'spring': ('paint', None), 'caliper': ('paint', None),
    'panel': ('gloss', None), 'livA': ('gloss', None), 'livB': ('gloss', None), 'livC': ('gloss', None), 'stripe': ('gloss', None),
    'gblack': ('gloss', '#151618'), 'black': ('matte', '#1a1b1d'), 'motor': ('matte', '#2a2c2f'),
    'spoke': ('metal', None), 'rotor': ('metal', '#9da2a7'), 'chrome': ('metal', '#c8ccd0'), 'alu': ('metal', '#8f959b'), 'chain': ('metal', '#a8874a'),
    'tyre': ('rubber', '#1b1b1c'), 'grip': ('rubber', '#1e1e1f'), 'seat': ('rubber', '#1a1a1b'),
    'lamp': ('lamp', '#dfe8ef'), 'lens': ('lamp', '#9aa6ae'), 'tail': ('lamp', '#b3161c'),
}
CLASS_RM = {'paint': (0.32, 0.55), 'gloss': (0.3, 0.0), 'matte': (0.62, 0.0), 'metal': (0.3, 1.0), 'rubber': (0.92, 0.0), 'lamp': (0.15, 0.0)}


def G(p):
    """three.js (x, y, z) -> Blender (x, -z, y)."""
    return Vector((p[0], -p[2], p[1]))


def hexrgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def lin(h):
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in hexrgb(h)) + (1.0,)


def lerp(a, b, t):
    return a + (b - a) * t


def V(*a):
    return Vector(a)


# ================================================================ mesh building
class MB:
    """Vertices and faces in three.js coordinates, all one role (material)."""

    def __init__(self):
        self.v, self.f = [], []

    def vert(self, p):
        self.v.append(Vector(p))
        return len(self.v) - 1

    def face(self, idx):
        self.f.append(tuple(idx))

    def rings(self, R, closed_ring=True, caps=(False, False), flip=False):
        """Connect rings of vertex indices (each the same length) into a tube; caps fill the ends."""
        n = len(R[0])
        for a in range(len(R) - 1):
            for k in range(n if closed_ring else n - 1):
                k2 = (k + 1) % n
                q = [R[a][k], R[a][k2], R[a + 1][k2], R[a + 1][k]]
                self.face(q[::-1] if flip else q)
        if caps[0]:
            self.face(R[0][::-1] if not flip else R[0])
        if caps[1]:
            self.face(R[-1] if not flip else R[-1][::-1])

    # ---- primitives
    def sweep(self, pts, profile, caps=True, smooth=4, ref=None, scale=None):
        """A tube along a path (Catmull-Rom through pts). profile: closed list of (u, v): u along the
        side vector (from ref, default x or y), v along the other. scale(t) -> (su, sv) varies it."""
        P = catmull([Vector(p) for p in pts], smooth)
        n = len(P)
        T = [(P[min(i + 1, n - 1)] - P[max(i - 1, 0)]).normalized() for i in range(n)]
        r0 = Vector(ref) if ref is not None else (Vector((1, 0, 0)) if abs(T[0].x) < 0.9 else Vector((0, 1, 0)))
        S = (r0 - T[0] * r0.dot(T[0])).normalized()
        R = []
        for i in range(n):
            if i:  # parallel transport the side vector
                S = (S - T[i] * S.dot(T[i])).normalized()
            N = T[i].cross(S)
            su, sv = scale(i / (n - 1)) if scale else (1, 1)
            R.append([self.vert(P[i] + S * (u * su) + N * (v * sv)) for (u, v) in profile])
        self.rings(R, caps=(caps, caps))

    def tube(self, pts, r, sides=10, caps=True, smooth=4, taper=None):
        prof = [(r * math.cos(2 * math.pi * k / sides), r * math.sin(2 * math.pi * k / sides)) for k in range(sides)]
        self.sweep(pts, prof, caps, smooth, scale=(lambda t: (taper(t), taper(t))) if taper else None)

    def lathe(self, prof, c=(0, 0, 0), axis='x', seg=48, closed=True, cap=False):
        """Revolve prof [(r, h)] about an axis through c. closed: the profile is a loop."""
        c = Vector(c)
        R = []
        for (r, h) in prof:
            ring = []
            for k in range(seg):
                a = 2 * math.pi * k / seg
                if axis == 'x':
                    p = c + Vector((h, r * math.cos(a), r * math.sin(a)))
                elif axis == 'y':
                    p = c + Vector((r * math.cos(a), h, r * math.sin(a)))
                else:
                    p = c + Vector((r * math.cos(a), r * math.sin(a), h))
                ring.append(self.vert(p))
            R.append(ring)
        if closed:
            R.append(R[0])
        self.rings(R, caps=(cap, cap))

    def box(self, c, size, M=None, taper=1.0):
        """A box round c; M rotates it; taper < 1 narrows its +y end (x and z)."""
        c, M = Vector(c), M or Matrix.Identity(3)
        hx, hy, hz = (s / 2 for s in size)
        idx = {}
        for sx in (-1, 1):
            for sy in (-1, 1):
                for sz in (-1, 1):
                    t = taper if sy > 0 else 1.0
                    idx[(sx, sy, sz)] = self.vert(c + M @ Vector((sx * hx * t, sy * hy, sz * hz * t)))
        I = lambda a, b, d: idx[(a, b, d)]
        for q in ([I(-1, -1, -1), I(-1, -1, 1), I(-1, 1, 1), I(-1, 1, -1)], [I(1, -1, -1), I(1, 1, -1), I(1, 1, 1), I(1, -1, 1)],
                  [I(-1, -1, -1), I(1, -1, -1), I(1, -1, 1), I(-1, -1, 1)], [I(-1, 1, -1), I(-1, 1, 1), I(1, 1, 1), I(1, 1, -1)],
                  [I(-1, -1, -1), I(-1, 1, -1), I(1, 1, -1), I(1, -1, -1)], [I(-1, -1, 1), I(1, -1, 1), I(1, 1, 1), I(-1, 1, 1)]):
            self.face(q)

    def plate(self, outline, origin, U, W, N, depth, center=False):
        """A flat shape: outline [(a, b)] in the plane origin + a U + b W, pushed `depth` along N."""
        o, U, W, N = Vector(origin), Vector(U), Vector(W), Vector(N)
        off = -depth / 2 if center else 0.0
        A = [self.vert(o + U * a + W * b + N * off) for (a, b) in outline]
        B = [self.vert(o + U * a + W * b + N * (off + depth)) for (a, b) in outline]
        n = len(outline)
        # (wind so the +N face points out, whichever way the outline goes)
        area = sum(outline[i][0] * outline[(i + 1) % n][1] - outline[(i + 1) % n][0] * outline[i][1] for i in range(n))
        ccw = (U.cross(W).dot(N) > 0) == (area > 0)
        self.face(B if ccw else B[::-1])
        self.face(A[::-1] if ccw else A)
        for i in range(n):
            j = (i + 1) % n
            q = [A[i], A[j], B[j], B[i]]
            self.face(q if ccw else q[::-1])

    def side_plate(self, outline_zy, x, depth, outward=True):
        """A plate in the bike's side plane (outline in (z, y)), from x outwards (away from the middle)."""
        s = 1 if x >= 0 else -1
        self.plate(outline_zy, (x, 0, 0), (0, 0, 1), (0, 1, 0), (s if outward else -s, 0, 0), depth)

    def disc_ring(self, r_in, r_out_fn, x, depth, seg=96, c=(0, 0, 0)):
        """An annulus about the x axis (r_out_fn(angle) gives teeth or waves), `depth` thick from x."""
        c = Vector(c)
        P = lambda r, a, xx: c + Vector((xx, r * math.cos(a), r * math.sin(a)))
        R = []
        for xx in (x, x + depth):
            R.append(([self.vert(P(r_in, 2 * math.pi * k / seg, xx)) for k in range(seg)],
                      [self.vert(P(r_out_fn(2 * math.pi * k / seg), 2 * math.pi * k / seg, xx)) for k in range(seg)]))
        (i0, o0), (i1, o1) = R
        for k in range(seg):
            k2 = (k + 1) % seg
            self.face([i0[k], o0[k], o0[k2], i0[k2]])          # -x face
            self.face([i1[k], i1[k2], o1[k2], o1[k]])          # +x face
            self.face([o0[k], o1[k], o1[k2], o0[k2]])          # outer rim
            self.face([i0[k], i0[k2], i1[k2], i1[k]])          # inner rim


def catmull(P, n):
    if n <= 1 or len(P) < 3:
        return P
    out = []
    for i in range(len(P) - 1):
        p0, p1, p2, p3 = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, len(P) - 1)]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-1])
    return out


def rrect(w, h, r=None, n=3):
    """A rounded rectangle profile (closed), w across, h high, corner radius r."""
    r = min(w, h) * 0.3 if r is None else r
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, math.pi / 2), (-w / 2 + r, -h / 2 + r, math.pi), (w / 2 - r, -h / 2 + r, 1.5 * math.pi)):
        for k in range(n + 1):
            a = a0 + (math.pi / 2) * k / n
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def circle(r, n=12):
    return [(r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n)) for k in range(n)]


# ================================================================ Blender objects
MATS = {}


def material(role, scheme):
    if role in MATS:
        return MATS[role]
    cls, fixed = ROLES[role]
    col = fixed or SCHEMES[scheme][role]
    m = bpy.data.materials.new(role)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = lin(col)
    rough, metal = CLASS_RM[cls]
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if cls == 'lamp':
        b.inputs['Emission Color'].default_value = lin(col)
        b.inputs['Emission Strength'].default_value = {'lamp': 1.2, 'lens': 0.15}.get(role, 0.6)
    if cls in ('paint', 'gloss'):
        try:
            b.inputs['Coat Weight'].default_value = 0.6 if cls == 'paint' else 0.3
            b.inputs['Coat Roughness'].default_value = 0.08
        except KeyError:
            pass
    MATS[role] = m
    return m


class Part:
    """One exported node: pieces (role, MB, bevel) joined into one object."""

    def __init__(self, name, origin=(0, 0, 0)):
        self.name, self.origin, self.pieces = name, Vector(origin), []

    def add(self, role, mb, bevel=0.0, sharp=40):
        assert role in ROLES, role
        self.pieces.append((role, mb, bevel, sharp))
        return mb

    def build(self, scheme):
        objs = []
        for i, (role, mb, bevel, sharp) in enumerate(self.pieces):
            if not mb.f:
                continue
            me = bpy.data.meshes.new(f'{self.name}_{i}')
            me.from_pydata([G(v - self.origin) for v in mb.v], [], mb.f)
            me.validate()
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
            me.materials.append(material(role, scheme))
            for p in me.polygons:
                p.use_smooth = True
            me.set_sharp_from_angle(angle=math.radians(sharp))
            ob = bpy.data.objects.new(f'{self.name}_{i}', me)
            bpy.context.scene.collection.objects.link(ob)
            if bevel > 0:
                bm = ob.modifiers.new('bevel', 'BEVEL')
                bm.width = bevel
                bm.segments = 2
                bm.limit_method = 'ANGLE'
                bm.angle_limit = math.radians(50)
                bm.harden_normals = True
            objs.append(ob)
        # apply the bevels, then join everything into one object
        dg = bpy.context.evaluated_depsgraph_get()
        for ob in objs:
            if ob.modifiers:
                me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
                ob.modifiers.clear()
                ob.data = me
        bpy.ops.object.select_all(action='DESELECT')
        with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, object=objs[0]):
            bpy.ops.object.join()
        ob = objs[0]
        ob.name = ob.data.name = self.name
        ob.location = G(self.origin)
        return ob


# ================================================================ the bike
def side(fn):
    """Build something on both sides: fn(s) with s = -1 (left), +1 (right)."""
    for s in (-1, 1):
        fn(s)


def frame_part():
    F = Part('surron_frame')
    spar = lambda w, h: rrect(w, h, min(w, h) * 0.35)
    # ---- the head tube
    m = F.add('frame', MB(), 0.002)
    m.tube([HEAD + AX * -0.005, HEAD + AX * 0.19], 0.031, 20, smooth=1)
    for t in (0.0, 0.185):  # bearing cups
        m.tube([HEAD + AX * (t - 0.006), HEAD + AX * (t + 0.006)], 0.034, 20, smooth=1)

    # ---- the twin spars: over the battery to the seat, down in front of it to the motor, under the
    # motor to the pivot, and the rear uprights from the seat down to the pivot (forged, blue)
    J = lambda s: V(s * 0.078, 0.755, 0.045)
    P = lambda s: V(s * 0.078, 0.40, 0.10)
    def spars(s):
        m = F.add('frame', MB(), 0.0)
        m.sweep([V(s * 0.03, 0.885, -0.312), V(s * 0.06, 0.858, -0.24), V(s * 0.075, 0.815, -0.1), J(s)],
                spar(0.024, 0.058), smooth=6, ref=(1, 0, 0), scale=lambda t: (1, lerp(1, 0.86, t)))
        m.sweep([V(s * 0.03, 0.742, -0.392), V(s * 0.058, 0.63, -0.34), V(s * 0.072, 0.48, -0.262), V(s * 0.076, 0.385, -0.18)],
                spar(0.024, 0.052), smooth=6, ref=(1, 0, 0), scale=lambda t: (1, lerp(1.1, 0.9, t)))
        m.sweep([V(s * 0.076, 0.385, -0.18), V(s * 0.077, 0.318, -0.095), V(s * 0.077, 0.31, 0.0), P(s) + V(0, -0.045, 0.0)],
                spar(0.024, 0.04), smooth=6, ref=(1, 0, 0))
        m.sweep([J(s) + V(0, 0.01, -0.012), V(s * 0.078, 0.62, 0.075), P(s) + V(0, 0.03, 0.0)],
                spar(0.024, 0.062), smooth=6, ref=(1, 0, 0), scale=lambda t: (1, lerp(0.95, 1.1, t)))
        # the plates round the head tube, tying the spars to it
        F.add('frame', MB(), 0.003).side_plate([(-0.415, 0.74), (-0.36, 0.905), (-0.25, 0.86), (-0.29, 0.66), (-0.36, 0.62)], s * 0.028, 0.016)
        # the pivot plates
        F.add('frame', MB(), 0.003).side_plate([(0.03, 0.33), (0.03, 0.48), (0.09, 0.52), (0.16, 0.46), (0.16, 0.36), (0.11, 0.32)], s * 0.068, 0.018)
        # the swingarm pivot bolt's nut
        F.add('anod', MB(), 0.001).lathe([(0.0, s * 0.088), (0.013, s * 0.088), (0.013, s * 0.098), (0.0, s * 0.098)], c=PIVOT, seg=6, closed=False, cap=False)
    side(spars)
    F.add('alu', MB()).tube([PIVOT + V(-0.1, 0, 0), PIVOT + V(0.1, 0, 0)], 0.009, 10, smooth=1)

    # ---- the battery, its lid, and the graphics covers either side
    F.add('motor', MB(), 0.004).box((0, 0.625, -0.12), (0.135, 0.33, 0.3), Matrix.Rotation(0.2, 3, 'X'))
    lid = F.add('gblack', MB(), 0.0)
    lid.sweep([V(0, 0.87, -0.285), V(0, 0.855, -0.2), V(0, 0.825, -0.08), V(0, 0.79, 0.03), V(0, 0.775, 0.07)],
              rrect(0.13, 0.045, 0.016), smooth=5, ref=(1, 0, 0))
    PANEL = [(-0.33, 0.735), (-0.272, 0.828), (0.022, 0.722), (0.052, 0.505), (0.0, 0.468), (-0.19, 0.468), (-0.245, 0.52)]
    def covers(s):
        x = s * 0.07
        F.add('panel', MB(), 0.002).side_plate(PANEL, x, 0.006)
        # the graphics (stickers on the cover), mirrored side to side
        y0 = 0.0064
        A = [(-0.215, 0.47), (-0.07, 0.47), (0.005, 0.69), (-0.075, 0.715), (-0.15, 0.62), (-0.2, 0.62)]
        Bw = [(-0.272, 0.826), (-0.24, 0.79), (0.0, 0.71), (0.018, 0.722)]
        Bw2 = [(-0.07, 0.47), (-0.055, 0.47), (0.02, 0.69), (0.005, 0.69)]
        C = [(-0.325, 0.737), (-0.27, 0.65), (-0.16, 0.76), (-0.26, 0.806)]
        D = [(-0.24, 0.52), (-0.19, 0.468), (-0.12, 0.468), (-0.2, 0.56)]
        for poly, role, k in ((A, 'livA', 0), (C, 'livC', 1), (D, 'livB', 1), (Bw, 'livB', 2), (Bw2, 'livB', 2)):
            F.add(role, MB()).side_plate(poly, x + s * (y0 + 0.0004 * k), 0.0012)
    side(covers)

    # ---- the motor, under the battery, and the reduction case to the gearbox sprocket on the right
    MC = V(0, 0.372, -0.065)
    m = F.add('motor', MB(), 0.002)
    m.lathe([(0.0, -0.06), (0.074, -0.06), (0.08, -0.05), (0.08, 0.05), (0.074, 0.06), (0.0, 0.06)], c=MC, seg=40, closed=False, cap=False)
    m = F.add('alu', MB(), 0.001)  # the end cover, with a ring of bolts
    m.lathe([(0.0, -0.068), (0.058, -0.068), (0.064, -0.061), (0.0, -0.061)], c=MC, seg=40, closed=False)
    for k in range(8):
        a = 2 * math.pi * k / 8
        m.tube([MC + V(-0.07, 0.068 * math.cos(a), 0.068 * math.sin(a)), MC + V(-0.064, 0.068 * math.cos(a), 0.068 * math.sin(a))], 0.0045, 6, smooth=1)
    F.add('motor', MB(), 0.003).side_plate([(-0.12, 0.33), (-0.12, 0.42), (-0.04, 0.45), (0.03, 0.42), (0.03, 0.34), (-0.04, 0.3)], 0.06, 0.025)
    F.add('black', MB(), 0.002).box((0, 0.6, 0.2), (0.085, 0.1, 0.17), Matrix.Rotation(-0.25, 3, 'X'))  # the controller, under the seat

    # ---- the swingarm (black box-section arms), the brace and the back axle
    def arm(s):
        m = F.add('swing', MB(), 0.0)
        m.sweep([PIVOT + V(s * 0.06, 0, 0), V(s * 0.072, 0.37, 0.3), V(s * 0.074, 0.33, 0.55), RA + V(s * 0.074, 0, 0.03)],
                rrect(0.026, 0.05, 0.008), smooth=5, ref=(1, 0, 0), scale=lambda t: (1, lerp(1.15, 0.8, t)))
        F.add('anod', MB(), 0.001).box(RA + V(s * 0.09, 0, 0.012), (0.012, 0.03, 0.05))  # the chain adjusters
        F.add('swing', MB(), 0.0).tube([PIVOT + V(s * 0.04, -0.005, 0.0), PIVOT + V(s * 0.04, -0.03, 0.08)], 0.02, 10, smooth=1)
    side(arm)
    F.add('swing', MB(), 0.0).tube([V(-0.07, 0.38, 0.26), V(0.07, 0.38, 0.26)], 0.017, 12, smooth=1)
    F.add('alu', MB()).tube([RA + V(-0.1, 0, 0), RA + V(0.1, 0, 0)], 0.008, 10, smooth=1)
    F.add('anod', MB(), 0.001).lathe([(0.0, 0.098), (0.012, 0.098), (0.012, 0.11), (0.0, 0.11)], c=RA, seg=6, closed=False)
    # the chain guide under the swingarm, and the rear caliper on its bracket (left, on the disc)
    F.add('black', MB(), 0.003).side_plate([(0.42, 0.29), (0.5, 0.27), (0.56, 0.28), (0.5, 0.31)], 0.05, 0.025)
    F.add('caliper', MB(), 0.003).box(RA + V(-0.06, 0.075, -0.055), (0.03, 0.055, 0.06), Matrix.Rotation(0.6, 3, 'X'))
    F.add('swing', MB(), 0.0).tube([RA + V(-0.074, 0.02, 0.0), RA + V(-0.07, 0.07, -0.05)], 0.008, 8, smooth=1)

    # ---- the shock (a coil over a gas body, the reservoir up top) and its linkage (anodised)
    top, bot = V(0, 0.735, 0.095), V(0, 0.44, 0.205)
    d = (bot - top).normalized()
    m = F.add('black', MB(), 0.0)
    m.tube([top - d * 0.01, top + d * 0.13], 0.021, 16, smooth=1)
    m.tube([top + d * 0.01, top + d * 0.01 + V(0.05, 0.0, 0.02)], 0.016, 12, smooth=1)  # the reservoir, out to the side
    F.add('chrome', MB()).tube([top + d * 0.12, bot - d * 0.04], 0.008, 10, smooth=1)
    m = F.add('anod', MB(), 0.001)  # preload collar and the bottom eye
    m.tube([top + d * 0.11, top + d * 0.125], 0.034, 16, smooth=1)
    m.tube([bot - d * 0.045, bot + d * 0.012], 0.016, 12, smooth=1)
    spring = []
    for k in range(7 * 14 + 1):
        t = k / (7 * 14)
        a = t * 7 * 2 * math.pi
        U = V(1, 0, 0)
        W = d.cross(U).normalized()
        spring.append(top + d * lerp(0.13, 0.27, t) + (U * math.cos(a) + W * math.sin(a)) * 0.03)
    F.add('spring', MB()).tube(spring, 0.0055, 6, caps=True, smooth=1)
    def linkage(s):
        F.add('anod', MB(), 0.0015).side_plate([(0.17, 0.455), (0.3, 0.38), (0.29, 0.35), (0.19, 0.39), (0.12, 0.34), (0.1, 0.36)], s * 0.018, 0.009)
    side(linkage)
    F.add('alu', MB()).tube([V(-0.03, 0.44, 0.205), V(0.03, 0.44, 0.205)], 0.007, 8, smooth=1)

    # ---- the seat: one long, flat, firm seat, the stitched stripes along its top edges
    seat = lambda t: (lerp(0.105, 0.175, min(1.0, t * 2.2)) * (1 - 0.18 * max(0.0, t - 0.75) / 0.25), lerp(0.05, 0.075, min(1.0, t * 1.6)))
    SP = [V(0, SEAT_TOP - 0.03, 0.035), V(0, SEAT_TOP - 0.022, 0.12), V(0, SEAT_TOP - 0.03, 0.3), V(0, SEAT_TOP - 0.025, 0.5), V(0, SEAT_TOP - 0.01, 0.645)]
    m = F.add('seat', MB(), 0.0)
    m.sweep(SP, rrect(1, 1, 0.33, 4), smooth=6, ref=(1, 0, 0), scale=seat)
    def seat_y(z):  # the middle of the seat's section at z
        for a, b in zip(SP, SP[1:]):
            if a.z <= z <= b.z:
                return lerp(a.y, b.y, (z - a.z) / (b.z - a.z))
        return SP[-1].y
    for s in (-1, 1):
        for z in (0.16, 0.24, 0.32, 0.4):
            w, h = seat((z - 0.035) / 0.61)
            F.add('stripe', MB()).box((s * (w / 2 - 0.03), seat_y(z) + h / 2 + 0.0008, z), (0.026, 0.003, 0.04))
    F.add('black', MB(), 0.002).box((0, SEAT_TOP - 0.075, 0.36), (0.12, 0.03, 0.5))  # the seat base

    # ---- the subframe (black), the side panels under the seat, the back mudguard and tail light
    def sub(s):
        m = F.add('swing', MB(), 0.0)
        m.sweep([J(s) + V(-s * 0.004, 0.005, 0.0), V(s * 0.062, 0.775, 0.3), V(s * 0.046, 0.79, 0.6)], rrect(0.016, 0.026, 0.006), smooth=5, ref=(1, 0, 0))
        m.sweep([P(s) + V(-s * 0.004, 0.09, 0.03), V(s * 0.066, 0.62, 0.26), V(s * 0.055, 0.772, 0.44)], rrect(0.014, 0.022, 0.005), smooth=5, ref=(1, 0, 0))
        F.add('black', MB(), 0.003).side_plate([(0.06, 0.62), (0.06, 0.79), (0.38, 0.82), (0.44, 0.78), (0.28, 0.68)], s * 0.072, 0.006)
    side(sub)
    guard = lambda t: (lerp(0.15, 0.11, t), 1)
    m = F.add('black', MB(), 0.0)
    prof = [(math.sin(a) * 0.5, 0.03 * math.cos(a) - 0.03) for a in [lerp(-1.25, 1.25, k / 10) for k in range(11)]]
    prof = prof + [(u * 0.97, v - 0.005) for (u, v) in reversed(prof)]
    m.sweep([V(0, 0.79, 0.44), V(0, 0.81, 0.6), V(0, 0.84, 0.76), V(0, 0.875, 0.9)], prof, smooth=5, ref=(1, 0, 0), scale=guard)
    F.add('black', MB(), 0.002).box((0, 0.852, 0.882), (0.085, 0.035, 0.05), Matrix.Rotation(-0.15, 3, 'X'))  # the tail light's housing
    F.add('tail', MB()).box((0, TAIL.y, TAIL.z - 0.004), (0.07, 0.024, 0.008))

    # ---- footpegs (anodised, toothed) on black hangers; the folded side stand on the left
    def peg(s):
        F.add('black', MB(), 0.002).box(PEG + V(s * 0.085, 0.01, 0.0), (0.03, 0.06, 0.05))
        F.add('anod', MB(), 0.0015).box(PEG + V(s * 0.155, 0, 0), (0.11, 0.022, 0.05))
        m = F.add('anod', MB())
        for k in range(5):  # the teeth along both edges
            for e in (-1, 1):
                m.box(PEG + V(s * (0.11 + 0.022 * k), 0.014, e * 0.022), (0.008, 0.012, 0.006))
    side(peg)
    m = F.add('black', MB(), 0.0)
    m.tube([V(-0.095, 0.34, 0.08), V(-0.105, 0.31, 0.2), V(-0.11, 0.29, 0.33)], 0.011, 10, smooth=3)
    m.box((-0.11, 0.285, 0.345), (0.03, 0.012, 0.04))

    # ---- the chain (right side): round the gearbox sprocket and the back one
    m = F.add('anod', MB(), 0.0)
    c1, r1 = V(0.052, 0.375, 0.07), 0.036
    m.disc_ring(0.012, lambda a: r1 + 0.004 * (math.cos(13 * a) > 0), 0.049, 0.006, seg=52, c=(0, c1.y, c1.z))
    chain(F, c1, r1 + 0.004, RA + V(0.052, 0, 0), 0.1)
    return F


def chain(F, c1, r1, c2, r2):
    """Links (side plates) round two sprockets, along the outer tangents."""
    m = F.add('chain', MB(), 0.0)
    x = c1.x + 0.001
    a1 = Vector((c1.z, c1.y)); a2 = Vector((c2.z, c2.y))
    d = a2 - a1
    L = d.length
    u = d / L
    phi = math.asin((r1 - r2) / L)
    nrm = lambda t: Vector((-u.y, u.x)) * math.cos(t) + u * math.sin(t)
    # the loop as points round: top run, round the back sprocket, bottom run, round the front
    n_top, n_bot = nrm(phi), nrm(math.pi - phi) * 1
    n_bot = Vector((u.y, -u.x)) * math.cos(phi) + u * math.sin(phi)
    pts = []
    def arc(c, r, n0, n1, steps, cw):
        a0 = math.atan2(n0.y, n0.x); a1_ = math.atan2(n1.y, n1.x)
        if cw:
            while a1_ > a0:
                a1_ -= 2 * math.pi
        else:
            while a1_ < a0:
                a1_ += 2 * math.pi
        return [c + Vector((math.cos(lerp(a0, a1_, k / steps)), math.sin(lerp(a0, a1_, k / steps)))) * r for k in range(steps + 1)]
    pts += [a1 + n_top * r1, a2 + n_top * r2]
    pts += arc(a2, r2, n_top, n_bot, 24, True)[1:]
    pts += [a1 + n_bot * r1]
    pts += arc(a1, r1, n_bot, n_top, 10, True)[1:]
    # resample at the chain's pitch (12.7 mm)
    seg = []
    for p, q in zip(pts, pts[1:]):
        seg.append((p, q, (q - p).length))
    total = sum(s[2] for s in seg)
    n = int(total / 0.0127)
    step = total / n
    k, acc = 0, 0.0
    for i in range(n):
        t = i * step
        while k < len(seg) - 1 and acc + seg[k][2] < t:
            acc += seg[k][2]
            k += 1
        p, q, l = seg[k]
        w = (t - acc) / l if l else 0
        c = p.lerp(q, w)
        dirv = (q - p).normalized()
        M = Matrix.Rotation(math.atan2(-dirv.y, dirv.x), 3, 'X')  # (box z along the chain)
        wide = 0.017 if i % 2 else 0.013
        m.box(Vector((x, c.y, c.x)), (wide, 0.0095, 0.0155), M)


def steer_part():
    S = Part('surron_steer')
    pos = lambda t, off=0.0, x=0.0: HEAD + AX * t + FWD * off + V(x, 0, 0)
    leg_off = FORK_OFF
    # ---- the triple clamps
    for t, h in ((-0.035, 0.03), (0.205, 0.036)):
        m = S.add('black' if t > 0 else 'alu', MB(), 0.003)
        c = pos(t, leg_off * 0.55)
        M = Matrix.Rotation(RAKE, 3, 'X')
        m.box(c, (0.24, h, 0.075), M)
        m.tube([pos(t - h / 2 - 0.002), pos(t + h / 2 + 0.002)], 0.024, 16, smooth=1)
    S.add('alu', MB(), 0.001).tube([pos(-0.06), pos(-0.05)], 0.018, 12, smooth=1)  # the steering stem nut
    # ---- the upside-down forks: fat outer tubes in the clamps, slim stanchions down to the axle
    def leg(s):
        x = s * 0.085
        S.add('fork', MB(), 0.0).tube([pos(-0.065, leg_off, x), pos(0.43, leg_off, x)], 0.027, 18, smooth=1)
        m = S.add('alu', MB(), 0.0)
        m.tube([pos(0.41, leg_off, x), pos(0.44, leg_off, x)], 0.0295, 18, smooth=1)  # the seal holder
        m.tube([pos(-0.075, leg_off, x), pos(-0.06, leg_off, x)], 0.022, 14, smooth=1)  # the top caps
        S.add('chrome', MB()).tube([pos(0.43, leg_off, x), pos(FORK_LEN - 0.03, leg_off, x)], 0.0185, 16, smooth=1)
        # the fork guard over the stanchion's front, and the axle lug
        g = S.add('black', MB(), 0.0)
        prof = [(0.026 * math.cos(a), -0.026 * math.sin(a)) for a in [lerp(-0.4, math.pi + 0.4, k / 10) for k in range(11)]]
        prof = prof + [(u * 0.86, v * 0.86) for (u, v) in reversed(prof)]
        g.sweep([pos(0.47, leg_off + 0.004, x), pos(FORK_LEN - 0.09, leg_off + 0.004, x)], prof, smooth=1, ref=(1, 0, 0))
        S.add('black', MB(), 0.003).box(pos(FORK_LEN - 0.01, leg_off, x), (0.042, 0.1, 0.05), Matrix.Rotation(RAKE, 3, 'X'))
    side(leg)
    S.add('alu', MB()).tube([FA + V(-0.11, 0, 0), FA + V(0.11, 0, 0)], 0.008, 10, smooth=1)
    S.add('caliper', MB(), 0.003).box(FA + V(-0.058, 0.08, 0.05), (0.03, 0.06, 0.055), Matrix.Rotation(-0.7, 3, 'X'))  # (left, on the disc)

    # ---- the bars: MX bend on risers, grips, levers, the switchgear and a little display
    bc = pos(-0.035) + V(0, 0.05, 0.0)
    for s in (-1, 1):
        S.add('alu', MB(), 0.002).box(pos(-0.035) + V(s * 0.04, 0.028, 0.0), (0.03, 0.05, 0.035))
    bar = lambda s: [V(s * 0.392, 1.06, -0.268), V(s * 0.3, 1.058, -0.272), V(s * 0.2, 1.04, -0.285), V(s * 0.12, bc.y + 0.01, bc.z + 0.004), V(0, bc.y, bc.z)]
    m = S.add('black', MB(), 0.0)
    pts = bar(-1) + list(reversed(bar(1)))[1:]
    m.tube(pts, 0.011, 12, smooth=5)
    m.tube([V(-0.07, bc.y, bc.z), V(0.07, bc.y, bc.z)], 0.0145, 14, smooth=1)  # the fat middle (a tapered bar)
    def grip(s):
        g = S.add('grip', MB(), 0.0)
        prof = [(0.0145, 0.0), (0.0175, 0.008)] + [(0.0168 + 0.0012 * (k % 2), 0.012 + 0.0085 * k) for k in range(11)] + [(0.0185, 0.108), (0.0185, 0.114), (0.0, 0.114)]
        ax = V(s, 0, 0)
        ring_c = V(s * 0.282, 1.0592, -0.2715)
        R = []
        for (r, h) in prof:
            R.append([g.vert(ring_c + ax * h + V(0, r * math.cos(2 * math.pi * k / 16), r * math.sin(2 * math.pi * k / 16))) for k in range(16)])
        g.rings(R, caps=(False, False), flip=s < 0)
        S.add('anod', MB(), 0.001).tube([V(s * 0.396, 1.06, -0.268), V(s * 0.41, 1.06, -0.268)], 0.016, 14, smooth=1)  # bar-end plugs
        # the brake lever and its master cylinder (both levers are brakes on an electric bike)
        S.add('black', MB(), 0.002).box(V(s * 0.215, 1.065, -0.285), (0.05, 0.035, 0.04))
        S.add('black', MB(), 0.002).box(V(s * 0.215, 1.09, -0.278), (0.035, 0.022, 0.03))
        lv = S.add('anod', MB(), 0.0)
        lv.sweep([V(s * 0.215, 1.058, -0.305), V(s * 0.28, 1.052, -0.33), V(s * 0.36, 1.05, -0.335), V(s * 0.385, 1.05, -0.33)],
                 rrect(0.014, 0.007, 0.003), smooth=4, ref=(0, 1, 0))
        # the switch box (left) / the twist grip housing (right)
        S.add('black', MB(), 0.002).box(V(s * 0.262, 1.062, -0.274), (0.03, 0.04, 0.045))
    side(grip)
    S.add('black', MB(), 0.003).box(bc + V(0, 0.03, 0.0), (0.075, 0.018, 0.05), Matrix.Rotation(-0.6, 3, 'X'))  # the display
    S.add('lamp', MB()).box(bc + V(0, 0.04, 0.004), (0.058, 0.004, 0.036), Matrix.Rotation(-0.6, 3, 'X'))
    # brake hoses and wiring, down the left leg and into the head
    S.add('black', MB()).tube([V(-0.215, 1.07, -0.3), V(-0.17, 1.0, -0.37), pos(0.2, leg_off + 0.04, -0.1), pos(0.45, leg_off + 0.045, -0.115),
                                FA + V(-0.07, 0.13, 0.03), FA + V(-0.06, 0.1, 0.05)], 0.0045, 6, caps=True, smooth=5)
    S.add('black', MB()).tube([V(0.215, 1.07, -0.3), V(0.15, 0.99, -0.38), pos(0.12, 0.06, 0.05), pos(0.22, -0.02, 0.03)], 0.0045, 6, caps=True, smooth=5)
    S.add('black', MB()).tube([V(-0.262, 1.05, -0.28), V(-0.1, 0.98, -0.36), pos(0.15, 0.07, -0.03)], 0.0035, 6, caps=True, smooth=5)

    # ---- the number board with the headlight and an LED bar along its top
    def board_pt(a, b, out=0.0):  # a across, b down the axis, from the board's top middle
        return pos(-0.02 + b, 0.115 + out) + V(a, 0, 0)
    out = [(-0.1, 0.0), (0.1, 0.0), (0.11, 0.03), (0.085, 0.2), (0.03, 0.22), (-0.03, 0.22), (-0.085, 0.2), (-0.11, 0.03)]
    S.add('black', MB(), 0.003).plate(out, board_pt(0, 0), (1, 0, 0), AX, FWD, 0.012)
    S.add('black', MB(), 0.004).plate([(-0.075, 0.03), (0.075, 0.03), (0.07, 0.13), (-0.07, 0.13)], board_pt(0, 0, 0.01), (1, 0, 0), AX, FWD, 0.06)  # the lamp body
    S.add('lens', MB(), 0.002).plate([(-0.066, 0.04), (0.066, 0.04), (0.062, 0.12), (-0.062, 0.12)], board_pt(0, 0, 0.07), (1, 0, 0), AX, FWD, 0.006)
    S.add('black', MB(), 0.002).plate([(-0.082, -0.012), (0.082, -0.012), (0.082, 0.024), (-0.082, 0.024)], board_pt(0, 0, 0.012), (1, 0, 0), AX, FWD, 0.05)
    S.add('lamp', MB()).plate([(-0.076, -0.006), (0.076, -0.006), (0.076, 0.018), (-0.076, 0.018)], board_pt(0, 0, 0.062), (1, 0, 0), AX, FWD, 0.004)
    S.add('black', MB(), 0.002).plate([(-0.03, 0.14), (0.03, 0.14), (0.025, 0.2), (-0.025, 0.2)], board_pt(0, 0, 0.01), (1, 0, 0), AX, FWD, 0.01)  # (a vent below)

    # ---- the front mudguard, high under the bottom clamp, out over the tyre
    prof = [(math.sin(a) * 0.5, 0.032 * math.cos(a) - 0.032) for a in [lerp(-1.3, 1.3, k / 10) for k in range(11)]]
    prof = prof + [(u * 0.97, v - 0.005) for (u, v) in reversed(prof)]
    S.add('black', MB()).sweep([V(0, 0.6, -0.9), V(0, 0.665, -0.79), V(0, 0.705, -0.62), pos(0.235, 0.0) + V(0, 0.0, -0.05), pos(0.235, 0.0) + V(0, -0.01, 0.07)],
                               prof, smooth=5, ref=(1, 0, 0), scale=lambda t: (lerp(0.105, 0.12, t), 1))
    return S


def wheel_part(front):
    Wp = Part('surron_wheel_front' if front else 'surron_wheel_rear', FA if front else RA)
    c = FA if front else RA
    # ---- the tyre: a 70/100-19 knobbly carcass and its knobs
    prof = [(0.243, -0.026), (0.255, -0.034), (0.275, -0.0375), (0.291, -0.0345), (0.299, -0.026), (0.302, -0.012), (0.3025, 0.0),
            (0.302, 0.012), (0.299, 0.026), (0.291, 0.0345), (0.275, 0.0375), (0.255, 0.034), (0.243, 0.026), (0.24, 0.0)]
    Wp.add('tyre', MB()).lathe([(r, h) for (r, h) in prof], c=c, seg=64)
    knobs = Wp.add('tyre', MB())
    N = 44
    for k in range(N):
        a = 2 * math.pi * k / N
        rd, td = V(0, math.cos(a), math.sin(a)), V(0, -math.sin(a), math.cos(a))
        if k % 2 == 0:
            spots = [(0.0, 0.3005, 0.0, 0.021, 0.014)]                     # a centre knob
        else:
            spots = [(-0.0105, 0.3, 0.0, 0.012, 0.013), (0.0105, 0.3, 0.0, 0.012, 0.013)]  # a pair
        spots += [(s * 0.0295, 0.291, s * 0.55, 0.014, 0.015) for s in (-1, 1)] if k % 2 else [(s * 0.024, 0.2965, s * 0.3, 0.011, 0.012) for s in (-1, 1)]
        for (x, r, tilt, w, l) in spots:
            n = (rd * math.cos(tilt) + V(1, 0, 0) * math.sin(tilt)).normalized()
            base = c + V(x, 0, 0) + rd * r
            hgt = WHEEL_R - r + (0.0 if abs(tilt) < 0.1 else -0.004)
            Xa = V(1, 0, 0) - n * n.x
            Xa.normalize()
            M = Matrix((Xa, n, td)).transposed()
            knobs.box(base + n * (hgt / 2 - 0.001), (w, hgt, l), M, taper=0.85)
    # ---- the rim (a U-channel), the hub, the spokes and their nipples
    rim = [(0.236, -0.0235), (0.2525, -0.0245), (0.2525, -0.0195), (0.245, -0.0172), (0.2415, -0.006), (0.2415, 0.006), (0.245, 0.0172),
           (0.2525, 0.0195), (0.2525, 0.0245), (0.236, 0.0235), (0.2315, 0.0)]
    Wp.add('rim', MB()).lathe(rim, c=c, seg=72)
    hw = 0.055 if front else 0.06
    hub = [(0.012, -hw), (0.024, -hw), (0.026, -hw + 0.01), (0.03, -0.044), (0.05, -0.043), (0.05, -0.036), (0.03, -0.034), (0.03, 0.034),
           (0.05, 0.036), (0.05, 0.043), (0.03, 0.044), (0.026, hw - 0.01), (0.024, hw), (0.012, hw)]
    Wp.add('hub', MB(), 0.0).lathe(hub, c=c, seg=32)
    sp, nip = Wp.add('spoke', MB()), Wp.add('anod', MB())
    for i in range(36):
        s = 1 if i % 2 else -1
        ah = 2 * math.pi * i / 36
        ar = ah + (0.45 if (i // 2) % 2 else -0.45)
        h = c + V(s * 0.04, 0.042 * math.cos(ah), 0.042 * math.sin(ah))
        r = c + V(s * 0.008, 0.236 * math.cos(ar), 0.236 * math.sin(ar))
        sp.tube([h, r], 0.0019, 5, caps=False, smooth=1)
        d = (r - h).normalized()
        nip.tube([r - d * 0.012, r + d * 0.002], 0.0034, 6, caps=True, smooth=1)
    # ---- the disc (left) on an anodised carrier; the back wheel's sprocket (right)
    ro = 0.108 if front else 0.1
    x = -0.058 if front else -0.064
    Wp.add('rotor', MB()).disc_ring(0.072 if front else 0.066, lambda a: ro + 0.0042 * math.cos(12 * a), x - 0.002, 0.004, seg=120, c=(0, c.y, c.z))
    car = Wp.add('anod' if front else 'hub', MB(), 0.0)
    car.disc_ring(0.03, lambda a: 0.04, x, 0.006, seg=24, c=(0, c.y, c.z))
    for k in range(6):
        a = 2 * math.pi * k / 6 + 0.25
        car.box(c + V(x + 0.003, 0.058 * math.cos(a), 0.058 * math.sin(a)), (0.006, 0.04, 0.011), Matrix.Rotation(a, 3, 'X'))
    holes = Wp.add('black', MB())
    for k in range(18):  # the drillings round the disc
        a = 2 * math.pi * k / 18
        rr = (ro + 0.073) / 2 + 0.006 * (k % 2)
        for xx in (x - 0.0025, x + 0.0025):
            holes.box(c + V(xx, rr * math.cos(a), rr * math.sin(a)), (0.0008, 0.006, 0.006))
    if not front:
        spr = Wp.add('anod', MB(), 0.0)
        teeth = 48
        tooth = lambda a: 0.098 + 0.007 * max(0.0, math.cos(teeth * a / 2) ** 2 * 2 - 1) + 0.0035
        spr.disc_ring(0.072, tooth, 0.05, 0.005, seg=teeth * 4, c=(0, c.y, c.z))
        spr.disc_ring(0.032, lambda a: 0.044, 0.05, 0.005, seg=24, c=(0, c.y, c.z))
        for k in range(5):
            a = 2 * math.pi * k / 5
            spr.box(c + V(0.0525, 0.058 * math.cos(a), 0.058 * math.sin(a)), (0.005, 0.034, 0.016), Matrix.Rotation(a, 3, 'X'))
        for k in range(5):  # the bolts
            a = 2 * math.pi * k / 5 + 0.6
            Wp.add('alu', MB()).tube([c + V(0.054, 0.038 * math.cos(a), 0.038 * math.sin(a)), c + V(0.06, 0.038 * math.cos(a), 0.038 * math.sin(a))], 0.0045, 6, smooth=1)
    return Wp


# ================================================================ export, renders
def export(objs, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_extras=True, export_yup=True, export_apply=False,
        export_materials='EXPORT', export_texcoords=False, export_normals=True, export_tangents=False, export_vertex_color='NONE',
        export_animations=False, export_cameras=False, export_lights=False)


def setup_render(samples=48):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    try:
        sc.eevee.taa_render_samples = samples
    except Exception:
        pass
    sc.view_settings.view_transform = 'AgX'
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = 'PNG'
    world = bpy.data.worlds.new('sky')
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    try:
        sky.sky_type = 'NISHITA'
        sky.sun_elevation = math.radians(45)
        sky.sun_rotation = math.radians(150)
    except Exception:
        pass
    nt.links.new(sky.outputs['Color'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 0.35
    sc.world = world
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 4.0
    sun.angle = math.radians(1.5)
    so = bpy.data.objects.new('sun', sun)
    sc.collection.objects.link(so)
    so.rotation_euler = (math.radians(45), 0, math.radians(150))
    # a paving-slab floor
    me = bpy.data.meshes.new('floor')
    me.from_pydata([(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)], [], [(0, 1, 2, 3)])
    fl = bpy.data.objects.new('floor', me)
    sc.collection.objects.link(fl)
    m = bpy.data.materials.new('floor')
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = lin('#9a9690')
    b.inputs['Roughness'].default_value = 0.9
    me.materials.append(m)
    cd = bpy.data.cameras.new('cam')
    cam = bpy.data.objects.new('cam', cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam


def shoot(cam, target, direction, dist, lens, path, w=1280, h=800):
    cam.data.lens = lens
    t = G(Vector(target))
    cam.location = t + G(Vector(direction)).normalized() * dist
    cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    rdir = argv[argv.index('--render') + 1] if '--render' in argv else None
    scheme = argv[argv.index('--scheme') + 1] if '--scheme' in argv else 'crowy'
    bpy.ops.wm.read_factory_settings(use_empty=True)
    parts = [frame_part(), steer_part(), wheel_part(True), wheel_part(False)]
    objs = [p.build(scheme) for p in parts]
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)
    if '--no-glb' not in argv:
        export(objs, OUT)
        print(f'CROW_SURRON {OUT} {tris} triangles {os.path.getsize(OUT)} bytes')
    if rdir:
        os.makedirs(rdir, exist_ok=True)
        cam = setup_render()
        shoot(cam, (0, 0.55, 0), (-1, 0.05, 0.0), 5.2, 50, os.path.join(rdir, 'surron-side.png'))
        shoot(cam, (0, 0.55, 0), (1, 0.05, 0.0), 5.2, 50, os.path.join(rdir, 'surron-right.png'))
        shoot(cam, (0, 0.55, -0.1), (-0.8, 0.35, -0.65), 4.6, 50, os.path.join(rdir, 'surron-34.png'))
        shoot(cam, (0, 0.6, 0.1), (0.7, 0.45, 0.75), 4.6, 50, os.path.join(rdir, 'surron-back34.png'))
        shoot(cam, (0, 0.95, -0.35), (-0.4, 0.6, -0.9), 1.6, 50, os.path.join(rdir, 'surron-front.png'))
        shoot(cam, (0.0, 0.5, 0.25), (1, 0.15, 0.1), 1.6, 50, os.path.join(rdir, 'surron-drive.png'))


main()
