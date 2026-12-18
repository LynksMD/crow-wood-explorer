"""
Crow Wood Explorer: builds the rigged, animated player characters in Blender from a small
spec per character, and renders their select-screen portraits.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python tools/blender/build_characters.py -- [id ...] [--contact DIR] [--face DIR] [--no-renders] [--blend]
    (or: npm run characters -- [id ...])

    id ...          characters to build (default: every assets/characters/<id>/model.json)
    --contact DIR   also render a contact sheet of animation frames to DIR/<id>_contact.png
    --face DIR      also render face close-ups (front, 3/4, side) to DIR/<id>-face-*.png
    --no-renders    skip portrait.png / fullbody.png (much faster when iterating on the rig)
    --blend         also save assets/characters/<id>/model.blend (for poking at in Blender)

Writes, per character:
    public/characters/<id>/model.glb      skinned mesh + skeleton + clips (what the game loads)
    public/characters/<id>/portrait.png   512x640, transparent, head and shoulders, 3/4 view
    public/characters/<id>/fullbody.png   512x1024, transparent, full body, 3/4 view
and prints one CROW_CHARACTER <id> {...} line each (triangles, clips, bytes). Exits non-zero
on a bad spec or a failed build.

---------------------------------------------------------------- spec: assets/characters/<id>/model.json
{
  "id":        "friend",                 required, must match the folder name: [a-z0-9_-]
  "name":      "Lano",                   required, display name
  "height":    1.85,                     metres, 1.0-2.3 (default 1.75); the model's bounding box
                                         height, hair included, is exactly this
  "build":     "average",                "slim" | "average" | "broad"
  "headScale": 1.0,                      0.8-1.3, cartoon head size (default 1.0)
  "notes":     "free text about the reference photos (ignored by the build)",
  "look": {
    "skin":  "#efc6ab",                  colours are "#rrggbb" (sRGB)
    "eyes":  "#7590a0",                  iris colour
    "brows": "#5a3a26",                  default: hair colour
    "lips":  "#b0645e",                  default: a darker shade of the skin
    "cheeks": null | "#e07a6e",          rosy cheeks (blush colour), or null
    "freckles": false,                   a dusting of freckles over the nose and cheeks; or a density 0-3
                                         (true = 1; above 1 they spread over the forehead, and onto bare
                                         legs, arms and hands too)
    "face": {                            optional; every field defaults to the plain cartoon face
      "jaw":     1.0,                    0.8-1.4, width of the lower face (higher = rounder, fuller cheeks)
      "eyes":    1.0,                    0.7-1.2, eye size
      "lids":    0.0,                    0-0.6, how far the upper lids come down (with a lash line)
      "brow":    null | { "arch": 0.5, "weight": 1.0 },   tapered, arched brows (arch 0-1, weight 0.5-1.6)
      "nose":    1.0,                    0.8-1.5, nose size (with nostril wings when set)
      "ears":    1.0,                    0.8-1.4, ear size
      "earsOut": 0.0,                    0-1, how far the ears stick out
      "smile":   "smile",                "smile" (closed) | "grin" (open, teeth showing) | "flat"
                                         | "smirk" (closed, lopsided: the right corner pulled up)
      "braces":  false                   train-track braces on a grin
    },
    "hair":  { "style": "short",         short | curly | long | buzz | bald | ponytail | bun | quiff | crop | mop
                                         (crop: short textured top, faded back and sides;
                                          mop: a short cut, close sides with the ears showing, the top combed
                                          into one smooth swoop from a right parting across the forehead)
               "color": "#5e3d27",
               "volume": 1.0,            0-2, how much the hair stands up (curly/quiff/short)
               "fringe": null },         "swept": a heavy fringe swept from a right parting across the
                                         forehead to the left brow (short/quiff; shows under a cap too)
    "beard": null | { "style": "stubble" | "short" | "full" | "moustache" | "goatee", "color": "#...",
                      "weight": 1.0,     0.3-1.5, thickness of the moustache line (0.4 = a wispy teenage one)
                      "width": 1.0 },    0.8-1.6, how far the moustache reaches (1.4 = out past the mouth corners)
    "glasses": null | { "color": "#2c2c31", "shape": "square" | "round" },
    "photoHead": null | { "dir": "photohead", "scale": 1.0 },
                                         a head built from photos (tools/photohead): <dir>/head.json (mesh) and
                                         <dir>/head.jpg (texture) replace the modelled head, face, hair and beard;
                                         sized to real proportions (scale 1.0 = as measured). Not with a hat or glasses.
    "real":  false,                      real proportions (a slim real-sized head and the "real" body) without a
                                         photo head: for someone whose face is covered (a balaclava)
    "hat":   null | { "style": "cap" | "beanie" | "balaclava", "color": "#...", "pompom": false,
                                         balaclava: knitted, over the whole head and neck, one slot for the eyes
                                         (ears, hair and beard hidden; the nose shows through it)
                      "patch": null | "#c8262c",     cap only: a coloured patch on the front of the crown
                      "embroidery": null | ["#wheels", "#rider", "#skin", "#bike"] },
                                         cap only: an embroidered motorbike and rider on the crown
    "outfit": {
      "top":      "tshirt" | "hoodie" | "shirt" | "blazer" | "jacket" | "puffer",
                                         puffer: an open quilted coat over the shirt (a zip top)
      "shirt":    "#a9cbee",             t-shirt / shirt colour (the layer under a blazer or jacket)
      "jacket":   "#1f2438",             hoodie / blazer / jacket / puffer colour
      "lining":   null | "#e8792b",      puffer only: the lining showing along the open front
      "trim":     null | "#c8262c",      jacket only: coloured piping down both sides of the zip
      "zip":      null | "#d8262e",      jacket only: a coloured zip (wide tape and a pull); default plain metal
      "openNeck": false,                 jacket only: unzipped a little, the shirt showing in a V at the throat
      "collar":   null | "high",         jacket only: a funnel collar zipped right up to the chin
      "quilted":  false,                 jacket only: a padded, stitch-quilted body (horizontal baffles) under a
                                         smooth yoke, the sleeves left smooth (a hybrid softshell)
      "sleevePatch": null | ["#...", "#..."],   jacket only: a small badge high on the left sleeve (colour, border)
      "chestZip": false,                 jacket only: a zipped pocket down the right chest
      "spaceDye": null,                  tshirt only: a space-dye marl, a list of streak colours (e.g. ["#1a1a1c", "#e6e6e4"])
                                         broken horizontal streaks all round the body and sleeves over the shirt colour
      "tab": null,                       tshirt only: a small woven tab on the left chest (e.g. "#e8742a")
      "livery":   null | {               jacket only: team-kit graphics on the front and right sleeve
                    "panel": "#1b1e2c",    a broad diagonal band from the right shoulder to the left hip
                    "stripes": "#d8262e",  a column of speed stripes down the right front, fading towards the chest
                    "logos": "#ecebe6",    sponsor lettering (rows of blocks) on the chest and right sleeve
                    "emblem": ["#d8262e", "#f0c02c"] },  a badge on the right shoulder, and accents in the lettering
      "fit":      "regular" | "baggy",   baggy: an oversized top, fuller in the body and sleeves and a little longer
      "hood":     null | "#8e9296",      puffer: the hood bunched behind the neck; jacket: a hood down, with
                                         this colour as its lining round the collar
      "tie":      null | "#7e1f2e",      shirt and blazer only
      "badge":    null | "#8a2432",      a crest on the left chest (blazer, jacket, hoodie, puffer)
      "legs":     "trousers" | "shorts",
      "trousers": "#2d2f33",             trousers or shorts colour
      "legStripe": null | "#d9dadc",     shorts only: a reflective strip up the outside seam from the hem
      "cuffs":    false,                 trousers only: slim joggers tapering to ribbed cuffs above the ankle (socks show)
      "logo":     null | "#f2f2f2",      trousers only: a small mark high on the left thigh (no maker's logo)
      "socks":    "#f2f2f2",             only seen with shorts
      "footwear": "shoes" | "trainers" | "boots",
      "shoes":    "#18181a",
      "soles":    "#f4f4f2",             default: white for trainers, dark for shoes/boots
      "accent":   null | "#ec5a26",      trainers: the side stripe; with toe, the lace-side bands and air units
      "toe":      null | "#2a2a2e"       trainers: a layered runner: a dark mudguard round the toe and base,
                                         graded side panels with wavy seams, white laces
      "pods":     false                  trainers: a chunky runner's sole of separate rubber pods (in "soles")
    }
  }
}

---------------------------------------------------------------- what's in the GLB (the game's contract)
  - glTF binary, +Y up, feet on y = 0, facing -Z (three.js), height in metres = spec height.
    (Built here in three.js coordinates and converted with G(): three (x, y, z) -> Blender
    (x, -z, y); the glTF exporter converts back, so three.js sees exactly these numbers.
    Character's right hand side is +X, front is -Z.)
  - One skinned mesh, one skeleton (bones listed in BONES), max 4 influences per vertex.
    Three materials: "Body" (matte, vertex colours), "Gloss" (eyes, frames, shoes...; vertex
    colours) and "Lens" (glasses, transparent; only if the character wears glasses). A photo
    head adds "Face" and "Hair" (one shared texture, UVs) and root extras "headScale": 1 (the
    game leaves the head bone at its real size instead of shrinking it).
  - Root node (an empty named after the id) extras:
      { "crow": { "kind": "character", "id", "name", "height", "forward": "-Z",
                  "clips": { "Walk": { "speed": 4.2, "loop": true }, "Run": { "speed": 8.5, ... }, ... },
                  "poses": { "Sit": { "seat": y }, "Slide": { "seat": y }, "Hang": { "grip": y } } } }
    seat = height of the seat surface under the character in the Sit/Slide pose; grip = height
    of the hands (bar) in Hang, both in metres from the root.
  - Clips (30 fps, in place, no root motion): Idle, Walk, Run (loops), Jump (take-off into an
    air pose; hold the last frame), Climb (0.6 s vault over a waist-high rail; the game moves
    the body over the rail, the clip only tucks the legs), Kick (0.5 s, right foot), Wave,
    Use (0.7 s reach: gates, doors, counters), poses for the playground (loops with a little
    breathing): Sit, Hang, Slide, Skate, Push, Crouch, and interaction loops the game plays at
    its own rate: Ladder (climbing, facing the frame), Bars (hand over hand), Crawl (hands and
    knees), Pull (hauling), Jiggle (a door handle).
  - Walk/Run are authored so the planted foot moves at exactly the clip's crow speed (the
    stride and cadence are worked out from this character's leg length).

Coordinate conventions in this file: THREE.js coordinates, metres, for a 1.75 m reference
person ("nominal"); everything is scaled to the spec height at the end.
"""
import bpy, json, math, os, re, sys, time
from mathutils import Vector, Matrix, Euler

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SPECS = os.path.join(ROOT, 'assets', 'characters')
OUT = os.path.join(ROOT, 'public', 'characters')
FPS = 30
WALK_SPEED, RUN_SPEED = 4.2, 8.5

HAIR_STYLES = ('short', 'curly', 'long', 'buzz', 'bald', 'ponytail', 'bun', 'quiff', 'crop', 'mop')
TOPS = ('tshirt', 'hoodie', 'shirt', 'blazer', 'jacket', 'puffer')
LEGS = ('trousers', 'shorts')
FOOTWEAR = ('shoes', 'trainers', 'boots')
BUILDS = {'slim': 0.88, 'average': 1.0, 'broad': 1.14}
BEARDS = ('stubble', 'short', 'full', 'moustache', 'goatee')
HATS = ('cap', 'beanie', 'balaclava')
BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head',
         'shoulder_L', 'upper_arm_L', 'forearm_L', 'hand_L',
         'shoulder_R', 'upper_arm_R', 'forearm_R', 'hand_R',
         'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']
LOOP_CLIPS = ('Idle', 'Walk', 'Run', 'Sit', 'Hang', 'Slide', 'Skate', 'Push', 'Crouch', 'Ladder', 'Bars', 'Crawl', 'Pull', 'Jiggle')


class SpecError(Exception):
    pass


# ================================================================ small helpers
def G(p):
    """three.js (x, y-up, z-back) -> Blender (x, y-front... i.e. -z, z-up)."""
    return Vector((p[0], -p[2], p[1]))


def hexrgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def to_hex(c):
    return '#' + ''.join('%02x' % max(0, min(255, round(v * 255))) for v in c)


def shade(h, f):
    """Darken (f < 1) or lighten (f > 1, towards white) an sRGB hex colour."""
    c = hexrgb(h)
    if f <= 1:
        return to_hex([v * f for v in c])
    t = f - 1
    return to_hex([v + (1 - v) * t for v in c])


def mix(a, b, t):
    ca, cb = hexrgb(a), hexrgb(b)
    return to_hex([x + (y - x) * t for x, y in zip(ca, cb)])


def lin(h):
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in hexrgb(h)) + (1.0,)


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def rng(seed):
    s = [seed & 0xffffffff]

    def r():
        s[0] = (s[0] * 1664525 + 1013904223) & 0xffffffff
        return s[0] / 4294967296
    return r


def rigid(bone):
    return lambda p: {bone: 1.0}


def ystack(levels, bw):
    """levels: [(bone, y_from), ...] ascending in y (first y_from ignored). Smooth blend of
    half-width bw around each boundary."""
    def f(p):
        y = p.y
        for i in range(1, len(levels)):
            yb = levels[i][1]
            if abs(y - yb) < bw:
                t = smooth((y - (yb - bw)) / (2 * bw))
                return {levels[i - 1][0]: 1 - t, levels[i][0]: t}
        bone = levels[0][0]
        for b, yb in levels[1:]:
            if y >= yb:
                bone = b
        return {bone: 1.0}
    return f


def frame_from_normal(n, up=Vector((0, 1, 0))):
    """Rotation whose local -Z is n (outward) and local +Y is as close to `up` as possible."""
    z = -n.normalized()
    x = up.cross(z)
    if x.length < 1e-6:
        x = Vector((1, 0, 0))
    x.normalize()
    y = z.cross(x).normalized()
    return Matrix((x, y, z)).transposed()


def rot_z(a):
    return Matrix.Rotation(a, 3, 'Z')


