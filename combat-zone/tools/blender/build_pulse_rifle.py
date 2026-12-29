"""Builds pulse_rifle.glb: our own rifle, the arms and their animations.

Run: /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/build_pulse_rifle.py -- [preview dir]
"""
import math, os, sys
import bpy
from mathutils import Euler, Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viewmodel_rig import *
import grip_fit
from grips import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
OUT = os.path.join(ROOT, "apps/client/public/models/viewmodels/pulse_rifle.glb")
BLEND = os.path.join(ROOT, "apps/client/assets-source/viewmodel/pulse_rifle.blend")
FPS = 30

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS

M = {
    "glove": material("Glove", "272d3a", 0.82),
    "palm": material("Palm", "3b4250", 0.9),
    "armor": material("Armor", "8792a6", 0.6, 0.15),
    "sleeve": material("Sleeve", "2f4163", 0.92),
    "trim": material("Trim", "f97316", 0.5),
    "glow": material("Glow", "22d3ee", 0.4, 0, 2.2),
}
SHELL = material("Shell", "98a3b5", 0.62, 0.1)
DARK = material("Dark", "262c38", 0.5, 0.5)
METAL = material("Metal", "4b5567", 0.32, 0.75)
BLACK = material("Black", "0f131b", 0.75, 0.2)
LENS = material("Lens", "38bdf8", 0.1, 0, 0, 0.14)
RETICLE = material("Reticle", "38e1ff", 0.4, 0, 3.0)

# --- Rifle, in gun space: grip centre at the origin, muzzle +Y -----------------
parts = {b: [] for b in ("gun", "mag", "bolt", "trigger")}


def box(bone, c, s, mat, bevel=0.002, pitch=0, **kw):
    o = rounded_box(bone, Vector(c), s, mat, bevel, Euler((math.radians(pitch), 0, 0)).to_matrix(), **kw)
    grip_fit.remember_box(o, c, s, bevel, pitch)
    parts[bone].append(o)
    return o


def tube(bone, y0, y1, r, mat, z, r2=None, segments=20, x=0):
    o = loft([(Vector((x, y0, z)), 0.0005, 0.0005), (Vector((x, y0, z)), r, r), (Vector((x, y1, z)), r2 or r, r2 or r),
              (Vector((x, y1, z)), 0.0005, 0.0005)], segments, [mat], bone)
    grip_fit.remember_tube(o, y0, y1, max(r, r2 or r), z, x)
    parts[bone].append(o)
    return o


LEAN = -16
grip = box("gun", (0, -0.004, -0.008), (0.033, 0.046, 0.118), DARK, 0.011, LEAN, segments=4)
for i in range(4):
    box("gun", (0, 0.0225 - i * 0.0062, 0.018 - i * 0.021), (0.0345, 0.004, 0.012), BLACK, 0.0015, LEAN)
box("gun", (0, 0.055, 0.058), (0.044, 0.215, 0.032), DARK, 0.005)              # lower receiver
box("gun", (0, 0.050, 0.096), (0.050, 0.262, 0.046), SHELL, 0.009, segments=3)  # upper receiver
box("gun", (0, 0.050, 0.0745), (0.0515, 0.240, 0.004), M["trim"], 0.001)
box("gun", (0, 0.044, 0.004), (0.011, 0.060, 0.005), DARK, 0.002)                # trigger guard
box("gun", (0, 0.0735, 0.022), (0.011, 0.005, 0.040), DARK, 0.002, 8)
box("gun", (0, 0.128, 0.030), (0.040, 0.066, 0.056), DARK, 0.004)               # magazine well
box("gun", (0, 0.128, 0.003), (0.043, 0.070, 0.007), METAL, 0.002)
for side in (-1, 1):
    box("gun", (side * 0.0252, -0.030, 0.097), (0.003, 0.042, 0.014), METAL, 0.001)
    box("gun", (side * 0.0250, 0.118, 0.092), (0.003, 0.080, 0.005), M["glow"], 0.001)
    for i in range(3):
        box("gun", (side * 0.0252, 0.040 + i * 0.011, 0.090), (0.003, 0.005, 0.020), BLACK, 0.0008, 20)
