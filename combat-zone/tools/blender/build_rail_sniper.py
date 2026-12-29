"""Rail Sniper: magazine swap, then the right hand works the bolt."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viewmodel_weapon import *

w = Weapon("rail_sniper", "d96bff", ["mag", "bolt"], (0.125, 0.43, -0.205), "8d94ab")
grip = w.grip()
w.box("gun", (0, 0.060, 0.092), (0.046, 0.320, 0.044), w.SHELL, 0.009, segments=3)
w.box("gun", (0, 0.070, 0.060), (0.042, 0.250, 0.028), w.DARK, 0.005)
w.box("gun", (0, 0.060, 0.0725), (0.0475, 0.290, 0.004), w.TRIM, 0.001)
w.box("gun", (0, 0.135, 0.036), (0.040, 0.090, 0.030), w.DARK, 0.004)
w.sides("gun", (0.0232, 0.155, 0.094), (0.003, 0.090, 0.006), w.GLOW)
w.box("gun", (0.0222, 0.030, 0.099), (0.004, 0.125, 0.012), w.BLACK, 0.001)   # bolt slot
guard = [w.box("gun", (0, 0.330, 0.072), (0.044, 0.220, 0.038), w.DARK, 0.011, segments=3)]
for i in range(5):
    w.sides("gun", (0.0218, 0.250 + i * 0.038, 0.076), (0.003, 0.022, 0.010), w.BLACK)
# Two accelerator rails with coils glowing between them
w.sides("gun", (0.0145, 0.520, 0.098), (0.0085, 0.600, 0.026), w.SHELL, 0.003)
w.tube("gun", 0.220, 0.800, 0.0075, w.METAL, 0.098)
for i in range(9):
    w.box("gun", (0, 0.262 + i * 0.062, 0.098), (0.0215, 0.012, 0.020), w.GLOW if i % 2 == 0 else w.DARK, 0.002)
w.box("gun", (0, 0.800, 0.098), (0.044, 0.050, 0.036), w.DARK, 0.006)
w.sides("gun", (0.0222, 0.800, 0.098), (0.003, 0.030, 0.005), w.GLOW)
w.sides("gun", (0.017, 0.520, 0.076), (0.007, 0.230, 0.008), w.METAL, 0.002)  # folded bipod
w.box("gun", (0, 0.418, 0.078), (0.042, 0.022, 0.018), w.METAL, 0.003)
w.folded_stock(y=-0.095)
# Scope
SIGHT = (0, -0.045, 0.158)
w.tube("gun", -0.020, 0.200, 0.0155, w.DARK, 0.158)
w.tube("gun", -0.050, -0.005, 0.0215, w.DARK, 0.158, 0.0165)
w.tube("gun", 0.185, 0.265, 0.0165, w.DARK, 0.158, 0.0265)
w.tube("gun", 0.2655, 0.2665, 0.0225, w.GLOW, 0.158)
w.tube("gun", -0.0515, -0.0505, 0.0170, w.BLACK, 0.158)
w.tube("gun", 0.082, 0.104, 0.0190, w.TRIM, 0.158)
w.box("gun", (0, 0.093, 0.178), (0.014, 0.020, 0.012), w.METAL, 0.003)
for y in (0.030, 0.155):
    w.box("gun", (0, y, 0.130), (0.020, 0.024, 0.036), w.METAL, 0.003)
# Bolt: lifts, slides back, returns, drops
w.tube("bolt", -0.035, 0.090, 0.0070, w.METAL, 0.099, x=0.0185)
w.box("bolt", (0.0330, 0.000, 0.0940), (0.028, 0.009, 0.009), w.METAL, 0.003)
w.box("bolt", (0.0520, 0.000, 0.0905), (0.018, 0.019, 0.019), w.TRIM, 0.007, segments=3)
mag = [w.box("mag", (0, 0.135, 0.000), (0.031, 0.072, 0.075), w.DARK, 0.005)]
mag.append(w.box("mag", (0, 0.135, -0.042), (0.036, 0.078, 0.013), w.TRIM, 0.004))
w.sides("mag", (0.0158, 0.135, -0.010), (0.002, 0.048, 0.010), w.GLOW)

w.build_rig(grip)
GUARD, GUARD_C = w.under_guard(guard, 0.320, 0.072)
w.set_support(GUARD, GUARD_C)
MAG, MAG_C = w.on_magazine(mag, 0.135, -0.036, short=True)
BALL = V((0.052, 0.0, 0.0905))
BOLT, _ = w.hold("R", (-0.38, 0.86, 0.12), (-0.62, -0.05, -0.78), (-0.012, 0.112, -0.022), BALL)
BOLT_C = {"thumb": [30, 30, 20], "index": [40, 66, 36], "middle": [44, 70, 38], "ring": [54, 78, 42], "pinky": [58, 80, 42]}
LIFT, PULL = 38, 0.080


def bolt_cycle(start):
    """Lift, pull, push, drop: 0.52 s."""
    def at(t):
        t -= start
        lift = smooth(t, 0, 0.10) - smooth(t, 0.42, 0.52)
        back = smooth(t, 0.10, 0.23) - smooth(t, 0.27, 0.42)
        return shift(0, -PULL * back, 0) @ turn("Y", -LIFT * lift, (0.0, 0, 0.099))
    return at


def right_hand(start):
    """Leave the grip, take the ball, ride the bolt, come back."""
    near = shift(0.030, -0.015, 0.004) @ BOLT
    off = shift(0.035, -0.020, 0.010) @ w.right
    grip_c = w.right_curl
    return [(0, ("gun", w.right), grip_c), (start - 0.26, ("gun", w.right), grip_c), (start - 0.17, ("gun", off), OPEN),
            (start - 0.06, ("bolt", near), RELAX), (start, ("bolt", BOLT), BOLT_C), (start + 0.52, ("bolt", BOLT), BOLT_C),
            (start + 0.60, ("gun", near), RELAX), (start + 0.68, ("gun", off), RELAX), (start + 0.80, ("gun", w.right), grip_c)]


w.bake_idle()
S = 0.42
cycle = bolt_cycle(S)
w.bake_fire(1.27, {"bolt": lambda t, k: cycle(t)}, body([
    (0, (0, 0, 0), (0, 0, 0)), (0.07, (0, -0.022, 0.006), (4, 0, 0)), (0.24, (0, 0, 0), (0.5, 0, 0)), (0.44, (-0.018, 0.035, 0.004), (2, -1, -8)),
    (0.66, (-0.020, 0.030, 0.002), (4, -2, -11)), (0.86, (-0.016, 0.045, 0.002), (1, -1, -8)), (1.05, (-0.003, 0, 0), (0, 0, -2)), (1.27, (0, 0, 0), (0, 0, 0))]),
    right=right_hand(S), kick=(0.014, 1.0))

OUT = shift(-0.014, 0.004, -0.120) @ turn("X", 8)
B = 1.62
w.bake_reload(2.5, body([
    (0, (0, 0, 0), (0, 0, 0)), (0.10, (0.002, 0.004, -0.008), (-2, 0, -2)), (0.36, (-0.034, -0.030, 0.050), (14, -8, 30)), (0.52, (-0.036, -0.030, 0.048), (15, -8, 32)),
    (0.64, (-0.030, -0.024, 0.054), (12, -7, 28)), (1.00, (-0.036, -0.030, 0.050), (15, -8, 33)), (1.18, (-0.034, -0.028, 0.046), (14, -8, 31)),
    (1.26, (-0.032, -0.026, 0.062), (18, -7, 28)), (1.42, (-0.022, -0.016, 0.030), (7, -5, 6)), (1.62, (-0.022, 0.030, 0.012), (3, -3, -10)),
    (1.85, (-0.024, 0.026, 0.010), (6, -4, -13)), (2.04, (-0.018, 0.042, 0.008), (2, -2, -9)), (2.26, (-0.003, 0.001, -0.002), (-1, 0, -1)), (2.5, (0, 0, 0), (0, 0, 0))]),
    {"mag": [(0, Matrix()), (0.54, Matrix()), (0.68, OUT), (0.85, MAG_AWAY), (0.91, MAG_AWAY), (1.09, shift(0, 0, -0.085)), (1.15, shift(0, 0, -0.080)), (1.24, Matrix())],
     "bolt": bolt_cycle(B)},
    [(0, ("gun", GUARD), GUARD_C), (0.08, ("gun", GUARD), GUARD_C), (0.20, ("gun", shift(-0.05, -0.02, -0.045) @ GUARD), OPEN),
     (0.42, ("gun", shift(-0.055, -0.01, -0.02) @ MAG), OPEN), (0.52, ("mag", MAG), MAG_C), (1.26, ("mag", MAG), MAG_C),
     (1.35, ("gun", shift(-0.05, 0, -0.01) @ MAG), OPEN), (1.50, ("gun", shift(-0.02, -0.01, -0.03) @ GUARD), OPEN), (1.58, ("gun", GUARD), GUARD_C)],
    right_hand(B))
w.finish((0, 0.830, 0.098), (0.034, 0.045, 0.100), SIGHT)