# ================================================================ mesh builder (three.js coordinates)
class MeshBuilder:
    def __init__(self):
        self.verts = []      # Vector (three coords)
        self.weights = []    # dict bone -> w
        self.faces = []      # (idx tuple, colour hex, surface, smooth)

    def vert(self, p, w):
        self.verts.append(Vector(p))
        self.weights.append(w(Vector(p)) if callable(w) else dict(w))
        return len(self.verts) - 1

    def face(self, idx, col, surf, sm, ref):
        pts = [self.verts[i] for i in idx]
        n = Vector((0, 0, 0))
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            n += Vector(((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y)))
        c = sum(pts, Vector()) / len(pts)
        if n.dot(c - Vector(ref)) < 0:
            idx = tuple(reversed(idx))
        col = col(c) if callable(col) else col
        if col is None:
            return
        self.faces.append((tuple(idx), col, surf, sm))

    # ---- primitives
    def ellipsoid(self, c, r, col, w, seg=12, rings=8, M=None, keep=None, surf='matte', sm=True, shape=None):
        """Ellipsoid with radii r round c, rotated by M (3x3). keep(d) culls faces by the unit
        direction d of their centre; shape(d) -> (sx, sy, sz) multiplies the radii per vertex."""
        c = Vector(c)
        M = M or Matrix.Identity(3)
        dirs = {}

        def V(i, j):
            key = (i, j % seg if 0 < i < rings else 0)
            if key not in dirs:
                ph = math.pi * key[0] / rings
                th = 2 * math.pi * key[1] / seg
                d = Vector((math.sin(ph) * math.cos(th), math.cos(ph), math.sin(ph) * math.sin(th)))
                dirs[key] = d
            return key

        cache = {}

        def idx(key):
            if key not in cache:
                d = dirs[key]
                s = shape(d) if shape else (1, 1, 1)
                loc = Vector((d.x * r[0] * s[0], d.y * r[1] * s[1], d.z * r[2] * s[2]))
                cache[key] = self.vert(c + M @ loc, w)
            return cache[key]

        for i in range(rings):
            for j in range(seg):
                if i == 0:
                    ks = [V(0, 0), V(1, j + 1), V(1, j)]
                elif i == rings - 1:
                    ks = [V(i, j), V(i, j + 1), V(rings, 0)]
                else:
                    ks = [V(i, j), V(i, j + 1), V(i + 1, j + 1), V(i + 1, j)]
                if keep:
                    dc = sum((dirs[k] for k in ks), Vector()).normalized()
                    if not keep(dc):
                        continue
                self.face([idx(k) for k in ks], col, surf, sm, c)

    def tube(self, rings, col, w, seg=10, caps=(None, None), surf='matte', sm=True):
        """rings: [(centre, U, V, ru, rv)]. caps: None (open), 'flat' or a pole point."""
        R = []
        for ring in rings:
            cc, U, Vv, ru, rv = ring[:5]
            ex = 2.0 / ring[5] if len(ring) > 5 else 1.0  # optional superellipse exponent n (2 = ellipse, more = squarer)
            cc, U, Vv = Vector(cc), Vector(U), Vector(Vv)

            def sq(t, ex=ex):
                return t if ex == 1.0 else math.copysign(abs(t) ** ex, t)
            R.append([self.vert(cc + U * (ru * sq(math.cos(2 * math.pi * k / seg))) + Vv * (rv * sq(math.sin(2 * math.pi * k / seg))), w)
                      for k in range(seg)])
        for a in range(len(R) - 1):
            ref = (Vector(rings[a][0]) + Vector(rings[a + 1][0])) / 2
            for k in range(seg):
                k2 = (k + 1) % seg
                self.face([R[a][k], R[a][k2], R[a + 1][k2], R[a + 1][k]], col, surf, sm, ref)
        for end, cap in ((0, caps[0]), (-1, caps[1])):
            if cap is None:
                continue
            cc = Vector(rings[end][0])
            if isinstance(cap, str):
                pole = self.vert(cc, w)
                inward = Vector(rings[1 if end == 0 else -2][0])
                ref = inward
            else:
                pole = self.vert(Vector(cap), w)
                ref = cc
            for k in range(seg):
                self.face([R[end][k], R[end][(k + 1) % seg], pole], col, surf, sm if not isinstance(cap, str) else False, ref)

    def lathe_y(self, prof, col, w, seg=12, caps=(None, None), surf='matte', sm=True, x0=0.0, z0=0.0):
        """Vertical tube: prof [(y, rx, rz, cz[, n])], rings horizontal (n: superellipse exponent)."""
        rings = [((x0, p[0], z0 + p[3]), (1, 0, 0), (0, 0, 1), p[1], p[2]) + tuple(p[4:5]) for p in prof]
        self.tube(rings, col, w, seg, caps, surf, sm)

    def pipe(self, pts, r, col, w, seg=6, closed=False, caps=True, surf='matte', sm=True):
        pts = [Vector(p) for p in pts]
        n = len(pts)
        rs = r if isinstance(r, (list, tuple)) else [r] * n
        rings = []
        for i, p in enumerate(pts):
            if closed:
                t = pts[(i + 1) % n] - pts[i - 1]
            else:
                t = pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]
            t.normalize()
            ref = Vector((0, 1, 0)) if abs(t.y) < 0.9 else Vector((1, 0, 0))
            U = t.cross(ref).normalized()
            Vv = t.cross(U).normalized()
            rings.append((p, U, Vv, rs[i], rs[i]))
        if closed:
            rings.append(rings[0])
            self.tube(rings, col, w, seg, (None, None), surf, sm)
        else:
            self.tube(rings, col, w, seg, (pts[0] - (pts[1] - pts[0]).normalized() * rs[0] * 0.6,
                                           pts[-1] + (pts[-1] - pts[-2]).normalized() * rs[-1] * 0.6) if caps else (None, None), surf, sm)

    def box(self, c, size, col, w, M=None, surf='matte'):
        c = Vector(c)
        M = M or Matrix.Identity(3)
        hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
        P = [self.vert(c + M @ Vector((sx * hx, sy * hy, sz * hz)), w)
             for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
        I = lambda sx, sy, sz: P[(sx > 0) * 4 + (sy > 0) * 2 + (sz > 0)]
        for quad in (
            [I(-1, -1, -1), I(-1, 1, -1), I(-1, 1, 1), I(-1, -1, 1)], [I(1, -1, -1), I(1, 1, -1), I(1, 1, 1), I(1, -1, 1)],
            [I(-1, -1, -1), I(1, -1, -1), I(1, -1, 1), I(-1, -1, 1)], [I(-1, 1, -1), I(1, 1, -1), I(1, 1, 1), I(-1, 1, 1)],
            [I(-1, -1, -1), I(1, -1, -1), I(1, 1, -1), I(-1, 1, -1)], [I(-1, -1, 1), I(1, -1, 1), I(1, 1, 1), I(-1, 1, 1)]):
            self.face(quad, col, surf, False, c)

    def grid(self, fn, nu, nv, col, w, ref_fn, surf='matte', sm=True):
        """A patch: fn(u, v) -> point, u, v in [0, 1]; ref_fn(point) -> a point behind the patch."""
        P = [[self.vert(fn(i / nu, j / nv), w) for j in range(nv + 1)] for i in range(nu + 1)]
        for i in range(nu):
            for j in range(nv):
                q = [P[i][j], P[i + 1][j], P[i + 1][j + 1], P[i][j + 1]]
                c = sum((self.verts[k] for k in q), Vector()) / 4
                self.face(q, col, surf, sm, ref_fn(c))

    def disc(self, c, M, rx, ry, col, w, seg=12, surf='lens'):
        c = Vector(c)
        ctr = self.vert(c, w)
        ring = [self.vert(c + M @ Vector((rx * math.cos(2 * math.pi * k / seg), ry * math.sin(2 * math.pi * k / seg), 0)), w)
                for k in range(seg)]
        ref = c + M @ Vector((0, 0, 1))  # behind (local +z is inwards)
        for k in range(seg):
            self.face([ctr, ring[k], ring[(k + 1) % seg]], col, surf, False, ref)


# ================================================================ spec
def load_spec(cid):
    path = os.path.join(SPECS, cid, 'model.json')
    if not os.path.exists(path):
        raise SpecError(f'{cid}: no spec at {path}')
    try:
        with open(path) as f:
            spec = json.load(f)
    except json.JSONDecodeError as e:
        raise SpecError(f'{cid}: {path} is not valid JSON: {e}')
    errs = []
    hexre = re.compile(r'^#[0-9a-fA-F]{6}$')

    def colour(obj, key, where, required=False):
        v = obj.get(key) if isinstance(obj, dict) else None
        if v is None:
            if required:
                errs.append(f'{where}.{key} is required')
            return
        if not isinstance(v, str) or not hexre.match(v):
            errs.append(f'{where}.{key} must be a "#rrggbb" colour, got {v!r}')

    def choice(obj, key, opts, where):
        v = obj.get(key)
        if v is not None and v not in opts:
            errs.append(f'{where}.{key} must be one of {", ".join(opts)}; got {v!r}')

    if spec.get('id') != cid:
        errs.append(f'id must be "{cid}" (the folder name), got {spec.get("id")!r}')
    if not re.match(r'^[a-z0-9][a-z0-9_-]*$', cid):
        errs.append('id must be lower-case letters, digits, - and _')
    if not isinstance(spec.get('name'), str) or not spec['name'].strip():
        errs.append('name is required')
    h = spec.get('height', 1.75)
    if not isinstance(h, (int, float)) or not 1.0 <= h <= 2.3:
        errs.append(f'height must be a number of metres between 1.0 and 2.3, got {h!r}')
    choice(spec, 'build', tuple(BUILDS), 'spec')
    hs = spec.get('headScale', 1.0)
    if not isinstance(hs, (int, float)) or not 0.8 <= hs <= 1.3:
        errs.append(f'headScale must be between 0.8 and 1.3, got {hs!r}')
    look = spec.get('look')
    if not isinstance(look, dict):
        errs.append('look is required (an object)')
        look = {}
    colour(look, 'skin', 'look', True)
    for k in ('eyes', 'brows', 'lips', 'cheeks'):
        colour(look, k, 'look')
    fr = look.get('freckles', False)
    if not isinstance(fr, bool) and not (isinstance(fr, (int, float)) and 0 <= fr <= 3):
        errs.append(f'look.freckles must be true, false or a density from 0 to 3, got {fr!r}')
    F = look.get('face')
    if F is not None:
        if not isinstance(F, dict):
            errs.append('look.face must be an object or null')
            F = {}
        for k, lo, hi in (('jaw', 0.8, 1.4), ('eyes', 0.7, 1.2), ('lids', 0, 0.6), ('nose', 0.8, 1.5), ('ears', 0.8, 1.4), ('earsOut', 0, 1)):
            v = F.get(k)
            if v is not None and (not isinstance(v, (int, float)) or not lo <= v <= hi):
                errs.append(f'look.face.{k} must be between {lo} and {hi}, got {v!r}')
        choice(F, 'smile', ('smile', 'grin', 'flat', 'smirk'), 'look.face')
        if not isinstance(F.get('braces', False), bool):
            errs.append('look.face.braces must be true or false')
        b = F.get('brow')
        if b is not None:
            if not isinstance(b, dict):
                errs.append('look.face.brow must be an object or null')
            else:
                for k, lo, hi in (('arch', 0, 1), ('weight', 0.5, 1.6)):
                    v = b.get(k)
                    if v is not None and (not isinstance(v, (int, float)) or not lo <= v <= hi):
                        errs.append(f'look.face.brow.{k} must be between {lo} and {hi}, got {v!r}')
    hair = look.get('hair') or {}
    if not isinstance(hair, dict):
        errs.append('look.hair must be an object')
        hair = {}
    choice(hair, 'style', HAIR_STYLES, 'look.hair')
    choice(hair, 'fringe', ('swept',), 'look.hair')
    colour(hair, 'color', 'look.hair', hair.get('style', 'short') != 'bald')
    vol = hair.get('volume', 1.0)
    if not isinstance(vol, (int, float)) or not 0 <= vol <= 2:
        errs.append('look.hair.volume must be between 0 and 2')
    for key, opts in (('beard', BEARDS), ('hat', HATS)):
        v = look.get(key)
        if v is not None:
            if not isinstance(v, dict):
                errs.append(f'look.{key} must be an object or null')
            else:
                choice(v, 'style', opts, f'look.{key}')
                colour(v, 'color', f'look.{key}', key == 'hat')
                if key == 'hat':
                    colour(v, 'patch', 'look.hat')
                w = v.get('weight') if key == 'beard' else None
                if w is not None and (not isinstance(w, (int, float)) or not 0.3 <= w <= 1.5):
                    errs.append(f'look.beard.weight must be between 0.3 and 1.5, got {w!r}')
                bwid = v.get('width') if key == 'beard' else None
                if bwid is not None and (not isinstance(bwid, (int, float)) or not 0.8 <= bwid <= 1.6):
                    errs.append(f'look.beard.width must be between 0.8 and 1.6, got {bwid!r}')
    g = look.get('glasses')
    if g is not None:
        if not isinstance(g, dict):
            errs.append('look.glasses must be an object or null')
        else:
            colour(g, 'color', 'look.glasses')
            choice(g, 'shape', ('square', 'round'), 'look.glasses')
    o = look.get('outfit')
    if not isinstance(o, dict):
        errs.append('look.outfit is required (an object)')
        o = {}
    choice(o, 'top', TOPS, 'look.outfit')
    choice(o, 'legs', LEGS, 'look.outfit')
    choice(o, 'footwear', FOOTWEAR, 'look.outfit')
    for k in ('shirt', 'jacket', 'lining', 'hood', 'trim', 'zip', 'tie', 'badge', 'trousers', 'legStripe', 'socks', 'shoes', 'soles', 'accent', 'toe'):
        colour(o, k, 'look.outfit')
    choice(o, 'fit', ('regular', 'baggy'), 'look.outfit')
    choice(o, 'collar', ('high',), 'look.outfit')
    for k in ('quilted', 'chestZip', 'cuffs', 'pods'):
        if not isinstance(o.get(k, False), bool):
            errs.append(f'look.outfit.{k} must be true or false')
    colour(o, 'logo', 'look.outfit')
    sp = o.get('sleevePatch')
    if sp is not None and (not isinstance(sp, list) or len(sp) != 2 or not all(isinstance(c, str) and hexre.match(c) for c in sp)):
        errs.append('look.outfit.sleevePatch must be null or a list of two "#rrggbb" colours (badge, border)')
    if not isinstance(look.get('real', False), bool):
        errs.append('look.real must be true or false')
    if not isinstance(o.get('openNeck', False), bool):
        errs.append('look.outfit.openNeck must be true or false')
    sd = o.get('spaceDye')
    if sd is not None and (not isinstance(sd, list) or not 1 <= len(sd) <= 6
                           or not all(isinstance(c, str) and re.fullmatch(r'#[0-9a-fA-F]{6}', c) for c in sd)):
        errs.append('look.outfit.spaceDye must be null or a list of 1-6 "#rrggbb" colours')
    colour(o, 'tab', 'look.outfit')
    lv = o.get('livery')
    if lv is not None:
        if not isinstance(lv, dict):
            errs.append('look.outfit.livery must be an object or null')
        else:
            if o.get('top') != 'jacket':
                errs.append('look.outfit.livery is only for top "jacket"')
            for k in ('panel', 'stripes', 'logos'):
                colour(lv, k, 'look.outfit.livery')
            em = lv.get('emblem')
            if em is not None and (not isinstance(em, list) or len(em) != 2 or not all(isinstance(c, str) and hexre.match(c) for c in em)):
                errs.append('look.outfit.livery.emblem must be a list of two "#rrggbb" colours')
    hat = look.get('hat')
    if isinstance(hat, dict) and hat.get('embroidery') is not None:
        em = hat['embroidery']
        if not isinstance(em, list) or len(em) != 4 or not all(isinstance(c, str) and hexre.match(c) for c in em):
            errs.append('look.hat.embroidery must be a list of four "#rrggbb" colours (wheels, rider, skin, bike)')
    if o.get('top', 'tshirt') in ('hoodie', 'blazer', 'jacket', 'puffer') and not o.get('jacket'):
        errs.append(f'look.outfit.jacket (colour) is required for top "{o.get("top")}"')
    if o.get('top', 'tshirt') in ('tshirt', 'shirt', 'blazer', 'jacket', 'puffer') and not o.get('shirt'):
        errs.append(f'look.outfit.shirt (colour) is required for top "{o.get("top", "tshirt")}"')
    ph = look.get('photoHead')
    if ph is not None:
        if not isinstance(ph, dict) or not isinstance(ph.get('dir'), str) or not re.fullmatch(r'[a-z0-9_-]+', ph['dir']):
            errs.append('look.photoHead must be null or { "dir": "<folder next to model.json>", "scale": 1.0 }')
        else:
            d = os.path.join(SPECS, cid, ph['dir'])
            for f in ('head.json', 'head.jpg'):
                if not os.path.exists(os.path.join(d, f)):
                    errs.append(f'look.photoHead: {d}/{f} is missing (make it with tools/photohead, see docs/characters.md)')
            sc = ph.get('scale', 1.0)
            if not isinstance(sc, (int, float)) or not 0.8 <= sc <= 1.25:
                errs.append(f'look.photoHead.scale must be between 0.8 and 1.25, got {sc!r}')
            if look.get('hat') or look.get('glasses'):
                errs.append('look.photoHead can\'t be combined with a hat or glasses yet')
    if errs:
        raise SpecError(f'{cid}: bad spec {path}:\n  - ' + '\n  - '.join(errs))
    return spec


# ================================================================ body layout
class Body:
    """Joint positions and body measurements for a spec (nominal 1.75 m units)."""

    def __init__(self, spec):
        self.spec = spec
        self.wx = BUILDS[spec.get('build', 'average')]
        self.wz = 1 + (self.wx - 1) * 0.7
        self.limb = 1 + (self.wx - 1) * 0.8
        lk = spec.get('look') or {}
        self.real = bool(lk.get('photoHead') or lk.get('real'))
        self.realHead = bool(lk.get('real')) and not lk.get('photoHead')  # a modelled head at real size
        if self.real:  # a real-size head wants real body proportions, not the cartoon's
            self.wx *= 0.9
            self.limb *= 0.9
        self.hs = spec.get('headScale', 1.0)
        self.jaw = ((spec.get('look') or {}).get('face') or {}).get('jaw', 1.0)
        wx, wz = self.wx, self.wz
        # torso profile (y, rx, rz, cz); front is -z
        T = [(0.775, 0.10, 0.066, 0.0), (0.82, 0.15, 0.094, 0.0), (0.88, 0.17, 0.108, 0.0), (0.93, 0.172, 0.114, 0.0), (0.98, 0.165, 0.112, -0.004),
             (1.06, 0.168, 0.114, -0.008), (1.16, 0.176, 0.12, -0.01), (1.24, 0.184, 0.118, -0.01), (1.30, 0.20, 0.108, -0.004),
             (1.35, 0.182, 0.094, 0.0), (1.39, 0.135, 0.076, 0.0), (1.415, 0.075, 0.06, 0.0)]
        if self.real:  # measured-man shape: slimmer waist, a sloping trapezius out to the shoulder point
            k = BUILDS[spec.get('build', 'average')]
            kz = 1 + (k - 1) * 0.7
            # (the outside of a loose tee: straight down from the chest, no waist; shoulders sloping off the neck)
            T = [(0.775, 0.09, 0.066, 0.0), (0.82, 0.138, 0.09, 0.0), (0.86, 0.15, 0.098, 0.0), (0.875, 0.158, 0.105, 0.0),
                 (0.93, 0.156, 0.106, 0.0), (1.0, 0.154, 0.106, -0.004), (1.08, 0.155, 0.108, -0.008), (1.16, 0.158, 0.11, -0.01),
                 (1.24, 0.162, 0.106, -0.01), (1.275, 0.163, 0.10, -0.006), (1.30, 0.155, 0.093, -0.003), (1.325, 0.132, 0.083, 0.0),
                 (1.35, 0.104, 0.073, 0.004), (1.366, 0.082, 0.066, 0.006), (1.376, 0.066, 0.058, 0.006)]
            wx, wz = k, kz
        self.torso = [(y, rx * wx, rz * wz, cz) for (y, rx, rz, cz) in T]
        self.collarY = 1.368 if self.real else 1.405  # crew neck (real: front at the notch, rising to the nape)
        o = (spec.get('look') or {}).get('outfit') or {}
        self.baggy = o.get('fit') == 'baggy'
        if self.baggy:  # an oversized top: fuller through the body, easing off towards the hips and neck
            def bag(y):
                return 1 + 0.08 * smooth(min(1.0, max(0.0, (y - 0.84) / 0.1))) * smooth(min(1.0, max(0.0, (1.37 - y) / 0.08)))
            self.torso = [(y, rx * bag(y), rz * (1 + (bag(y) - 1) * 1.3), cz) for (y, rx, rz, cz) in self.torso]
        self.arm_r = 0.058 * self.limb * (0.88 if self.real else 1.0)  # (real: a slim arm inside a loose sleeve)
        self.ankle, self.knee, self.hip = 0.085, 0.47, 0.86
        self.hipX = 0.095 * wx
        self.hipsY, self.spineY, self.chestY, self.neckY, self.headY = 0.90, 1.02, 1.20, 1.38, 1.47
        self.shY, self.elbow, self.wrist, self.handTip = 1.315, 1.06, 0.83, 0.71
        # (real proportions: the arm hangs from the shoulder point, its cap rounding off the trapezius)
        self.shX = 0.14 * BUILDS[spec.get('build', 'average')] if self.real else self.prof(1.16)[1] + self.arm_r + 0.012
        self.thigh_r = 0.086 * self.limb
        # head: ellipsoid sitting on the neck, chin at 1.43
        hs = self.hs
        self.hr = Vector((0.135, 0.16, 0.145)) * hs
        if self.realHead:  # a real head: ~16 cm wide, 23 cm chin to crown, 20 cm deep; features at real size
            self.hs = hs = 0.62
            self.hr = Vector((0.083, 0.114, 0.1))
        self.hc = Vector((0, 1.43 + self.hr.y, 0.0))

    def prof(self, y):
        """(y, rx, rz, cz) of the torso at height y (linear interpolation)."""
        T = self.torso
        if y <= T[0][0]:
            return T[0]
        for a, b in zip(T, T[1:]):
            if a[0] <= y <= b[0]:
                t = (y - a[0]) / (b[0] - a[0])
                return (y, lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t))
        return T[-1]

    def sn(self, y):
        """Superellipse exponent of the torso at height y: the real tee squares off across the shoulders."""
        if not self.real:
            return 2.0
        return 2.0 + 0.6 * smooth(min(1.0, max(0.0, (y - 1.12) / 0.12))) - 0.4 * smooth(min(1.0, max(0.0, (y - 1.3) / 0.05)))

    def tilt(self, y):
        """Forward tilt (radians) of the real tee's rings near the neck: a crew neck sits low at the front, up at the nape."""
        return math.radians(16) * smooth(min(1.0, max(0.0, (y - 1.31) / 0.04))) if self.real else 0.0

    def front_z(self, x, y, lift=0.0):
        _, rx, rz, cz = self.prof(y)
        n = self.sn(y)
        q = max(0.0, 1 - abs(x / rx) ** n) ** (1 / n)
        return cz - rz * q - lift

    def torso_point(self, x, y, lift=0.0):
        return Vector((x, y, self.front_z(x, y, lift)))

    def torso_w(self):
        return ystack([('hips', 0), ('spine', self.spineY), ('chest', self.chestY)], 0.07)

    # head surface: param direction d on the unit sphere -> point on the (shaped) head
    def head_shape(self, d):
        t = max(0.0, -d.y)
        if self.realHead:
            # a real skull: a round cranium, fuller at the back; the face flatter, cheekbones under the
            # eyes, then the jaw narrowing to the chin; the top a touch flatter
            back = max(0.0, d.z)
            cheek = math.exp(-((d.y + 0.12) / 0.16) ** 2) * max(0.0, -d.z)
            sx = 1 - 0.3 * t ** 1.6 + 0.05 * cheek
            sy = 1 - 0.05 * max(0.0, d.y) ** 2
            sz = (1 + 0.1 * back * (1 - t)) if d.z > 0 else (1 - 0.07 * (1 - t) * max(0.0, d.y + 0.3) + 0.04 * t)
            return (sx, sy, sz)
        return (1 - (0.16 - 0.3 * (self.jaw - 1)) * t * t, 1.0, (1 + 0.06 * t) if d.z < 0 else 1.0)

    def head_point(self, d, off=0.0):
        s = self.head_shape(d)
        r = self.hr
        return self.hc + Vector((d.x * (r.x * s[0] + off), d.y * (r.y * s[1] + off), d.z * (r.z * s[2] + off)))

    def head_normal(self, d):
        s = self.head_shape(d)
        r = self.hr
        return Vector((d.x / (r.x * s[0]) ** 2 * r.x * s[0], d.y / (r.y * s[1]), d.z / (r.z * s[2]))).normalized()

    def face_at(self, u, v, lift=0.0):
        """Front of the head at parametric (u right, v up) in [-1, 1]: (point, outward normal, frame)."""
        dz = -math.sqrt(max(0.0, 1 - u * u - v * v))
        d = Vector((u, v, dz))
        n = self.head_normal(d)
        return self.head_point(d) + n * lift, n, frame_from_normal(n)