box("gun", (0.0245, 0.075, 0.106), (0.004, 0.056, 0.016), BLACK, 0.001)          # ejection port
box("gun", (-0.0245, 0.105, 0.109), (0.004, 0.105, 0.006), BLACK, 0.001)         # handle slot
handguard = [box("gun", (0, 0.302, 0.086), (0.046, 0.236, 0.050), DARK, 0.012, segments=3)]
box("gun", (0, 0.302, 0.112), (0.040, 0.236, 0.010), SHELL, 0.003)
box("gun", (0, 0.412, 0.086), (0.050, 0.024, 0.054), SHELL, 0.012, segments=3)
for side in (-1, 1):
    for i in range(5):
        box("gun", (side * 0.0225, 0.218 + i * 0.038, 0.096), (0.003, 0.024, 0.009), BLACK, 0.001, 0)
    box("gun", (side * 0.0225, 0.300, 0.0805), (0.0028, 0.170, 0.0035), M["glow"], 0.0008)
tube("gun", 0.42, 0.520, 0.0095, METAL, 0.088)
tube("gun", 0.500, 0.560, 0.0150, DARK, 0.088)
for y in (0.514, 0.530, 0.546):
    tube("gun", y, y + 0.005, 0.0156, BLACK, 0.088)
box("gun", (0, 0.200, 0.1215), (0.020, 0.420, 0.007), DARK, 0.0015)             # rail
for i in range(17):
    box("gun", (0, 0.004 + i * 0.0245, 0.1265), (0.021, 0.013, 0.005), DARK, 0.001)
tube("gun", -0.112, -0.075, 0.0100, METAL, 0.094)                                 # folded stock
box("gun", (0, -0.088, 0.092), (0.034, 0.022, 0.034), DARK, 0.006)
box("gun", (0, -0.112, 0.088), (0.021, 0.010, 0.036), DARK, 0.004)
# Reflex sight
SIGHT = Vector((0, 0.080, 0.166))
box("gun", (0, 0.080, 0.1330), (0.034, 0.056, 0.011), DARK, 0.003)
for side in (-1, 1):
    box("gun", (side * 0.0215, 0.085, 0.161), (0.0045, 0.030, 0.052), DARK, 0.0018)
