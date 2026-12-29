"""Shared workshop for first-person weapons: parts, grips, animation, preview and export.

Gun space: centre of the pistol grip at the origin, muzzle +Y, up +Z, right +X, metres.
"""
import math, os, sys
import bpy, bmesh
from mathutils import Euler, Matrix, Vector
from viewmodel_rig import *
import grip_fit
from grip_fit import SOLIDS
from grips import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
FPS = 30
LEAN = -16  # pistol grip angle
V = Vector

OPEN = {"thumb": [2, 6, 6], "index": [10, 14, 8], "middle": [13, 16, 10], "ring": [16, 20, 12], "pinky": [18, 24, 14]}
RELAX = {"thumb": [10, 14, 10], "index": [26, 34, 18], "middle": [32, 40, 22], "ring": [38, 44, 24], "pinky": [42, 48, 26]}
HOOK = {"thumb": [14, 22, 12], "index": [34, 74, 40], "middle": [38, 78, 42], "ring": [50, 84, 44], "pinky": [56, 84, 44]}
FLAT = {"thumb": [0, 4, 4], "index": [4, 8, 5], "middle": [4, 8, 5], "ring": [5, 9, 6], "pinky": [7, 11, 7]}


def shift(x=0, y=0, z=0):
    return Matrix.Translation((x, y, z))


def turn(axis, degrees, pivot=(0, 0, 0)):
    p = Matrix.Translation(pivot)
    return p @ Matrix.Rotation(math.radians(degrees), 4, axis) @ p.inverted()


def gun_matrix(pos, rot):
    """rot: pitch (muzzle up), yaw (muzzle left), roll (top to the right), degrees."""
    m = turn("Z", rot[1]) @ turn("X", rot[0]) @ turn("Y", rot[2])
    m.translation = pos
    return m


def eased(keys, t, blend):
    """Value of [(time, value)] at t, easing between neighbours."""
    if t <= keys[0][0]:
        return keys[0][1]
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if t <= t1:
            return blend(a, b, smooth(t, t0, t1))
    return keys[-1][1]