# ================================================================ the model
def build_mesh(spec, B):
    m = MeshBuilder()
    look = spec['look']
    o = look.get('outfit', {})
    skin = look['skin']
    top = o.get('top', 'tshirt')
    shirt = o.get('shirt') or '#ffffff'
    jacket = o.get('jacket') or shirt
    trousers = o.get('trousers') or '#2f3b52'
    legs = o.get('legs', 'trousers')
    footwear = o.get('footwear', 'trainers')
    shoes = o.get('shoes') or ('#f2f2f2' if footwear == 'trainers' else '#1b1b1d')
    soles = o.get('soles') or ('#f4f4f2' if footwear == 'trainers' else shade(shoes, 0.6))
    socks = o.get('socks') or '#f2f2f2'
    hair = look.get('hair') or {'style': 'bald'}
    hcol = hair.get('color') or '#3a2a1e'
    hstyle = hair.get('style', 'short')
    vol = hair.get('volume', 1.0)
    brows = look.get('brows') or shade(hcol, 0.85)
    lips = look.get('lips') or mix(shade(skin, 0.72), '#a04040', 0.35)
    outer = jacket if top in ('hoodie', 'blazer', 'jacket', 'puffer') else shirt  # torso / sleeve colour
    hs = B.hs
    tw = B.torso_w()

    # ---------------------------------------------------------------- torso
    hem = {'tshirt': 0.93, 'hoodie': 0.90, 'shirt': 0.97, 'blazer': 0.86, 'jacket': 0.91, 'puffer': 0.87}[top]
    if B.real and top == 'tshirt':
        hem = 0.875  # a long tee, down over the top of the jeans
    if B.baggy:
        hem -= 0.035  # an oversized top comes down further
    ys = sorted(set([p[0] for p in B.torso] + [hem, 1.0, 1.1, 1.2, 0.94]))
    prof = [B.prof(y) for y in ys if y >= B.torso[0][0]]

    def torso_col(c):
        return outer if c.y > hem else trousers

    cloth = B.real and top == 'tshirt'  # real clothes: knitted marl tee and denim jeans as textures (cloth_textures)
    if cloth:
        m.uv = getattr(m, 'uv', {})
        f0 = len(m.faces)
        m.lathe_y([(0.775, 0.09, 0.066, 0.0), (0.82, 0.138, 0.09, 0.0), (0.86, 0.148, 0.097, 0.0), (0.905, 0.146, 0.098, 0.0)], '#ffffff', tw,
                  seg=20, caps=((0, 0.785, 0.004), None), surf='jeans')
        uv_faces(m, f0, lambda p: (math.atan2(p.z, abs(p.x)) / (2 * math.pi), p.y / 0.97), 1.0)
        f0 = len(m.faces)
        tp = [B.prof(y) + (B.sn(y),) for y in sorted(set([p[0] for p in B.torso] + [1.2, 1.27, 1.335])) if hem <= y <= B.collarY]
        m.tube([((0, p[0], p[3]), (1, 0, 0), (0, math.sin(B.tilt(p[0])), math.cos(B.tilt(p[0]))), p[1], p[2], p[4]) for p in tp], '#ffffff', tw,
               seg=28, caps=(None, (0, B.collarY + 0.006, 0.006)), surf='tee')
        uv_faces(m, f0, lambda p: (math.atan2(p.z, p.x) / (2 * math.pi), p.y / TEE_TILE), 2.0)
    else:
        m.lathe_y(prof, torso_col, tw, seg=20, caps=((0, 0.785, 0.004), (0, B.torso[-1][0] + 0.01, 0)))
    # neck
    if B.real:  # a real neck: as wide as the jaw, flaring into the shoulders (same skin as the photo head's edge)
        m.lathe_y([(1.33, 0.072, 0.066, 0.008), (1.365, 0.061, 0.06, 0.006), (1.40, 0.055, 0.056, 0.004), (1.44, 0.053, 0.055, 0.004),
                   (1.50, 0.052, 0.054, 0.004)], skin, ystack([('chest', 0), ('neck', 1.40)], 0.03), seg=14, caps=(None, None))
    else:
        m.lathe_y([(1.36, 0.052, 0.05, 0.006), (1.44, 0.05, 0.048, 0.006), (1.50, 0.05, 0.048, 0.004)], skin,
                  ystack([('chest', 0), ('neck', 1.40)], 0.03), seg=10, caps=(None, None))

    def ring_at(y, off, r, col, w=None, seg=6, front_gap=None):
        _, rx, rz, cz = B.prof(y)
        n = 24
        pts = [(math.cos(2 * math.pi * k / n) * (rx + off), y, cz + math.sin(2 * math.pi * k / n) * (rz + off)) for k in range(n)]
        m.pipe(pts, r, col, w or tw, seg=seg, closed=True)

    def decal(fn, nu, nv, col, lift, surf='matte', w=None):
        """Patch on the torso front: fn(u, v) -> (x, y)."""
        def P(u, v):
            x, y = fn(u, v)
            return B.torso_point(x, y, lift)
        m.grid(P, nu, nv, col, w or tw, lambda c: Vector((0, c.y, B.prof(c.y)[3])), surf=surf)

    def button(x, y, col, r=0.011):
        p = B.torso_point(x, y, 0.002)
        m.ellipsoid(p, (r, r, r * 0.5), col, tw, seg=8, rings=4, surf='gloss')

    def fit_x(x, y, k=0.9):
        """Keep a decal point on the front of the torso (inside k of its half-width)."""
        rx = B.prof(y)[1] * k
        return max(-rx, min(rx, x))

    def lettering(cx, y, width, h, col, lift, letters=5, seed=1):
        """A line of sponsor lettering: a row of small blocks of slightly uneven widths, centred on cx."""
        R = rng(seed)
        ws = [0.7 + 0.6 * R() for _ in range(letters)]
        gap = 0.28
        unit = width / (sum(ws) + gap * (letters - 1))
        x = cx - width / 2
        for w in ws:
            x0, x1 = x, x + w * unit
            decal(lambda u, v, x0=x0, x1=x1: (lerp(x0, x1, u), lerp(y - h / 2, y + h / 2, v)), 1, 1, col, lift)
            x = x1 + gap * unit

    def livery_front(lv, ztop):
        """Team-kit livery on a zip jacket: a darker diagonal panel, a column of speed stripes down the
        right front fading out towards the chest, and sponsor lettering on both sides of the chest."""
        jacket_c = jacket
        if lv.get('panel'):  # a broad band from the right shoulder down across to the left hip
            A, Bq = Vector((0.16 * B.wx, 1.31)), Vector((-0.16 * B.wx, 0.93))
            d = (Bq - A).normalized()
            pp = Vector((-d.y, d.x))
            width = 0.11

            def P(u, v):
                q = A.lerp(Bq, u) + pp * ((v - 0.5) * width)
                y = min(1.36, max(hem + 0.004, q.y))
                return fit_x(q.x, y), y
            decal(P, 14, 4, lv['panel'], 0.0032)
        if lv.get('stripes'):
            top_y, bot_y, n = 1.17, hem + 0.016, 24
            x0, x1 = 0.064 * B.wx, 0.112 * B.wx
            pitch = (top_y - bot_y) / n
            for i in range(n):
                t = i / (n - 1)          # 0 at the top, 1 at the hem
                y = top_y - i * pitch
                hh = pitch * lerp(0.32, 0.58, t)
                col = mix(jacket_c, lv['stripes'], lerp(0.3, 1.0, smooth(min(1.0, t * 1.6))))
                decal(lambda u, v, y=y, hh=hh: (lerp(x0, x1, u), y + (v - 0.5) * hh - 0.006 * (u - 0.5)), 2, 1, col, 0.0046)
        if lv.get('logos'):
            L = lv['logos']
            em = lv.get('emblem') or [L, L]
            cx = -0.088 * B.wx    # the left chest
            lettering(cx, 1.296, 0.054, 0.0085, L, 0.0052, 6, 1)
            lettering(cx - 0.006, 1.281, 0.036, 0.0085, em[0], 0.0052, 3, 2)
            decal(lambda u, v: (lerp(cx + 0.016, cx + 0.028, u), lerp(1.276, 1.287, v)), 1, 1, em[1], 0.0056)
            lettering(cx, 1.268, 0.044, 0.006, L, 0.0052, 6, 3)
            lettering(cx, 1.243, 0.05, 0.013, L, 0.0052, 5, 4)
            decal(lambda u, v: (lerp(cx + 0.008, cx + 0.014, u), lerp(1.236, 1.25, v)), 1, 1, em[1], 0.0058)
            lettering(cx, 1.219, 0.056, 0.009, L, 0.0052, 5, 5)
            cx = 0.092 * B.wx     # the right chest
            lettering(cx + 0.012, 1.236, 0.026, 0.011, L, 0.0052, 2, 6)
            lettering(cx, 1.216, 0.054, 0.0095, L, 0.0052, 6, 7)

    if top == 'tshirt' and o.get('spaceDye') and not cloth:
        # space-dye marl: broken horizontal streaks of the dye colours all the way round the body
        SD = rng(57)
        dyes = o['spaceDye']
        for k in range(190):
            y = lerp(hem + 0.012, B.collarY - 0.02 if B.real else 1.385, SD())
            hgt = 0.003 + 0.007 * SD()
            a0 = SD() * 2 * math.pi
            span = 0.25 + 0.9 * SD()

            def streak(u, v, y=y, hgt=hgt, a0=a0, span=span):
                yy = y + (v - 0.5) * hgt * (1 - 0.6 * abs(u - 0.5) * 2)  # tapered ends
                _, rx, rz, cz = B.prof(yy)
                a = a0 + u * span
                return Vector((math.cos(a) * (rx + 0.0035), yy, cz + math.sin(a) * (rz + 0.0035)))
            m.grid(streak, 3, 1, dyes[int(SD() * len(dyes))], tw, lambda c: Vector((0, c.y, B.prof(c.y)[3])))
    if top == 'tshirt' and o.get('tab'):  # a small woven tab on the left chest
        decal(lambda u, v: (lerp(-0.125, -0.085, u) * B.wx, lerp(1.255, 1.268, v)), 2, 1, o['tab'], 0.0055)
    if top == 'tshirt':
        if B.real:  # a ribbed crew neck hugging the base of the neck
            pts = []
            _, rx, rz, cz = B.prof(B.collarY)
            ph = B.tilt(B.collarY)
            for k in range(24):
                a = 2 * math.pi * k / 24
                v = math.sin(a) * (rz - 0.003)
                pts.append((math.cos(a) * (rx - 0.003), B.collarY + v * math.sin(ph), cz + v * math.cos(ph)))
            m.pipe(pts, 0.008, shade(shirt, 0.8), tw, seg=6, closed=True)
        else:
            ring_at(1.405, -0.008, 0.012, shade(shirt, 0.85))                               # crew neck
        ring_at(hem, 0.004, 0.008, shade(shirt, 0.9))
    elif top == 'hoodie':
        hood = shade(jacket, 0.88)
        m.ellipsoid((0, 1.395, 0.07), (0.15 * B.wx, 0.07, 0.085), hood, rigid('chest'), seg=14, rings=8)   # hood bunched behind the neck
        m.pipe([(math.cos(a) * 0.078, 1.405 + 0.012 * math.sin(a), 0.006 + math.sin(a) * 0.07)
                for a in [2 * math.pi * k / 16 for k in range(16)]], 0.018, hood, tw, seg=6, closed=True)
        for s in (-1, 1):  # drawstrings
            m.pipe([B.torso_point(s * 0.035, 1.37, 0.012), B.torso_point(s * 0.038, 1.24, 0.008)], 0.0045, '#efefea', tw, seg=5)
        decal(lambda u, v: (lerp(-0.105, 0.105, u) * B.wx, lerp(0.95, 1.07, v)), 6, 3, shade(jacket, 0.86), 0.006)  # pocket
        ring_at(hem, 0.006, 0.014, shade(jacket, 0.85))
        if o.get('badge'):
            decal(lambda u, v: (lerp(-0.13, -0.08, u) * B.wx, lerp(1.22, 1.27, v)), 2, 2, o['badge'], 0.004)
    elif top == 'shirt':
        ring_at(1.405, -0.01, 0.011, shirt)
        for s in (-1, 1):  # collar points
            p = B.torso_point(s * 0.04, 1.385, 0.012)
            m.box(p, (0.06, 0.035, 0.01), shirt, tw, M=rot_z(s * 0.55) @ Matrix.Rotation(-0.25, 3, 'X'))
        for y in (1.31, 1.21, 1.11, 1.01):
            button(0, y, shade(shirt, 0.75), 0.008)
        ring_at(0.975, 0.004, 0.011, '#3a2c22')                                                 # belt
        m.box(B.torso_point(0, 0.975, 0.012), (0.045, 0.03, 0.01), '#c9b27a', tw, surf='gloss')
    elif top in ('blazer', 'jacket'):
        if top == 'blazer':
            decal(lambda u, v: ((v - 0.5) * 2 * lerp(0.085, 0.0, u) * B.wx, lerp(1.405, 1.11, u)), 6, 4, shirt, 0.004)   # shirt V
            for s in (-1, 1):  # lapels along the V
                decal(lambda u, v, s=s: (s * (lerp(0.085, 0.0, u) * B.wx + lerp(0.035, 0.012, u) * v), lerp(1.40, 1.10, u)),
                      6, 2, shade(jacket, 0.78), 0.008)
                p = B.torso_point(s * 0.04, 1.39, 0.014)
                m.box(p, (0.055, 0.03, 0.01), shirt, tw, M=rot_z(s * 0.5) @ Matrix.Rotation(-0.2, 3, 'X'))
            decal(lambda u, v: ((v - 0.5) * 2 * lerp(0.0, 0.07, u) * B.wx, lerp(1.0, hem + 0.003, u)), 4, 2, trousers, 0.004)  # open below the buttons
            for y in (1.06, 0.97):
                button(0, y, shade(jacket, 0.55))
            ring_at(hem, 0.002, 0.008, shade(jacket, 0.8))
        else:  # zip-up jacket with a stand collar
            ztop = 1.40
            if o.get('openNeck'):  # unzipped a little way: the shirt shows in a V at the throat, the fronts turned back
                ztop = 1.305
                vw = lambda u: lerp(0.052, 0.003, u) * B.wx
                decal(lambda u, v: ((v - 0.5) * 2 * vw(u), lerp(1.408, ztop, u)), 5, 3, shirt, 0.0045)
                for s in (-1, 1):
                    decal(lambda u, v, s=s: (s * (vw(u) + 0.014 * v), lerp(1.405, ztop, u)), 5, 1, shade(jacket, 0.72), 0.0068)
            lv = o.get('livery')
            if lv:
                livery_front(lv, ztop)
            if o.get('trim'):  # coloured piping either side of the zip
                decal(lambda u, v: ((v - 0.5) * 0.03, lerp(ztop, hem, u)), 8, 1, o['trim'], 0.005)
            if o.get('zip'):  # a coloured zip: wide tape, and the pull at the top
                decal(lambda u, v: ((v - 0.5) * 0.016, lerp(ztop, hem, u)), 10, 1, o['zip'], 0.0072)
                decal(lambda u, v: ((v - 0.5) * 0.005, lerp(ztop, hem, u)), 10, 1, shade(o['zip'], 0.62), 0.0078, surf='gloss')
                m.box(B.torso_point(0.004, ztop - 0.022, 0.011), (0.011, 0.032, 0.005), shade(o['zip'], 0.85), tw, M=rot_z(0.12), surf='gloss')
            else:
                decal(lambda u, v: ((v - 0.5) * 0.012, lerp(1.40, hem, u)), 8, 1, '#9a9ea3', 0.006 + 0.001 * bool(o.get('trim')), surf='gloss')
            if o.get('quilted'):  # a padded body under a smooth yoke: fat baffles, stitched in between
                qs = [y for y in (0.955, 1.0, 1.045, 1.09, 1.135, 1.18, 1.225) if y > hem + 0.03]
                for i, y in enumerate(qs):
                    ring_at(y + 0.0225, -0.006, 0.0125, shade(jacket, 1.04 if i % 2 else 1.0), seg=5)   # the baffle
                    ring_at(y, 0.0015, 0.0028, shade(jacket, 0.55), seg=3)                             # the stitching
                ring_at(1.255, 0.002, 0.004, shade(jacket, 0.6))  # the yoke seam across the chest and back
            if o.get('chestZip'):  # a zipped pocket down the right chest
                decal(lambda u, v: (lerp(0.062, 0.07, v) * B.wx, lerp(1.315, 1.17, u)), 6, 1, shade(jacket, 0.5), 0.0085, surf='gloss')
                m.box(B.torso_point(0.066 * B.wx, 1.3, 0.012), (0.007, 0.022, 0.004), '#8b8f94', tw, surf='gloss')
            if o.get('collar') == 'high':  # a funnel collar, zipped right up under the chin
                m.lathe_y([(1.355, 0.084 * B.wx, 0.074, 0.006), (1.39, 0.075, 0.07, 0.008), (1.43, 0.07, 0.067, 0.01), (1.462, 0.069, 0.066, 0.011)],
                          jacket, ystack([('chest', 0), ('neck', 1.42)], 0.03), seg=20, caps=(None, None))
                m.pipe([(math.cos(a) * 0.07, 1.462, 0.011 + math.sin(a) * 0.067) for a in [2 * math.pi * k / 20 for k in range(20)]],
                       0.006, shade(jacket, 0.85), ystack([('chest', 0), ('neck', 1.42)], 0.03), seg=6, closed=True)
                zc = o.get('zip') or '#9a9ea3'
                m.pipe([(0, 1.36, -0.08), (0, 1.41, -0.075), (0, 1.458, -0.0705)], 0.0042, shade(zc, 0.62), ystack([('chest', 0), ('neck', 1.42)], 0.03), seg=5, surf='gloss')
                m.box((0.004, 1.445, -0.077), (0.008, 0.022, 0.004), shade(zc, 1.4), rigid('neck'), surf='gloss')  # the pull
            if o.get('hood') and o.get('collar') == 'high':  # hood down behind a funnel collar: bunched up at the back
                m.ellipsoid((0, 1.425, 0.082), (0.12 * B.wx, 0.085, 0.07), shade(jacket, 0.95), rigid('chest'), seg=16, rings=10)
                m.ellipsoid((0.03, 1.47, 0.075), (0.07, 0.05, 0.05), shade(jacket, 0.9), rigid('chest'), seg=12, rings=8)
            elif o.get('hood'):  # hood down: bunched behind the neck, its lining showing round the collar
                m.ellipsoid((0, 1.4, 0.078), (0.16 * B.wx, 0.075, 0.09), shade(jacket, 0.92), rigid('chest'), seg=14, rings=8)
                rim = []
                for k in range(15):
                    a = lerp(-math.pi / 2 + 0.55, 3 * math.pi / 2 - 0.55, k / 14)
                    rim.append((math.cos(a) * 0.08 * B.wx, 1.418 + 0.02 * math.sin(a), 0.012 + math.sin(a) * 0.074))
                m.pipe(rim, 0.019, o['hood'], tw, seg=7)
                rim2 = [(p[0] * 1.2, p[1] + 0.006, p[2] * 1.15 + 0.004) for p in rim]
                m.pipe(rim2, 0.017, shade(jacket, 0.95), tw, seg=7)
            else:
                m.pipe([(math.cos(a) * 0.072, 1.41, 0.006 + math.sin(a) * 0.066) for a in [2 * math.pi * k / 16 for k in range(16)]],
                       0.02, shade(jacket, 0.9), tw, seg=6, closed=True)
            if B.baggy:  # an elasticated hem, gathered in
                ring_at(hem + 0.008, 0.004, 0.017, shade(jacket, 0.82))
                ring_at(hem - 0.004, -0.004, 0.012, shade(jacket, 0.74))
            else:
                ring_at(hem, 0.006, 0.014, shade(jacket, 0.8))
        if o.get('tie') and top == 'blazer':
            tie = o['tie']
            m.box(B.torso_point(0, 1.37, 0.014), (0.046, 0.036, 0.018), tie, tw)
            decal(lambda u, v: ((v - 0.5) * 2 * lerp(0.018, 0.026, u), lerp(1.355, 1.13, u)), 6, 1, tie, 0.009)
            m.ellipsoid(B.torso_point(0, 1.29, 0.013), (0.009, 0.009, 0.004), '#e9e4da', tw, seg=8, rings=4)  # crest on the tie
        if o.get('badge'):
            decal(lambda u, v: (lerp(-0.13, -0.075, u) * B.wx, lerp(1.215, 1.275, v)), 2, 2, o['badge'], 0.006)
            decal(lambda u, v: (lerp(-0.12, -0.085, u) * B.wx, lerp(1.228, 1.262, v)), 2, 2, '#d9b44a', 0.008, surf='gloss')
    if top == 'puffer':
        lining = o.get('lining') or shade(jacket, 0.7)
        hood = o.get('hood') or shade(jacket, 0.88)
        gap = 0.062 * B.wx  # half-width of the open front

        def open_ring(y, off, r, col, gap=gap):
            """ring_at round the back only, leaving the open front (|x| < gap) clear."""
            _, rx, rz, cz = B.prof(y)
            g = math.asin(min(0.95, gap / (rx + off)))
            n = 22
            pts = []
            for k in range(n + 1):
                a = lerp(-math.pi / 2 + g, 3 * math.pi / 2 - g, k / n)
                pts.append((math.cos(a) * (rx + off), y, cz + math.sin(a) * (rz + off)))
            m.pipe(pts, r, col, tw, seg=6)
        # the zip top showing down the open front, with its own zip and stand collar
        decal(lambda u, v: ((v - 0.5) * 2 * lerp(gap * 0.75, gap, u), lerp(1.40, hem, u)), 8, 2, shirt, 0.004)
        decal(lambda u, v: ((v - 0.5) * 0.008, lerp(1.40, 1.1, u)), 6, 1, shade(shirt, 0.62), 0.007, surf='gloss')
        m.pipe([(math.cos(a) * 0.066, 1.415, 0.006 + math.sin(a) * 0.06) for a in [2 * math.pi * k / 16 for k in range(16)]],
               0.013, shirt, tw, seg=6, closed=True)
        for s in (-1, 1):  # the lining along each edge of the opening
            decal(lambda u, v, s=s: (s * (lerp(gap * 0.75, gap, u) + 0.016 * v), lerp(1.395, hem + 0.004, u)), 8, 1, lining, 0.009)
        # puffy quilted bands: ridges round the body, the hem and a big collar with the hood behind it
        for i, y in enumerate((0.935, 1.015, 1.095, 1.175, 1.255, 1.33)):  # fat baffles; the seams between them shade dark
            open_ring(y, -0.004, 0.02 - 0.002 * (y > 1.3), shade(jacket, 1.04 if i % 2 else 1.0))
        open_ring(hem + 0.012, 0.004, 0.02, shade(jacket, 0.86))
        m.ellipsoid((0, 1.4, 0.075), (0.15 * B.wx, 0.075, 0.09), hood, rigid('chest'), seg=14, rings=8)
        collar = []
        for k in range(15):
            a = lerp(-math.pi / 2 + 0.7, 3 * math.pi / 2 - 0.7, k / 14)
            collar.append((math.cos(a) * 0.092 * B.wx, 1.4 + 0.012 * math.sin(a), 0.01 + math.sin(a) * 0.084))
        m.pipe(collar, 0.026, jacket, tw, seg=7)
        if o.get('badge'):
            decal(lambda u, v: (lerp(-0.14, -0.095, u) * B.wx, lerp(1.22, 1.26, v)), 2, 2, o['badge'], 0.016)
    if o.get('tie') and top == 'shirt':
        tie = o['tie']
        m.box(B.torso_point(0, 1.37, 0.012), (0.044, 0.034, 0.018), tie, tw)
        decal(lambda u, v: ((v - 0.5) * 2 * lerp(0.017, 0.026, u), lerp(1.355, 1.02, u)), 6, 1, tie, 0.011)

    # ---------------------------------------------------------------- arms and hands
    long_sleeves = top != 'tshirt'
    sleeve_end = 0.86 if long_sleeves else 1.17
    for s, side in ((-1, 'L'), (1, 'R')):
        x = s * B.shX
        r = B.arm_r
        aw = ystack([('hand_' + side, 0), ('forearm_' + side, B.wrist - 0.01), ('upper_arm_' + side, B.elbow)], 0.05)
        ys = sorted(set([1.315, 1.25, 1.17, 1.12, 1.06, 1.0, 0.93, 0.88, 0.86, 0.83, 0.80]))
        rad0 = lambda y: r * (1.0 if y > 1.2 else lerp(0.84, 1.0, (y - 1.06) / 0.14) if y > 1.06 else lerp(0.7, 0.84, (y - 0.80) / 0.26))
        if B.baggy and long_sleeves:  # loose sleeves, gathered back in at the cuff
            full = 0.14 + (0.1 if B.realHead else 0.0)  # (a real arm is slimmer: the sleeve stands further off it)
            top_ = (lambda y: 1 - 0.75 * smooth(min(1.0, max(0.0, (y - 1.17) / 0.12)))) if B.realHead else (lambda y: 1.0)  # (not at the shoulder)
            rad = lambda y, rad0=rad0, full=full, top_=top_: rad0(y) * (1 + full * top_(y) * smooth(min(1.0, max(0.0, (y - 0.875) / 0.06))))
        else:
            rad = rad0
        # a rounded shoulder: dome rings above the joint, so the arm can swing up without a corner
        if cloth:  # under a real sleeve the bare arm starts inside the sleeve
            m.lathe_y([(y, rad(y), rad(y), 0.0) for y in reversed(ys) if y <= 1.25], skin, aw, seg=10,
                      caps=((x, 1.255, 0), (x, 0.79, 0)), x0=x)
        else:
            dome = [(1.315 + r * math.sin(a), r * math.cos(a), r * math.cos(a), 0.0) for a in (1.25, 0.95, 0.6, 0.3)]
            prof = dome + [(y, rad(y), rad(y), 0.0) for y in reversed(ys)]
            m.lathe_y(prof, lambda c: outer if c.y > sleeve_end else skin, aw, seg=10,
                      caps=((x, 1.315 + r, 0), (x, 0.79, 0)), x0=x)
        if cloth:  # a loose tee sleeve: drops off the shoulder point and flares out to a hem above the elbow
            se = 1.135
            SL = [(1.322, 0.03, 0.0), (1.317, 0.05, 0.0), (1.302, 0.058, 0.002), (1.26, 0.058, 0.003), (1.2, 0.062, 0.006),
                  (1.16, 0.066, 0.009), (se, 0.067, 0.01), (se + 0.001, 0.056, 0.01)]  # (the hem turns in: end-on it's no wide hoop)
            f0 = len(m.faces)
            def tl(y):
                return math.radians(24) * smooth(min(1.0, max(0.0, (y - 1.25) / 0.06)))
            m.tube([((x + s * dx, y, 0.0), (math.cos(tl(y)) * s, -math.sin(tl(y)), 0), (0, 0, 1), rr, rr * 0.94) for (y, rr, dx) in SL], '#ffffff', aw, seg=16,
                   caps=((x, 1.325, 0.0), None), surf='tee')
            uv_faces(m, f0, lambda p, x=x: (math.atan2(p.z, p.x - x) / (2 * math.pi), p.y / TEE_TILE), 1.0)
            m.pipe([(x + s * 0.01 + math.cos(a) * 0.068, se + 0.002, math.sin(a) * 0.064) for a in [2 * math.pi * k / 16 for k in range(16)]],
                   0.0045, shade(shirt, 0.8), aw, seg=5, closed=True)
        if top == 'tshirt' and o.get('spaceDye') and not cloth:
            SD = rng(71 if side == 'L' else 73)
            for k in range(34):
                y = lerp(sleeve_end + 0.012, 1.33, SD())
                hgt = 0.003 + 0.006 * SD()
                a0 = SD() * 2 * math.pi
                span = 0.6 + 1.6 * SD()

                def streak(u, v, y=y, hgt=hgt, a0=a0, span=span, x=x, r=r):
                    yy = y + (v - 0.5) * hgt * (1 - 0.6 * abs(u - 0.5) * 2)
                    a = a0 + u * span
                    rr = (r if yy <= 1.315 else math.sqrt(max(0.0, r * r - (yy - 1.315) ** 2))) + 0.0035
                    return Vector((x + math.cos(a) * rr, yy, math.sin(a) * rr))
                m.grid(streak, 3, 1, o['spaceDye'][int(SD() * len(o['spaceDye']))], aw, lambda c, x=x: Vector((x, c.y, 0)))
        if cloth:
            pass
        elif top == 'tshirt':
            m.pipe([(x + math.cos(a) * (r + 0.006), sleeve_end + 0.002, math.sin(a) * (r + 0.006)) for a in [2 * math.pi * k / 12 for k in range(12)]],
                   0.009, shade(shirt, 0.9), aw, seg=5, closed=True)
        else:
            cuff = shirt if top == 'blazer' else shade(outer, 0.85)
            m.lathe_y([(0.885, 0.75 * r + 0.006, 0.75 * r + 0.006, 0), (0.85, 0.72 * r + 0.006, 0.72 * r + 0.006, 0)], cuff, aw, seg=10, x0=x)
        lv = o.get('livery') if top == 'jacket' else None
        if lv and lv.get('logos') and side == 'R':  # badge on the right shoulder, lettering down the sleeve
            def sleeve(a0, a1, y0, y1, col, lift, nu=4, nv=2, x=x, aw=aw, rad=rad):
                def P(u, v):
                    a, y = lerp(a0, a1, u), lerp(y0, y1, v)
                    rr = rad(y) + lift
                    return Vector((x + math.cos(a) * rr, y, math.sin(a) * rr))
                m.grid(P, nu, nv, col, aw, lambda c: Vector((x, c.y, 0)))
            em = lv.get('emblem') or [lv['logos'], lv['logos']]
            ac, ey = -0.55, 1.225                       # front-outer side of the upper arm
            def oval(a_c, y_c, ra, ry_, col, lift, x=x, aw=aw, rad=rad):
                def P(u, v):
                    a, y = a_c + v * ra * math.cos(2 * math.pi * u), y_c + v * ry_ * math.sin(2 * math.pi * u)
                    rr = rad(y) + lift
                    return Vector((x + math.cos(a) * rr, y, math.sin(a) * rr))
                m.grid(P, 14, 2, col, aw, lambda c: Vector((x, c.y, 0)))
            oval(ac, ey + 0.004, 0.36, 0.026, em[1], 0.0035)                                   # the gold sun
            oval(ac - 0.26, ey - 0.008, 0.2, 0.014, em[0], 0.0048)                             # two red shapes
            oval(ac + 0.26, ey - 0.008, 0.2, 0.014, em[0], 0.0048)                             # squaring up to each other
            sleeve(ac - 0.2, ac + 0.2, ey - 0.046, ey - 0.036, lv['logos'], 0.004, 3, 1)
            for k, (yy, wa) in enumerate(((1.13, 0.32), (1.112, 0.5), (0.99, 0.6))):
                R2 = rng(40 + k)
                n = 3 + k
                for j in range(n):
                    a0 = ac - wa + 2 * wa * j / n
                    sleeve(a0, a0 + 2 * wa / n * (0.55 + 0.3 * R2()), yy - 0.006, yy + 0.006, lv['logos'], 0.004, 1, 1)
        if top == 'jacket' and o.get('sleevePatch') and side == 'L':  # a small badge high on the outside of the left sleeve
            pc, bc_ = o['sleevePatch']
            def badge(a0, a1, y0, y1, col, lift, x=x, aw=aw, rad=rad):
                def P(u, v):
                    a, y = lerp(a0, a1, u), lerp(y0, y1, v)
                    rr = rad(y) + lift
                    return Vector((x + math.cos(a) * rr, y, math.sin(a) * rr))
                m.grid(P, 3, 2, col, aw, lambda c: Vector((x, c.y, 0)))
            ac = math.pi * 0.95  # (the outside of the left arm, a little to the front)
            badge(ac - 0.42, ac + 0.42, 1.185, 1.23, bc_, 0.004)
            badge(ac - 0.34, ac + 0.34, 1.19, 1.225, pc, 0.0052)
        if top == 'puffer':
            for y in (1.22, 1.14, 1.02, 0.94):
                rr = rad(y) - 0.004
                m.pipe([(x + math.cos(a) * rr, y, math.sin(a) * rr) for a in [2 * math.pi * k / 14 for k in range(14)]],
                       0.016, outer, aw, seg=8, closed=True)
        # hand: mitten + thumb, palm towards the body
        hw = rigid('hand_' + side)
        hy = B.wrist - 0.06
        m.ellipsoid((x, hy, 0.0), (0.03 * B.limb, 0.058, 0.044), skin, hw, seg=10, rings=7)
        m.ellipsoid((x - s * 0.006, B.wrist - 0.035, -0.036), (0.014, 0.03, 0.015), skin, hw, seg=8, rings=5,
                    M=Matrix.Rotation(-0.35, 3, 'X'))

    # ---------------------------------------------------------------- legs and feet
    shorts = legs == 'shorts'
    for s, side in ((-1, 'L'), (1, 'R')):
        x = s * B.hipX
        lw = ystack([('shin_' + side, 0), ('thigh_' + side, B.knee)], 0.05)
        tr = B.thigh_r
        P = [(0.95, tr * 0.95), (0.86, tr * 1.04), (0.75, tr * 0.95), (0.62, tr * 0.82), (0.56, tr * 0.78), (0.47, tr * 0.72), (0.40, tr * 0.72),
             (0.30, tr * 0.72), (0.20, tr * 0.66), (0.14, tr * 0.64), (0.06, tr * 0.62)]
        if cloth and not shorts:  # straight-leg jeans, bunching where they meet the shoes
            P = [(0.95, tr * 0.98), (0.86, tr * 1.04), (0.75, tr * 0.96), (0.62, tr * 0.88), (0.56, tr * 0.86), (0.47, tr * 0.84), (0.40, tr * 0.82),
                 (0.30, tr * 0.81), (0.22, tr * 0.81), (0.17, tr * 0.82), (0.145, tr * 0.79), (0.125, tr * 0.85), (0.105, tr * 0.81),
                 (0.085, tr * 0.87), (0.065, tr * 0.85), (0.05, tr * 0.88)]
        cuffs = not shorts and o.get('cuffs')
        if cuffs:  # slim joggers: close through the calf, into a ribbed cuff above the ankle; socks below
            P = [(0.95, tr * 0.97), (0.86, tr * 1.03), (0.75, tr * 0.93), (0.62, tr * 0.8), (0.56, tr * 0.76), (0.47, tr * 0.72), (0.40, tr * 0.71),
                 (0.30, tr * 0.68), (0.22, tr * 0.6), (0.17, tr * 0.56), (0.15, tr * 0.6), (0.122, tr * 0.6), (0.118, tr * 0.53), (0.06, tr * 0.52)]
        if shorts:  # skin legs, narrower, below the shorts
            P = [(y, r if y > 0.56 else r * (0.84 if y > 0.3 else 0.75) * (0.85 if y > 0.16 else 0.9)) for (y, r) in P] + [(0.575, tr * 0.86)]
            P.sort(key=lambda q: -q[0])

        def leg_col(c, shorts=shorts):
            if c.y > hem + 0.01:  # the tops of the thighs poke through a long top's sides: colour them as the top
                return outer
            if cuffs:
                return socks if c.y < 0.119 else shade(trousers, 0.88) if c.y < 0.152 else trousers
            if not shorts:
                return trousers
            if c.y > 0.565:
                return trousers
            return socks if c.y < 0.16 else skin
        if cloth and not shorts:
            f0 = len(m.faces)
            m.lathe_y([(y, r, r * 0.96, 0.0) for (y, r) in P], '#ffffff', lw, seg=16, caps=((x, 0.97, 0), (x, 0.045, 0)), x0=x, surf='jeans')
            uv_faces(m, f0, lambda p, x=x, s=s: (math.atan2(p.z, (p.x - x) * s) / (2 * math.pi), p.y / 0.97), 1.0)
        else:
            m.lathe_y([(y, r, r, 0.0) for (y, r) in P], leg_col, lw, seg=10, caps=((x, 0.97, 0), (x, 0.05, 0)), x0=x)
        if cuffs:  # the rib of the cuff
            for yy in (0.128, 0.137, 0.146):
                m.pipe([(x + math.cos(a) * (tr * 0.6 + 0.0004), yy, math.sin(a) * (tr * 0.6 + 0.0004)) for a in [2 * math.pi * k / 14 for k in range(14)]],
                       0.0011, shade(trousers, 0.8), lw, seg=4, closed=True)
        if not shorts and o.get('logo') and side == 'L':  # a small mark high on the left thigh, front and outside
            a0 = math.pi * 1.2
            pts = []
            for k in range(5):
                t = k / 4
                y = 0.79 + 0.012 * t - 0.012 * (1 - t) ** 3
                a = a0 + 0.38 * t
                rr = B.thigh_r * 0.95 + 0.0025
                pts.append((x + math.cos(a) * rr, y, math.sin(a) * rr))
            m.pipe(pts, [0.0018, 0.003, 0.0034, 0.0028, 0.0012], o['logo'], lw, seg=4)
        if shorts:
            m.pipe([(x + math.cos(a) * (tr * 0.86 + 0.004), 0.57, math.sin(a) * (tr * 0.86 + 0.004)) for a in [2 * math.pi * k / 12 for k in range(12)]],
                   0.009, shade(trousers, 0.85), lw, seg=5, closed=True)
            if o.get('legStripe'):  # a reflective strip up the outside seam from the hem
                m.pipe([(x + s * (tr * rr + 0.0035), y, -0.012) for (y, rr) in ((0.585, 0.87), (0.64, 0.86), (0.7, 0.9))],
                       0.0055, o['legStripe'], lw, seg=5, surf='gloss')
            fr = look.get('freckles')
            if fr is not True and isinstance(fr, (int, float)) and fr > 1:  # freckles on the bare legs too
                FL = rng(60 + (s > 0))
                fcol = mix(mix(shade(skin, 0.78), '#bf5e26', 0.5), skin, 0.25)
                Ps = sorted(P)
                def leg_r(y, Ps=Ps):
                    for (y0, r0), (y1, r1) in zip(Ps, Ps[1:]):
                        if y0 <= y <= y1:
                            return lerp(r0, r1, (y - y0) / (y1 - y0))
                    return Ps[-1][1]
                for i in range(int(30 * fr)):
                    y = lerp(0.19, 0.55, FL())
                    a = lerp(-math.pi * 0.95, math.pi * 0.35, FL()) if s > 0 else lerp(math.pi * 0.65, math.pi * 1.95, FL())
                    rr = leg_r(y) + 0.0004
                    n = Vector((math.cos(a), 0, math.sin(a)))
                    q = (0.0022 + 0.0018 * FL())
                    m.disc((x + n.x * rr, y, n.z * rr), frame_from_normal(n), q, q * 0.8, fcol if FL() < 0.6 else mix(fcol, skin, 0.4), lw, seg=5, surf='matte')
        # shoe: rings along z (front -z), flat bottom on y = 0
        fw = rigid('foot_' + side)
        sw = 1.0 if footwear != 'boots' else 1.05
        Z = [(0.07, 0.040, 0.040), (0.045, 0.055, 0.052), (0.0, 0.058, 0.055), (-0.06, 0.06, 0.05), (-0.12, 0.058, 0.042), (-0.165, 0.05, 0.034)]
        sole_h = 0.024 if footwear == 'trainers' else 0.014
        pods = footwear == 'trainers' and o.get('pods')
        if pods:
            sole_h = 0.03
        layered = footwear == 'trainers' and bool(o.get('toe'))
        if layered:  # finer rings, so the toe cap and the graded side panels can be coloured in
            Zf = []
            for a, b in zip(Z, Z[1:]):
                for k in range(4):
                    Zf.append(tuple(lerp(a[i], b[i], k / 4) for i in range(3)))
            Z = Zf + [Z[-1]]
        rings = [((x, ry, z), (1, 0, 0), (0, 1, 0), rx * sw, ry) for (z, rx, ry) in Z]
        if layered:
            toe, lo_panel = o['toe'], mix(shoes, o['toe'], 0.45)

            def shoe_col(c):
                if c.y < sole_h:
                    return soles
                if c.y < sole_h + 0.006 or c.y < 0.03 + 0.5 * max(0.0, -c.z - 0.06):
                    return toe                       # mudguard: a band along the bottom of the upper, sweeping up over the toe
                return mix(lo_panel, shoes, smooth((c.y - 0.034) / 0.045))   # graded side panels, dark to light
            m.tube(rings, shoe_col, fw, seg=20, caps=((x, 0.04, 0.085), (x, 0.032, -0.19)))
        else:
            m.tube(rings, lambda c: soles if c.y < sole_h else shoes, fw, seg=12, caps=((x, 0.04, 0.085), (x, 0.032, -0.19)),
                   surf='gloss' if footwear != 'trainers' else 'matte')
        if footwear == 'boots':
            m.lathe_y([(0.17, 0.062, 0.062, 0.01), (0.08, 0.064, 0.066, 0.01)], shoes, lambda p, side=side: {'shin_' + side: 1.0} if p.y > 0.12 else {'foot_' + side: 1.0},
                      seg=10, caps=(None, None), x0=x, surf='gloss')
        elif layered:
            accent = o.get('accent') or shade(shoes, 0.55)
            ZR = sorted(Z)

            def ring(z):
                for a, b in zip(ZR, ZR[1:]):
                    if a[0] <= z <= b[0]:
                        t = (z - a[0]) / (b[0] - a[0])
                        return lerp(a[1], b[1], t) * sw, lerp(a[2], b[2], t)
                return ZR[0][1] * sw, ZR[0][2]

            def surf(dx, z, lift=0.0):
                rx, ry = ring(z)
                q = math.sqrt(max(0.0, 1 - (dx / rx) ** 2))
                return (x + dx * (1 + lift / rx), ry + (ry + lift) * q, z)
            # wavy seams across the side panels, both sides of the shoe
            for side_s in (-1, 1):
                for k, yy in enumerate((0.044, 0.058)):
                    pts = []
                    for j in range(9):
                        z = lerp(0.055, -0.11, j / 8)
                        rx, ry = ring(z)
                        y = yy + 0.006 * math.sin(j * 1.3 + k)
                        q = max(0.0, 1 - ((y - ry) / ry) ** 2)
                        pts.append((x + side_s * (rx * math.sqrt(q) + 0.0015), y, z))
                    m.pipe(pts, 0.0022, shade(shoes, 0.78 - 0.06 * k), fw, seg=4)
            # lace panel: white laces across, an orange band of eyelets either side, the tongue
            for z in (-0.105, -0.085, -0.065, -0.045, -0.025):
                m.pipe([surf(-0.022, z, 0.004), surf(0, z, 0.007), surf(0.022, z, 0.004)], 0.0032, '#f3f2ee', fw, seg=5)
            for e in (-1, 1):
                m.pipe([surf(e * 0.03, z, 0.002) for z in (-0.12, -0.09, -0.06, -0.03, 0.0, 0.02)], 0.0062, accent, fw, seg=6)
            m.ellipsoid(surf(0, 0.02, 0.004), (0.022, 0.014, 0.016), '#f3f2ee', fw, seg=10, rings=6)
            # the visible air units in the midsole: heel and forefoot, both sides
            for side_s in (-1, 1):
                for z, l in ((0.035, 0.03), (-0.095, 0.022)):
                    rx, ry = ring(z)
                    xs = rx * math.sqrt(max(0.0, 1 - ((0.014 - ry) / ry) ** 2))
                    m.ellipsoid((x + side_s * (xs - 0.0015), 0.014, z), (0.004, 0.006, l), accent, fw, seg=6, rings=3, surf='gloss')
        elif footwear == 'trainers' and not pods:
            # a swoosh-free side stripe in a contrasting shade
            accent = o.get('accent') or (shade(shoes, 0.55) if sum(hexrgb(shoes)) < 2.4 else '#2f6fd0')
            m.pipe([(x + s * 0.057, 0.032, 0.035), (x + s * 0.061, 0.05, -0.015), (x + s * 0.059, 0.034, -0.075)], 0.0055, accent, fw, seg=5)

        if pods:  # rubber pods along both edges of the sole, and a heel tab
            for side_s in (-1, 1):
                for j in range(9):
                    z = lerp(0.06, -0.155, j / 8)
                    zr = sorted(Z)
                    rxz = next((lerp(a[1], b[1], (z - a[0]) / (b[0] - a[0])) for a, b in zip(zr, zr[1:]) if a[0] <= z <= b[0]), Z[0][1]) * sw
                    m.ellipsoid((x + side_s * (rxz - 0.0065), 0.014, z), (0.0072, 0.0118, 0.0172), shade(soles, 1.1 if j % 2 else 1.0), fw, seg=6, rings=4)
            m.box((x, 0.07, 0.068), (0.02, 0.03, 0.006), shade(shoes, 0.8), fw, M=Matrix.Rotation(-0.3, 3, 'X'))
            zr = sorted(Z)
            for z in (-0.105, -0.085, -0.065, -0.045):  # dark laces over the top of the foot
                ry = next((lerp(a[2], b[2], (z - a[0]) / (b[0] - a[0])) for a, b in zip(zr, zr[1:]) if a[0] <= z <= b[0]), Z[0][2])
                m.pipe([(x - 0.018, 2 * ry - 0.004, z), (x, 2 * ry - 0.0002, z), (x + 0.018, 2 * ry - 0.004, z)], 0.0022, shade(shoes, 0.6), fw, seg=5)
    # ---------------------------------------------------------------- head
    head_from = len(m.faces)
    hw = rigid('head')
    hc, hr = B.hc, B.hr
    F = look.get('face') or {}
    es = F.get('eyes', 1.0)
    lids = F.get('lids', 0.0)
    ear_s, ear_out = F.get('ears', 1.0), F.get('earsOut', 0.0)
    nose_s = F.get('nose', 1.0)
    smile = F.get('smile', 'smile')
    bala = (look.get('hat') or {}).get('style') == 'balaclava'
    knit = (look.get('hat') or {}).get('color', '#151517')
    m.ellipsoid(hc, tuple(hr), skin, hw, seg=24, rings=16, shape=B.head_shape)
    for s in ((-1, 1) if not bala else ()):  # ears
        d = Vector((s * 0.995, -0.08, 0.1)).normalized()
        p = B.head_point(d, -0.004)
        Ry = Matrix.Rotation(s * ear_out * 0.75, 3, 'Y')  # sticking out: the ear turns to face forward
        p = p + Vector((s * 0.008 * ear_out * hs, 0, 0))
        m.ellipsoid(p, (0.016 * hs * ear_s, 0.036 * hs * ear_s, 0.027 * hs * ear_s), skin, hw, seg=10, rings=6, M=rot_z(s * -0.12) @ Ry)
        m.ellipsoid(p + Ry @ Vector((s * 0.008 * hs * ear_s, 0, -0.002)), (0.008 * hs * ear_s, 0.022 * hs * ear_s, 0.014 * hs * ear_s),
                    shade(skin, 0.86), hw, seg=8, rings=4, M=Ry)
    # eyes
    for s in (-1, 1):
        p, n, M = B.face_at(s * 0.37, 0.03)
        e = hs * es
        m.ellipsoid(p, (0.026 * e, 0.03 * e, 0.013 * e), '#f7f5f0', hw, seg=12, rings=8, M=M, surf='gloss')
        ip = p + n * (0.0095 * e) + M @ Vector((-s * 0.002, -0.002, 0)) * e
        m.ellipsoid(ip, (0.0165 * e, 0.019 * e, 0.0055 * e), look.get('eyes') or '#6d8796', hw, seg=12, rings=6, M=M, surf='gloss')
        pp = p + n * (0.0138 * e) + M @ Vector((-s * 0.002, -0.002, 0)) * e
        m.ellipsoid(pp, (0.0085 * e, 0.0095 * e, 0.0032 * e), '#151517', hw, seg=10, rings=5, M=M, surf='gloss')
        m.ellipsoid(p + n * (0.0168 * e) + M @ Vector((0.006, 0.007, 0)) * e, (0.0038 * e, 0.0038 * e, 0.0015 * e), '#ffffff', hw, seg=6, rings=4, M=M)
        if lids > 0 and B.realHead:  # a lower lid as well: eyes narrowed against the sun
            lr = (0.0285 * e, 0.0325 * e, 0.0205 * e)
            m.ellipsoid(p, lr, shade(skin, 0.92), hw, seg=14, rings=10, M=M, keep=lambda d: d.y < -0.55)
        if lids > 0:  # upper lid over the top of the eye, with a dark lash line along its edge
            c = 1 - 2 * lids
            lr = (0.0285 * e, 0.0325 * e, 0.0205 * e)
            m.ellipsoid(p, lr, shade(skin, 0.94), hw, seg=14, rings=10, M=M, keep=lambda d, c=c: d.y > c)
            q = math.sqrt(max(0.0, 1 - c * c))
            lash = [p + M @ Vector((q * math.cos(a) * lr[0] * 1.02, c * lr[1], q * math.sin(a) * lr[2] * 1.02))
                    for a in [lerp(math.pi * 1.02, math.pi * 1.98, k / 8) for k in range(9)]]
            m.pipe(lash, 0.0019 * hs, mix(brows, '#2a1d16', 0.55), hw, seg=5)
        brow = F.get('brow')
        if brow:  # tapered and arched: thick at the inner end, thinning towards the temple
            arch, wt = brow.get('arch', 0.5), brow.get('weight', 1.0)
            pts, rs = [], []
            for k in range(7):
                t = k / 6
                bp, _, _ = B.face_at(s * lerp(0.17, 0.58, t), 0.33 + 0.02 * (es - 1) + 0.075 * arch * math.sin(math.pi * min(1.0, t * 1.15)) - 0.03 * t, 0.004 * hs)
                pts.append(bp)
                rs.append(lerp(0.0085, 0.0045, t) * wt * hs)
            m.pipe(pts, rs, brows, hw, seg=6)
        else:  # brow: chunky bar following the forehead, slightly arched
            bp, bn, BM = B.face_at(s * 0.37, 0.355, 0.004 * hs)
            m.box(bp, (0.054 * hs, 0.0125 * hs, 0.012 * hs), brows, hw, M=BM @ rot_z(s * -0.07))
    # nose
    p, n, M = B.face_at(0, -0.19)
    if bala:  # under the knit: its shape, the knit's colour
        p2, n2, M2 = B.face_at(0, -0.2)
        m.ellipsoid(p2 - n2 * 0.002, (0.0115, 0.024, 0.0105), knit, hw, seg=12, rings=8, M=M2 @ Matrix.Rotation(-0.3, 3, 'X'), surf='knit')
    else:
        m.ellipsoid(p + n * (0.004 * hs), (0.019 * hs * nose_s, 0.026 * hs * nose_s, 0.022 * hs * nose_s), shade(skin, 0.97), hw, seg=10, rings=7, M=M)
    if 'nose' in F and not bala:  # nostril wings either side of the tip
        for s in (-1, 1):
            p, n, M = B.face_at(s * 0.11 * nose_s, -0.25, -0.001 * hs)
            m.ellipsoid(p, (0.01 * hs * nose_s, 0.009 * hs * nose_s, 0.008 * hs * nose_s), shade(skin, 0.95), hw, seg=10, rings=6, M=M)
    if bala:
        pass  # (the mouth's under the balaclava)
    elif smile == 'grin':
        # an open grin: dark mouth, upper teeth (with braces) and lips, all following the face
        W = 0.27
        vtop = lambda u: -0.48 + 0.09 * (u / W) ** 2
        vbot = lambda u: vtop(u) - 0.006 - 0.13 * math.sqrt(max(0.0, 1 - (u / W) ** 2))
        vteeth = lambda u: vtop(u) - 0.004 - 0.075 * math.sqrt(max(0.0, 1 - (u / W) ** 2))

        def band(top, bot, lift, col, surf='matte'):
            m.grid(lambda a, b: B.face_at(lerp(-W, W, a), lerp(top(lerp(-W, W, a)), bot(lerp(-W, W, a)), b), lift)[0],
                   14, 3, col, hw, lambda c: hc, surf=surf)
        band(vtop, vbot, 0.0012 * hs, '#5a1f27')
        band(vtop, vteeth, 0.0024 * hs, '#f3f0e8', 'gloss')
        if F.get('braces'):
            mid = lambda u: lerp(vtop(u), vteeth(u), 0.5)
            wire = [B.face_at(u, mid(u), 0.0034 * hs)[0] for u in [lerp(-W * 0.85, W * 0.85, k / 10) for k in range(11)]]
            m.pipe(wire, 0.0013 * hs, '#c3c9cf', hw, seg=5, surf='gloss')
            for k in range(8):
                u = lerp(-W * 0.75, W * 0.75, k / 7)
                p, n, M = B.face_at(u, mid(u), 0.0036 * hs)
                m.box(p, (0.0055 * hs, 0.0055 * hs, 0.0025 * hs), '#b9c0c7', hw, M=M, surf='gloss')
        for fn, r in ((vtop, 0.0028), (vbot, 0.0042)):
            pts = [B.face_at(u, fn(u), 0.0026 * hs)[0] for u in [lerp(-W * 1.02, W * 1.02, k / 12) for k in range(13)]]
            m.pipe(pts, r * hs, lips, hw, seg=5)
    elif smile == 'smirk':
        # closed and lopsided: the line tilts up to the right corner, which tucks into a little crease
        pts = []
        for k in range(9):
            u = lerp(-0.24, 0.26, k / 8)
            t = (u + 0.24) / 0.5
            p, n, M = B.face_at(u, -0.53 + 0.035 * (u / 0.25) ** 2 + 0.045 * t ** 2.2, 0.002 * hs)
            pts.append(p)
        m.pipe(pts, [0.0034 * hs, 0.0045 * hs, 0.005 * hs, 0.0052 * hs, 0.0052 * hs, 0.005 * hs, 0.0046 * hs, 0.004 * hs, 0.003 * hs], lips, hw, seg=5)
        crease = [B.face_at(0.27 + 0.025 * k / 3, -0.47 + 0.04 * k / 3 - 0.012 * (k / 3) ** 2, 0.0018 * hs)[0] for k in range(4)]
        m.pipe(crease, 0.0022 * hs, shade(skin, 0.8), hw, seg=5)
        # the fuller lower lip under the line
        pts = [B.face_at(u, -0.565 + 0.03 * (u / 0.2) ** 2 + 0.02 * (u + 0.2) / 0.4, 0.0016 * hs)[0] for u in [lerp(-0.17, 0.19, k / 6) for k in range(7)]]
        m.pipe(pts, [0.003 * hs, 0.006 * hs, 0.0075 * hs, 0.008 * hs, 0.0075 * hs, 0.006 * hs, 0.003 * hs], mix(lips, skin, 0.35), hw, seg=5)
    else:
        # mouth: a little smile (or a straight line)
        curve = 0.07 if smile == 'smile' else 0.0
        pts = []
        for k in range(7):
            u = lerp(-0.25, 0.25, k / 6)
            p, n, M = B.face_at(u, -0.52 + curve * (u / 0.25) ** 2, 0.002 * hs)
            pts.append(p)
        m.pipe(pts, 0.0052 * hs, lips, hw, seg=5)
    if look.get('cheeks'):  # rosy cheeks: three soft rings, strongest in the middle
        cy = -0.2 if smile == 'grin' else -0.24
        for s in (-1, 1):
            for i in range(5):
                r0, r1 = i / 5, (i + 1) / 5
                m.grid(lambda a, b, s=s, r0=r0, r1=r1: B.face_at(s * 0.5 + lerp(r0, r1, b) * 0.2 * math.cos(2 * math.pi * a),
                                                                 cy + lerp(r0, r1, b) * 0.15 * math.sin(2 * math.pi * a), 0.0011 * hs)[0],
                       18, 1, mix(skin, look['cheeks'], 0.55 * (1 - i / 5) ** 1.3), hw, lambda c: hc)
    if look.get('freckles'):
        dens = 1.0 if look['freckles'] is True else float(look['freckles'])
        FR = rng(7)
        fcol = mix(shade(skin, 0.86), '#c07a4c', 0.3)
        if dens > 1:  # heavy freckles: darker, more orange, and in two shades
            fcol = mix(shade(skin, 0.72), '#b9561f', 0.55)
        fcol2 = mix(fcol, skin, 0.3)
        for i in range(int(60 * dens)):
            u, v = lerp(-0.62, 0.62, FR()), lerp(-0.34, -0.04, FR())
            if dens > 1 and i % 3 == 2:  # spread up the nose bridge and over the forehead too
                u, v = lerp(-0.55, 0.55, FR()), lerp(-0.04, 0.5, FR())
                if 0.26 < v < 0.42 or (abs(abs(u) - 0.37) < 0.12 and -0.06 < v < 0.14):  # not on the brows or eyes
                    continue
            if abs(u) < 0.13 and v < -0.12:  # not on the tip of the nose
                continue
            p, n, M = B.face_at(u, v, 0.0016 * hs)
            if dens <= 1:  # (kept exactly as before, so existing characters rebuild unchanged)
                r = (0.0014 + 0.001 * FR()) * hs
                m.ellipsoid(p, (r, r, r * 0.3), fcol, hw, seg=6, rings=3, M=M)
            else:
                r = (0.0015 + 0.0013 * FR()) * hs
                m.disc(p - n * (0.0008 * hs), M, r, r * (0.75 + 0.25 * FR()), fcol if FR() < 0.6 else fcol2, hw, seg=5, surf='matte')

    # ---------------------------------------------------------------- hair, beard, hat, glasses
    hat = look.get('hat')
    hat_line = None
    if hat:
        hat_line = {'cap': 0.3, 'balaclava': -1.0}.get(hat.get('style', 'cap'), 0.12)

    # hairline: lowest d.y with hair, by azimuth (0 = middle of the forehead, pi = nape):
    # forehead, temples, sideburn in front of the ear, up over the ear, down to the nape
    HL = [(0.0, 0.5), (0.4, 0.47), (0.78, 0.33), (1.02, 0.12), (1.12, -0.3), (1.3, -0.3), (1.4, 0.16),
          (1.85, 0.16), (2.05, -0.3), (2.6, -0.55), (math.pi, -0.6)]

    def hairline(d):
        az = abs(math.atan2(d.x, -d.z))
        for (a0, y0), (a1, y1) in zip(HL, HL[1:]):
            if az <= a1:
                return lerp(y0, y1, (az - a0) / (a1 - a0))
        return HL[-1][1]

    def scalp(d, extra=0.0):
        if d.y < hairline(d) - extra:
            return False
        if hat_line is not None and d.y > hat_line + 0.08:
            return False
        return True

    def hair_shape(off_top, off_edge, vol_top):
        """Radii multipliers for a hair shell: thin at the hairline, thicker (and fuller) on top."""
        def f(d):
            s = B.head_shape(d)
            t = smooth((d.y - hairline(d)) / 0.2)
            o = off_edge + (off_top - off_edge) * t
            up = 1 + vol_top * max(0.0, d.y) ** 2
            return (s[0] + o / hr.x, (1 + o / hr.y) * up, s[2] + o / hr.z)
        return f

    def shell(off, col, keep, seg=24, rings=16, w=hw):
        hr2 = hr + Vector((off, off, off))
        m.ellipsoid(hc, tuple(hr2), col, w, seg=seg, rings=rings, keep=keep, shape=B.head_shape)

    def hair_cap(col, shape, seg=36, rows=12, w=hw, line=None):
        """A hair shell whose lower edge follows hairline() exactly (no stair steps), from a
        grid in (azimuth, height above the hairline). shape(d) -> radii multipliers."""
        top = 1.0 if hat_line is None else min(1.0, hat_line + 0.1)
        grid = []
        for j in range(seg):
            th = 2 * math.pi * j / seg
            d0 = Vector((math.sin(th), 0, -math.cos(th)))
            y0 = (line or hairline)(d0)
            col_ = []
            for i in range(rows + 1):
                y = lerp(y0, top * 0.995 if hat_line is None else top, (i / rows) ** 0.85)
                r = math.sqrt(max(0.0, 1 - y * y))
                d = Vector((r * math.sin(th), y, -r * math.cos(th)))
                sc = shape(d)
                col_.append(m.vert(hc + Vector((d.x * hr.x * sc[0], d.y * hr.y * sc[1], d.z * hr.z * sc[2])), w))
            grid.append(col_)
        for j in range(seg):
            a, b = grid[j], grid[(j + 1) % seg]
            for i in range(rows):
                m.face([a[i], b[i], b[i + 1], a[i + 1]], col, 'matte', True, hc)
        if hat_line is None:
            sc = shape(Vector((0, 1, 0)))
            pole = m.vert(hc + Vector((0, hr.y * sc[1], 0)), w)
            for j in range(seg):
                m.face([grid[j][rows], grid[(j + 1) % seg][rows], pole], col, 'matte', True, hc)

    def swept_fringe():
        """A heavy fringe: locks from a parting on the right sweep across the forehead and droop to the
        left brow. Under a cap only the ends show, below the brim."""
        FR = rng(23)
        hi = mix(hcol, '#f0b070', 0.28)
        shades = [shade(hcol, 0.86), hcol, hcol, hi]
        def at(u, v, off):
            d = Vector((u, v, -math.sqrt(max(0.02, 1 - u * u - v * v)))).normalized()
            return B.head_point(d, off)
        if not hat:
            for k in range(11):
                t = k / 10                               # 0: by the parting, 1: the far (left) side
                ub, vb = lerp(0.36, -0.1, t), 0.86 - 0.06 * t
                ue, ve = lerp(0.3, -0.62, t) + (FR() - 0.5) * 0.05, lerp(0.48, 0.37, t ** 0.8) + (FR() - 0.5) * 0.03
                um, vm = lerp(ub, ue, 0.55) - 0.06, lerp(vb, ve, 0.55) + 0.05
                w0 = (0.022 + 0.006 * FR()) * hs
                m.pipe([at(ub, vb, 0.012 * hs), at(um, vm, 0.022 * hs), at(ue, ve, 0.009 * hs)], [w0, w0 * 0.72, 0.004 * hs],
                       shades[int(FR() * 4)], hw, seg=8)
        else:
            # under a cap: a flat sheet of fringe from under the front edge over the forehead, longest on
            # the left, with a ragged edge, and a few locks on it for texture
            hl = hat_line

            def edge(t):                                 # how far below the cap line the fringe reaches
                return lerp(0.07, 0.2, t ** 1.1) + 0.035 * abs(math.sin(t * math.pi * 6.5)) * (0.5 + t)

            def sheet(a, b, dl=0.0):
                u = lerp(0.56, -0.66, a)
                v = lerp(hl + 0.05, hl - edge(a), b)
                return at(u, v, lerp(0.028, 0.006, b ** 0.6) * hs + dl * hs)
            m.grid(sheet, 26, 5, hcol, hw, lambda c: hc)
            for k in range(9):
                t = (k + 0.5) / 9
                pts = [sheet(t + 0.02, 0.1, 0.002), sheet(t - 0.01, 0.55, 0.0025), sheet(t - 0.035, 0.95, 0.0015)]
                m.pipe(pts, [0.005 * hs, 0.004 * hs, 0.0015 * hs], shades[int(FR() * 4)], hw, seg=5)
        if not hat:  # the parting and the volume on top, swept over to the left
            for k in range(6):
                a = lerp(-0.3, 0.9, k / 5)
                p0 = B.head_point(Vector((0.3, 0.9, 0.3 * a)).normalized(), 0.012 * hs)
                p1 = B.head_point(Vector((-0.55, 0.72, 0.3 * a - 0.15)).normalized(), 0.02 * hs)
                mid = B.head_point(Vector((-0.1, 1.0, 0.3 * a - 0.05)).normalized(), 0.035 * hs)
                m.pipe([p0, mid, p1], [0.028 * hs, 0.03 * hs, 0.01 * hs], shades[k % 4], hw, seg=8)

    R = rng(11)
    if bala:  # (all of it's under the balaclava)
        hstyle = 'bald'
        look = dict(look, beard=None)
    if hstyle != 'bald':
        dark = shade(hcol, 0.82)
        if hstyle == 'buzz':
            hair_cap(mix(hcol, skin, 0.25), hair_shape(0.005 * hs, 0.002 * hs, 0.0))
        elif hstyle == 'crop':
            # faded back and sides (a thin shell, half skin), a short textured top, tufts at the front
            hair_cap(mix(hcol, skin, 0.45), hair_shape(0.0035 * hs, 0.0015 * hs, 0.0))

            def top_line(d):
                az = abs(math.atan2(d.x, -d.z))
                return max(hairline(d), lerp(0.42, 0.3, az / math.pi))
            hair_cap(hcol, hair_shape((0.012 + 0.006 * vol) * hs, 0.004 * hs, 0.0), line=top_line)
            if not hat:
                # the fringe: tapered locks from just behind the hairline, pushed forwards and up
                shades = [shade(hcol, 0.9), hcol, mix(hcol, '#d8b483', 0.15)]
                for k in range(7):
                    a = lerp(-0.72, 0.72, k / 6) + (R() - 0.5) * 0.1
                    d0 = Vector((math.sin(a) * 0.5, 0.82, -math.cos(a) * 0.5)).normalized()
                    d1 = Vector((math.sin(a) * 0.62, 0.44 + 0.05 * R() + abs(a) * 0.04, -math.cos(a) * 0.82)).normalized()
                    base = B.head_point(d0, 0.01 * hs)
                    tip = B.head_point(d1, (0.012 + 0.006 * vol) * hs)
                    mid = B.head_point((d0 + d1).normalized(), (0.019 + 0.008 * vol) * hs)
                    w0 = (0.026 + 0.006 * R()) * hs
                    m.pipe([base, mid, tip], [w0, w0 * 0.75, 0.004 * hs], shades[int(R() * 3)], hw, seg=8)
        elif hstyle == 'mop':
            # a short cut: close at the sides and back with the ears showing, and the top combed into a
            # swoop from a parting on the right across the forehead to the left temple
            hair_cap(hcol, hair_shape((0.016 + 0.006 * vol) * hs, 0.003 * hs, 0.05 * vol))
            if not hat:
                FR = rng(31)
                shades = [shade(hcol, 0.82), shade(hcol, 0.9), hcol, mix(hcol, '#a8784c', 0.14)]

                def at(u, v):
                    return Vector((u, v, -math.sqrt(max(0.02, 1 - u * u - v * v)))).normalized()

                def lock(ds, lifts, ws, col):
                    m.pipe([B.head_point(d, l * hs) for d, l in zip(ds, lifts)], [w * hs for w in ws], col, hw, seg=6)
                # the swoop: one smooth sheet of hair from a parting on his right, arcing across the
                # forehead to the left temple (a: back of the parting -> front edge, b: root -> tip),
                # with strands combed along it on top for texture
                def swoop(a_, b_, extra=0.0):
                    ub, vb = lerp(0.46, 0.38, a_), lerp(0.9, 0.5, a_)
                    ue, ve = lerp(-0.42, -0.74, a_), lerp(0.66, 0.36, a_ ** 0.9)
                    um, vm = lerp(ub, ue, 0.45), lerp(vb, ve, 0.45) + 0.06
                    q = 1 - b_
                    u = q * q * ub + 2 * q * b_ * um + b_ * b_ * ue
                    v = q * q * vb + 2 * q * b_ * vm + b_ * b_ * ve
                    thick = (0.012 + 0.016 * math.sin(math.pi * min(1.0, b_ * 1.15)) + 0.004 * vol) * (1 - 0.55 * b_ ** 3)
                    return B.head_point(at(u, v), (thick + extra) * hs)
                m.grid(lambda a_, b_: swoop(a_, b_), 10, 8, hcol, hw, lambda c: hc)
                for k in range(7):
                    a_ = (k + 0.5) / 7 + (FR() - 0.5) * 0.05
                    pts = [swoop(a_, b_, 0.002) for b_ in (0.08, 0.32, 0.56, 0.8, 0.98)]
                    m.pipe(pts, [0.008 * hs, 0.012 * hs, 0.011 * hs, 0.008 * hs, 0.003 * hs],
                           (shade(hcol, 0.9), hcol, mix(hcol, '#a8784c', 0.1))[k % 3], hw, seg=6)
        elif hstyle == 'curly':
            hair_cap(dark, hair_shape(0.014 * hs, 0.003 * hs, 0.0))
            shades = [shade(hcol, 0.8), hcol, mix(hcol, '#a0714a', 0.22)]
            n = int(95 + 35 * vol)
            for i in range(n):
                y = 1 - 2 * (i + 0.5) / n
                rad = math.sqrt(1 - y * y)
                t = i * 2.39996323
                d = Vector((math.cos(t) * rad, y, math.sin(t) * rad))
                if not scalp(d, -0.06):
                    continue
                lift = (0.018 + 0.03 * vol * max(0.0, d.y)) * hs
                p = B.head_point(d, lift)
                rr = (0.025 + 0.01 * R()) * hs * (1 + 0.25 * vol * max(0.0, d.y))
                m.ellipsoid(p, (rr, rr * 0.88, rr), shades[int(R() * 3)], hw, seg=6, rings=4, M=Matrix.Rotation(R() * 3, 3, 'Y'))
            for k in range(7):  # curly fringe
                a = -0.6 + 1.2 * k / 6
                d = Vector((math.sin(a) * 0.62, 0.5 + abs(a) * 0.08, -math.cos(a) * 0.8)).normalized()
                p = B.head_point(d, 0.012 * hs)
                rr = (0.024 + 0.007 * R()) * hs
                m.ellipsoid(p, (rr, rr * 0.85, rr), shades[int(R() * 3)], hw, seg=6, rings=4)
        else:
            top_vol = (0.1 * vol if hstyle in ('short', 'quiff') else 0.04) * (0 if hat else 1)
            hair_cap(hcol, hair_shape(0.016 * hs, 0.0025 * hs, top_vol))
            if hstyle in ('short', 'quiff') and hair.get('fringe') == 'swept':
                swept_fringe()
            elif hstyle in ('short', 'quiff') and not hat:  # a side-swept fringe over the forehead
                d = Vector((0.22, 0.62, -0.76)).normalized()
                n = B.head_normal(d)
                p = B.head_point(d, 0.01 * hs)
                m.ellipsoid(p, (0.088 * hs, 0.042 * hs, 0.022 * hs), hcol, hw, seg=14, rings=8,
                            M=frame_from_normal(n) @ rot_z(-0.32))
                d = Vector((-0.45, 0.6, -0.66)).normalized()
                m.ellipsoid(B.head_point(d, 0.008 * hs), (0.06 * hs, 0.034 * hs, 0.018 * hs), shade(hcol, 0.93), hw, seg=12, rings=7,
                            M=frame_from_normal(B.head_normal(d)) @ rot_z(0.25))
            if hstyle == 'quiff' and not hat:
                d = Vector((0.0, 0.8, -0.6)).normalized()
                m.ellipsoid(B.head_point(d, 0.02 * hs * vol), (0.075 * hs, 0.045 * hs * (0.6 + 0.4 * vol), 0.06 * hs), hcol, hw, seg=12, rings=7,
                            M=Matrix.Rotation(0.5, 3, 'X'))
            if hstyle == 'long':
                # back drape and side locks to the shoulders
                m.ellipsoid(hc + Vector((0, -0.11 * hs, 0.035 * hs)), (hr.x + 0.022 * hs, hr.y * 1.15, hr.z * 0.85), hcol, hw, seg=18, rings=12,
                            keep=lambda d: d.z > 0.05 or (abs(d.x) > 0.75 and d.y < 0.3))
                for s in (-1, 1):
                    m.ellipsoid(hc + Vector((s * (hr.x + 0.008 * hs), -0.12 * hs, 0.01)), (0.028 * hs, 0.15 * hs, 0.075 * hs), hcol, hw, seg=10, rings=8)
            if hstyle == 'bun':
                m.ellipsoid(B.head_point(Vector((0, 0.65, 0.76)).normalized(), 0.035 * hs), (0.05 * hs, 0.045 * hs, 0.05 * hs), hcol, hw, seg=12, rings=8)
            if hstyle == 'ponytail':
                base = B.head_point(Vector((0, 0.25, 0.97)).normalized(), 0.01 * hs)
                m.pipe([base + Vector(v) * hs for v in [(0, 0, 0), (0, -0.04, 0.035), (0, -0.11, 0.06), (0, -0.19, 0.065), (0, -0.25, 0.05)]],
                       [0.032 * hs, 0.036 * hs, 0.03 * hs, 0.022 * hs, 0.01 * hs], hcol, hw, seg=10)
                m.pipe([base + Vector((math.cos(a) * 0.03, math.sin(a) * 0.03, 0.006)) * hs for a in [2 * math.pi * k / 10 for k in range(10)]],
                       0.007 * hs, '#c43c5a', hw, seg=5, closed=True)

    beard = look.get('beard')
    if beard:
        bstyle = beard.get('style', 'short')
        bcol = beard.get('color') or hcol

        def jaw(d, lo=-1.0):
            if d.z > 0.3 or d.y > -0.08:
                return False
            if abs(d.x) > 0.8 and d.y > -0.35:
                return abs(d.x) < 0.98 and d.z > -0.1 and d.y < -0.05
            mouth = abs(d.x) < 0.34 and -0.66 < d.y < -0.38 and d.z < -0.6
            return not mouth
        if bstyle == 'stubble':
            shell(0.003 * hs, mix(bcol, skin, 0.45), jaw)
        elif bstyle in ('short', 'full'):
            shell((0.01 if bstyle == 'short' else 0.02) * hs, bcol, jaw)
            if bstyle == 'full':
                m.ellipsoid(B.head_point(Vector((0, -0.92, -0.4)).normalized(), 0.01 * hs), (0.06 * hs, 0.045 * hs, 0.045 * hs), bcol, hw, seg=12, rings=8)
        if bstyle == 'goatee':
            m.ellipsoid(B.head_point(Vector((0, -0.85, -0.53)).normalized(), 0.004 * hs), (0.035 * hs, 0.04 * hs, 0.022 * hs), bcol, hw, seg=10, rings=7)
        if bstyle in ('moustache', 'goatee', 'short', 'full'):
            pts = []
            bwid = beard.get('width', 1.0)
            for k in range(7):
                u = lerp(-0.3, 0.3, k / 6) * bwid
                p, n, M = B.face_at(u, -0.41 - 0.06 * (u / (0.3 * bwid)) ** 2, 0.008 * hs)
                pts.append(p)
            bw = beard.get('weight', 1.0) * hs
            m.pipe(pts, [0.006 * bw, 0.01 * bw, 0.012 * bw, 0.012 * bw, 0.012 * bw, 0.01 * bw, 0.006 * bw], bcol, hw, seg=6)

    if hat and bala:
        # a knitted balaclava: a shell over the head and down the neck into the collar, with one slot
        # for the eyes (from the brows to just under the eyes), its edge rolled, a seam over the crown
        SU, SV0, SV1 = 0.7, -0.1, 0.36
        sc_, sh_ = (SV0 + SV1) / 2, (SV1 - SV0) / 2

        def in_slot(u, v, k=1.0):
            return (abs(u / (SU * k)) ** 3 + abs((v - sc_) / (sh_ * k)) ** 3) < 1

        lift = 0.0045
        m.ellipsoid(hc, tuple(hr + Vector((lift, lift, lift))), knit, hw, seg=44, rings=28, shape=B.head_shape, surf='knit',
                    keep=lambda d: not (d.z < -0.15 and in_slot(d.x, d.y)))
        edge = []
        for k in range(40):
            a = 2 * math.pi * k / 40
            ca, sa = math.cos(a), math.sin(a)
            u = SU * math.copysign(abs(ca) ** (2 / 3), ca)
            v = sc_ + sh_ * math.copysign(abs(sa) ** (2 / 3), sa)
            edge.append(B.face_at(u * 0.985, sc_ + (v - sc_) * 0.97, lift)[0])
        m.pipe(edge, 0.002, knit, hw, seg=5, closed=True, surf='knit')
        seam = [B.head_point(Vector((0, math.cos(a), math.sin(a))), lift + 0.0008) for a in [lerp(-0.62, 1.9, k / 16) for k in range(17)]]
        m.pipe(seam, 0.0016, shade(knit, 0.7), hw, seg=4, surf='knit')
        m.pipe([B.face_at(u, SV1 + 0.09 + 0.03 * (u / 0.6) ** 2, lift + 0.0006)[0] for u in [lerp(-0.55, 0.55, k / 10) for k in range(11)]], 0.0013, shade(knit, 0.8), hw, seg=4, surf='knit')  # a fold over the brow
        # the neck, knitted, down inside the collar
        m.lathe_y([(1.33, 0.07, 0.066, 0.008), (1.37, 0.064, 0.064, 0.006), (1.42, 0.06, 0.062, 0.004), (1.47, 0.062, 0.066, 0.0),
                   (1.5, 0.07, 0.078, -0.004)], knit, ystack([('chest', 0), ('neck', 1.40), ('head', 1.48)], 0.03), seg=16, caps=(None, None), surf='knit')
    elif hat:
        hcol2 = hat['color']
        if hat.get('style', 'cap') == 'cap':
            shell(0.03 * hs, hcol2, lambda d: d.y > hat_line, seg=20, rings=14)
            p, n, M = B.face_at(0, hat_line + 0.07, 0.03 * hs)
            m.ellipsoid(p + Vector((0, 0, -0.05 * hs)), (0.1 * hs, 0.009 * hs, 0.075 * hs), shade(hcol2, 0.85), hw, seg=14, rings=6,
                        keep=lambda d: True, M=Matrix.Rotation(-0.12, 3, 'X'))
            m.ellipsoid(hc + Vector((0, hr.y + 0.03 * hs, 0)), (0.012 * hs, 0.008 * hs, 0.012 * hs), shade(hcol2, 0.8), hw, seg=8, rings=4)
            if hat.get('patch'):  # a logo patch on the front of the crown, with a dark stripe of lettering
                v0 = hat_line + 0.13
                m.grid(lambda a, b: B.face_at(lerp(-0.2, 0.2, a), lerp(v0, v0 + 0.22, b), 0.033 * hs)[0], 6, 3, hat['patch'], hw, lambda c: hc)
                m.grid(lambda a, b: B.face_at(lerp(-0.15, 0.15, a), lerp(v0 + 0.09, v0 + 0.13, b), 0.0345 * hs)[0], 6, 1, shade(hat['patch'], 0.25), hw, lambda c: hc)
            if hat.get('embroidery'):  # an embroidered motorbike and rider on the front of the crown
                wheel_c, rider_c, skin_c, bike_c = hat['embroidery']
                v0 = hat_line + 0.2
                lift = 0.0335 * hs

                def F(u, v, dl=0.0):
                    return B.face_at(u, v, lift + dl * hs)[0]

                def blob(uc, vc, ru, rv, col, dl, rot=0.0):
                    ca, sa = math.cos(rot), math.sin(rot)
                    m.grid(lambda a, b: F(uc + b * ru * math.cos(2 * math.pi * a) * ca - b * rv * math.sin(2 * math.pi * a) * sa,
                                          vc + b * ru * math.cos(2 * math.pi * a) * sa + b * rv * math.sin(2 * math.pi * a) * ca, dl),
                           12, 2, col, hw, lambda c: hc)
                for uc in (-0.16, 0.15):  # wheels: knobbly tyres round a hub
                    m.pipe([F(uc + 0.065 * math.cos(2 * math.pi * k / 14), v0 + 0.06 + 0.065 * math.sin(2 * math.pi * k / 14), 0.0012)
                            for k in range(14)], 0.0042 * hs, wheel_c, hw, seg=5, closed=True)
                    blob(uc, v0 + 0.06, 0.014, 0.014, wheel_c, 0.0012)
                # frame, tank and forks
                m.pipe([F(-0.16, v0 + 0.06, 0.002), F(-0.05, v0 + 0.13, 0.002), F(0.08, v0 + 0.15, 0.002), F(0.15, v0 + 0.06, 0.002)],
                       0.0048 * hs, bike_c, hw, seg=5)
                blob(0.04, v0 + 0.15, 0.06, 0.028, bike_c, 0.0018, 0.15)
                blob(-0.03, v0 + 0.24, 0.07, 0.065, rider_c, 0.0026, -0.3)     # the rider, hunched over the bars
                m.pipe([F(0.0, v0 + 0.26, 0.003), F(0.08, v0 + 0.22, 0.003), F(0.11, v0 + 0.18, 0.003)], 0.006 * hs, rider_c, hw, seg=5)
                blob(0.06, v0 + 0.32, 0.038, 0.036, skin_c, 0.003)               # head
                blob(0.085, v0 + 0.335, 0.022, 0.012, bike_c, 0.0036, 0.3)       # goggles strap
        else:
            def beanie_shape(d):
                s = B.head_shape(d)
                return (s[0], 1 + 0.12 * max(0.0, d.y) ** 3, s[2])
            hr2 = hr + Vector((0.026, 0.026, 0.026)) * hs
            m.ellipsoid(hc, tuple(hr2), hcol2, hw, seg=20, rings=14, keep=lambda d: d.y > hat_line, shape=beanie_shape)
            band = []
            for k in range(20):
                a = 2 * math.pi * k / 20
                d = Vector((math.cos(a) * math.sqrt(1 - (hat_line + 0.04) ** 2), hat_line + 0.04, math.sin(a) * math.sqrt(1 - (hat_line + 0.04) ** 2)))
                band.append(B.head_point(d, 0.03 * hs))
            m.pipe(band, 0.02 * hs, shade(hcol2, 0.85), hw, seg=6, closed=True)
            if hat.get('pompom'):
                m.ellipsoid(hc + Vector((0, hr.y * 1.12 + 0.05 * hs, 0)), (0.04 * hs, 0.036 * hs, 0.04 * hs), shade(hcol2, 1.25), hw, seg=10, rings=7)

    gl = look.get('glasses')
    if gl:
        gcol = gl.get('color') or '#2a2a2e'
        rnd = gl.get('shape') == 'round'
        t = 0.0055 * hs
        zlift = 0.02 * hs
        for s in (-1, 1):
            p, n, M = B.face_at(s * 0.37, 0.03, zlift)
            w2, h2 = (0.03 * hs, 0.027 * hs) if rnd else (0.036 * hs, 0.026 * hs)
            loop = []
            for k in range(16):
                a = 2 * math.pi * k / 16
                if rnd:
                    q = Vector((math.cos(a) * w2, math.sin(a) * h2, 0))
                else:  # rounded rectangle (superellipse)
                    c, sn = math.cos(a), math.sin(a)
                    q = Vector((math.copysign(abs(c) ** 0.45, c) * w2, math.copysign(abs(sn) ** 0.45, sn) * h2, 0))
                loop.append(p + M @ q)
            m.pipe(loop, [t * (1.35 if (not rnd and q_up) else 1) for q_up in [math.sin(2 * math.pi * k / 16) > 0.3 for k in range(16)]], gcol, hw, seg=5, closed=True, surf='gloss')
            m.disc(p + n * 0.001, M, w2 * 0.95, h2 * 0.95, '#dfe9ee', hw, seg=12, surf='lens')
            # arm: from the outer edge back along the side of the head to the ear
            e0 = p + M @ Vector((s * w2, h2 * 0.55, 0))
            side = [B.head_point(Vector((s * 0.93, 0.1, -0.36)).normalized(), 0.008 * hs),
                    B.head_point(Vector((s * 0.99, 0.06, 0.05)).normalized(), 0.008 * hs),
                    B.head_point(Vector((s * 0.97, -0.1, 0.22)).normalized(), 0.006 * hs)]
            m.pipe([e0] + side, t * 0.9, gcol, hw, seg=5, surf='gloss')
        # bridge
        pl, _, Ml = B.face_at(-0.37, 0.03, zlift)
        pr, _, Mr = B.face_at(0.37, 0.03, zlift)
        w2 = (0.03 if rnd else 0.036) * hs
        a, b = pl + Ml @ Vector((w2, 0.006 * hs, 0)), pr + Mr @ Vector((-w2, 0.006 * hs, 0))
        mid = (a + b) / 2 + Vector((0, 0.004 * hs, -0.006 * hs))
        m.pipe([a, mid, b], t * 0.9, gcol, hw, seg=5, surf='gloss')
    if look.get('photoHead'):
        photo_head(m, spec, B, head_from)
    if getattr(m, 'uv', None) and B.real and top == 'tshirt':
        m.photo = dict(getattr(m, 'photo', None) or {}, **cloth_textures(o))
    return m


