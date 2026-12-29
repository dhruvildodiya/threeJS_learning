"""Finds natural grips: moves the hand and every finger joint together until palm and
finger pads rest on the held part without sinking into anything.

Gun parts are remembered as exact boxes and tubes (`remember_*`), so the distance from
any point on the hand to the gun is cheap and precise.
"""
import math
import numpy as np
from mathutils import Matrix
from viewmodel_rig import FINGER_NAMES, HAND_SCALE, finger_joints, wrist_bend

SOLIDS = {}  # object name -> primitive


def remember_box(obj, center, size, bevel=0.0, pitch=0.0):
    a = math.radians(pitch)
    c, s = math.cos(a), math.sin(a)
    rot = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    SOLIDS[obj.name] = ("box", np.array(center, float), np.array(size, float) / 2, rot, min(bevel, min(size) * 0.45))


def remember_tube(obj, y0, y1, radius, z, x=0.0):
    SOLIDS[obj.name] = ("rod", np.array((x, y0, z), float), np.array((x, y1, z), float), radius, True)


class Shape:
    """Signed distance to a union of boxes, tubes and capsules."""

    def __init__(self, solids):
        boxes = [s for s in solids if s[0] == "box"]
        rods = [s for s in solids if s[0] == "rod"]
        self.boxes = [np.array([b[i] for b in boxes]) for i in (1, 2, 3, 4)] if boxes else None
        self.rods = [np.array([r[i] for r in rods]) for i in (1, 2, 3, 4)] if rods else None

    def distance(self, p):
        """p: (N, 3) -> (N,), negative inside."""
        out = np.full(len(p), 1e3)
        if self.boxes:
            center, half, rot, bevel = self.boxes
            local = np.einsum("mji,nmj->nmi", rot, p[:, None] - center[None])
            q = np.abs(local) - half[None] + bevel[None, :, None]
            d = np.linalg.norm(np.maximum(q, 0), axis=2) + np.minimum(q.max(axis=2), 0) - bevel[None]
            out = np.minimum(out, d.min(axis=1))
        if self.rods:
            a, b, radius, flat = self.rods
            axis = b - a
            length = np.linalg.norm(axis, axis=1)
            axis = axis / length[:, None]
            rel = p[:, None] - a[None]
            along = np.einsum("nmi,mi->nm", rel, axis)
            across = np.linalg.norm(rel - along[..., None] * axis[None], axis=2)
            # Flat ends for tubes, round ends for fingers.
            over = np.maximum(-along, along - length)
            tube = np.stack([across - radius, over], axis=2)
            d_flat = np.linalg.norm(np.maximum(tube, 0), axis=2) + np.minimum(tube.max(axis=2), 0)
            d_round = np.sqrt(across ** 2 + np.maximum(over, 0) ** 2) - radius
            out = np.minimum(out, np.where(flat.astype(bool), d_flat, d_round).min(axis=1))
        return out


def shape_of(objects):
    return Shape([SOLIDS[o.name] for o in objects if o.name in SOLIDS])


def _rot(axis, angle):
    c, s = math.cos(angle), math.sin(angle)
    m = np.eye(4)
    i, j = {"X": (1, 2), "Y": (2, 0), "Z": (0, 1)}[axis]
    m[i, i], m[i, j], m[j, i], m[j, j] = c, -s, s, c
    return m


# Possible joint angles: bend 1-3, sideways spread, and roll (thumb only).
LIMITS = {name: ((-12, 88), (0, 100), (0, 68), (-9, 9), (0, 0)) for name in FINGER_NAMES}
LIMITS["thumb"] = ((-25, 55), (-5, 55), (-5, 60), (-45, 45), (-70, 70))
ANGLES = 5
GOOD = 36       # a fit this cheap is not improved by more starting places
DEEPEST = 2.5   # mm a hand may sink into the gun before the build stops
SEGMENTS = ((0.35, 0.7, 1.0), (0.5, 1.0), (0.3, 0.65))


