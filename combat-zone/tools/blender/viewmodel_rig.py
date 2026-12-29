"""Skinned first-person arms. Units are metres in camera space: +X right, +Y forward, +Z up."""
import math
import bpy, bmesh
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

UPPER, FORE = 0.33, 0.30
SHOULDER = {"R": Vector((0.21, -0.17, -0.34)), "L": Vector((-0.20, 0.02, -0.34))}
# Where each elbow hangs, and how far a wrist may bend: sideways, then up or down (degrees).
ELBOW = {"R": Vector((0.40, -0.15, -0.90)), "L": Vector((-0.40, -0.20, -0.90))}
WRIST_LIMIT = (24, 40)
NEUTRAL_ROLL = {"R": 80, "L": 230}  # palm facing inwards, thumb up: the untwisted forearm, degrees
FOREARM_SWING = 22  # how far a forearm leaves its natural line to ease the wrist, degrees
ELBOW_HEIGHT = -0.13  # highest an elbow may rise, below eye level (m)
# Same side of the arm as ELBOW, but square to the usual forearm direction, so the twist
# stays well defined wherever the hand reaches.
TWIST_REFERENCE = {"R": Vector((0.13, 0.39, -0.63)), "L": Vector((-0.23, 0.42, -0.40))}
HAND_SCALE = 1.06

# Right hand, wrist at the origin, fingers +Y, palm facing -Z, thumb towards -X.
_FINGERS = {
    "index": ((-0.031, 0.092, 0.0), -5, (0.044, 0.027, 0.023), 0.0100),
    "middle": ((-0.0105, 0.097, 0.001), -1, (0.049, 0.031, 0.024), 0.0102),
    "ring": ((0.0105, 0.093, 0.0), 3, (0.045, 0.029, 0.023), 0.0098),
    "pinky": ((0.0305, 0.084, -0.002), 8, (0.035, 0.022, 0.021), 0.0088),
}
_THUMB = ((-0.027, 0.028, -0.010), Vector((-0.62, 0.72, -0.30)), (0.040, 0.034, 0.028), 0.0122)
FINGER_NAMES = ("thumb", "index", "middle", "ring", "pinky")


def finger_joints(name):
    """Joint positions base..tip in right-hand space, plus radius."""
    if name == "thumb":
        base, direction, lengths, radius = _THUMB
        direction = direction.normalized()
    else:
        base, splay, lengths, radius = _FINGERS[name]
        a = math.radians(splay)
        direction = Vector((math.sin(a), math.cos(a), 0))
    points = [Vector(base)]
    for length in lengths:
        points.append(points[-1] + direction * length)
    return [p * HAND_SCALE for p in points], radius * HAND_SCALE


def finger_back(name):
    """Direction the back of the finger faces; curling moves away from it."""
    return Vector((-0.55, -0.2, 0.75)) if name == "thumb" else Vector((0, 0, 1))


def wrist_bend(hand, forearm):
    """Degrees (sideways, up/down) between a hand matrix and a forearm direction; 0, 0 is straight."""
    d = (hand.to_3x3().inverted() @ forearm).normalized()
    side = math.hypot(d.x, d.z)
    angle = math.degrees(math.atan2(side, d.y))
    return (angle * d.x / side, angle * d.z / side) if side > 1e-6 else (0.0, 0.0)


def bent_forearm(hand, sideways, updown):
    """Inverse of wrist_bend: the forearm direction for a given bend."""
    angle = math.hypot(sideways, updown)
    if angle < 1e-6:
        return hand.to_3x3() @ Vector((0, 1, 0))
    r = math.sin(math.radians(angle)) / angle
    return hand.to_3x3() @ Vector((sideways * r, math.cos(math.radians(angle)), updown * r))


def curl_mix(a, b, u):
    """Blend finger angles: three bends, then optional spread and roll."""
    full = lambda c: (list(c) + [0.0, 0.0])[:5]
    return {f: [x + (y - x) * u for x, y in zip(full(a[f]), full(b[f]))] for f in FINGER_NAMES}


def mirror(v, side):
    return Vector((-v.x, v.y, v.z)) if side == "L" else v.copy()