TEE_TILE = 0.45  # nominal metres of knit per repeat of the tee texture (both ways)


def uv_faces(m, f0, fn, su):
    """UVs for faces f0.. from fn(vertex) -> (fraction round the part, v); the fraction is unwrapped across
    the seam and scaled by su (whole repeats, so the texture closes round the part)."""
    for fi in range(f0, len(m.faces)):
        q = [fn(m.verts[i]) for i in m.faces[fi][0]]
        us = [u % 1.0 for u, _ in q]
        if max(us) - min(us) > 0.5:
            us = [u + 1.0 if u < 0.5 else u for u in us]
        m.uv[fi] = [(u * su, v) for u, (_, v) in zip(us, q)]


def cloth_textures(o):
    """Knitted space-dye marl for the tee and washed denim for the jeans, drawn here (seeded, so builds
    repeat) and saved as JPEGs for the GLB. Returns {key: path}."""
    import numpy as np
    import tempfile
    out = tempfile.mkdtemp(prefix='crow_cloth_')
    R = np.random.default_rng(5)

    def srgb(h):
        return np.array(hexrgb(h), float)

    def blur1(a, r, axis):
        k = np.exp(-0.5 * (np.arange(-3 * r, 3 * r + 1) / max(r, 1e-3)) ** 2)
        k /= k.sum()
        return np.apply_along_axis(lambda v: np.convolve(np.r_[v[-3 * r:], v, v[:3 * r]], k, 'valid'), axis, a)

    # ---- tee: rows of knit, each a run of space-dyed yarn changing colour every few centimetres
    N = 1024
    base = srgb(o.get('shirt') or '#4c4c4f')
    dyes = [srgb(c) for c in (o.get('spaceDye') or [])] + [base]
    wts = np.array([0.3, 0.28, 0.13, 0.07, 0.22][:len(dyes)])
    wts /= wts.sum()
    img = np.zeros((N, N, 3))
    y = 0
    while y < N:
        h = int(R.integers(3, 7))
        x = 0
        row = np.zeros((N, 3))
        while x < N:
            ln = int(np.clip(R.lognormal(4.0, 0.9), 8, 400))
            row[x:x + ln] = dyes[R.choice(len(dyes), p=wts)]
            x += ln
        for k in range(h):
            if y + k < N:
                img[y + k] = row * (0.88 + 0.12 * math.sin(math.pi * (k + 0.5) / h))  # each knit row rounds over
        y += h
    xx = np.arange(N)
    img *= (1 + 0.05 * np.sin(xx * math.pi / 2))[None, :, None]  # the stitches
    img *= (1 + 0.05 * R.standard_normal((N, N)))[..., None]
    img = np.stack([blur1(img[..., c], 2, 1) for c in range(3)], -1)  # soft ends to each colour run
    img = img * 0.85 + base * 0.15  # yarn colours blend a little at a distance
    tee = os.path.join(out, 'tee.jpg')
    # ---- jeans: indigo twill, faded over the thighs, knees and seat, darker seams (u: round the leg from the
    # outseam, 0.25 back, 0.5 inseam, 0.75 front; v: up the leg)
    Wj, Hj = 256, 512
    U = (np.arange(Wj) + 0.5) / Wj
    V = (np.arange(Hj) + 0.5) / Hj
    UU, VV = np.meshgrid(U, V)
    dark, light = srgb(o.get('trousers') or '#1d2740') * 0.72, srgb('#34425f')

    def g(t, c, w):
        d = (t - c + 0.5) % 1.0 - 0.5
        return np.exp(-0.5 * (d / w) ** 2)

    def band(t, a, b, soft):
        return np.clip((t - a) / soft, 0, 1) * np.clip((b - t) / soft, 0, 1)
    fade = 0.45 * g(UU, 0.75, 0.11) * band(VV, 0.52, 0.93, 0.08)          # thighs
    fade += 0.4 * g(UU, 0.75, 0.09) * band(VV, 0.4, 0.52, 0.04)            # knees
    fade += 0.35 * g(UU, 0.25, 0.12) * band(VV, 0.84, 1.0, 0.05)           # seat
    fade += 0.08 * band(VV, 0.12, 0.98, 0.1)                                # overall wear
    wh = np.zeros_like(UU)
    for k in range(6):                                                      # whiskers by the fly
        c = 0.62 + 0.012 * k
        wh += np.exp(-0.5 * (((UU - c) - (VV - 0.9) * 0.6) / 0.004) ** 2) * band(VV, 0.85, 0.93, 0.015)
    fade += 0.35 * wh
    fade *= 1 + 0.35 * blur1(R.standard_normal((Hj, Wj)), 2, 1)              # streaky, not smooth
    fade = np.clip(fade, 0, 1)
    jim = dark[None, None] * (1 - fade[..., None]) + light[None, None] * fade[..., None]
    tw_ = 1 + 0.1 * np.sin((np.arange(Wj)[None, :] + np.arange(Hj)[:, None]) * 2 * math.pi / 3)  # twill
    slub = 1 + 0.06 * blur1(R.standard_normal((1, Wj)), 1, 1)                 # uneven warp threads
    jim *= (tw_ * slub)[..., None]
    jim *= (1 + 0.05 * R.standard_normal((Hj, Wj)))[..., None]
    for c, wd in ((0.0, 0.006), (0.5, 0.004)):                               # outseam and inseam
        sm = g(UU, c, wd)[..., None]
        jim = jim * (1 - 0.45 * sm) + srgb('#a5713c') * 0.6 * (sm * g(VV * 40, 0, 0.15)[..., None] * 0.6)
    jim = np.clip(jim, 0, 1)
    jeans = os.path.join(out, 'jeans.jpg')
    for path, a in ((tee, np.clip(img, 0, 1)), (jeans, jim)):
        h, w = a.shape[:2]
        im = bpy.data.images.new(os.path.basename(path), w, h, alpha=False)
        px = np.concatenate([a, np.ones((h, w, 1))], -1).astype(np.float32)
        im.pixels.foreach_set(px.ravel())
        im.filepath_raw = path
        im.file_format = 'JPEG'
        im.save()
        bpy.data.images.remove(im)
    return {'tee': tee, 'jeans': jeans}