class Weapon:
    def __init__(self, name, glow, moving, rest_pos=(0.125, 0.43, -0.205), shell="98a3b5"):
        """moving: names of parts that move on their own (each gets a bone)."""
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.scene.render.fps = FPS
        self.name, self.rest_pos = name, Vector(rest_pos)
        self.arm_mats = {
            "glove": material("Glove", "272d3a", 0.82), "palm": material("Palm", "3b4250", 0.9),
            "armor": material("Armor", "8792a6", 0.6, 0.15), "sleeve": material("Sleeve", "2f4163", 0.92),
            "trim": material("Trim", "f97316", 0.5), "glow": material("Glow", "22d3ee", 0.4, 0, 2.2),
        }
        self.TRIM = self.arm_mats["trim"]
        self.GLOW = material("WeaponGlow", glow, 0.4, 0, 2.2)
        self.SHELL = material("Shell", shell, 0.62, 0.1)
        self.DARK = material("Dark", "262c38", 0.5, 0.5)
        self.METAL = material("Metal", "4b5567", 0.32, 0.75)
        self.BLACK = material("Black", "0f131b", 0.75, 0.2)
        self.LENS = material("Lens", glow, 0.1, 0, 0, 0.14)
        self.RETICLE = material("Reticle", glow, 0.4, 0, 3.0)
        self.moving = list(moving)
        self.parts = {b: [] for b in ("gun", "trigger", *moving)}
        self.clips = []

    # --- Modelling -------------------------------------------------------------
    def add(self, bone, obj):
        self.parts[bone].append(obj)
        return obj

    def box(self, bone, c, s, mat, bevel=0.002, pitch=0, **kw):
        rot = Euler((math.radians(pitch), 0, 0)).to_matrix()
        obj = rounded_box(bone, Vector(c), s, mat, bevel, rot, **kw)
        grip_fit.remember_box(obj, c, s, bevel, pitch)
        return self.add(bone, obj)

    def sides(self, bone, c, s, mat, bevel=0.001, pitch=0):
        """The same detail on both flanks."""
        for side in (-1, 1):
            self.box(bone, (side * c[0], c[1], c[2]), s, mat, bevel, pitch)

    def tube(self, bone, y0, y1, r, mat, z, r2=None, segments=20, x=0):
        r2 = r2 or r
        cap = 0.0005
        rings = [(V((x, y0, z)), cap, cap), (V((x, y0, z)), r, r), (V((x, y1, z)), r2, r2), (V((x, y1, z)), cap, cap)]
        obj = loft(rings, segments, [mat], bone)
        grip_fit.remember_tube(obj, y0, y1, max(r, r2), z, x)
        return self.add(bone, obj)

    def grip(self, with_guard=True):
        """Pistol grip, trigger and guard; the same on every gun so the right hand fits."""
        g = self.box("gun", (0, -0.004, -0.008), (0.033, 0.046, 0.118), self.DARK, 0.011, LEAN, segments=4)
        for i in range(4):
            self.box("gun", (0, 0.0225 - i * 0.0062, 0.018 - i * 0.021), (0.0345, 0.004, 0.012), self.BLACK, 0.0015, LEAN)
        self.box("gun", (0, 0.044, 0.004), (0.011, 0.060, 0.005), self.DARK, 0.002)
        self.box("gun", (0, 0.0735, 0.022), (0.011, 0.005, 0.040), self.DARK, 0.002, 8)
        self.box("trigger", (0, 0.040, 0.026), (0.007, 0.007, 0.028), self.METAL, 0.002, 12)
        return g

    def folded_stock(self, y=-0.075, z=0.094):
        self.tube("gun", y - 0.037, y, 0.0100, self.METAL, z)
        self.box("gun", (0, y - 0.013, z - 0.002), (0.034, 0.022, 0.034), self.DARK, 0.006)
        self.box("gun", (0, y - 0.037, z - 0.006), (0.021, 0.010, 0.036), self.DARK, 0.004)

    def rail(self, y0, y1, z):
        self.box("gun", (0, (y0 + y1) / 2, z), (0.020, y1 - y0, 0.007), self.DARK, 0.0015)
        for i in range(int((y1 - y0 - 0.01) / 0.0245)):
            self.box("gun", (0, y0 + 0.014 + i * 0.0245, z + 0.005), (0.021, 0.013, 0.005), self.DARK, 0.001)

    def reflex(self, y, z):
        """Open holographic sight standing on height z. Returns the aim point."""
        aim = V((0, y, z + 0.0385))
        self.box("gun", (0, y, z + 0.0055), (0.034, 0.056, 0.011), self.DARK, 0.003)
        self.sides("gun", (0.0215, y + 0.005, z + 0.0335), (0.0045, 0.030, 0.052), self.DARK, 0.0018)
        self.box("gun", (0, y + 0.005, z + 0.061), (0.0475, 0.034, 0.005), self.DARK, 0.002)
        self.box("gun", (0, y + 0.005, z + 0.011), (0.044, 0.034, 0.0055), self.DARK, 0.0015)
        self.box("gun", (0, y + 0.005, z + 0.0645), (0.020, 0.026, 0.003), self.TRIM, 0.001)
        self.box("gun", (0, y + 0.014, z + 0.036), (0.040, 0.0008, 0.046), self.LENS, 0)
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, segments=14, radius=0.0011,
                                matrix=Matrix.Translation((0, y + 0.0125, aim.z)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
        loops = [[bm.verts.new((math.cos(k / 28 * math.tau) * r, y + 0.0125, aim.z + math.sin(k / 28 * math.tau) * r))
                  for k in range(28)] for r in (0.0072, 0.0080)]
        for k in range(28):
            j = (k + 1) % 28
            bm.faces.new((loops[0][k], loops[1][k], loops[1][j], loops[0][j]))
        self.add("gun", new_object("gun", bm, [self.RETICLE]))
        return aim

    # --- Rig and grips -----------------------------------------------------------
    def build_rig(self, grip_box, thumb=THUMB_WRAPPED):
        for objs in self.parts.values():
            for o in objs:
                shade(o, 32)
        self.rig = Rig([("gun", (0, 0, 0), "root"), ("trigger", (0, 0.040, 0.040), "gun")]
                       + [(b, (0, 0, 0), "gun") for b in self.moving])
        self.rig.carry = Matrix.Translation(self.rest_pos)
        self.solid = shape_of([o for objs in self.parts.values() for o in objs])
        self.right, self.right_curl, self.right_pull = pistol_grip(self.rig, shape_of([grip_box]), self.solid, thumb, self.name)

    def hold(self, side, fingers, palm, hold_point, at, objects=None, grow=None, curls=None):
        """A hand placement and the finger curls that close it on `objects`."""
        m = place_hand(hand_frame(fingers, palm, side), hold_point, at)
        if objects:
            grown = Matrix.Diagonal((*grow, 1)) if grow else Matrix()
            curls = self.rig.wrap(side, m, bvh(objects, grown))
        return m, curls

    def under_guard(self, objects, y, z):
        """Support hand cupping a handguard from below."""
        return cradle(self.rig, SOLIDS[objects[0].name], shape_of(objects), self.solid, y, self.name)

    def on_magazine(self, objects, y, z, short=False):
        return magazine_grip(self.rig, shape_of(objects), self.solid, y, z, self.name, short)

    # --- Animation -----------------------------------------------------------------
    def set_support(self, matrix, curls, bone="gun"):
        self.support = (bone, matrix, curls)

    def frame(self, gun, parts=None, left=None, right=None, trigger=0.0, pull=0.0):
        """left/right: (world matrix, curls). parts: bone -> matrix in gun space."""
        rest = self.rig.rest
        parts = parts or {}
        g = {"gun": gun @ rest["gun"], "trigger": gun @ rest["trigger"] @ Matrix.Rotation(math.radians(-trigger), 4, "X")}
        for b in self.moving:
            g[b] = gun @ parts.get(b, Matrix()) @ rest[b]
        bone, m, curls = self.support
        left = left or (gun @ parts.get(bone, Matrix()) @ m, curls)
        right = right or (gun @ self.right, curl_mix(self.right_curl, self.right_pull, pull))
        return self.rig.solve({"L": left[0], "R": right[0]}, {"L": left[1], "R": right[1]}, g)

    def bake(self, name, seconds, sample):
        """sample(t) -> (pose, scales)."""
        action = bpy.data.actions.new(name)
        obj = self.rig.obj
        obj.animation_data_create()
        obj.animation_data.action = action
        last = {}
        self.rig.start_clip()
        for f in range(round(seconds * FPS) + 1):
            pose, scales = sample(min(seconds, f / FPS))
            self.rig.key(pose, f, last, scales)
        self.rig.end_clip(f"{self.name} {name}")
        track = obj.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, action)
        track.mute = True
        obj.animation_data.action = None
        self.clips.append(name)

    def bake_idle(self, scales=None):
        def sample(t):
            a = t / 4 * math.tau
            gun = gun_matrix(self.rest_pos + V((0.0006 * math.sin(a), 0, 0.0022 * math.sin(a))),
                             (0.35 * math.sin(a - 0.7), 0, 0.3 * math.sin(a)))
            return self.frame(gun), scales or {}
        self.bake("idle", 4, sample)

    def bake_fire(self, seconds, parts=None, body=None, left=None, right=None, kick=(0.006, 0.7), scales=None):
        """Trigger pull and kick, plus an optional pump or bolt cycle after it."""
        def sample(t):
            k = smooth(t, 0, 0.034) * (1 - smooth(t, 0.05, 0.2))
            p, r = body(t) if body else (V((0, 0, 0)), V((0, 0, 0)))
            gun = gun_matrix(self.rest_pos + V((0, -kick[0] * k, 0)) + p, (r[0] + kick[1] * k, r[1], r[2]))
            now = {b: f(t, k) for b, f in (parts or {}).items()}
            return self.frame(gun, now, self._hand("L", left, t, gun, now), self._hand("R", right, t, gun, now), 14 * k, k), scales or {}
        self.bake("fire", seconds, sample)

    def bake_reload(self, seconds, body, parts, left, right=None, scales=None):
        """parts: bone -> [(time, matrix)] or function. scales: bone -> [(time, 0/1)]."""
        def sample(t):
            p, r = body(t)
            gun = gun_matrix(self.rest_pos + p, r)
            now = {b: k(t) if callable(k) else eased(k, t, mix) for b, k in parts.items()}
            size = {b: eased(k, t, lambda a, c, u: a + (c - a) * u) for b, k in (scales or {}).items()}
            return self.frame(gun, now, self._hand("L", left, t, gun, now), self._hand("R", right, t, gun, now)), size
        self.bake("reload", seconds, sample)

    @staticmethod
    def _hand(side, keys, t, gun, parts):
        """keys: (time, (bone, matrix), curls); a hand sticks to whichever part it holds."""
        if not keys:
            return None
        def world(spot):
            return gun @ parts.get(spot[0], Matrix()) @ spot[1]
        for (t0, a, ca), (t1, b, cb) in zip(keys, keys[1:]):
            if t <= t1 or t1 == keys[-1][0]:
                u = smooth(t, t0, t1)
                return mix_hand(world(a), world(b), u, turns_outward(a[1], b[1], side)), curl_mix(ca, cb, u)

    # --- Output ----------------------------------------------------------------------
    def finish(self, muzzle, eject, sight):
        scene, rig = bpy.context.scene, self.rig
        arms = attach_arms(rig, self.arm_mats)
        flat = []
        for bone, objs in self.parts.items():
            for o in objs:
                set_weights(o, [{bone: 1.0}] * len(o.data.vertices))
                flat.append(o)
        gun = join(flat, "Weapon", rig)
        for name, p in (("Muzzle", muzzle), ("Eject", eject), ("Sight", sight)):
            e = bpy.data.objects.new(name, None)
            scene.collection.objects.link(e)
            e.parent, e.parent_type, e.parent_bone = rig.obj, "BONE", "gun"
            e.location = Vector(p) - Vector((0, 0.04, 0))  # bone children hang off the tail
        tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in (arms, gun)}
        for pb in rig.obj.pose.bones:
            pb.matrix_basis = Matrix()
        if "--" in sys.argv:
            self._preview(sys.argv[sys.argv.index("--") + 1])
        scene.frame_start, scene.frame_end = 0, 4 * FPS
        for tr in rig.obj.animation_data.nla_tracks:
            tr.mute = False
        out = os.path.join(ROOT, f"apps/client/public/models/viewmodels/{self.name}.glb")
        blend = os.path.join(ROOT, f"apps/client/assets-source/viewmodel/{self.name}.blend")
        for path in (out, blend):
            os.makedirs(os.path.dirname(path), exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
        bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_animation_mode="NLA_TRACKS", export_yup=True,
                                  export_apply=False, export_skins=True, export_optimize_animation_size=True,
                                  export_force_sampling=True, export_texcoords=False, export_rest_position_armature=True)
        print("DONE", self.name, tris, os.path.getsize(out))

    def _preview(self, folder):
        """Renders SHOTS, e.g. "idle:0 reload:10,20 fire:5"; VIEWS adds side cameras."""
        folder = os.path.join(folder, self.name)
        os.makedirs(folder, exist_ok=True)
        scene = bpy.context.scene
        cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
        scene.collection.objects.link(cam)
        cam.data.sensor_fit, cam.data.angle, cam.data.clip_start = "VERTICAL", math.radians(60), 0.02
        scene.camera = cam
        for r, e in (((50, 10, 30), 3.0), ((60, -30, -60), 1.6)):
            s = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
            s.data.energy, s.rotation_euler = e, [math.radians(x) for x in r]
            scene.collection.objects.link(s)
        scene.world = bpy.data.worlds.new("W")
        scene.world.use_nodes = True
        bg = scene.world.node_tree.nodes["Background"].inputs
        bg[0].default_value, bg[1].default_value = (0.10, 0.14, 0.24, 1), 1.5
        scene.render.engine = "BLENDER_EEVEE"
        scene.render.resolution_x, scene.render.resolution_y = 640, 360
        scene.view_settings.view_transform = "Standard"
        scene.eevee.taa_render_samples = 6
        views = {"": ((0, 0, 0), (90, 0, 0)), "_L": ((-0.24, 0.58, 0.02), (62, 0, -90)), "_R": ((0.56, 0.50, -0.06), (76, 0, 90))}
        wanted = [""] + os.environ.get("VIEWS", "").split()
        for part in os.environ.get("SHOTS", "idle:0").split():
            clip, frames = part.split(":")
            for tr in self.rig.obj.animation_data.nla_tracks:
                tr.mute = tr.name != clip
            for f in frames.split(","):
                scene.frame_set(int(f))
                for v in wanted:
                    loc, ang = views[v]
                    cam.location, cam.rotation_euler = loc, [math.radians(x) for x in ang]
                    scene.render.filepath = os.path.join(folder, f"{clip}_{int(f):03d}{v}.png")
                    bpy.ops.render.render(write_still=True)
        for o in [o for o in scene.objects if o.type in ("CAMERA", "LIGHT")]:
            bpy.data.objects.remove(o)
        scene.frame_set(0)


def body(keys):
    """keys: (time, position offset, (pitch, yaw, roll)), flowing through every key."""
    pos = Track([(t, V(p)) for t, p, _ in keys], True)
    rot = Track([(t, V(r)) for t, _, r in keys], True)
    return lambda t: (pos(t), rot(t))


MAG_AWAY = shift(-0.20, -0.16, -0.40) @ turn("X", 28) @ turn("Y", -24)
