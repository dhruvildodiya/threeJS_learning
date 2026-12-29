"""Vortex SMG: handle locked back, magazine swap, then the handle is slapped home."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viewmodel_weapon import *

w = Weapon("vortex_smg", "ffd21f", ["mag", "bolt"], (0.120, 0.42, -0.200), "959ba0")
grip = w.grip()
w.box("gun", (0, 0.045, 0.092), (0.047, 0.235, 0.050), w.SHELL, 0.012, segments=3)
w.box("gun", (0, 0.040, 0.057), (0.040, 0.180, 0.028), w.DARK, 0.005)
w.box("gun", (0, 0.045, 0.0705), (0.0485, 0.215, 0.004), w.TRIM, 0.001)
w.box("gun", (0, 0.133, 0.034), (0.036, 0.058, 0.044), w.DARK, 0.004)
w.box("gun", (0, 0.133, 0.013), (0.039, 0.062, 0.007), w.METAL, 0.002)
for i in range(4):
    w.sides("gun", (0.0237, -0.035 + i * 0.013, 0.094), (0.003, 0.006, 0.026), w.BLACK, 0.0008, 24)
w.sides("gun", (0.0237, 0.080, 0.104), (0.003, 0.080, 0.005), w.GLOW)
w.box("gun", (0.0230, 0.075, 0.093), (0.004, 0.050, 0.014), w.BLACK, 0.001)
guard = [w.box("gun", (0, 0.248, 0.084), (0.044, 0.165, 0.046), w.DARK, 0.013, segments=3)]
for i in range(4):
    w.sides("gun", (0.0216, 0.195 + i * 0.034, 0.092), (0.003, 0.020, 0.008), w.BLACK)
w.sides("gun", (0.0216, 0.248, 0.079), (0.0028, 0.125, 0.003), w.GLOW, 0.0008)
# Vortex coils round the short barrel
w.tube("gun", 0.325, 0.400, 0.0100, w.METAL, 0.088)
for i in range(4):
    w.tube("gun", 0.336 + i * 0.015, 0.343 + i * 0.015, 0.0185 - i * 0.0012, w.GLOW if i % 2 else w.DARK, 0.088)
w.tube("gun", 0.396, 0.424, 0.0140, w.DARK, 0.088)
# Cocking tube with an open slot along its left
w.tube("gun", 0.155, 0.325, 0.0120, w.DARK, 0.120)
w.box("gun", (-0.0095, 0.225, 0.1235), (0.007, 0.090, 0.006), w.BLACK, 0.001)
w.folded_stock(y=-0.070, z=0.092)
w.rail(-0.045, 0.150, 0.1195)
SIGHT = w.reflex(0.055, 0.1255)
AXIS_Z = 0.121
w.box("bolt", (-0.0200, 0.255, 0.1235), (0.022, 0.008, 0.007), w.METAL, 0.002)
w.box("bolt", (-0.0370, 0.255, 0.1260), (0.016, 0.016, 0.014), w.TRIM, 0.005, segments=3)
# Curved magazine from stepped segments
mag = []
y, z, pitch = 0.133, 0.015, 0.0
for i in range(5):
    mag.append(w.box("mag", (0, y, z), (0.026, 0.046, 0.034), w.DARK, 0.003, pitch))
    w.sides("mag", (0.0132, y, z), (0.002, 0.007, 0.022), w.GLOW, 0.0006, pitch)
    pitch += 6
    y, z = y + 0.030 * math.sin(math.radians(pitch)), z - 0.030 * math.cos(math.radians(pitch))
mag.append(w.box("mag", (0, y - 0.001, z + 0.012), (0.031, 0.052, 0.012), w.TRIM, 0.004, pitch))

w.build_rig(grip)
GUARD, GUARD_C = w.under_guard(guard, 0.250, 0.084)
w.set_support(GUARD, GUARD_C)
MAG, MAG_C = w.on_magazine(mag, 0.140, -0.050)
KNOB = V((-0.038, 0.262, 0.126))
HANDLE, _ = w.hold("L", (0.72, 0.42, 0.10), (0.25, -0.95, 0.05), (0.012, 0.118, -0.024), KNOB)
PULL, LOCK = 0.068, 42
LOCKED = shift(0, -PULL, 0) @ turn("Y", LOCK, (0, 0, AXIS_Z))
top = LOCKED @ KNOB
HANDLE_UP, _ = w.hold("L", (0.80, 0.52, 0.22), (0.25, -0.95, 0.05), (0.012, 0.118, -0.024), top)  # the handle turns in the fingers
SLAP_UP, _ = w.hold("L", (0.80, 0.58, 0.10), (0.12, 0.05, -1), (0.004, 0.082, -0.020), top + V((-0.022, 0.005, 0.075)))
SLAP_HIT, _ = w.hold("L", (0.84, 0.52, -0.06), (0.10, 0.05, -1), (0.004, 0.082, -0.020), top + V((-0.006, 0.004, 0.006)))
SLAP_LOW, _ = w.hold("L", (0.82, 0.54, -0.16), (0.10, 0.05, -1), (0.004, 0.060, -0.020), top + V((-0.040, 0.020, -0.045)))


def handle(t):
    back = smooth(t, 0.24, 0.35) - smooth(t, 1.42, 1.455)
    up = smooth(t, 0.35, 0.41) - smooth(t, 1.385, 1.42)
    return shift(0, -PULL * back, 0) @ turn("Y", LOCK * up, (0, 0, AXIS_Z))


w.bake_idle()
w.bake_fire(0.10, kick=(0.005, 0.6))
OUT = shift(-0.012, 0.030, -0.140) @ turn("X", 14)
w.bake_reload(1.8, body([
    (0, (0, 0, 0), (0, 0, 0)), (0.20, (-0.016, -0.006, 0.014), (4, -4, -6)), (0.35, (-0.018, -0.026, 0.018), (8, -4, -10)), (0.46, (-0.028, -0.022, 0.036), (12, -6, 14)),
    (0.60, (-0.036, -0.028, 0.052), (17, -8, 30)), (0.72, (-0.030, -0.022, 0.058), (13, -7, 26)), (0.98, (-0.036, -0.028, 0.052), (17, -8, 32)), (1.12, (-0.034, -0.026, 0.048), (16, -7, 30)),
    (1.18, (-0.032, -0.024, 0.066), (22, -7, 26)), (1.32, (-0.022, -0.016, 0.028), (6, -5, 2)), (1.40, (-0.020, -0.012, 0.026), (4, -4, -4)),
    (1.46, (-0.016, -0.006, 0.002), (-5, -3, -10)), (1.60, (-0.004, 0.002, 0.002), (1, 0, -1)), (1.8, (0, 0, 0), (0, 0, 0))]),
    {"bolt": handle, "mag": [(0, Matrix()), (0.61, Matrix()), (0.72, OUT), (0.85, MAG_AWAY), (0.90, MAG_AWAY), (1.05, shift(0, 0.004, -0.095)), (1.10, shift(0, 0.002, -0.090)), (1.17, Matrix())]},
    [(0, ("gun", GUARD), GUARD_C), (0.04, ("gun", GUARD), GUARD_C), (0.13, ("gun", shift(-0.045, 0.02, -0.01) @ HANDLE), OPEN), (0.22, ("bolt", HANDLE), HOOK),
     (0.35, ("bolt", HANDLE), HOOK), (0.41, ("gun", HANDLE_UP), HOOK), (0.49, ("gun", shift(-0.07, 0, -0.05) @ HANDLE_UP), OPEN), (0.56, ("gun", shift(-0.045, 0, 0) @ MAG), OPEN), (0.60, ("mag", MAG), MAG_C),
     (1.18, ("mag", MAG), MAG_C), (1.24, ("gun", shift(-0.055, 0, 0.01) @ MAG), OPEN), (1.35, ("gun", SLAP_UP), FLAT), (1.40, ("gun", SLAP_HIT), FLAT), (1.45, ("gun", SLAP_LOW), FLAT),
     (1.53, ("gun", shift(-0.05, 0, -0.01) @ GUARD), OPEN), (1.66, ("gun", GUARD), GUARD_C), (1.8, ("gun", GUARD), GUARD_C)])
w.finish((0, 0.430, 0.088), (0.032, 0.075, 0.094), SIGHT)