def photo_head(m, spec, B, head_from):
    """Swap the modelled head (every face from head_from on) for the photo-built one."""
    ph = spec['look']['photoHead']
    J = json.load(open(os.path.join(SPECS, spec['id'], ph['dir'], 'head.json')))
    del m.faces[head_from:]
    used = sorted({i for f in m.faces for i in f[0]})
    remap = {o: n for n, o in enumerate(used)}
    m.verts = [m.verts[i] for i in used]
    m.weights = [m.weights[i] for i in used]
    m.faces = [(tuple(remap[i] for i in f[0]),) + f[1:] for f in m.faces]
    # place it: chin where the modelled chin was (1.43, on the neck), the neck under the skull, and
    # scaled so that after the whole model is scaled to the spec height the head is `scale` x real size
    H = float(spec.get('height', 1.75))
    chin = Vector(J['chin'])
    span = J['top'] - chin.y
    s_real = ph.get('scale', 1.0)
    y_chin = 1.41  # chin ~5 cm above the collar notch (real proportions)
    sc = s_real * y_chin / (H - s_real * span)
    T = Vector((0, y_chin - sc * chin.y, 0.005 - sc * 0.042))  # neck under the ears, not under the cheeks
    hw = rigid('head')
    nw = ystack([('chest', 0), ('neck', 1.40), ('head', 1.45)], 0.025)  # the head's own neck moves with the body's
    m.uv = getattr(m, 'uv', {})
    for part in J['parts']:
        base = len(m.verts)
        for v in part['verts']:
            p = T + Vector(v) * sc
            low = part['name'] == 'head' and (v[1] < -0.07 or v[2] > 0.02)  # below the jaw, or behind the ears
            m.vert(p, nw if low else hw)
        surf = {'hair': 'photohair', 'cards': 'photocards'}.get(part['name'], 'photo')
        for f, uvs in zip(part['faces'], part['uvs']):
            m.uv[len(m.faces)] = uvs
            m.faces.append((tuple(base + i for i in f), '#ffffff', surf, True))
    d = os.path.join(SPECS, spec['id'], ph['dir'])
    m.photo = {k: os.path.join(d, f) for k, f in J['textures'].items()}
    # frame the portraits on this head (it's smaller and lower than the modelled one)
    B.hc = T + Vector((0, 0.035, 0.045)) * sc
    B.photo_frames = {'portrait': (B.hc.y - 0.11, 0.56), 'face': (B.hc.y - 0.015, 0.34)}