box("gun", (0, 0.085, 0.1885), (0.0475, 0.034, 0.0050), DARK, 0.0020)
box("gun", (0, 0.085, 0.1385), (0.0440, 0.034, 0.0055), DARK, 0.0015)
box("gun", (0, 0.085, 0.1920), (0.0200, 0.026, 0.0030), M["trim"], 0.0010)
lens = rounded_box("gun", Vector((0, 0.094, 0.1635)), (0.040, 0.0008, 0.046), LENS, 0)
parts["gun"].append(lens)
bm = bmesh.new()
bmesh.ops.create_circle(bm, cap_ends=True, segments=14, radius=0.0011, matrix=Matrix.Translation((0, 0.0925, SIGHT.z)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
ring_in, ring_out = [], []
for k in range(28):
    a = k / 28 * math.tau
    for lst, r in ((ring_in, 0.0072), (ring_out, 0.0080)):
        lst.append(bm.verts.new((math.cos(a) * r, 0.0925, SIGHT.z + math.sin(a) * r)))
for k in range(28):
    j = (k + 1) % 28
    bm.faces.new((ring_in[k], ring_out[k], ring_out[j], ring_in[j]))
parts["gun"].append(new_object("gun", bm, [RETICLE]))

# Moving parts
box("trigger", (0, 0.040, 0.026), (0.007, 0.007, 0.028), METAL, 0.002, 12)
box("bolt", (0.0235, 0.075, 0.106), (0.004, 0.040, 0.013), METAL, 0.001)
box("bolt", (-0.0300, 0.150, 0.109), (0.014, 0.009, 0.006), METAL, 0.002)
handle = box("bolt", (-0.0410, 0.150, 0.109), (0.014, 0.017, 0.013), M["trim"], 0.004)
mag = [box("mag", (0, 0.128, -0.030), (0.029, 0.052, 0.124), DARK, 0.004)]
mag.append(box("mag", (0, 0.128, -0.096), (0.034, 0.058, 0.014), M["trim"], 0.004))
for side in (-1, 1):
    box("mag", (side * 0.0148, 0.128, -0.046), (0.002, 0.010, 0.066), M["glow"], 0.0008)
    for i in range(3):
        box("mag", (side * 0.0148, 0.146, -0.030 - i * 0.018), (0.0022, 0.012, 0.005), METAL, 0.0008)

gun_objects = {k: list(v) for k, v in parts.items()}
for objs in parts.values():
    for o in objs:
        shade(o, 32)

# --- Rig ------------------------------------------------------------------------
rig = Rig([("gun", (0, 0, 0), "root"), ("mag", (0, 0, 0), "gun"), ("bolt", (0, 0, 0), "gun"),
           ("trigger", (0, 0.040, 0.040), "gun")])

REST_POS = Vector((0.125, 0.43, -0.205))
rig.carry = Matrix.Translation(REST_POS)
solid = shape_of([o for objs in gun_objects.values() for o in objs])
R_GRIP, R_CURL, R_PULL = pistol_grip(rig, shape_of([grip]), solid, THUMB_WRAPPED, "pulse_rifle")
L_GUARD, L_GUARD_CURL = cradle(rig, grip_fit.SOLIDS[handguard[0].name], shape_of(handguard), solid, 0.285, "pulse_rifle")
L_MAG, L_MAG_CURL = magazine_grip(rig, shape_of(gun_objects["mag"]), solid, 0.128, -0.060, "pulse_rifle")
L_BOLT = place_hand(hand_frame((0.70, 0.45, 0.05), (0.25, -0.95, 0.05), "L"), (0.012, 0.118, -0.024), (-0.042, 0.158, 0.110))

OPEN = {"thumb": [2, 6, 6], "index": [10, 14, 8], "middle": [13, 16, 10], "ring": [16, 20, 12], "pinky": [18, 24, 14]}
RELAX = {"thumb": [10, 14, 10], "index": [26, 34, 18], "middle": [32, 40, 22], "ring": [38, 44, 24], "pinky": [42, 48, 26]}
HOOK = {"thumb": [14, 22, 12], "index": [34, 74, 40], "middle": [38, 78, 42], "ring": [50, 84, 44], "pinky": [56, 84, 44]}
print("CURLS", {k: v for k, v in (("R", R_CURL), ("guard", L_GUARD_CURL), ("mag", L_MAG_CURL))})


def gun_matrix(pos, rot):
    """rot: pitch (muzzle up), yaw (muzzle left), roll (top to the right), degrees."""
    m = Matrix.Rotation(math.radians(rot[1]), 4, "Z") @ Matrix.Rotation(math.radians(rot[0]), 4, "X") @ Matrix.Rotation(math.radians(rot[2]), 4, "Y")
    m.translation = pos
    return m


V = Vector


def timeline(keys, t):
    """keys: (time, value); returns neighbours and eased blend."""
    if t <= keys[0][0]:
        return keys[0][1], keys[0][1], 0.0
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if t <= t1:
            return a, b, smooth(t, t0, t1)
    return keys[-1][1], keys[-1][1], 0.0


def bake(name, seconds, sample):
    action = bpy.data.actions.new(name)
    rig.obj.animation_data_create()
    rig.obj.animation_data.action = action
    last = {}
    rig.start_clip()
    for f in range(round(seconds * FPS) + 1):
        rig.key(sample(f / FPS), f, last)
    rig.end_clip(name)
    track = rig.obj.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, 0, action)
    track.mute = True
    rig.obj.animation_data.action = None
    return action


def compose(gun, left, left_curl, right_curl=R_CURL, mag=Matrix(), bolt=0.0, trigger=0.0):
    rest = rig.rest
    g = {"gun": gun @ rest["gun"], "mag": gun @ mag @ rest["mag"],
         "bolt": gun @ Matrix.Translation((0, -bolt, 0)) @ rest["bolt"],
         "trigger": gun @ rest["trigger"] @ Matrix.Rotation(math.radians(-trigger), 4, "X")}
    return rig.solve({"R": gun @ R_GRIP, "L": left}, {"R": right_curl, "L": left_curl}, g)


def idle(t):
    a = t / 4 * math.tau
    gun = gun_matrix(REST_POS + V((0.0006 * math.sin(a), 0, 0.0022 * math.sin(a))), (0.35 * math.sin(a - 0.7), 0, 0.3 * math.sin(a)))
    return compose(gun, gun @ L_GUARD, L_GUARD_CURL)


def fire(t):
    k = smooth(t, 0, 0.034) * (1 - smooth(t, 0.05, 0.2))
    gun = gun_matrix(REST_POS + V((0, -0.006 * k, 0)), (0.7 * k, 0, 0))
    return compose(gun, gun @ L_GUARD, L_GUARD_CURL, curl_mix(R_CURL, R_PULL, k), bolt=0.034 * k, trigger=14 * k)


# Reload, 2 s. The gun leads, the hand follows, and each contact pushes the gun.
pos = Track([(0, V((0, 0, 0))), (0.10, V((0.002, 0.004, -0.008))), (0.34, V((-0.030, -0.030, 0.052))), (0.50, V((-0.032, -0.030, 0.050))),
             (0.62, V((-0.026, -0.024, 0.056))), (0.98, V((-0.034, -0.030, 0.050))), (1.20, V((-0.030, -0.028, 0.046))),
             (1.27, V((-0.030, -0.026, 0.064))), (1.40, V((-0.022, -0.024, 0.040))), (1.55, V((-0.014, -0.018, 0.030))),
             (1.66, V((-0.012, -0.036, 0.028))), (1.73, V((-0.010, -0.006, 0.022))), (1.88, V((0, 0.002, -0.004))), (2.0, V((0, 0, 0)))], True)
rot = Track([(0, V((0, 0, 0))), (0.10, V((-2, 0, -2))), (0.34, V((17, -7, 30))), (0.50, V((18, -8, 32))), (0.62, V((14, -7, 28))),
             (0.98, V((18, -8, 33))), (1.20, V((17, -7, 31))), (1.27, V((22, -7, 28))), (1.40, V((12, -9, 10))), (1.55, V((8, -11, -10))),
             (1.66, V((10, -11, -13))), (1.73, V((5, -7, -8))), (1.88, V((-1, 0, 1))), (2.0, V((0, 0, 0)))], True)
MAG_AWAY = Matrix.Translation((-0.20, -0.16, -0.40)) @ Matrix.Rotation(math.radians(28), 4, "X") @ Matrix.Rotation(math.radians(-24), 4, "Y")
MAG_OUT = Matrix.Translation((-0.012, 0.004, -0.150)) @ Matrix.Rotation(math.radians(5), 4, "X")
MAG_ALIGN = Matrix.Translation((0, 0.0, -0.105))
MAG_KEYS = [(0, Matrix()), (0.52, Matrix()), (0.66, MAG_OUT), (0.82, MAG_AWAY), (0.88, MAG_AWAY), (1.09, MAG_ALIGN), (1.16, MAG_ALIGN), (1.25, Matrix()), (2, Matrix())]
L_REACH = Matrix.Translation((-0.055, -0.010, -0.030)) @ L_MAG
L_LEAVE = Matrix.Translation((-0.050, -0.020, -0.045)) @ L_GUARD
L_SLIDE = Matrix.Translation((-0.050, 0.000, 0.020)) @ L_MAG
L_NEAR_BOLT = Matrix.Translation((-0.035, 0.020, 0.004)) @ L_BOLT
bolt_track = Track([(0, 0.0), (1.55, 0.0), (1.66, 0.058), (1.675, 0.058), (1.71, 0.0), (2, 0.0)])
# (time, where, fingers). "mag" keeps the hand glued to the moving magazine.
HAND = [(0, "guard", L_GUARD_CURL), (0.08, "guard", L_GUARD_CURL), (0.20, "leave", OPEN), (0.40, "reach", OPEN), (0.50, "mag", L_MAG_CURL),
        (1.27, "mag", L_MAG_CURL), (1.36, "slide", OPEN), (1.49, "nearbolt", RELAX), (1.55, "bolt", HOOK), (1.67, "bolt", HOOK),
        (1.76, "nearbolt", OPEN), (1.90, "guard_open", OPEN), (1.98, "guard", L_GUARD_CURL), (2, "guard", L_GUARD_CURL)]


def reload(t):
    r = rot(t)
    gun = gun_matrix(REST_POS + pos(t), r)
    a, b, u = timeline(MAG_KEYS, t)
    mag_m = mix(a, b, u)
    pull = bolt_track(t)
    bolt_shift = Matrix.Translation((0, -pull if t < 1.68 else -0.058, 0))
    spots = {
        "guard": gun @ L_GUARD, "leave": gun @ L_LEAVE, "reach": gun @ L_REACH, "mag": gun @ mag_m @ L_MAG, "slide": gun @ L_SLIDE,
        "nearbolt": gun @ bolt_shift @ L_NEAR_BOLT, "bolt": gun @ bolt_shift @ L_BOLT,
        "guard_open": gun @ Matrix.Translation((-0.012, -0.004, -0.018)) @ L_GUARD,
    }
    for (t0, s0, c0), (t1, s1, c1) in zip(HAND, HAND[1:]):
        if t <= t1 + 1e-6:
            u = smooth(t, t0, t1)
            return compose(gun, mix_hand(spots[s0], spots[s1], u, turns_outward(gun.inverted() @ spots[s0], gun.inverted() @ spots[s1], "L")), curl_mix(c0, c1, u), mag=mag_m, bolt=pull)


# --- Skin, bake, export -----------------------------------------------------------
arms = attach_arms(rig, M)
flat = []
for bone, objs in parts.items():
    for o in objs:
        set_weights(o, [{bone: 1.0}] * len(o.data.vertices))
        flat.append(o)
gun_mesh = join(flat, "PulseRifle", rig)
for name, p in (("Muzzle", (0, 0.565, 0.088)), ("Eject", (0.032, 0.075, 0.106)), ("Sight", SIGHT)):
    e = bpy.data.objects.new(name, None)
    scene.collection.objects.link(e)
    e.parent, e.parent_type, e.parent_bone = rig.obj, "BONE", "gun"
    # Bone children hang off the tail.
    e.location = Vector(p) - Vector((0, 0.04, 0))
bake("idle", 4, idle)
bake("fire", 0.2, fire)
bake("reload", 2, reload)
print("TRIS", {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in (arms, gun_mesh)})

os.makedirs(os.path.dirname(OUT), exist_ok=True)
scene.frame_start, scene.frame_end = 0, 120
for pb in rig.obj.pose.bones:
    pb.matrix_basis = Matrix()

preview = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else None
if preview:
    os.makedirs(preview, exist_ok=True)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    scene.collection.objects.link(cam)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    cam.data.sensor_fit, cam.data.angle, cam.data.clip_start = "VERTICAL", math.radians(60), 0.02
    scene.camera = cam
    for r, e in (((50, 10, 30), 3.0), ((60, -30, -60), 1.6)):
        s = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
        s.data.energy, s.rotation_euler = e, [math.radians(x) for x in r]
        scene.collection.objects.link(s)
    scene.world = bpy.data.worlds.new("W")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.10, 0.14, 0.24, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 1.5
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 800, 450
    scene.view_settings.view_transform = "Standard"
    scene.eevee.taa_render_samples = 8
    shots = [("idle", 0)] + [("reload", f) for f in os.environ.get("FRAMES", "6,11,15,19,24,31,35,38,44,47,50,57").split(",")]
    views = {"": ((0, 0, 0), (90, 0, 0))}
    if os.environ.get("CLOSE"):
        views = {"": ((0, 0, 0), (90, 0, 0)), "left": ((-0.22, 0.58, 0.02), (60, 0, -90)), "right": ((0.52, 0.47, -0.10), (76, 0, 90)), "front": ((0.02, 0.98, -0.32), (105, 0, 165))}
    for clip, f in shots:
        for tr in rig.obj.animation_data.nla_tracks:
            tr.mute = tr.name != clip
        scene.frame_set(int(f))
        for v, (loc, ang) in views.items():
            cam.location, cam.rotation_euler = loc, [math.radians(x) for x in ang]
            scene.render.filepath = os.path.join(preview, f"{clip}_{int(f):03d}{v}.png")
            bpy.ops.render.render(write_still=True)
    for o in [o for o in scene.objects if o.type in ("CAMERA", "LIGHT")]:
        bpy.data.objects.remove(o)
    scene.frame_set(0)
for tr in rig.obj.animation_data.nla_tracks:
    tr.mute = False
bpy.ops.wm.save_as_mainfile(filepath=BLEND, compress=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_animation_mode="NLA_TRACKS", export_yup=True,
                          export_apply=False, export_skins=True, export_optimize_animation_size=True, export_force_sampling=True,
                          export_texcoords=False, export_def_bones=False, export_rest_position_armature=True)
print("DONE", os.path.getsize(OUT))
