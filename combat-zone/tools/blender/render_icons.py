"""Draws the HUD icon of a gun from its view model.

blender -b <weapon>.blend -P render_icons.py -- <out.png>

The icon is white with varying opacity, so the HUD can use it as a mask and
tint it. Side view, muzzle to the right.
"""

import sys

import bpy
import numpy as np
from mathutils import Vector

WIDTH, HEIGHT = 320, 112
LONGEST_GUN = 0.96
#: Dark parts stay visible inside the shape, at reduced opacity.
OPACITY = {"Dark": 0.6, "Black": 0.42}

out = sys.argv[sys.argv.index("--") + 1]
scene = bpy.context.scene
rig = bpy.data.objects["ViewModelRig"]
rig.data.pose_position = "REST"
gun = next(
    o for o in bpy.data.objects if o.type == "MESH" and o.name in ("Weapon", "PulseRifle")
)
for obj in bpy.data.objects:
    obj.hide_render = obj is not gun
for material in gun.data.materials:
    value = OPACITY.get(material.name.split(".")[0], 1.0)
    material.diffuse_color = (value, value, value, 1)

bpy.context.view_layer.update()
evaluated = gun.evaluated_get(bpy.context.evaluated_depsgraph_get())
points = [gun.matrix_world @ v.co for v in evaluated.data.vertices]
low = Vector(min(p[i] for p in points) for i in range(3))
high = Vector(max(p[i] for p in points) for i in range(3))
length, height = high.y - low.y, high.z - low.z

# Short guns are drawn a little larger than life, or the pistol would vanish.
shown = min(1.0, (length / LONGEST_GUN) ** 0.5) * 0.97
frame = max(length / shown, height / 0.97 * WIDTH / HEIGHT)

camera = bpy.data.objects.new("IconCamera", bpy.data.cameras.new("IconCamera"))
scene.collection.objects.link(camera)
camera.data.type = "ORTHO"
camera.data.ortho_scale = frame
center = (low + high) / 2
# Looking along -X puts +Y, where the muzzle points, on the right.
camera.location = (center.x + 5, center.y, center.z)
camera.rotation_euler = (np.pi / 2, 0, np.pi / 2)
scene.camera = camera

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "FLAT"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_object_outline = False
scene.display.shading.show_cavity = False
scene.display.render_aa = "16"
scene.view_settings.view_transform = "Raw"
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.filepath = out
bpy.ops.render.render(write_still=True)

image = bpy.data.images.load(out)
pixels = np.array(image.pixels[:], dtype=np.float32).reshape(-1, 4)
pixels[:, 3] *= pixels[:, 0]
pixels[:, :3] = 1
image.pixels = pixels.ravel().tolist()
image.file_format = "PNG"
image.filepath_raw = out
image.save()
print(f"DONE icon {out} length={length:.2f} height={height:.2f}")