# ================================================================ Blender objects
def make_material(name, rough, lens=False, image=None, cutout=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = rough
    if image is not None:
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = image
        tex.interpolation = 'Linear'
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        if cutout:  # alpha-tested strands: Round -> glTF alphaMode MASK (cutoff 0.5), both sides drawn
            rnd = nt.nodes.new('ShaderNodeMath')
            rnd.operation = 'ROUND'
            nt.links.new(tex.outputs['Alpha'], rnd.inputs[0])
            nt.links.new(rnd.outputs[0], bsdf.inputs['Alpha'])
            mat.use_backface_culling = False
            try:
                mat.surface_render_method = 'DITHERED'
            except Exception:
                mat.blend_method = 'CLIP'
        for k in ('Specular IOR Level', 'Specular'):
            if k in bsdf.inputs:
                bsdf.inputs[k].default_value = 0.2 if name.startswith('Hair') or name in ('Tee', 'Jeans') else 0.35
                break
    elif lens:
        bsdf.inputs['Base Color'].default_value = lin('#dfe9ee')
        bsdf.inputs['Alpha'].default_value = 0.2
        bsdf.inputs['Metallic'].default_value = 0.0
        try:
            mat.surface_render_method = 'BLENDED'
        except Exception:
            mat.blend_method = 'BLEND'
    else:
        ca = nt.nodes.new('ShaderNodeVertexColor')
        ca.layer_name = 'Col'
        nt.links.new(ca.outputs['Color'], bsdf.inputs['Base Color'])
    return mat


SURF_ROUGH = {'knit': 0.95, 'matte': 0.78, 'gloss': 0.32, 'photo': 0.58, 'photohair': 0.72, 'photocards': 0.66, 'tee': 0.92, 'jeans': 0.84}


def build_objects(cid, spec, B, mb, k):
    """Scale nominal -> spec height (k), create armature + skinned mesh + root empty."""
    # ---- armature
    arm_data = bpy.data.armatures.new(cid + '_skeleton')
    arm = bpy.data.objects.new(cid + '_rig', arm_data)
    root = bpy.data.objects.new(cid, None)
    root.empty_display_type = 'ARROWS'
    for ob in (root, arm):
        bpy.context.scene.collection.objects.link(ob)
    arm.parent = root
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones
    fwd, up = Vector((0, 1, 0)), Vector((0, 0, 1))  # Blender: character front = +Y, up = +Z

    def bone(name, head, tail, parent=None, roll_to=fwd, connect=False):
        b = eb.new(name)
        b.head = G(Vector(head) * k)
        b.tail = G(Vector(tail) * k)
        b.align_roll(roll_to)
        if parent:
            b.parent = eb[parent]
            b.use_connect = connect
        return b
    bone('root', (0, 0, 0), (0, 0.12, 0))
    bone('hips', (0, B.hipsY, 0), (0, B.spineY, 0), 'root')
    bone('spine', (0, B.spineY, 0), (0, B.chestY, 0), 'hips', connect=True)
    bone('chest', (0, B.chestY, 0), (0, B.neckY, 0), 'spine', connect=True)
    bone('neck', (0, B.neckY, 0), (0, B.headY, 0), 'chest', connect=True)
    bone('head', (0, B.headY, 0), (0, B.headY + 0.25, 0), 'neck', connect=True)
    for s, side in ((-1, 'L'), (1, 'R')):
        bone('shoulder_' + side, (s * 0.05, B.shY, 0), (s * B.shX, B.shY, 0), 'chest')
        bone('upper_arm_' + side, (s * B.shX, B.shY, 0), (s * B.shX, B.elbow, 0), 'shoulder_' + side, connect=True)
        bone('forearm_' + side, (s * B.shX, B.elbow, 0), (s * B.shX, B.wrist, 0), 'upper_arm_' + side, connect=True)
        bone('hand_' + side, (s * B.shX, B.wrist, 0), (s * B.shX, B.handTip, 0), 'forearm_' + side, connect=True)
        bone('thigh_' + side, (s * B.hipX, B.hip, 0), (s * B.hipX, B.knee, 0), 'hips')
        bone('shin_' + side, (s * B.hipX, B.knee, 0), (s * B.hipX, B.ankle, 0), 'thigh_' + side, connect=True)
        bone('foot_' + side, (s * B.hipX, B.ankle, 0), (s * B.hipX, 0.03, -0.15), 'shin_' + side, roll_to=up, connect=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'XYZ'
    for b in arm_data.bones:
        b.use_deform = b.name != 'root'

    # ---- mesh
    verts = [G(v * k) for v in mb.verts]
    faces = [f[0] for f in mb.faces]
    me = bpy.data.meshes.new(cid + '_mesh')
    me.from_pydata(verts, [], faces)
    me.validate(clean_customdata=False)
    surfs = []
    for f in mb.faces:
        if f[2] not in surfs:
            surfs.append(f[2])
    order = [s for s in ('matte', 'gloss', 'lens', 'photo', 'photohair', 'photocards', 'tee', 'jeans', 'knit') if s in surfs]
    images = {}
    for key, path in (getattr(mb, 'photo', None) or {}).items():
        images[key] = bpy.data.images.load(path)
        images[key].name = f'{cid}_{key}'
    for s in order:
        img = images.get('strands' if s == 'photocards' else 'atlas') if s.startswith('photo') else images.get(s)
        me.materials.append(make_material({'matte': 'Body', 'gloss': 'Gloss', 'lens': 'Lens', 'photo': 'Face', 'photohair': 'Hair', 'photocards': 'HairCards',
                                           'tee': 'Tee', 'jeans': 'Jeans', 'knit': 'Knit'}[s],
                                          SURF_ROUGH.get(s, 0.1), lens=s == 'lens', image=img, cutout=s == 'photocards'))
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    cols = {}
    for poly, f in zip(me.polygons, mb.faces):
        poly.material_index = order.index(f[2])
        poly.use_smooth = f[3]
        c = cols.get(f[1]) or cols.setdefault(f[1], lin(f[1]))
        for li in poly.loop_indices:
            ca.data[li].color = c
    me.color_attributes.active_color = ca
    if getattr(mb, 'uv', None):
        uvl = me.uv_layers.new(name='UVMap')
        for fi, uvs in mb.uv.items():
            poly = me.polygons[fi]
            for li, q in zip(poly.loop_indices, uvs):
                uvl.data[li].uv = q
    ob = bpy.data.objects.new(cid + '_body', me)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm
    groups = {b: ob.vertex_groups.new(name=b) for b in BONES if b != 'root'}
    buckets = {}
    for i, w in enumerate(mb.weights):
        items = sorted(((b, x) for b, x in w.items() if x > 1e-4), key=lambda q: -q[1])[:4]
        tot = sum(x for _, x in items) or 1
        for b, x in items:
            buckets.setdefault((b, round(x / tot, 4)), []).append(i)
    for (b, x), idx in buckets.items():
        groups[b].add(idx, x, 'REPLACE')
    return root, arm, ob


# ================================================================ animation
class Rig:
    """Leg lengths and helpers for posing (in metres at final scale)."""

    def __init__(self, B, k):
        self.k = k
        self.thigh = (B.hip - B.knee) * k
        self.shin = (B.knee - B.ankle) * k
        self.hipY = B.hip * k
        self.ankleY = B.ankle * k
        self.hipX = B.hipX * k
        self.toe = Vector((0.15 * k, -0.055 * k))   # foot tail relative to ankle (forward, up)
        self.heel = Vector((-0.06 * k, -0.08 * k))
        self.overshoot = 0.0

    def ik(self, hip_f, hip_y, ankle_f, ankle_y, pitch):
        """Sagittal 2-bone IK. Returns (thigh, shin, foot) X rotations (+ = tip forward/up)."""
        F, U = ankle_f - hip_f, ankle_y - hip_y
        d = math.hypot(F, U)
        a, b = self.thigh, self.shin
        dmax = 0.9995 * (a + b)
        if d > dmax:
            self.overshoot = max(self.overshoot, d - dmax)
            F, U = F * dmax / d, U * dmax / d
            d = dmax
        phi = math.atan2(F, -U)
        al = math.acos(max(-1, min(1, (a * a + d * d - b * b) / (2 * a * d))))
        be = math.acos(max(-1, min(1, (b * b + d * d - a * a) / (2 * b * d))))
        return phi + al, -(al + be), pitch - (phi - be)

    def stance_ankle(self, f_flat, p):
        """Ankle position for a foot on the ground whose flat-foot ankle would be at f_flat,
        pitched by p (p < 0: heel up, rolling on the toe; p > 0: toes up, on the heel)."""
        if abs(p) < 1e-6:
            return Vector((f_flat, self.ankleY))
        piv = self.toe if p < 0 else self.heel
        g = Vector((f_flat, self.ankleY)) + piv
        v = -piv
        c, s = math.cos(p), math.sin(p)
        return g + Vector((v.x * c - v.y * s, v.x * s + v.y * c))

    def ground_dy(self, pose):
        """How far to move the hips so the lowest ankle is at ankle height (FK legs)."""
        lows = []
        for side in 'LR':
            t1 = pose.get('thigh_' + side, (0, 0, 0))
            t2 = pose.get('shin_' + side, (0, 0, 0))
            y = -(self.thigh * math.cos(t1[0]) + self.shin * math.cos(t1[0] + t2[0])) * math.cos(t1[2])
            lows.append(y)
        return self.ankleY - (self.hipY + min(lows))


def V3(x=0.0, y=0.0, z=0.0):
    return [x, y, z]


def neutral():
    return {'upper_arm_L': V3(0.02, 0, 0.07), 'upper_arm_R': V3(0.02, 0, -0.07), 'forearm_L': V3(0.14), 'forearm_R': V3(0.14),
            'hand_L': V3(0, 0, 0), 'hand_R': V3(0, 0, 0), 'loc': V3(0, 0, 0)}


def merged(base, **kw):
    p = {k: list(v) for k, v in base.items()}
    for k, v in kw.items():
        p[k] = list(v)
    return p


def flat_feet(p, sides='LR'):
    for s in sides:
        t, sh = p.get('thigh_' + s, V3()), p.get('shin_' + s, V3())
        f = p.get('foot_' + s, V3())
        p['foot_' + s] = [-(t[0] + sh[0]), -t[2] if s else 0, f[2]]
    return p


def grounded(rig, p, extra=0.0):
    p['loc'] = [p.get('loc', V3())[0], rig.ground_dy(p) + extra, p.get('loc', V3())[2]]
    return p


def keyposes(keys, n_frames, loop=False):
    """keys: [(frame, pose)]; Catmull-Rom per channel, sampled every frame 0..n_frames."""
    chans = set()
    for _, p in keys:
        chans.update(p.keys())
    frames = []
    for fr in range(n_frames + 1):
        i = 0
        while i < len(keys) - 2 and keys[i + 1][0] <= fr:
            i += 1
        f0, p1 = keys[i]
        f1, p2 = keys[i + 1]
        t = 0.0 if f1 == f0 else max(0.0, min(1.0, (fr - f0) / (f1 - f0)))
        p0 = keys[i - 1][1] if i > 0 else (keys[-2][1] if loop else p1)
        p3 = keys[i + 2][1] if i + 2 < len(keys) else (keys[1][1] if loop else p2)
        pose = {}
        for c in chans:
            def g(p):
                return p.get(c, [0, 0, 0])
            a, b, cc, d = g(p0), g(p1), g(p2), g(p3)
            pose[c] = [0.5 * ((2 * b[j]) + (-a[j] + cc[j]) * t + (2 * a[j] - 5 * b[j] + 4 * cc[j] - d[j]) * t * t +
                              (-a[j] + 3 * b[j] - 3 * cc[j] + d[j]) * t * t * t) for j in range(3)]
        frames.append(pose)
    return frames


def gait(rig, v, n, s, fr, drop, bob, bob_up, lift, lift_peak, p_off, p_strike, arm, arm_base, elbow, elbow_sw, lean, yaw, sway, knee_drive):
    """A planted-foot locomotion cycle of n frames for ground speed v (m/s)."""
    T = n / FPS
    D = v * s * T
    Fc = D * fr
    k = rig.k
    frames = []
    for i in range(n + 1):
        ph = i / n
        hy = -drop * k + bob * k * (1 if bob_up else -1) * math.cos(4 * math.pi * (ph - s / 2))
        hx = -sway * k * math.cos(2 * math.pi * (ph - s / 2))
        ry = -yaw * math.cos(2 * math.pi * ph)
        pose = {'loc': V3(hx, hy, 0), 'hips': V3(0, ry, 0)}
        for side, off in (('L', 0.0), ('R', 0.5)):
            q = (ph + off) % 1.0
            sgn = -1 if side == 'L' else 1
            hip_f = -sgn * rig.hipX * math.sin(ry)
            if q < s:
                x = q / s
                f_flat = Fc - D * x
                p = p_strike * (1 - x / 0.18) if x < 0.18 else (p_off * smooth((x - 0.55) / 0.45) if x > 0.55 else 0.0)
                a = rig.stance_ankle(f_flat, p)
            else:
                u = (q - s) / (1 - s)
                a0 = rig.stance_ankle(Fc - D, p_off)
                a1 = rig.stance_ankle(Fc, p_strike)
                e = smooth(u ** knee_drive)
                f = lerp(a0.x, a1.x, e)
                lp = math.sin(math.pi * u ** (math.log(0.5) / math.log(lift_peak)))
                y = lerp(a0.y, a1.y, u) + lift * k * lp
                p = lerp(p_off, p_strike, u) - 0.25 * math.sin(math.pi * u)
                a = Vector((f, y))
            t1, t2, t3 = rig.ik(hip_f, rig.hipY + hy, a.x, a.y, p)
            pose['thigh_' + side] = V3(t1)
            pose['shin_' + side] = V3(t2)
            pose['foot_' + side] = V3(t3)
        c = math.cos(2 * math.pi * ph)
        pose['upper_arm_L'] = V3(arm_base - arm * c, 0, 0.08)
        pose['upper_arm_R'] = V3(arm_base + arm * c, 0, -0.08)
        pose['forearm_L'] = V3(elbow + elbow_sw * max(0, -c))
        pose['forearm_R'] = V3(elbow + elbow_sw * max(0, c))
        pose['spine'] = V3(lean * 0.6, -0.5 * ry, 0)
        pose['chest'] = V3(lean * 0.4 + 0.02 * math.cos(4 * math.pi * ph), -1.0 * ry, 0)
        pose['neck'] = V3(-lean * 0.45, 0.3 * ry, 0)
        pose['head'] = V3(-lean * 0.45 - 0.02 * math.cos(4 * math.pi * ph), 0.2 * ry, 0)
        frames.append(pose)
    return frames


def hold(rig, pose, n=60, breathe=1.0):
    frames = []
    for i in range(n + 1):
        t = 2 * math.pi * i / n
        p = {kk: list(vv) for kk, vv in pose.items()}
        ch = p.setdefault('chest', V3())
        ch[0] += 0.018 * breathe * math.sin(t)
        hd = p.setdefault('head', V3())
        hd[0] -= 0.01 * breathe * math.sin(t)
        hd[1] += 0.03 * breathe * math.sin(t)
        for s in 'LR':
            ua = p.setdefault('upper_arm_' + s, V3())
            ua[0] += 0.015 * breathe * math.sin(t + 0.6)
        frames.append(p)
    return frames


def make_clips(rig, k):
    clips = {}
    N = neutral()

    # ---- Idle: 3 s, breathing, a little weight shift, a glance round
    idle = []
    n = 90
    for i in range(n + 1):
        t = 2 * math.pi * i / n
        p = merged(N)
        dx = 0.012 * k * math.sin(t)
        dy = -0.012 * k + 0.004 * k * math.sin(2 * t)
        p['loc'] = V3(dx, dy, 0)
        p['hips'] = V3(0, 0.03 * math.sin(t), -0.025 * math.sin(t))
        p['spine'] = V3(0.02 + 0.01 * math.sin(2 * t), 0, 0.02 * math.sin(t))
        p['chest'] = V3(0.02 * math.sin(2 * t + 0.4), -0.02 * math.sin(t), 0.008 * math.sin(t))
        p['head'] = V3(-0.03 + 0.015 * math.sin(2 * t), 0.12 * math.sin(t + 1.0), -0.01 * math.sin(t))
        p['upper_arm_L'][0] += 0.03 * math.sin(t + 0.5)
        p['upper_arm_R'][0] += 0.03 * math.sin(t + 0.9)
        p['upper_arm_L'][2] += 0.015 * math.sin(2 * t)
        p['upper_arm_R'][2] -= 0.015 * math.sin(2 * t)
        for side in 'LR':
            sg = -1 if side == 'L' else 1
            hip_f = 0.0
            # hips shift sideways: feet stay put, so the leg tilts (approximate with a small thigh roll)
            t1, t2, t3 = rig.ik(hip_f, rig.hipY + dy, 0.0, rig.ankleY, 0.0)
            roll = math.atan2(dx, rig.hipY - rig.ankleY)
            p['thigh_' + side] = V3(t1, 0, -roll)
            p['shin_' + side] = V3(t2)
            p['foot_' + side] = V3(t3, 0, roll)
        idle.append(p)
    clips['Idle'] = idle

    # ---- Walk and Run: lengths scale with the character so the stride fits the legs
    nw = max(12, round(16 * k))
    nr = max(10, round(14 * k))
    clips['Walk'] = gait(rig, WALK_SPEED, nw, s=0.40, fr=0.40, drop=0.075, bob=0.018, bob_up=True, lift=0.13, lift_peak=0.45,
                         p_off=-0.75, p_strike=0.18, arm=0.42, arm_base=0.05, elbow=0.75, elbow_sw=0.35, lean=0.08, yaw=0.12,
                         sway=0.012, knee_drive=1.0)
    clips['Run'] = gait(rig, RUN_SPEED, nr, s=0.24, fr=0.36, drop=0.06, bob=0.03, bob_up=False, lift=0.32, lift_peak=0.38,
                        p_off=-0.95, p_strike=0.1, arm=0.75, arm_base=0.12, elbow=1.45, elbow_sw=0.25, lean=0.24, yaw=0.16,
                        sway=0.008, knee_drive=1.35)

    # ---- Jump: take-off into an air pose (held by the game)
    j0 = merged(N, spine=V3(0.12), chest=V3(0.05), head=V3(-0.1), loc=V3(0, 0.0, 0),
                upper_arm_L=V3(1.0, 0, 0.12), upper_arm_R=V3(1.0, 0, -0.12), forearm_L=V3(0.4), forearm_R=V3(0.4),
                thigh_L=V3(-0.08), shin_L=V3(-0.1), foot_L=V3(-0.65), thigh_R=V3(0.25), shin_R=V3(-0.35), foot_R=V3(-0.5))
    j1 = merged(N, spine=V3(-0.02), chest=V3(-0.04), head=V3(-0.05),
                upper_arm_L=V3(2.3, 0, 0.3), upper_arm_R=V3(2.3, 0, -0.3), forearm_L=V3(0.35), forearm_R=V3(0.35),
                thigh_L=V3(0.55), shin_L=V3(-0.95), foot_L=V3(-0.35), thigh_R=V3(0.1), shin_R=V3(-0.55), foot_R=V3(-0.5))
    j2 = merged(N, spine=V3(0.08), chest=V3(0.02), head=V3(-0.08),
                upper_arm_L=V3(1.9, 0, 0.55), upper_arm_R=V3(1.9, 0, -0.55), forearm_L=V3(0.45), forearm_R=V3(0.45),
                thigh_L=V3(1.05), shin_L=V3(-1.45), foot_L=V3(-0.1), thigh_R=V3(0.2), shin_R=V3(-1.15), foot_R=V3(-0.35))
    clips['Jump'] = keyposes([(0, j0), (4, j1), (12, j2), (13, j2)], 12)

    # ---- Climb: hands on the rail, knees tucked through, land (0.6 s). The game lifts the body.
    c0 = grounded(rig, flat_feet(merged(N, spine=V3(0.32), chest=V3(0.1), head=V3(-0.3),
                                        upper_arm_L=V3(1.15, 0, 0.12), upper_arm_R=V3(1.15, 0, -0.12), forearm_L=V3(0.3), forearm_R=V3(0.3),
                                        thigh_L=V3(0.35), shin_L=V3(-0.6), thigh_R=V3(0.35), shin_R=V3(-0.6))))
    c1 = merged(N, loc=V3(0, 0.02 * k, 0), spine=V3(0.45), chest=V3(0.12), head=V3(-0.4),
                upper_arm_L=V3(0.45, 0, 0.15), upper_arm_R=V3(0.45, 0, -0.15), forearm_L=V3(0.12), forearm_R=V3(0.12),
                thigh_L=V3(0.9, 0, 0.1), shin_L=V3(-1.6), foot_L=V3(0.15), thigh_R=V3(0.7, 0, -0.1), shin_R=V3(-1.7), foot_R=V3(0.15))
    c2 = merged(N, loc=V3(0, 0.04 * k, 0), spine=V3(0.38), chest=V3(0.12), head=V3(-0.35),
                upper_arm_L=V3(0.12, 0, 0.18), upper_arm_R=V3(0.12, 0, -0.18), forearm_L=V3(0.04), forearm_R=V3(0.04),
                thigh_L=V3(1.55, 0, 0.3), shin_L=V3(-2.1), foot_L=V3(0.2), thigh_R=V3(1.5, 0, -0.3), shin_R=V3(-2.1), foot_R=V3(0.2))
    c3 = merged(N, loc=V3(0, 0.02 * k, 0), spine=V3(0.12), chest=V3(0.02), head=V3(-0.1),
                upper_arm_L=V3(0.9, 0, 0.55), upper_arm_R=V3(0.9, 0, -0.55), forearm_L=V3(0.3), forearm_R=V3(0.3),
                thigh_L=V3(0.75), shin_L=V3(-0.55), foot_L=V3(-0.15), thigh_R=V3(0.55), shin_R=V3(-0.45), foot_R=V3(-0.15))
    c4 = grounded(rig, flat_feet(merged(N, spine=V3(0.18), chest=V3(0.05), head=V3(-0.12),
                                        upper_arm_L=V3(0.35, 0, 0.25), upper_arm_R=V3(0.35, 0, -0.25), forearm_L=V3(0.3), forearm_R=V3(0.3),
                                        thigh_L=V3(0.45), shin_L=V3(-0.8), thigh_R=V3(0.45), shin_R=V3(-0.8))))
    clips['Climb'] = keyposes([(0, c0), (5, c1), (9, c2), (13, c3), (18, c4), (19, c4)], 18)

    # ---- Kick: right foot (0.5 s)
    stand = grounded(rig, flat_feet(merged(N, thigh_L=V3(0.1), shin_L=V3(-0.2), thigh_R=V3(0.1), shin_R=V3(-0.2))))
    k1 = grounded(rig, flat_feet(merged(N, spine=V3(0.14, -0.15), chest=V3(0.06, -0.1), head=V3(-0.15, 0.2),
                                        upper_arm_L=V3(0.55, 0, 0.55), upper_arm_R=V3(-0.45, 0, -0.35), forearm_L=V3(0.4), forearm_R=V3(0.3),
                                        thigh_L=V3(0.22), shin_L=V3(-0.4), thigh_R=V3(-0.6), shin_R=V3(-1.35)), 'L'))
    k1['foot_R'] = V3(-0.45)
    k2 = grounded(rig, flat_feet(merged(N, spine=V3(-0.12, 0.12), chest=V3(-0.06, 0.1), head=V3(0.12, -0.1),
                                        upper_arm_L=V3(0.25, 0, 0.8), upper_arm_R=V3(-0.65, 0, -0.45), forearm_L=V3(0.3), forearm_R=V3(0.3),
                                        thigh_L=V3(0.18), shin_L=V3(-0.32), thigh_R=V3(1.25), shin_R=V3(-0.12)), 'L'))
    k2['foot_R'] = V3(-0.55)
    k3 = grounded(rig, flat_feet(merged(N, spine=V3(-0.16, 0.16), chest=V3(-0.06, 0.12), head=V3(0.12, -0.1),
                                        upper_arm_L=V3(0.2, 0, 0.7), upper_arm_R=V3(-0.5, 0, -0.4), forearm_L=V3(0.3), forearm_R=V3(0.3),
                                        thigh_L=V3(0.15), shin_L=V3(-0.3), thigh_R=V3(1.45), shin_R=V3(-0.35)), 'L'))
    k3['foot_R'] = V3(-0.45)
    clips['Kick'] = keyposes([(0, stand), (5, k1), (8, k2), (10, k3), (15, stand), (16, stand)], 15)

    # ---- Wave: right hand up, three waves, back down (1.2 s)
    up_ = lambda a: merged(N, upper_arm_R=V3(0.25, 0, -1.3), forearm_R=V3(0.1, 0, a), hand_R=V3(0, 0, -0.1),
                           head=V3(0, 0.1, -0.05), chest=V3(0, 0.05, -0.03), upper_arm_L=V3(0.0, 0, 0.05))
    clips['Wave'] = keyposes([(0, N), (8, up_(-1.55)), (12, up_(-1.25)), (16, up_(-1.8)), (20, up_(-1.25)), (24, up_(-1.8)),
                              (28, up_(-1.35)), (36, N), (37, N)], 36)

    # ---- playground poses (loops of 2 s with breathing)
    sit = merged(N, spine=V3(0.06), head=V3(-0.04),
                 thigh_L=V3(1.5, 0, 0.06), shin_L=V3(-1.45), foot_L=V3(0.05), thigh_R=V3(1.5, 0, -0.06), shin_R=V3(-1.45), foot_R=V3(0.05),
                 upper_arm_L=V3(0.55, 0, 0.18), upper_arm_R=V3(0.55, 0, -0.18), forearm_L=V3(1.55), forearm_R=V3(1.55))
    clips['Sit'] = hold(rig, sit)
    hang = merged(N, spine=V3(-0.04), chest=V3(-0.06), head=V3(0.12),
                  upper_arm_L=V3(2.95, 0, 0.12), upper_arm_R=V3(2.95, 0, -0.12), forearm_L=V3(0.06), forearm_R=V3(0.06),
                  hand_L=V3(0.1), hand_R=V3(0.1),
                  thigh_L=V3(0.18), shin_L=V3(-0.35), foot_L=V3(-0.55), thigh_R=V3(0.08), shin_R=V3(-0.5), foot_R=V3(-0.5))
    clips['Hang'] = hold(rig, hang, breathe=0.6)
    slide = merged(N, spine=V3(-0.28), chest=V3(-0.1), neck=V3(0.15), head=V3(0.22),
                   thigh_L=V3(1.45, 0, 0.05), shin_L=V3(-0.06), foot_L=V3(-0.25), thigh_R=V3(1.45, 0, -0.05), shin_R=V3(-0.06), foot_R=V3(-0.25),
                   upper_arm_L=V3(-0.1, 0, 0.85), upper_arm_R=V3(-0.1, 0, -0.85), forearm_L=V3(0.2), forearm_R=V3(0.2))
    clips['Slide'] = hold(rig, slide)
    ab = 0.2
    skate = merged(N, hips=V3(0, -1.45, 0), spine=V3(0.12), chest=V3(0.05, 0.1), neck=V3(0, 0.5), head=V3(-0.05, 0.75),
                   thigh_L=V3(0.45, 0, ab), shin_L=V3(-0.9), thigh_R=V3(0.45, 0, -ab), shin_R=V3(-0.9),
                   upper_arm_L=V3(0.15, 0, 1.05), upper_arm_R=V3(0.15, 0, -1.05), forearm_L=V3(0.25), forearm_R=V3(0.25))
    clips['Skate'] = hold(rig, grounded(rig, flat_feet(skate)))
    push = merged(N, spine=V3(0.16), chest=V3(0.06), head=V3(-0.18),
                  upper_arm_L=V3(1.42, 0, -0.06), upper_arm_R=V3(1.42, 0, 0.06), forearm_L=V3(0.08), forearm_R=V3(0.08),
                  hand_L=V3(-0.5), hand_R=V3(-0.5),
                  thigh_L=V3(0.38), shin_L=V3(-0.32), thigh_R=V3(-0.28), shin_R=V3(-0.12))
    clips['Push'] = hold(rig, grounded(rig, flat_feet(push)))
    crouch = merged(N, spine=V3(0.42), chest=V3(0.18), neck=V3(-0.2), head=V3(-0.3),
                    thigh_L=V3(1.55, 0, 0.16), shin_L=V3(-2.2), thigh_R=V3(1.55, 0, -0.16), shin_R=V3(-2.2),
                    upper_arm_L=V3(0.75, 0, 0.12), upper_arm_R=V3(0.75, 0, -0.12), forearm_L=V3(0.85), forearm_R=V3(0.85))
    clips['Crouch'] = hold(rig, grounded(rig, flat_feet(crouch)))

    # ---- interaction loops (1 s, two strokes each; the game moves the body and sets the rate)
    # Ladder: up a ladder, net or climbing frame, facing it. Reach with one hand while the opposite
    # knee comes up onto the next rung, then the other side. Played backwards to climb down.
    def ladder(s):
        o = 'R' if s == 'L' else 'L'
        p = merged(N, spine=V3(0.14), chest=V3(0.04), neck=V3(-0.1), head=V3(-0.28), loc=V3(0, -0.03 * k, 0))
        p['upper_arm_' + s] = V3(2.8, 0, 0.14 if s == 'L' else -0.14)
        p['forearm_' + s] = V3(0.25)
        p['upper_arm_' + o] = V3(1.75, 0, 0.22 if o == 'L' else -0.22)
        p['forearm_' + o] = V3(1.45)
        p['thigh_' + o] = V3(1.25, 0, 0.08 if o == 'L' else -0.08)
        p['shin_' + o] = V3(-1.75)
        p['foot_' + o] = V3(0.45)
        p['thigh_' + s] = V3(0.18)
        p['shin_' + s] = V3(-0.3)
        p['foot_' + s] = V3(0.05)
        p['hips'] = V3(0, 0, 0.05 if s == 'L' else -0.05)
        return p
    clips['Ladder'] = keyposes([(0, ladder('L')), (15, ladder('R')), (30, ladder('L'))], 30, loop=True)

    # Bars: hand over hand along the monkey bars, body swinging with each reach (the hands stay
    # about at the Hang grip height, so the game hangs it from the same point).
    def bars(s):
        o = 'R' if s == 'L' else 'L'
        sg = 1 if s == 'L' else -1
        p = merged(hang, hips=V3(0, 0.18 * sg, 0), chest=V3(-0.06, 0.12 * sg, 0))
        p['upper_arm_' + s] = V3(2.55, 0, 0.12 * sg)
        p['upper_arm_' + o] = V3(3.35, 0, -0.12 * sg)
        p['forearm_' + s] = V3(0.1)
        p['forearm_' + o] = V3(0.2)
        p['thigh_' + s] = V3(0.42)
        p['shin_' + s] = V3(-0.55)
        p['thigh_' + o] = V3(-0.12)
        p['shin_' + o] = V3(-0.3)
        return p
    clips['Bars'] = keyposes([(0, bars('L')), (15, bars('R')), (30, bars('L'))], 30, loop=True)

    # Crawl: on hands and knees (through the porthole). Knees on y = 0, opposite hand and knee together.
    knee_dy = -(rig.hipY - rig.thigh * 0.985 - 0.05 * k)
    def crawl(s):
        o = 'R' if s == 'L' else 'L'
        p = merged(N, loc=V3(0, knee_dy, 0), spine=V3(1.12), chest=V3(0.34), neck=V3(-0.6), head=V3(-0.55))
        # the torso is tipped forward ~1.45 rad, so arms rotated forward by about that hang straight down
        p['upper_arm_' + s] = V3(1.78, 0, 0.12 if s == 'L' else -0.12)
        p['upper_arm_' + o] = V3(1.25, 0, 0.12 if o == 'L' else -0.12)
        p['forearm_L'] = p['forearm_R'] = V3(0.08)
        p['hand_L'] = p['hand_R'] = V3(0.5)
        p['thigh_' + o] = V3(0.42, 0, 0.06 if o == 'L' else -0.06)
        p['thigh_' + s] = V3(-0.1, 0, 0.06 if s == 'L' else -0.06)
        p['shin_' + o] = V3(-1.95)
        p['shin_' + s] = V3(-1.45)
        p['foot_L'] = p['foot_R'] = V3(-1.0)
        return p
    clips['Crawl'] = keyposes([(0, crawl('L')), (15, crawl('R')), (30, crawl('L'))], 30, loop=True)

    # Pull: leaning back, both hands hauling (a driver out of a car), front foot braced.
    def pull(e):
        return grounded(rig, flat_feet(merged(N, spine=V3(-0.12 - 0.16 * e), chest=V3(-0.04), head=V3(0.08 + 0.08 * e),
                                              upper_arm_L=V3(1.45 - 0.45 * e, 0, -0.05), upper_arm_R=V3(1.45 - 0.45 * e, 0, 0.05),
                                              forearm_L=V3(0.35 + 0.95 * e), forearm_R=V3(0.35 + 0.95 * e),
                                              thigh_L=V3(0.5), shin_L=V3(-0.25), thigh_R=V3(-0.3), shin_R=V3(-0.2))))
    clips['Pull'] = keyposes([(0, pull(0)), (12, pull(1)), (20, pull(0.75)), (30, pull(0))], 30, loop=True)

    # Jiggle: rattling a car door handle with the right hand, the left on the roof (0.5 s).
    def jiggle(a):
        return grounded(rig, flat_feet(merged(N, spine=V3(0.12), chest=V3(0.04), head=V3(-0.08, 0.05),
                                              upper_arm_R=V3(0.95, 0, -0.12), forearm_R=V3(0.8 + 0.12 * a), hand_R=V3(-0.2, 0, 0.35 * a),
                                              upper_arm_L=V3(1.9, 0, 0.25), forearm_L=V3(0.45),
                                              thigh_L=V3(0.12), shin_L=V3(-0.25), thigh_R=V3(0.06), shin_R=V3(-0.2))))
    clips['Jiggle'] = keyposes([(0, jiggle(1)), (4, jiggle(-1)), (8, jiggle(1)), (12, jiggle(-1)), (16, jiggle(1))], 16, loop=True)

    # Use: a one-shot reach out and back with the right hand (a gate, a door, a shop counter; 0.7 s)
    reach = merged(N, spine=V3(0.1), chest=V3(0.04), head=V3(-0.06),
                   upper_arm_R=V3(1.3, 0, -0.08), forearm_R=V3(0.3), hand_R=V3(-0.35))
    reach2 = merged(reach, spine=V3(0.14), upper_arm_R=V3(1.4, 0, -0.08), forearm_R=V3(0.18))
    clips['Use'] = keyposes([(0, N), (7, reach), (12, reach2), (21, N), (22, N)], 21)
    return clips


def bake_clips(arm, clips):
    prefs = bpy.context.preferences.edit
    prefs.keyframe_new_interpolation_type = 'LINEAR'
    arm.animation_data_create()
    actions = {}
    for name, frames in clips.items():
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm.animation_data.action = act
        for i, pose in enumerate(frames):
            for b in BONES:
                pb = arm.pose.bones[b]
                r = pose.get(b, (0, 0, 0))
                pb.rotation_euler = Euler((r[0], r[1], r[2]), 'XYZ')
                pb.keyframe_insert('rotation_euler', frame=i, group=b)
                if b == 'hips':
                    l = pose.get('loc', (0, 0, 0))
                    pb.location = (-l[0], l[1], -l[2])  # hips local: x = character's left, y = up, z = forward
                    pb.keyframe_insert('location', frame=i, group=b)
        act.use_frame_range = True
        act.frame_start, act.frame_end = 0, len(frames) - 1
        try:
            act.use_cyclic = name in LOOP_CLIPS
        except Exception:
            pass
        actions[name] = act
    arm.animation_data.action = None
    return actions


def apply_pose(arm, pose):
    for b in BONES:
        pb = arm.pose.bones[b]
        r = pose.get(b, (0, 0, 0))
        pb.rotation_euler = Euler((r[0], r[1], r[2]), 'XYZ')
        l = pose.get('loc', (0, 0, 0)) if b == 'hips' else (0, 0, 0)
        pb.location = (-l[0], l[1], -l[2]) if b == 'hips' else (0, 0, 0)
    bpy.context.view_layer.update()


def check_axes(arm, k):
    """Guards the rotation conventions the clips are written in (cheap; fails loudly)."""
    P = arm.pose.bones
    base = {b: (P[b].head.copy(), P[b].tail.copy()) for b in BONES}
    tests = [({'thigh_L': V3(0.5)}, lambda: P['thigh_L'].tail.y > base['thigh_L'][1].y + 0.05, 'thigh +X swings forward'),
             ({'upper_arm_L': V3(0, 0, 0.5)}, lambda: P['upper_arm_L'].tail.x < base['upper_arm_L'][1].x - 0.05, 'left arm +Z swings out'),
             ({'upper_arm_R': V3(0, 0, -0.5)}, lambda: P['upper_arm_R'].tail.x > base['upper_arm_R'][1].x + 0.05, 'right arm -Z swings out'),
             ({'spine': V3(0.3)}, lambda: P['chest'].tail.y > base['chest'][1].y + 0.05, 'spine +X leans forward'),
             ({'hips': V3(0, 0.3, 0)}, lambda: P['thigh_L'].head.y < base['thigh_L'][0].y - 0.01, 'hips +Y yaw takes the left hip back'),
             ({'loc': V3(0, 0.1, 0)}, lambda: P['hips'].head.z > base['hips'][0].z + 0.05, 'hips loc y is up'),
             ({'loc': V3(0.1, 0, 0)}, lambda: P['hips'].head.x > base['hips'][0].x + 0.05, 'hips loc x is right'),
             ({'foot_L': V3(0.4)}, lambda: P['foot_L'].tail.z > base['foot_L'][1].z + 0.02, 'foot +X lifts the toes')]
    for pose, ok, what in tests:
        apply_pose(arm, pose)
        if not ok():
            raise RuntimeError('rig axis check failed: ' + what)
    apply_pose(arm, {})


# ================================================================ export + renders
def export_glb(root, arm, body, path):
    uvs = len(body.data.uv_layers) > 0
    bpy.ops.object.select_all(action='DESELECT')
    for o in (root, arm, body):
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_extras=True, export_yup=True,
        export_apply=False, export_materials='EXPORT', export_texcoords=uvs, export_image_format='AUTO', export_jpeg_quality=90, export_normals=True, export_tangents=False,
        export_vertex_color='MATERIAL', export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True,
        export_frame_range=False, export_anim_slide_to_zero=True, export_skins=True, export_influence_nb=4,
        export_def_bones=False, export_optimize_animation_size=True, export_reset_pose_bones=True,
        export_cameras=False, export_lights=False,
    )


def setup_render(engine_samples=32):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    try:
        sc.eevee.taa_render_samples = engine_samples
    except Exception:
        pass
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    world = bpy.data.worlds.new('studio')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.55, 0.58, 0.62, 1)
    bg.inputs['Strength'].default_value = 0.45
    sc.world = world