def material(name, color, rough=0.6, metal=0.0, emit=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    rgb = [((c / 255 + 0.055) / 1.055) ** 2.4 if c > 10 else c / 3294 for c in bytes.fromhex(color)]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = emit
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"
    m.diffuse_color = (*rgb, 1)
    return m


def new_object(name, bm, mats):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def apply_modifiers(obj):
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    obj.modifiers.clear()
    old, obj.data = obj.data, mesh
    bpy.data.meshes.remove(old)


def set_weights(obj, weights):
    """weights: per vertex dict bone -> weight."""
    groups = {}
    for i, entry in enumerate(weights):
        top = sorted(entry.items(), key=lambda kv: -kv[1])[:4]
        total = sum(w for _, w in top) or 1
        for bone, w in top:
            if w / total > 0.004:
                if bone not in groups:
                    groups[bone] = obj.vertex_groups.new(name=bone)
                groups[bone].add([i], w / total, "REPLACE")


def smooth(x, lo, hi):
    t = max(0.0, min(1.0, (x - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def capsule(bm, a, b, ra, rb, segments=14):
    axis = (b - a)
    q = Vector((0, 0, 1)).rotation_difference(axis.normalized()).to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=ra, radius2=rb,
                          depth=axis.length, matrix=Matrix.Translation((a + b) / 2) @ q)
    for p, r in ((a, ra), (b, rb)):
        bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=8, radius=r, matrix=Matrix.Translation(p))


def build_glove(mats):
    """One continuous glove surface for the right hand."""
    bm = bmesh.new()
    s = HAND_SCALE
    # Palm: overlapping rounded columns, so knuckles, heel and thumb pad read.
    for name in FINGER_NAMES[1:]:
        joints, r = finger_joints(name)
        wrist = Vector((joints[0].x * 0.62, 0.004 * s, 0))
        capsule(bm, wrist, joints[0] + Vector((0, 0, 0.001)), 0.0165 * s, r * 1.34)
        for i in range(3):
            k = 1 - 0.07 * i
            capsule(bm, joints[i], joints[i + 1] - (joints[i + 1] - joints[i]).normalized() * (r * 0.8 if i == 2 else 0),
                    r * k * (1.08 if i == 0 else 1.04), r * (k - 0.07))
    joints, r = finger_joints("thumb")
    capsule(bm, Vector((-0.014, 0.012, -0.005)) * s, joints[0], 0.0175 * s, 0.0175 * s)
    capsule(bm, joints[0], joints[1], r * 1.32, r * 1.08)
    capsule(bm, joints[1], joints[2], r * 1.05, r * 0.98)
    capsule(bm, joints[2], joints[2].lerp(joints[3], 0.65), r, r * 0.84)
    capsule(bm, Vector((0.020, 0.018, -0.008)) * s, Vector((0.027, 0.066, -0.007)) * s, 0.0165 * s, 0.0140 * s)
    # Wrist, tucked under the cuff.
    capsule(bm, Vector((0, -0.075, 0)), Vector((0, 0.008, 0)), 0.0285, 0.0255)
    obj = new_object("Glove", bm, mats)
    rm = obj.modifiers.new("r", "REMESH"); rm.mode = "VOXEL"; rm.voxel_size = 0.0019
    sm = obj.modifiers.new("s", "SMOOTH"); sm.factor = 0.5; sm.iterations = 5
    dc = obj.modifiers.new("d", "DECIMATE"); dc.ratio = 0.07
    apply_modifiers(obj)
    return obj


def finger_param(p, joints):
    """(distance to finger line, arc length; negative before the knuckle)."""
    best = (1e9, 0.0)
    run = 0.0
    for i in range(3):
        a, b = joints[i], joints[i + 1]
        d = b - a
        t = (p - a).dot(d) / d.length_squared
        lo = -1.0 if i == 0 else 0.0
        t = max(lo, min(1.0 if i < 2 else 1.6, t))
        dist = (p - (a + d * t)).length
        if dist < best[0]:
            best = (dist, run + t * d.length)
        run += d.length
    return best


def glove_weights(verts):
    fingers = {n: finger_joints(n) for n in FINGER_NAMES}
    out = []
    for p in verts:
        name, (dist, s) = min(((n, finger_param(p, fingers[n][0])) for n in FINGER_NAMES), key=lambda e: e[1][0])
        joints, r = fingers[name]
        l0 = (joints[1] - joints[0]).length
        l1 = l0 + (joints[2] - joints[1]).length
        inside = 1 - smooth(dist, r * 1.7, r * 2.6)
        w0 = smooth(s, -0.013, 0.010) * inside
        b1, b2 = smooth(s, l0 - 0.007, l0 + 0.007), smooth(s, l1 - 0.006, l1 + 0.006)
        w = {f"{name}1": w0 * (1 - b1), f"{name}2": w0 * b1 * (1 - b2), f"{name}3": w0 * b1 * b2}
        h = smooth(p.y, -0.030, 0.006)
        w["hand"] = (1 - w0) * h
        w["twist2"] = (1 - w0) * (1 - h)
        out.append(w)
    return out


def loft(rings, segments, mats, name):
    bm = bmesh.new()
    loops = []
    for center, rx, rz in rings:
        loops.append([bm.verts.new((center.x + math.cos(k / segments * math.tau) * rx, center.y,
                                    center.z + math.sin(k / segments * math.tau) * rz)) for k in range(segments)])
    for a, b in zip(loops, loops[1:]):
        for k in range(segments):
            bm.faces.new((a[k], a[(k + 1) % segments], b[(k + 1) % segments], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_object(name, bm, mats)


def rounded_box(name, center, size, mat, bevel=0.002, rot=None, segments=2, taper=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        k = 1.0
        if taper:  # (axis, scale at the + end)
            axis, amount = taper
            k = amount if v.co[axis] > 0 else 1.0
        v.co = Vector([v.co[i] * size[i] * (k if taper and i != taper[0] else 1) for i in range(3)])
    if bevel:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) * 0.45), segments=segments,
                        affect="EDGES", profile=0.6)
    m = Matrix.Translation(center) @ (rot.to_4x4() if rot else Matrix())
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return new_object(name, bm, [mat])


def shade(obj, angle=40):
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.set_sharp_from_angle(angle=math.radians(angle))


def build_arm_parts(mats):
    """Right arm: hand space for the hand parts, forearm along +Y ending at the origin."""
    parts = []  # (object, weights)
    s = HAND_SCALE
    glove = build_glove([mats["glove"], mats["palm"]])
    for poly in glove.data.polygons:
        # Grippy lighter leather on the palm side.
        c, n = poly.center, poly.normal
        poly.material_index = 1 if n.z < -0.35 and c.y > 0.012 else 0
    parts.append((glove, glove_weights([v.co for v in glove.data.vertices])))

    def rigid(obj, bone):
        parts.append((obj, [{bone: 1.0}] * len(obj.data.vertices)))

    for name in FINGER_NAMES[1:]:
        joints, r = finger_joints(name)
        d = (joints[1] - joints[0]).normalized()
        rot = Vector((0, 1, 0)).rotation_difference(d).to_matrix()
        for i, frac, length in ((0, 0.55, 0.52), (1, 0.5, 0.56)):
            seg = joints[i + 1] - joints[i]
            c = joints[i] + seg * frac + Vector((0, 0, r * 0.86))
            rigid(rounded_box("Plate", c, (r * 1.45, seg.length * length, 0.0055), mats["armor"], 0.0022, rot), f"{name}{i + 1}")
        rigid(rounded_box("Knuckle", joints[0] + Vector((0, -0.001, r * 1.28)), (r * 1.7, 0.017, 0.0085), mats["armor"], 0.0036, rot), "hand")
    # Back of the hand: an armour plate with a lit strip.
    rigid(rounded_box("BackPlate", Vector((0.001, 0.050, 0.0185)) * s, (0.050, 0.044, 0.007), mats["armor"], 0.003, taper=(1, 1.16)), "hand")
    rigid(rounded_box("BackLight", Vector((0.001, 0.050, 0.0225)) * s, (0.026, 0.0045, 0.0025), mats["glow"], 0.0008), "hand")
    joints, r = finger_joints("thumb")
    d = joints[1] - joints[0]
    back = finger_back("thumb"); back = (back - d.normalized() * back.dot(d.normalized())).normalized()
    x = d.normalized().cross(back)
    rot = Matrix((x, d.normalized(), back)).transposed()
    rigid(rounded_box("ThumbPlate", joints[0] + d * 0.6 + back * r * 1.02, (r * 1.5, d.length * 0.5, 0.0055), mats["armor"], 0.0022, rot), "thumb1")

    # Sleeve: cloth folds bunch towards the elbow and cuff.
    rings, total = [], FORE + UPPER
    count = 46
    for i in range(count):
        y = -0.045 - (total - 0.045) * i / (count - 1)
        t = -y
        rad = 0.0355 + 0.017 * smooth(t, 0.04, 0.22) + 0.006 * smooth(t, 0.3, 0.5)
        fold = 0.0022 * math.sin(t * 150 + 2.0 * math.sin(t * 40)) * (0.35 + smooth(t, 0.18, 0.3))
        rings.append((Vector((0, y, 0)), rad + fold, rad * 0.94 + fold))
    sleeve = loft(rings, 20, [mats["sleeve"]], "Sleeve")

    def sleeve_weights(t):
        elbow = smooth(t, FORE - 0.05, FORE + 0.05)
        roll = 1 - smooth(t, 0.03, FORE - 0.05)
        w = {"upper": elbow}
        if roll > 0.5:
            w["twist2"], w["twist1"] = (1 - elbow) * (roll - 0.5) * 2, (1 - elbow) * (1 - roll) * 2
        else:
            w["twist1"], w["fore"] = (1 - elbow) * roll * 2, (1 - elbow) * (1 - roll * 2)
        return w

    weights = []
    for v in sleeve.data.vertices:
        off = noise.noise(v.co * 38) * 0.0022
        v.co += Vector((v.co.x, 0, v.co.z)).normalized() * off
        weights.append(sleeve_weights(-v.co.y))
    parts.append((sleeve, weights))

    def ring(name, ys, mat, bone="twist2"):
        obj = loft([(Vector((0, y, 0)), r, r * 0.94) for y, r in ys], 20, [mat], name)
        rigid(obj, bone)
    ring("Cuff", [(-0.026, 0.0300), (-0.024, 0.0375), (-0.030, 0.0395), (-0.062, 0.0415), (-0.066, 0.0395), (-0.066, 0.034)], mats["armor"])
    ring("Trim", [(-0.066, 0.036), (-0.066, 0.0420), (-0.076, 0.0428), (-0.076, 0.036)], mats["trim"])
    # Forearm guard follows the twist nearest the wrist.
    rigid(rounded_box("Guard", Vector((0, -0.125, 0.0455)), (0.046, 0.088, 0.012), mats["armor"], 0.005, taper=(1, 0.78)), "guard")
    rigid(rounded_box("GuardLight", Vector((0, -0.125, 0.0520)), (0.006, 0.050, 0.003), mats["glow"], 0.001), "guard")
    # The guard moves with the cloth under its middle, so it never lifts off.
    parts = [(o, [sleeve_weights(0.125)] * len(w) if "guard" in w[0] else w) for o, w in parts]
    for obj, _ in parts:
        shade(obj, 50 if obj.name.startswith(("Glove", "Sleeve")) else 35)
    return parts


class Rig:
    """Armature plus plain-math posing, so every frame is exact and repeatable."""

    def __init__(self, gun_bones):
        self.rest, self.parent = {}, {}
        arm = bpy.data.armatures.new("ViewModelRig")
        self.obj = bpy.data.objects.new("ViewModelRig", arm)
        bpy.context.scene.collection.objects.link(self.obj)
        bpy.context.view_layer.objects.active = self.obj
        bpy.ops.object.mode_set(mode="EDIT")

        def bone(name, head, tail, back, parent):
            b = arm.edit_bones.new(name)
            b.head, b.tail = head, tail
            b.align_roll(back)
            if parent:
                b.parent = arm.edit_bones[parent]
            self.parent[name] = parent
            self.rest[name] = b.matrix.copy()

        bone("root", (0, 0, 0), (0, 0.05, 0), Vector((0, 0, 1)), None)
        up = Vector((0, 0, 1))
        for side in "RL":
            a = SHOULDER[side]
            e, w = a + Vector((0, UPPER, 0)), a + Vector((0, UPPER + FORE, 0))
            bone(f"upper.{side}", a, e, up, "root")
            bone(f"fore.{side}", e, w, up, f"upper.{side}")
            bone(f"twist1.{side}", e, w, up, f"fore.{side}")
            bone(f"twist2.{side}", e, w, up, f"fore.{side}")
            bone(f"hand.{side}", w, w + Vector((0, 0.08, 0)), up, f"twist2.{side}")
            for name in FINGER_NAMES:
                joints, _ = finger_joints(name)
                parent = f"hand.{side}"
                for i in range(3):
                    bone(f"{name}{i + 1}.{side}", w + mirror(joints[i], side), w + mirror(joints[i + 1], side),
                         mirror(finger_back(name), side), parent)
                    parent = f"{name}{i + 1}.{side}"
        # Bones for rigid gun parts; their rest frame is the gun's own frame.
        for name, head, parent in gun_bones:
            h = Vector(head)
            bone(name, h, h + Vector((0, 0.04, 0)), up, parent)
        bpy.ops.object.mode_set(mode="OBJECT")
        self.names = list(self.rest)

    def finger_chain(self, side, name, curls, hand):
        """World matrices of the finger bones for a hand matrix and curl angles."""
        out, m, prev = [], hand, f"hand.{side}"
        for i in range(3):
            b = f"{name}{i + 1}.{side}"
            m = m @ self.rest[prev].inverted() @ self.rest[b]
            if i == 0 and len(curls) > 3:  # sideways spread and roll, mirrored for the left hand
                sign = -1 if side == "L" else 1
                m = m @ Matrix.Rotation(math.radians(curls[3]) * sign, 4, "Z") @ Matrix.Rotation(math.radians(curls[4]) * sign, 4, "Y")
            m = m @ Matrix.Rotation(-math.radians(curls[i]), 4, "X")
            out.append(m)
            prev = b
        return out

    def start_clip(self):
        self.rolls = {}

    def end_clip(self, name):
        for side, track in self.rolls.items():
            low, high = math.degrees(min(track)), math.degrees(max(track))
            print(f"TWIST {name} {side} {low:.0f} to {high:.0f}")
            if abs(track[-1] - track[0]) > math.pi:
                raise RuntimeError(f"{name}: arm {side} ends a full turn off")

    def arm(self, side, wrist, offset=None):
        """Natural shoulder and elbow positions for a wrist position."""
        a = SHOULDER[side] + (offset or Vector())
        d = wrist - a
        reach = UPPER + FORE - 0.004
        if d.length > reach:  # let the shoulder follow instead of stretching the arm
            a = wrist - d.normalized() * reach
            d = wrist - a
        n = d.normalized()
        pole = ELBOW[side]
        pole = (pole - n * pole.dot(n)).normalized()
        along = (UPPER ** 2 - FORE ** 2 + d.length ** 2) / (2 * d.length)
        return a, a + n * along + pole * math.sqrt(max(0, UPPER ** 2 - along ** 2))

    def solve(self, hands, curls, gun, shoulders=None):
        """All bone matrices. hands: side -> matrix, curls: side -> finger -> 3 angles, gun: bone -> matrix."""
        pose = {"root": Matrix()}
        for side in "RL":
            hand = hands[side]
            a, e = self.arm(side, hand.translation, shoulders[side] if shoulders else None)
            w = hand.translation
            # The wrist only bends so far; past that the elbow follows the hand, and the
            # shoulder (always out of view) follows the elbow.
            bend = wrist_bend(hand, w - e)
            k = math.hypot(bend[0] / WRIST_LIMIT[0], bend[1] / WRIST_LIMIT[1])
            if k > 0.6:
                s = (0.6 + 0.4 * (1 - math.exp(-(k - 0.6) / 0.4))) / k
                natural = (w - e).normalized()
                swing = natural.rotation_difference(bent_forearm(hand, bend[0] * s, bend[1] * s))
                limit = math.radians(FOREARM_SWING)
                f = Matrix.Rotation(limit * math.tanh(swing.angle / limit), 3, swing.axis) @ natural
                e = w - f * FORE
            # Reaching over the gun, the elbow stays low instead of lifting into view.
            f = (w - e) / FORE
            least = min(0.9, (w.z - ELBOW_HEIGHT) / FORE)
            rise = min(0.95, (f.z + least + math.sqrt((f.z - least) ** 2 + 0.004)) / 2)
            flat = Vector((f.x, f.y, 0)).normalized() * math.sqrt(1 - rise * rise)
            e = w - Vector((flat.x, flat.y, rise)) * FORE
            a = e + (a - e).normalized() * UPPER

            def frame(p, q, x):
                y = (q - p).normalized()
                x = (x - y * x.dot(y)).normalized()
                m = Matrix((x, y, x.cross(y))).transposed().to_4x4()
                m.translation = p
                return m
            # Neutral roll: elbow hinge is square to the arm plane.
            hinge = TWIST_REFERENCE[side].cross(w - e).normalized()
            # Twist is measured from thumb-up, half way between palm up and palm down.
            neutral = Matrix.Rotation(math.radians(NEUTRAL_ROLL[side]), 4, "Y")
            pose[f"upper.{side}"] = frame(a, e, hinge) @ neutral
            fore = frame(e, w, hinge) @ neutral
            hx = hand.to_3x3() @ Vector((1, 0, 0))
            fy = (w - e).normalized()
            hx = hx - fy * hx.dot(fy)
            local = fore.to_3x3().inverted() @ hx
            roll = math.atan2(-local.z, local.x)
            # Follow the twist from frame to frame, so it never wraps round in one jump.
            track = self.rolls.setdefault(side, [])
            roll += math.tau * round(((track[-1] if track else 0) - roll) / math.tau)
            track.append(roll)
            pose[f"fore.{side}"] = fore @ Matrix.Rotation(roll * 0.15, 4, "Y")
            pose[f"twist1.{side}"] = fore @ Matrix.Rotation(roll * 0.55, 4, "Y")
            pose[f"twist2.{side}"] = fore @ Matrix.Rotation(roll, 4, "Y")
            pose[f"hand.{side}"] = hand
            for name in FINGER_NAMES:
                for i, m in enumerate(self.finger_chain(side, name, curls[side][name], hand)):
                    pose[f"{name}{i + 1}.{side}"] = m
        pose.update(gun)
        return pose

    def key(self, pose, frame, last, scales=()):
        for name in self.names:
            pb, parent = self.obj.pose.bones[name], self.parent[name]
            m = self.rest[name].inverted() @ pose[name] if not parent else (
                pose[parent] @ self.rest[parent].inverted() @ self.rest[name]).inverted() @ pose[name]
            loc, q, _ = m.decompose()
            if name in last and last[name].dot(q) < 0:
                q.negate()
            last[name] = q
            pb.rotation_mode = "QUATERNION"
            pb.location, pb.rotation_quaternion = loc, q
            pb.keyframe_insert("location", frame=frame)
            pb.keyframe_insert("rotation_quaternion", frame=frame)
            if name in scales:
                pb.scale = [scales[name]] * 3
                pb.keyframe_insert("scale", frame=frame)

    def wrap(self, side, hand, tree, limits=None, skip=()):
        """Close each finger until it touches the surface: no gaps, no clipping."""
        out = {}
        for name in FINGER_NAMES:
            if name in skip:
                continue
            _, r = finger_joints(name)
            joints, _ = finger_joints(name)
            limit = (limits or {}).get(name, (55, 45, 45) if name == "thumb" else (88, 105, 65))
            curls = [0.0, 0.0, 0.0]
            for i in range(3):
                length = (joints[i + 1] - joints[i]).length

                def blocked(angle):
                    trial = curls[:i] + [angle] + curls[i + 1:]
                    m = self.finger_chain(side, name, trial, hand)[i]
                    return any(self._touches(tree, m @ Vector((0, length * f, 0)), r * 0.93) for f in (0.4, 0.7, 1.0))
                # Skip past a contact the finger starts in, then close until the next one.
                free = [a for a in range(0, limit[i] + 1, 2) if not blocked(a)]
                angle = free[0] if free else limit[i] * 0.4
                while free and angle + 2 in free:
                    angle += 2
                curls[i] = float(angle)
            out[name] = curls
        return out

    @staticmethod
    def _touches(tree, p, r):
        hit, normal, _, dist = tree.find_nearest(p)
        return hit is not None and (dist < r or (p - hit).dot(normal) < 0 and dist < 0.02)


def bvh(objects, matrix=Matrix()):
    verts, polys = [], []
    for o in objects:
        base = len(verts)
        verts += [matrix @ v.co for v in o.data.vertices]
        polys += [[base + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(verts, polys)


def attach_arms(rig, mats):
    """Skin both arms to the rig and return the joined mesh."""
    done = []
    right = build_arm_parts(mats)
    for side in "RL":
        wrist = SHOULDER[side] + Vector((0, UPPER + FORE, 0))
        for obj, weights in right:
            o = obj.copy()
            o.data = obj.data.copy()
            bpy.context.scene.collection.objects.link(o)
            if side == "L":
                for v in o.data.vertices:
                    v.co.x = -v.co.x
                o.data.flip_normals()
            o.data.transform(Matrix.Translation(wrist))
            set_weights(o, [{f"{b}.{side}": w for b, w in e.items()} for e in weights])
            done.append(o)
    for obj, _ in right:
        bpy.data.objects.remove(obj)
    return join(done, "Arms", rig)


def join(objects, name, rig):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    obj = objects[0]
    obj.name = obj.data.name = name
    obj.parent = rig.obj
    obj.modifiers.new("Armature", "ARMATURE").object = rig.obj
    return obj


class Track:
    """Keys of (time, value) with eased or flowing interpolation."""

    def __init__(self, keys, flow=False):
        self.keys, self.flow = keys, flow

    def __call__(self, t):
        ks = self.keys
        if t <= ks[0][0]:
            return ks[0][1]
        for i in range(len(ks) - 1):
            (t0, a), (t1, b) = ks[i], ks[i + 1]
            if t <= t1:
                u = (t - t0) / (t1 - t0)
                if self.flow:  # Catmull-Rom: passes through keys without stopping
                    p, n = ks[max(0, i - 1)][1], ks[min(len(ks) - 1, i + 2)][1]
                    tp, tn = ks[max(0, i - 1)][0], ks[min(len(ks) - 1, i + 2)][0]
                    m0 = (b - p) * ((t1 - t0) / max(1e-6, t1 - tp))
                    m1 = (n - a) * ((t1 - t0) / max(1e-6, tn - t0))
                    return (a * (2 * u**3 - 3 * u**2 + 1) + m0 * (u**3 - 2 * u**2 + u)
                            + b * (3 * u**2 - 2 * u**3) + m1 * (u**3 - u**2))
                u = u * u * (3 - 2 * u)
                return a + (b - a) * u
        return ks[-1][1]


def mix(a, b, u):
    """Blend two rigid matrices."""
    m = a.to_quaternion().slerp(b.to_quaternion(), u).to_matrix().to_4x4()
    m.translation = a.translation.lerp(b.translation, u)
    return m


def turns_outward(a, b, side):
    """True if the short way between two hand poses turns the palm away from the body."""
    palm = mix(a, b, 0.5).to_3x3() @ Vector((0, 0, -1))
    turn = (a.to_3x3().inverted() @ b.to_3x3()).to_quaternion().angle
    return min(turn, math.tau - turn) > math.radians(100) and palm.x * (-1 if side == "L" else 1) > 0.3


def mix_hand(a, b, u, long_way=False):
    """Blend two hand poses, optionally turning the long way round."""
    if not long_way:
        return mix(a, b, u)
    turn = (a.to_3x3().inverted() @ b.to_3x3()).to_quaternion()
    angle = turn.angle - (math.tau if turn.angle < math.pi else 0)
    if turn.angle >= math.pi:  # the axis already describes the long way
        angle = turn.angle
    m = (a.to_3x3() @ Matrix.Rotation(angle * u, 3, turn.axis)).to_4x4()
    m.translation = a.translation.lerp(b.translation, u)
    return m


def hand_frame(fingers, palm, side):
    """Rotation whose +Y is the finger direction and -Z faces `palm`."""
    y = Vector(fingers).normalized()
    z = -Vector(palm)
    z = (z - y * z.dot(y)).normalized()
    return Matrix((y.cross(z), y, z)).transposed()


def place_hand(rot, hold_point, at):
    """Matrix putting `hold_point` (hand space) at `at`."""
    m = rot.to_4x4()
    m.translation = Vector(at) - rot @ (Vector(hold_point) * HAND_SCALE)
    return m
