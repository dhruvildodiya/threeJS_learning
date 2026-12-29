"""Arc Pistol: the empty magazine drops free, a new one is slammed in, the slide is racked."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viewmodel_weapon import *

w = Weapon("arc_pistol", "2ee6a0", ["mag", "slide"], (0.095, 0.50, -0.165), "98a3b5")
grip = w.grip()
w.box("gun", (0, 0.052, 0.045), (0.029, 0.190, 0.022), w.DARK, 0.004)
w.box("gun", (0, -0.034, 0.048), (0.024, 0.026, 0.016), w.DARK, 0.005)
w.sides("gun", (0.0148, 0.105, 0.044), (0.003, 0.060, 0.004), w.GLOW)
w.box("gun", (0, 0.112, 0.031), (0.020, 0.060, 0.008), w.METAL, 0.002)
w.tube("gun", 0.120, 0.163, 0.0085, w.METAL, 0.070)
w.tube("gun", 0.1625, 0.1635, 0.0050, w.GLOW, 0.070)
slide = [w.box("slide", (0, 0.050, 0.070), (0.031, 0.205, 0.030), w.SHELL, 0.006, segments=3)]
for i in range(5):
    w.sides("slide", (0.0152, -0.040 + i * 0.0085, 0.070), (0.003, 0.0040, 0.022), w.BLACK, 0.0008, 12)
    if i < 3:
        w.sides("slide", (0.0152, 0.118 + i * 0.0085, 0.070), (0.003, 0.0040, 0.018), w.BLACK, 0.0008, 12)
w.box("slide", (0.0100, 0.055, 0.0815), (0.014, 0.042, 0.008), w.BLACK, 0.001)
w.box("slide", (0, 0.050, 0.0575), (0.0322, 0.200, 0.003), w.TRIM, 0.0008)
w.sides("slide", (0.0100, -0.040, 0.0885), (0.0055, 0.008, 0.009), w.DARK, 0.001)
w.box("slide", (0, 0.142, 0.0885), (0.0035, 0.007, 0.009), w.DARK, 0.0008)
w.box("slide", (0, 0.1385, 0.0905), (0.0036, 0.001, 0.004), w.GLOW, 0.0004)
SIGHT = (0, -0.040, 0.0915)
mag = [w.box("mag", (0, -0.004, -0.010), (0.022, 0.032, 0.112), w.DARK, 0.003, LEAN)]
AXIS = Matrix.Rotation(math.radians(LEAN), 3, "X") @ V((0, 0, -1))   # the way it slides out
base = V((0, -0.004, -0.008)) + AXIS * 0.064
w.box("mag", base, (0.036, 0.050, 0.011), w.TRIM, 0.004, LEAN)
w.sides("mag", V((0.0112, -0.004, -0.004)), (0.0015, 0.006, 0.070), w.GLOW, 0.0005, LEAN)

w.build_rig(grip, THUMB_HIGH)
GUARD, GUARD_C = pistol_support(w.rig, w.right, w.right_curl, [SOLIDS[grip.name]], [SOLIDS[o.name] for objs in w.parts.values() for o in objs if o.name in SOLIDS], w.name)
w.set_support(GUARD, GUARD_C)
# Magazine standing on the palm; the heel of the hand slams it home
MAG, _ = w.hold("L", (0.62, 0.74, 0.26), (0.10, -0.32, 0.94), (0.004, 0.086, -0.026), base)
MAG_C = {"thumb": [18, 24, 14], "index": [44, 40, 22], "middle": [46, 42, 22], "ring": [46, 42, 22], "pinky": [44, 40, 22]}
RACK, _ = w.hold("L", (0.86, 0.42, 0.12), (0.10, 0.02, -1), (0.006, 0.088, -0.034), (0, -0.022, 0.074))
RACK_C = {"thumb": [16, 22, 14], "index": [52, 52, 28], "middle": [54, 54, 28], "ring": [56, 54, 28], "pinky": [58, 54, 28]}
PULL = 0.034

w.bake_idle()
w.bake_fire(0.14, {"slide": lambda t, k: shift(0, -PULL * k, 0)}, kick=(0.008, 1.8))

AWAY = shift(-0.16, -0.12, -0.30) @ turn("X", 22) @ turn("Y", -18)
ALIGN = shift(*(AXIS * 0.125))
UNDER = shift(*(AXIS * 0.108))


def mag_path(t):
    if t < 0.47:  # released: falls out along the grip, then freely
        d = 4.9 * max(0, t - 0.15) ** 2
        return shift(*(AXIS * min(d, 0.12))) @ shift(0, 0, -max(0, d - 0.12) * 1.4) @ turn("X", -60 * max(0, d - 0.12), base)
    return eased([(0.47, AWAY), (0.58, AWAY), (0.76, ALIGN), (0.80, UNDER), (0.86, Matrix())], t, mix)


w.bake_reload(1.4, body([
    (0, (0, 0, 0), (0, 0, 0)), (0.08, (0.002, 0.004, -0.004), (-3, 0, -3)), (0.22, (-0.014, -0.040, 0.052), (20, 6, 22)), (0.34, (-0.018, -0.046, 0.058), (24, 7, 26)),
    (0.60, (-0.020, -0.048, 0.056), (22, 7, 25)), (0.79, (-0.018, -0.046, 0.050), (20, 6, 23)), (0.86, (-0.014, -0.040, 0.076), (29, 5, 18)),
    (0.98, (-0.012, -0.040, 0.040), (10, 2, -4)), (1.05, (-0.010, -0.030, 0.034), (6, 0, -12)), (1.13, (-0.012, -0.046, 0.034), (9, 0, -14)),
    (1.19, (-0.008, -0.012, 0.022), (1, 0, -8)), (1.31, (0, 0.002, -0.002), (-1, 0, 0)), (1.4, (0, 0, 0), (0, 0, 0))]),
    {"mag": mag_path, "slide": lambda t: shift(0, -PULL * (smooth(t, 1.04, 1.13) - smooth(t, 1.14, 1.17)), 0)},
    [(0, ("gun", GUARD), GUARD_C), (0.05, ("gun", GUARD), GUARD_C), (0.17, ("gun", shift(-0.07, -0.03, -0.05) @ GUARD), OPEN), (0.42, ("gun", AWAY @ MAG), OPEN),
     (0.56, ("mag", MAG), MAG_C), (0.87, ("mag", MAG), MAG_C), (0.93, ("gun", shift(-0.05, -0.01, -0.02) @ MAG), OPEN),
     (1.00, ("gun", shift(-0.035, 0, 0.022) @ RACK), RELAX), (1.04, ("slide", RACK), RACK_C), (1.135, ("slide", RACK), RACK_C),
     (1.20, ("gun", shift(-0.045, -0.055, 0.018) @ RACK), OPEN), (1.33, ("gun", GUARD), GUARD_C), (1.4, ("gun", GUARD), GUARD_C)],
    scales={"mag": [(0, 1.0), (0.45, 1.0), (0.465, 0.0), (0.50, 0.0), (0.535, 1.0)]})
w.finish((0, 0.170, 0.070), (0.022, 0.055, 0.080), SIGHT)