def add_light(name, kind, energy, loc, target, size=1.0, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.color = color
    if kind == 'AREA':
        ld.size = size
    ob = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    return ob


def look_from(cam, target, direction, dist):
    cam.location = Vector(target) + Vector(direction).normalized() * dist
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat('-Z', 'Y').to_euler()


def setup_studio(H):
    """Camera + key/fill/rim lights around a character of height H (Blender coords, front +Y)."""
    cd = bpy.data.cameras.new('cam')
    cd.sensor_fit = 'VERTICAL'
    cd.sensor_height = 24
    cam = bpy.data.objects.new('cam', cd)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    mid = Vector((0, 0, H * 0.75))
    lights = [add_light('key', 'AREA', 150 * H, (1.6 * H, 2.0 * H, 1.6 * H), mid, size=1.8 * H, color=(1, 0.96, 0.9)),
              add_light('fill', 'AREA', 45 * H, (-2.0 * H, 1.4 * H, 0.9 * H), mid, size=2.0 * H, color=(0.9, 0.95, 1)),
              add_light('rim', 'AREA', 260 * H, (-0.9 * H, -1.8 * H, 1.7 * H), mid + Vector((0, 0, 0.1 * H)), size=1.0 * H, color=(0.85, 0.92, 1)),
              add_light('rim2', 'AREA', 140 * H, (1.2 * H, -1.6 * H, 1.2 * H), mid, size=1.0 * H, color=(1, 0.93, 0.85))]
    return cam, lights


def render(path, w, h):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def render_portraits(cid, arm, actions, B, k, H, outdir):
    cam, _ = setup_studio(H)
    arm.animation_data.action = actions['Idle']
    try:
        arm.animation_data.action_slot = actions['Idle'].slots[0]
    except Exception:
        pass
    bpy.context.scene.frame_set(0)
    head = Vector((0, 0, (B.hc.y + 0.02) * k))
    cam.data.lens = 85
    # portrait: head and shoulders, from front-left of the character (its right cheek towards camera)
    target = Vector((0, 0, (B.hc.y - 0.17 * B.hs) * k))
    frame_h = (0.78 + 0.14 * (B.hs - 1)) * k
    if getattr(B, 'photo_frames', None):
        target, frame_h = Vector((0, 0, B.photo_frames['portrait'][0] * k)), B.photo_frames['portrait'][1] * k
    dist = (frame_h / 2) / math.tan(math.atan(12 / 85))
    look_from(cam, target, (0.48, 1.0, 0.1), dist)
    render(os.path.join(outdir, 'portrait.png'), 512, 640)
    # full body
    cam.data.lens = 70
    frame_h = H * 1.1
    dist = (frame_h / 2) / math.tan(math.atan(12 / 70))
    look_from(cam, Vector((0, 0, H * 0.5)), (0.55, 1.0, 0.12), dist)
    render(os.path.join(outdir, 'fullbody.png'), 512, 1024)
    arm.animation_data.action = None


def render_face(cid, arm, actions, B, k, outdir):
    """Close-ups of the face (front and 3/4), for checking a likeness; not used by the game."""
    cam = bpy.context.scene.camera
    arm.animation_data.action = actions['Idle']
    try:
        arm.animation_data.action_slot = actions['Idle'].slots[0]
    except Exception:
        pass
    bpy.context.scene.frame_set(0)
    cam.data.lens = 85
    target = Vector((0, 0, (B.hc.y - 0.01) * k))
    frame_h = 0.44 * B.hs * k
    if getattr(B, 'photo_frames', None):
        target, frame_h = Vector((0, 0, B.photo_frames['face'][0] * k)), B.photo_frames['face'][1] * k
    dist = (frame_h / 2) / math.tan(math.atan(12 / 85))
    for name, d in (('front', (0, 1.0, 0.04)), ('34', (0.62, 1.0, 0.06)), ('side', (1.0, 0.12, 0.04)), ('back34', (-0.75, -1.0, 0.08))):
        look_from(cam, target, d, dist)
        render(os.path.join(outdir, f'{cid}-face-{name}.png'), 640, 640)
    # head and shoulders straight on, for checking proportions
    fh = 0.95 * k
    look_from(cam, Vector((0, 0, (B.hc.y - 0.28) * k)), (0, 1.0, 0.03), (fh / 2) / math.tan(math.atan(12 / 85)))
    render(os.path.join(outdir, f'{cid}-face-bust.png'), 640, 640)
    arm.animation_data.action = None


def render_detail(cid, arm, actions, B, k, outdir):
    """Close-ups of the outfit (chest, back, feet, cap) in the idle pose, for checking clothing detail;
    not used by the game."""
    cam = bpy.context.scene.camera
    arm.animation_data.action = actions['Idle']
    try:
        arm.animation_data.action_slot = actions['Idle'].slots[0]
    except Exception:
        pass
    bpy.context.scene.frame_set(0)
    cam.data.lens = 85
    shots = (('chest', 1.12, 0.62, (0.25, 1.0, 0.02)), ('back', 1.12, 0.62, (-0.2, -1.0, 0.04)),
             ('feet', 0.07, 0.3, (0.7, 1.0, 0.45)), ('feet-side', 0.06, 0.3, (1.0, 0.05, 0.12)),
             ('cap', B.hc.y + 0.06, 0.3, (0.15, 1.0, 0.35)))
    for name, ty, fh, d in shots:
        dist = (fh * k / 2) / math.tan(math.atan(12 / 85))
        look_from(cam, Vector((0, 0, ty * k)), d, dist)
        render(os.path.join(outdir, f'{cid}-detail-{name}.png'), 640, 640)
    arm.animation_data.action = None


def render_contact(cid, arm, actions, clips, H, outdir):
    """Grid of small renders of animation frames, on a floor, side-ish view, labelled."""
    import numpy as np
    sc = bpy.context.scene
    sc.render.film_transparent = False
    floor = bpy.data.meshes.new('floor')
    s = 3 * H
    floor.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    fm = bpy.data.materials.new('floor')
    fm.use_nodes = True
    next(n for n in fm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (0.35, 0.42, 0.3, 1)
    floor.materials.append(fm)
    fo = bpy.data.objects.new('floor', floor)
    sc.collection.objects.link(fo)
    cam = sc.camera
    cam.data.lens = 50
    td = bpy.data.curves.new('label', 'FONT')
    lab = bpy.data.objects.new('label', td)
    sc.collection.objects.link(lab)
    td.size = 0.022
    tm = bpy.data.materials.new('label')
    tm.use_nodes = True
    em = tm.node_tree.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (0, 0, 0, 1)
    tm.node_tree.links.new(em.outputs[0], tm.node_tree.nodes['Material Output'].inputs['Surface'])
    td.materials.append(tm)
    lab.parent = cam
    lab.location = (-0.15, -0.225, -1.0)
    cells = []
    for name, frs in (('Walk', 4), ('Run', 4), ('Jump', 2), ('Climb', 4), ('Kick', 3), ('Wave', 2), ('Idle', 1),
                      ('Sit', 1), ('Hang', 1), ('Slide', 1), ('Skate', 1), ('Push', 1), ('Crouch', 1),
                      ('Ladder', 2), ('Bars', 2), ('Crawl', 2), ('Pull', 2), ('Jiggle', 1), ('Use', 1)):
        n = len(clips[name]) - 1
        if name in ('Walk', 'Run'):
            pick = [round(n * i / frs) for i in range(frs)]
        elif name == 'Jump':
            pick = [3, n]
        elif name == 'Climb':
            pick = [0, 5, 9, 13]
        elif name == 'Kick':
            pick = [5, 8, 10]
        elif name == 'Wave':
            pick = [12, 16]
        elif name in ('Ladder', 'Bars', 'Crawl', 'Pull'):
            pick = [0, 15] if name != 'Pull' else [0, 12]
        elif name == 'Use':
            pick = [10]
        else:
            pick = [0]
        for f in pick:
            cells.append((name, f))
    W, Hh = 220, 330
    cols = 8
    rows = (len(cells) + cols - 1) // cols
    sheet = np.ones((rows * Hh, cols * W, 4), dtype=np.float32)
    tmp = os.path.join(outdir, '_cell.png')
    for i, (name, f) in enumerate(cells):
        arm.animation_data.action = actions[name]
        try:
            arm.animation_data.action_slot = actions[name].slots[0]
        except Exception:
            pass
        sc.frame_set(f)
        td.body = f'{name} {f}'
        side = (1.0, 0.05, 0.12) if name in ('Crawl', 'Ladder') else (0.4, 1.0, 0.18) if name == 'Skate' else (0.85, 0.55, 0.18)
        look_from(cam, Vector((0, 0, H * (0.4 if name == 'Crawl' else 0.66))), side, H * 2.9)
        render(tmp, W, Hh)
        img = bpy.data.images.load(tmp)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(Hh, W, 4)
        bpy.data.images.remove(img)
        r, c = i // cols, i % cols
        sheet[(rows - 1 - r) * Hh:(rows - r) * Hh, c * W:(c + 1) * W] = px
    os.remove(tmp)
    out = bpy.data.images.new('contact', cols * W, rows * Hh, alpha=True)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = os.path.join(outdir, f'{cid}_contact.png')
    out.file_format = 'PNG'
    out.save()
    arm.animation_data.action = None
    return out.filepath_raw


def measure_poses(arm, clips, k):
    """Seat height for Sit/Slide and grip height for Hang, from the evaluated pose (metres)."""
    out = {}
    for name in ('Sit', 'Slide'):
        apply_pose(arm, clips[name][0])
        P = arm.pose.bones
        thigh_y = min(P['thigh_L'].head.z, P['thigh_L'].tail.z)
        out[name] = {'seat': round(thigh_y - 0.08 * k, 3)}
    apply_pose(arm, clips['Hang'][0])
    P = arm.pose.bones
    out['Hang'] = {'grip': round((P['hand_L'].head.z + P['hand_L'].tail.z) / 2, 3)}
    apply_pose(arm, {})
    return out


# ================================================================ main
def build(cid, opts):
    t0 = time.time()
    spec = load_spec(cid)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = FPS
    H = float(spec.get('height', 1.75))
    B = Body(spec)
    mb = build_mesh(spec, B)
    top = max(v.y for v in mb.verts)
    k = H / top
    root, arm, body = build_objects(cid, spec, B, mb, k)
    check_axes(arm, k)
    rig = Rig(B, k)
    clips = make_clips(rig, k)
    if rig.overshoot > 0.02 * k:
        print(f'CROW_WARN {cid}: a foot target was {rig.overshoot:.3f} m out of reach (some foot slide)')
    actions = bake_clips(arm, clips)
    poses = measure_poses(arm, clips, k)
    meta = {'kind': 'character', 'id': cid, 'name': spec['name'], 'height': round(H, 3), 'forward': '-Z', 'version': 1,
            'clips': {n: dict({'loop': n in LOOP_CLIPS, 'duration': round((len(f) - 1) / FPS, 3)},
                              **({'speed': WALK_SPEED} if n == 'Walk' else {'speed': RUN_SPEED} if n == 'Run' else {}))
                      for n, f in clips.items()},
            'poses': poses}
    if spec['look'].get('photoHead') or spec['look'].get('real'):
        meta['headScale'] = 1  # (real size already: the game mustn't shrink it)
    root['crow'] = meta
    outdir = os.path.join(OUT, cid)
    os.makedirs(outdir, exist_ok=True)
    path = os.path.join(outdir, 'model.glb')
    export_glb(root, arm, body, path)
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    if not opts['no_renders']:
        setup_render()
        render_portraits(cid, arm, actions, B, k, H, outdir)
    if opts.get('face'):
        if not bpy.context.scene.camera:
            setup_render()
            setup_studio(H)
        render_face(cid, arm, actions, B, k, opts['face'])
    if opts.get('detail'):
        if not bpy.context.scene.camera:
            setup_render()
            setup_studio(H)
        render_detail(cid, arm, actions, B, k, opts['detail'])
    contact = None
    if opts['contact']:
        if not bpy.context.scene.camera:
            setup_render()
            setup_studio(H)
        setup_render_samples = bpy.context.scene.eevee
        setup_render_samples.taa_render_samples = 16
        contact = render_contact(cid, arm, actions, clips, H, opts['contact'])
    if opts['blend']:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SPECS, cid, 'model.blend'), compress=True)
    report = {'triangles': tris, 'vertices': len(body.data.vertices), 'bones': len(BONES), 'clips': list(clips),
              'bytes': os.path.getsize(path), 'height': H, 'scale': round(k, 4), 'seconds': round(time.time() - t0, 1)}
    if contact:
        report['contact'] = contact
    print('CROW_CHARACTER', cid, json.dumps(report), flush=True)
    return report


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {'contact': None, 'no_renders': False, 'blend': False, 'face': None, 'detail': None}
    ids = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--contact':
            opts['contact'] = os.path.abspath(argv[i + 1])
            os.makedirs(opts['contact'], exist_ok=True)
            i += 1
        elif a == '--face':
            opts['face'] = os.path.abspath(argv[i + 1])
            os.makedirs(opts['face'], exist_ok=True)
            i += 1
        elif a == '--detail':
            opts['detail'] = os.path.abspath(argv[i + 1])
            os.makedirs(opts['detail'], exist_ok=True)
            i += 1
        elif a == '--no-renders':
            opts['no_renders'] = True
        elif a == '--blend':
            opts['blend'] = True
        elif a.startswith('--'):
            print(f'CROW_ERROR unknown option {a}', file=sys.stderr)
            sys.exit(2)
        else:
            ids.append(a)
        i += 1
    if not ids:
        ids = sorted(d for d in os.listdir(SPECS) if os.path.exists(os.path.join(SPECS, d, 'model.json'))) if os.path.isdir(SPECS) else []
        if not ids:
            print(f'CROW_ERROR no specs found in {SPECS} (make one: npm run new-character -- <id> "Name")', file=sys.stderr)
            sys.exit(1)
    failed = []
    for cid in ids:
        try:
            build(cid, opts)
        except SpecError as e:
            print(f'CROW_ERROR {e}', file=sys.stderr, flush=True)
            failed.append(cid)
        except Exception:
            import traceback
            traceback.print_exc()
            print(f'CROW_ERROR {cid}: build failed (see the traceback above)', file=sys.stderr, flush=True)
            failed.append(cid)
    if failed:
        print(f'CROW_ERROR failed: {", ".join(failed)}', file=sys.stderr, flush=True)
        sys.stdout.flush()
        os._exit(1)


main()