class Hand:
    """The glove as spheres along each bone, for one side."""

    def __init__(self, rig, side):
        self.side, self.sign = side, (-1 if side == "L" else 1)
        self.links = {}
        for name in FINGER_NAMES:
            prev, chain = f"hand.{side}", []
            joints, r = finger_joints(name)
            for i in range(3):
                bone = f"{name}{i + 1}.{side}"
                chain.append((np.array(rig.rest[prev].inverted() @ rig.rest[bone]), (joints[i + 1] - joints[i]).length))
                prev = bone
            self.links[name] = (chain, r)
        self.palm, self.palm_r = [], []
        s = HAND_SCALE
        for name in FINGER_NAMES[1:]:
            joints, r = finger_joints(name)
            wrist = np.array((joints[0].x * 0.62, 0.004 * s, 0))
            for f in (0.15, 0.45, 0.75, 1.0):
                self.palm.append(wrist + (np.array(joints[0]) - wrist) * f)
                self.palm_r.append(0.0165 * s + (r * 1.30 - 0.0165 * s) * f)
        a, b = np.array((-0.014, 0.012, -0.005)) * s, np.array(finger_joints("thumb")[0][0])
        for f in (0.3, 1.0):
            self.palm.append(a + (b - a) * f)
            self.palm_r.append(0.0170 * s)
        for y in (-0.035, -0.065):  # cuff
            self.palm.append(np.array((0, y, 0)))
            self.palm_r.append(0.039)
        self.palm = np.array(self.palm) * np.array((self.sign, 1, 1))
        self.palm_r = np.array(self.palm_r)

    def points(self, hand, curls):
        """Sphere centres and radii; fingers in FINGER_NAMES order, 7 each, then the palm."""
        pts, radii = [], []
        for name in FINGER_NAMES:
            chain, r = self.links[name]
            m = hand
            c = curls[name]
            for i, (link, length) in enumerate(chain):
                m = m @ link
                if i == 0:
                    m = m @ _rot("Z", math.radians(c[3]) * self.sign) @ _rot("Y", math.radians(c[4]) * self.sign)
                m = m @ _rot("X", -math.radians(c[i]))
                for f in SEGMENTS[i]:
                    pts.append(m[:3, 3] + m[:3, 1] * length * f)
                    radii.append(r * (1.05, 1.0, 0.92)[i])
        palm = self.palm @ hand[:3, :3].T + hand[:3, 3]
        return np.vstack([np.array(pts), palm]), np.concatenate([radii, self.palm_r])

    def solids(self, hand, curls):
        """This hand as an obstacle for the other one."""
        pts, radii = self.points(np.array(hand), curls)
        out = []
        for f in range(5):
            block = pts[f * 7:f * 7 + 7]
            for i in range(6):
                if np.linalg.norm(block[i + 1] - block[i]) > 1e-5:
                    out.append(("rod", block[i], block[i + 1], radii[f * 7 + i], False))
        for i in range(4):
            block, r = pts[35 + i * 4:39 + i * 4], radii[35 + i * 4:39 + i * 4]
            for k in range(3):
                out.append(("rod", block[k], block[k + 1], (r[k] + r[k + 1]) / 2, False))
        return out


