"""The holds shared by all guns, as starting points for the solver in grip_fit."""
from grip_fit import SOLIDS, Hand, Shape, fit, shape_of
from viewmodel_rig import hand_frame, place_hand

__all__ = ["THUMB_WRAPPED", "THUMB_HIGH", "Shape", "cradle", "fit", "magazine_grip", "pistol_grip", "pistol_support", "shape_of"]

# Where the right thumb pad rests, on the left side of the grip.
THUMB_WRAPPED = ((-0.0280, 0.014, 0.012), 0.004)
THUMB_HIGH = ((-0.0270, 0.040, 0.040), 0.005)

_WRAP = {"index": (20, 45, 25), "middle": (52, 82, 45), "ring": (55, 82, 45), "pinky": (58, 80, 45)}


def pistol_grip(rig, held, solid, thumb, label):
    """Web of the hand high on the back of the grip, trigger finger on the trigger."""
    start = place_hand(hand_frame((0.42, 0.90, -0.10), (-0.88, 0.45, 0.0), "R"), (-0.031, 0.092, 0.0), (0.036, -0.004, 0.018))
    natural = dict(_WRAP, thumb=(5, 12, 10))
    trigger = (0.001, 0.0545, 0.0225)
    hand, curls = fit(rig, "R", start, natural, held, solid, {"index": (trigger, 0.0015), "thumb": thumb},
                      touch=("middle", "ring", "pinky"), palm_touch=((1, 0.0), (5, 0.0), (17, 0.0)), palm_weight=0.8, label=label + " grip")
    # Pulling moves only the trigger finger, following the trigger back.
    pull = dict(curls, index=[curls["index"][0] + 2, curls["index"][1] + 8, curls["index"][2] + 5, *curls["index"][3:]])
    return hand, curls, pull


def cradle(rig, guard, held, solid, y, label):
    """Handguard resting in the left palm: thumb along the left side, fingers up the right."""
    _, center, half, _, _ = guard
    w, h, z = half[0], half[2], center[2]
    start = place_hand(hand_frame((0.74, 0.67, 0.0), (0.10, -0.05, 1), "L"), (0.0, 0.078, -0.0165), (-0.002, y, z - h))
    natural = {"thumb": (0, 10, 10), "index": (48, 48, 25), "middle": (48, 50, 25), "ring": (48, 50, 25), "pinky": (48, 48, 25)}
    return fit(rig, "L", start, natural, held, solid, {"thumb": ((-w - 0.012, y + 0.045, z + h * 0.25), 0.008)},
               palm_touch=((2, 0.0), (6, 0.0), (10, 0.0)), label=label + " handguard")


def magazine_grip(rig, held, solid, y, z, label, short=False):
    """Magazine in the fist: palm on its left, fingers round the front, thumb behind.

    short: too small for the whole fist, so the little finger hangs free and the thumb stays outside.
    """
    start = place_hand(hand_frame((0.42, 0.90, 0.10), (0.90, -0.42, 0.0), "L"), (0.002, 0.078, -0.0165), (-0.018, y - 0.004, z))
    natural = {"thumb": (10, 15, 15), "index": (45, 60, 35), "middle": (48, 62, 35), "ring": (50, 62, 35), "pinky": (52, 60, 35)}
    if short:  # no room for the thumb behind it: rest it on the side of the magazine well
        return fit(rig, "L", start, dict(natural, thumb=(-10, 5, 5)), held, solid, {"thumb": ((-0.033, y - 0.012, 0.034), 0.006)},
                   touch=("index", "middle", "ring"), palm_touch=((2, 0.0), (6, 0.0)), label=label + " magazine")
    return fit(rig, "L", start, natural, held, solid, palm_touch=((2, 0.0), (6, 0.0), (10, 0.0)), label=label + " magazine")


def pistol_support(rig, right, right_curl, grip, solid_parts, label):
    """Second hand of a two-handed pistol hold: fingers over the right hand's fingers, thumb forward."""
    fist = Hand(rig, "R").solids(right, right_curl)
    fingers = [s for s in fist[12:30]]  # middle, ring and pinky
    start = place_hand(hand_frame((0.30, 0.94, -0.16), (0.90, -0.30, 0.0), "L"), (0.0, 0.070, -0.0165), (-0.030, 0.012, -0.022))
    natural = {"thumb": (0, 8, 8), "index": (45, 70, 35), "middle": (48, 72, 35), "ring": (50, 72, 35), "pinky": (52, 70, 35)}
    return fit(rig, "L", start, natural, Shape(fingers + grip), Shape(fist + solid_parts), {"thumb": ((-0.028, 0.075, 0.036), 0.008)},
               touch=("index", "middle", "ring", "pinky"), palm_touch=((1, 0.0), (5, 0.0), (9, 0.0)), label=label + " support")
