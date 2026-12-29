"""Heavy Rifle: lift the top cover, swap the ammo box, slam the cover shut."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viewmodel_weapon import *

w = Weapon("heavy_rifle", "ff4a4a", ["mag", "cover"], (0.130, 0.44, -0.215), "9a9793")
grip = w.grip()
w.box("gun", (0, 0.060, 0.080), (0.058, 0.300, 0.056), w.DARK, 0.008, segments=3)
w.box("gun", (0, 0.045, 0.048), (0.044, 0.180, 0.014), w.METAL, 0.003)
w.sides("gun", (0.0292, 0.060, 0.080), (0.004, 0.230, 0.030), w.SHELL, 0.0015)
w.sides("gun", (0.0312, 0.130, 0.086), (0.003, 0.070, 0.006), w.GLOW)
for i in range(3):
    w.sides("gun", (0.0312, -0.030 + i * 0.016, 0.080), (0.003, 0.008, 0.018), w.BLACK, 0.0008, 20)
w.box("gun", (0.0318, 0.055, 0.094), (0.004, 0.054, 0.014), w.BLACK, 0.001)
# Feed tray, seen only while the cover is up
w.box("gun", (0, 0.068, 0.1095), (0.044, 0.180, 0.005), w.BLACK, 0.001)
for i in range(6):
    w.box("gun", (-0.004, 0.030 + i * 0.017, 0.1130), (0.034, 0.0085, 0.006), w.GLOW if i % 2 else w.METAL, 0.002)
w.box("cover", (0, 0.060, 0.1220), (0.054, 0.205, 0.018), w.SHELL, 0.006, segments=3)
w.box("cover", (0, 0.060, 0.1318), (0.024, 0.170, 0.004), w.DARK, 0.001)
for i in range(4):
    w.box("cover", (0, 0.010 + i * 0.030, 0.1338), (0.018, 0.016, 0.0025), w.TRIM if i == 0 else w.BLACK, 0.0008)
w.box("cover", (0, -0.046, 0.1200), (0.040, 0.012, 0.012), w.TRIM, 0.003)
HINGE = (0, 0.166, 0.116)
w.box("gun", (0, 0.174, 0.1160), (0.050, 0.020, 0.018), w.METAL, 0.004)
guard = [w.box("gun", (0, 0.310, 0.082), (0.054, 0.220, 0.054), w.DARK, 0.013, segments=3)]
w.box("gun", (0, 0.310, 0.1105), (0.044, 0.225, 0.010), w.SHELL, 0.003)
w.box("gun", (0, 0.414, 0.082), (0.058, 0.026, 0.058), w.SHELL, 0.012, segments=3)
for i in range(5):
    w.sides("gun", (0.0265, 0.232 + i * 0.036, 0.092), (0.003, 0.022, 0.012), w.BLACK, 0.001, 18)
w.sides("gun", (0.0265, 0.310, 0.074), (0.0028, 0.160, 0.0035), w.GLOW, 0.0008)
w.tube("gun", 0.420, 0.560, 0.0135, w.METAL, 0.084)
for i in range(5):
    w.tube("gun", 0.436 + i * 0.016, 0.443 + i * 0.016, 0.0185, w.DARK, 0.084)
w.tube("gun", 0.540, 0.610, 0.0205, w.DARK, 0.084)
for y in (0.556, 0.574, 0.592):
    w.tube("gun", y, y + 0.006, 0.0212, w.GLOW if y == 0.574 else w.BLACK, 0.084)
w.folded_stock(y=-0.086, z=0.088)
w.rail(0.200, 0.400, 0.1185)
SIGHT = w.reflex(0.232, 0.1245)
mag = [w.box("mag", (0, 0.133, -0.002), (0.062, 0.092, 0.098), w.DARK, 0.007, segments=3)]
w.box("mag", (0, 0.133, -0.050), (0.066, 0.096, 0.012), w.TRIM, 0.004)
w.box("mag", (0, 0.133, 0.046), (0.040, 0.060, 0.016), w.METAL, 0.003)
w.sides("mag", (0.0312, 0.133, 0.002), (0.003, 0.012, 0.062), w.GLOW)
for i in range(3):
    w.sides("mag", (0.0312, 0.158, 0.020 - i * 0.018), (0.003, 0.018, 0.006), w.METAL, 0.0008)

w.build_rig(grip)
GUARD, GUARD_C = w.under_guard(guard, 0.300, 0.081)
w.set_support(GUARD, GUARD_C)
MAG, MAG_C = w.on_magazine(mag, 0.133, -0.022)
LATCH = V((-0.010, -0.046, 0.122))
LIFT, _ = w.hold("L", (0.86, 0.46, 0.20), (0.05, 0.25, -1), (0.006, 0.112, -0.022), LATCH)
LIFT_C = {"thumb": [20, 26, 16], "index": [30, 58, 34], "middle": [32, 60, 34], "ring": [36, 62, 36], "pinky": [42, 64, 36]}
ANGLE = 62


def cover_at(a):
    return turn("X", -a, HINGE)


def cover(t):
    up = smooth(t, 0.26, 0.50)
    down = smooth(t, 1.62, 1.74)
    settle = 0.05 * (smooth(t, 0.50, 0.56) - smooth(t, 0.56, 0.66))
    return cover_at(ANGLE * (up - down - settle * (1 - down)))


# The palm meets the raised cover's back edge and drives it down
edge = cover_at(ANGLE) @ V((-0.012, -0.020, 0.134))
PUSH_UP, _ = w.hold("L", (0.80, 0.50, 0.30), (0.10, 0.45, -0.88), (0.0, 0.070, -0.018), edge + V((-0.030, -0.030, 0.045)))
PUSH_ON, _ = w.hold("L", (0.80, 0.58, 0.05), (0.08, 0.10, -1), (0.0, 0.070, -0.021), V((-0.012, -0.010, 0.133)))

w.bake_idle()
w.bake_fire(0.13, kick=(0.012, 1.0))
OUT = shift(-0.020, 0.006, -0.130) @ turn("X", 6)
w.bake_reload(2.2, body([
    (0, (0, 0, 0), (0, 0, 0)), (0.10, (0, 0.004, -0.008), (-2, 0, -2)), (0.28, (-0.024, 0.006, 0.008), (2, -5, -4)), (0.50, (-0.028, 0.002, 0.012), (6, -7, 4)),
    (0.66, (-0.034, -0.016, 0.044), (13, -8, 24)), (0.78, (-0.030, -0.012, 0.052), (10, -7, 22)), (1.05, (-0.036, -0.018, 0.044), (14, -8, 27)), (1.24, (-0.034, -0.016, 0.040), (13, -8, 25)),
    (1.33, (-0.032, -0.014, 0.060), (18, -7, 22)), (1.50, (-0.028, 0.004, 0.016), (6, -6, 4)), (1.62, (-0.024, 0.006, 0.012), (4, -5, 0)),
    (1.75, (-0.018, 0.004, -0.018), (-5, -3, -4)), (1.90, (-0.006, 0.002, 0.003), (1.5, -1, 0)), (2.2, (0, 0, 0), (0, 0, 0))]),
    {"cover": cover, "mag": [(0, Matrix()), (0.70, Matrix()), (0.84, OUT), (0.98, MAG_AWAY), (1.03, MAG_AWAY), (1.20, shift(0, 0, -0.100)), (1.24, shift(0, 0, -0.094)), (1.32, Matrix())]},
    [(0, ("gun", GUARD), GUARD_C), (0.05, ("gun", GUARD), GUARD_C), (0.17, ("gun", shift(-0.05, -0.02, 0.03) @ LIFT), OPEN), (0.26, ("cover", LIFT), LIFT_C),
     (0.44, ("cover", LIFT), LIFT_C), (0.56, ("gun", shift(-0.07, -0.02, 0.02) @ MAG), OPEN), (0.68, ("mag", MAG), MAG_C), (1.34, ("mag", MAG), MAG_C),
     (1.43, ("gun", shift(-0.05, -0.01, 0.02) @ MAG), OPEN), (1.60, ("gun", PUSH_UP), FLAT), (1.735, ("gun", PUSH_ON), FLAT), (1.79, ("gun", PUSH_ON), FLAT),
     (1.90, ("gun", shift(-0.05, -0.02, -0.01) @ GUARD), OPEN), (2.02, ("gun", GUARD), GUARD_C), (2.2, ("gun", GUARD), GUARD_C)])
w.finish((0, 0.618, 0.084), (0.038, 0.055, 0.096), SIGHT)