def fit(rig, side, start, natural, held, obstacles, targets=None, touch=FINGER_NAMES, palm_touch=((1, 0.0),), palm_weight=1.0,
        hold=1.0, fixed_hand=False, only=None, wrist=1.0, label=""):
    """Returns (hand matrix, curls).

    start: first guess of the hand matrix; natural: finger -> relaxed angles.
    held: Shape the pads must rest on; obstacles: Shape nothing may enter.
    targets: finger -> ((x, y, z), tolerance) for the pad centre.
    wrist: how strongly to keep the hand in line with the forearm (rig.carry: gun to camera).
    palm_touch: indices of palm spheres that should touch, as (index, gap).
    """
    hand = Hand(rig, side)
    base = np.array(start)
    names = [n for n in FINGER_NAMES if only is None or n in only]
    natural = {n: (list(natural[n]) + [0.0, 0.0])[:ANGLES] for n in FINGER_NAMES}
    lo = np.array([l for n in names for l, _ in LIMITS[n]], float)
    hi = np.array([h for n in names for _, h in LIMITS[n]], float)
    want = np.array([a for n in names for a in natural[n]], float)
    soft = np.array([w for n in names for w in ((26, 30, 26, 18, 30) if n == "thumb" else (24, 26, 18, 7, 1))], float)
    move = 0 if fixed_hand else 6
    targets = targets or {}

    def unpack(x):
        m = base
        if move:
            turn = _rot("X", x[3] / 10) @ _rot("Y", x[4] / 10) @ _rot("Z", x[5] / 10)
            m = base @ turn
            m[:3, 3] = base[:3, 3] + x[:3] / 100
        angles = np.clip(x[move:] * 10, lo - 4, hi + 4)
        curls = dict(natural)
        for i, n in enumerate(names):
            curls[n] = angles[i * ANGLES:(i + 1) * ANGLES]
        return m, curls

    def bend(m):
        world = rig.carry @ Matrix(m.tolist())
        return wrist_bend(world, world.translation - rig.arm(side, world.translation)[1])

    def residuals(x, firm=1.0):
        m, curls = unpack(x)
        pts, radii = hand.points(m, curls)
        clear = obstacles.distance(pts) - radii
        out = [np.minimum(clear + 0.0004, 0) / 0.0007 * firm]
        gap = held.distance(pts[:35]) - radii[:35]
        for i, n in enumerate(FINGER_NAMES):
            if n in touch and n in names:
                g = np.maximum(gap[i * 7:i * 7 + 7], 0)
                # Tips matter most; the inner joints only prefer to be close.
                out.append(g[[1, 3, 4, 5, 6]] / np.array((0.02, 0.008, 0.007, 0.0022, 0.0016)) * hold)
        for n, (at, tol) in targets.items():
            i = FINGER_NAMES.index(n)
            out.append((pts[i * 7 + 6] - np.array(at)) / tol)
        if move:
            palm = held.distance(pts[35:]) - radii[35:]
            out.append(np.array([(palm[i] - g) / 0.003 * palm_weight for i, g in palm_touch]))
            out.append(x[:3] / 100 / 0.018)
            out.append(x[3:6] / 10 / math.radians(22))
            out.append(np.array(bend(m)) / (8, 13) * wrist)
        raw = x[move:] * 10
        out.append((raw - want) / soft)
        out.append((np.minimum(raw - lo, 0) + np.maximum(raw - hi, 0)) / 1.5)
        # Neighbouring fingers bend alike, and a last joint follows its middle joint.
        a = {n: raw[i * ANGLES:(i + 1) * ANGLES] for i, n in enumerate(names)}
        for p, q in (("middle", "ring"), ("ring", "pinky")):
            if p in a and q in a:
                out.append((a[p][:3] - a[q][:3]) / 13)
        # Keep the thumb off the fingers it folds over.
        thumb = pts[0:7]
        others = pts[7:28]
        d = np.linalg.norm(thumb[:, None] - others[None], axis=2) - radii[0:7, None] - radii[None, 7:28]
        out.append(np.minimum(d[3:].min(axis=1), 0) / 0.0012)
        return np.concatenate(out)

    def relax(x, rounds, firm):
        """Levenberg-Marquardt."""
        damping, r = 1.0, residuals(x, firm)
        cost = r @ r
        for _ in range(rounds):
            J = np.empty((len(r), len(x)))
            for k in range(len(x)):
                d = x.copy()
                d[k] += 1e-3
                J[:, k] = (residuals(d, firm) - r) / 1e-3
            A, g = J.T @ J, J.T @ r
            better = False
            for _ in range(9):
                step = np.linalg.solve(A + damping * np.diag(np.diag(A) + 1e-3), -g)
                step *= min(1.0, 0.9 / (np.abs(step).max() + 1e-9))
                trial = residuals(x + step, firm)
                if trial @ trial < cost:
                    better = True
                    break
                damping *= 3
            if not better:
                break
            gain, x, r = cost - trial @ trial, x + step, trial
            cost, damping = r @ r, max(damping / 4, 1e-6)
            if gain < 1e-4 * cost:
                break
        return x, cost

    # Solid parts start soft, so fingers can pass to the right side of them, and
    # several starting places keep the search out of dead ends.
    away = base[:3, 2]  # back of the hand: off the surface
    tries = []
    for off, roll in (((0, 0, 0), 0), (away * 1.0, 0), (base[:3, 1] * 1.0, 0), (-base[:3, 1] * 1.0, 0), (away * 0.8, 40), (away * 0.8, -40)):
        if not move and np.any(off):
            continue
        x = np.concatenate([off, np.zeros(3), want / 10]) if move else want / 10
        if "thumb" in names:
            x[move + names.index("thumb") * ANGLES + 4] += roll / 10
        for rounds, firm in ((14, 0.06), (10, 0.3), (14, 1.0)):
            x, cost = relax(x, rounds, firm)
        tries.append((cost, len(tries), x))
        if cost < GOOD:
            break
    x, cost = relax(min(tries)[2], 60, 1.0)
    m, curls = unpack(x)
    curls = {n: [float(a) for a in curls[n]] for n in FINGER_NAMES}
    pts, radii = hand.points(m, curls)
    clear = (obstacles.distance(pts) - radii) * 1000
    gap = (held.distance(pts[:35]) - radii[:35]) * 1000
    tips = {n: round(float(gap[i * 7 + 5:i * 7 + 7].min()), 1) for i, n in enumerate(FINGER_NAMES)}
    print("GRIP", label, side, "cost %.1f" % cost, "of", [round(t[0]) for t in tries], "deepest %.1f mm" % clear.min(), "tip gaps", tips,
          {n: [round(a) for a in curls[n]] for n in names})
    print("GRIP", label, side, "wrist bend sideways %.0f, up/down %.0f" % bend(m))
    for n, (at, tol) in targets.items():
        miss = np.linalg.norm(pts[FINGER_NAMES.index(n) * 7 + 6] - np.array(at)) * 1000
        print("GRIP", label, side, n, "is %.1f mm from its target" % miss)
        if n == "index" and miss > 4:
            raise RuntimeError(f"{label}: trigger finger misses the trigger by {miss:.1f} mm")
    if clear.min() < -DEEPEST:
        i = int(clear.argmin())
        where = FINGER_NAMES[i // 7] + f" joint {i % 7}" if i < 35 else f"palm point {i - 35}"
        raise RuntimeError(f"{label}: {where} sinks {-clear.min():.1f} mm into the gun at {pts[i].round(3)}")
    return Matrix(m.tolist()), curls
