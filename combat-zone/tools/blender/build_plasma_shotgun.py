"""Plasma Shotgun: pump action, loaded one cell at a time."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viewmodel_weapon import *

w = Weapon("plasma_shotgun", "ff7a1f", ["pump", "shell"], (0.125, 0.43, -0.200), "8b8f9c")
grip = w.grip()
w.box("gun", (0, 0.055, 0.082), (0.050, 0.255, 0.058), w.SHELL, 0.010, segments=3)
w.box("gun", (0, 0.055, 0.048), (0.043, 0.215, 0.018), w.DARK, 0.004)
w.box("gun", (0, 0.055, 0.0575), (0.0515, 0.235, 0.004), w.TRIM, 0.001)
w.box("gun", (0, 0.115, 0.0385), (0.028, 0.078, 0.003), w.BLACK, 0.001)     # loading port
w.sides("gun", (0.0252, 0.085, 0.088), (0.003, 0.100, 0.020), w.BLACK)
for i in range(4):  # charge gauge
    w.sides("gun", (0.0258, 0.049 + i * 0.024, 0.088), (0.003, 0.015, 0.012), w.GLOW)
w.box("gun", (0.0245, 0.010, 0.094), (0.004, 0.040, 0.018), w.METAL, 0.001)
w.box("gun", (0, 0.050, 0.1125), (0.018, 0.230, 0.006), w.DARK, 0.002)
w.tube("gun", 0.180, 0.600, 0.0160, w.METAL, 0.095)
w.tube("gun", 0.570, 0.625, 0.0205, w.DARK, 0.095)
w.box("gun", (0, 0.380, 0.112), (0.022, 0.370, 0.006), w.DARK, 0.002)       # vented rib
for i in range(7):
    w.box("gun", (0, 0.225 + i * 0.048, 0.1115), (0.0235, 0.022, 0.003), w.BLACK, 0.0008)
w.tube("gun", 0.180, 0.535, 0.0130, w.DARK, 0.061)
w.tube("gun", 0.530, 0.552, 0.0150, w.TRIM, 0.061)
w.box("gun", (0, 0.520, 0.078), (0.018, 0.018, 0.030), w.DARK, 0.004)
w.folded_stock(z=0.088)
# Iron sights
w.sides("gun", (0.0095, 0.000, 0.1220), (0.006, 0.012, 0.018), w.DARK, 0.0015)
w.box("gun", (0, 0.596, 0.1200), (0.004, 0.010, 0.020), w.DARK, 0.001)
w.box("gun", (0, 0.590, 0.1290), (0.0050, 0.004, 0.005), w.GLOW, 0.001)
SIGHT = (0, 0.0, 0.1300)
# Pump
pump = [w.box("pump", (0, 0.335, 0.063), (0.050, 0.150, 0.043), w.DARK, 0.011, segments=3)]
for i in range(6):
    w.box("pump", (0, 0.283 + i * 0.021, 0.061), (0.0525, 0.007, 0.034), w.BLACK, 0.0015)
w.sides("pump", (0.0252, 0.335, 0.076), (0.003, 0.130, 0.003), w.GLOW, 0.0008)
# Plasma cell, hidden in the receiver until the reload
SHELL_AT = V((0, 0.115, 0.055))
w.tube("shell", 0.086, 0.136, 0.0115, w.GLOW, SHELL_AT.z)
w.tube("shell", 0.074, 0.090, 0.0128, w.METAL, SHELL_AT.z)
w.tube("shell", 0.134, 0.142, 0.0122, w.METAL, SHELL_AT.z)

w.build_rig(grip)
GUARD, GUARD_C = w.under_guard(pump, 0.335, 0.062)
w.set_support(GUARD, GUARD_C, "pump")
CARRY, _ = w.hold("L", (0.30, 0.94, 0.10), (0.42, -0.20, 0.88), (-0.004, 0.118, -0.0235), SHELL_AT)
CARRY_C = {"thumb": [26, 14, 8], "index": [6, 22, 14], "middle": [8, 24, 14], "ring": [34, 50, 28], "pinky": [44, 56, 30]}
PUMP = 0.075


def pump_fire(t, k):
    return shift(0, -PUMP * (smooth(t, 0.20, 0.33) - smooth(t, 0.38, 0.52)), 0)


w.bake_idle({"shell": 0.0})
w.bake_fire(0.64, {"pump": pump_fire}, body([
    (0, (0, 0, 0), (0, 0, 0)), (0.10, (0, -0.010, 0.004), (2.5, 0, 0)), (0.20, (0, 0, 0), (0.6, 0, 0)),
    (0.33, (-0.004, -0.012, -0.004), (3, -1, -4)), (0.52, (-0.002, 0.006, 0.0), (-1.2, 0, -1)), (0.64, (0, 0, 0), (0, 0, 0))]),
    kick=(0.016, 1.5), scales={"shell": 0.0})

# Three cells pushed in from below, then one pump.
AWAY = shift(-0.15, -0.19, -0.26) @ turn("X", -20)
BELOW = shift(-0.078, -0.085, -0.092) @ turn("X", 14)
MOUTH = shift(-0.004, -0.030, -0.040) @ turn("X", 8)
shell_keys, sizes, hand = [(0, AWAY)], [(0, 0.0), (0.24, 0.0), (0.27, 1.0)], [
    (0, ("pump", GUARD), GUARD_C), (0.06, ("pump", GUARD), GUARD_C),
    (0.16, ("pump", shift(-0.045, -0.03, -0.05) @ GUARD), OPEN), (0.34, ("shell", CARRY), CARRY_C)]
for i, t in enumerate((0.34, 0.84, 1.34)):
    shell_keys += [(t, AWAY), (t + 0.20, BELOW), (t + 0.26, MOUTH), (t + 0.34, Matrix()), (t + 0.41, Matrix())]
    sizes += [(t + 0.34, 1.0), (t + 0.37, 0.0)]
    # The hand stops at the port while the cell slides home, then drops for the next one.
    out = ("gun", MOUTH @ shift(0, 0.012, 0) @ CARRY)
    hand += [(t + 0.26, ("shell", CARRY), CARRY_C), (t + 0.35, out, curl_mix(CARRY_C, OPEN, 0.35))]
    if i < 2:
        sizes += [(t + 0.46, 0.0), (t + 0.495, 1.0)]
        shell_keys += [(t + 0.44, AWAY)]
        hand += [(t + 0.499, ("gun", AWAY @ CARRY), CARRY_C), (t + 0.50, ("shell", CARRY), CARRY_C)]
shell_keys += [(1.79, AWAY)]
hand += [(1.84, ("pump", shift(-0.03, -0.02, -0.04) @ GUARD), OPEN), (1.96, ("pump", GUARD), GUARD_C), (2.5, ("pump", GUARD), GUARD_C)]


def bumps(t):
    """Each cell nudges the gun as it seats."""
    return sum(smooth(t, c - 0.05, c) - smooth(t, c, c + 0.13) for c in (0.67, 1.17, 1.67))


base = body([(0, (0, 0, 0), (0, 0, 0)), (0.10, (0, 0.004, -0.006), (-1.5, 0, -2)), (0.38, (-0.040, -0.030, 0.050), (21, -6, 38)),
             (0.90, (-0.042, -0.030, 0.052), (22, -7, 40)), (1.40, (-0.042, -0.028, 0.050), (21, -6, 39)), (1.72, (-0.038, -0.028, 0.048), (20, -6, 36)),
             (1.96, (-0.010, -0.012, 0.010), (6, -2, 5)), (2.08, (-0.006, -0.026, 0.004), (7, -2, -5)), (2.24, (-0.002, 0.006, 0), (-2, 0, -1)), (2.5, (0, 0, 0), (0, 0, 0))])


def motion(t):
    p, r = base(t)
    b = bumps(t)
    return p + V((0, 0.003, 0.009)) * b, r + V((1.6, 0, -1.5)) * b


w.bake_reload(2.5, motion, {"shell": shell_keys, "pump": lambda t: shift(0, -PUMP * (smooth(t, 1.98, 2.09) - smooth(t, 2.12, 2.24)), 0)},
              hand, scales={"shell": sizes})
w.finish((0, 0.630, 0.095), (0.034, 0.010, 0.094), SIGHT)
