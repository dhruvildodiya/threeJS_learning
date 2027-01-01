"""Collects coloured faces by material, in the arena's own axes.

A place is (along, across, height). Along is the game's Z, across its -X, and
Blender's Y is the game's -Z, so Blender sees (-across, -along, height).
"""
import math

import bpy
from mathutils import Vector


def rgb(value):
    def linear(channel):
        c = channel / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return tuple(linear((value >> shift) & 255) for shift in (16, 8, 0))


def place(along, across, height):
    return Vector((-across, -along, height))


class Builder:
    def __init__(self):
        self.parts = {}

    def face(self, part, points, normal, color):
        """Any flat shape, turned so that it shows from where normal points."""
        points = [place(*p) for p in points]
        normal = place(*normal)
        facing = Vector((0, 0, 0))
        for i, p in enumerate(points):
            facing += p.cross(points[(i + 1) % len(points)])
        if facing.dot(normal) < 0:
            points.reverse()
        self.parts.setdefault(part, []).append((points, rgb(color)))

    def box(self, part, a0, c0, a1, c1, h0, h1, color, skip=""):
        """Sides to leave out: a/A low and high along, c/C across, h/H height."""
        a0, a1 = sorted((a0, a1))
        c0, c1 = sorted((c0, c1))
        sides = {
            "a": ([(a0, c0, h0), (a0, c1, h0), (a0, c1, h1), (a0, c0, h1)], (-1, 0, 0)),
            "A": ([(a1, c0, h0), (a1, c1, h0), (a1, c1, h1), (a1, c0, h1)], (1, 0, 0)),
            "c": ([(a0, c0, h0), (a1, c0, h0), (a1, c0, h1), (a0, c0, h1)], (0, -1, 0)),
            "C": ([(a0, c1, h0), (a1, c1, h0), (a1, c1, h1), (a0, c1, h1)], (0, 1, 0)),
            "h": ([(a0, c0, h0), (a1, c0, h0), (a1, c1, h0), (a0, c1, h0)], (0, 0, -1)),
            "H": ([(a0, c0, h1), (a1, c0, h1), (a1, c1, h1), (a0, c1, h1)], (0, 0, 1)),
        }
        for key, (points, normal) in sides.items():
            if key not in skip and not (key == "h" and h0 <= 0):
                self.face(part, points, normal, color)

    def beam(self, part, start, end, size, color):
        """A square bar between two places."""
        s, e = Vector(start), Vector(end)
        axis = (e - s).normalized()
        helper = Vector((1, 0, 0)) if abs(axis.x) < 0.8 else Vector((0, 1, 0))
        u = axis.cross(helper).normalized() * size / 2
        v = axis.cross(u).normalized() * size / 2
        for out, other in ((u, v), (-u, v), (v, u), (-v, u)):
            ring = [s + out + other, s + out - other, e + out - other, e + out + other]
            self.face(part, [tuple(p) for p in ring], tuple(out), color)

    def disc(self, part, along, across, height, radius, normal, color, sides=12):
        n = Vector(normal)
        u = Vector((0, 0, 1)) if abs(n.z) < 0.5 else Vector((1, 0, 0))
        v = n.cross(u)
        center = Vector((along, across, height))
        points = [
            tuple(center + (u * math.cos(t) + v * math.sin(t)) * radius)
            for t in (i * math.tau / sides for i in range(sides))
        ]
        self.face(part, points, normal, color)

    def text(self, part, words, middle, normal, size, color, flat_up=None):
        """Painted letters, centred, readable from where normal points."""
        curve = bpy.data.curves.new("DepotText", "FONT")
        curve.body = words
        curve.align_x, curve.align_y = "CENTER", "CENTER"
        curve.size = size
        curve.resolution_u = 3
        curve.offset = size * 0.018
        obj = bpy.data.objects.new("DepotText", curve)
        mesh = obj.to_mesh()
        n = place(*normal).normalized()
        up = place(*flat_up) if flat_up else Vector((0, 0, 1))
        right = up.cross(n)
        origin = place(*middle)
        paint = rgb(color)
        for polygon in mesh.polygons:
            flat = [mesh.vertices[i].co for i in polygon.vertices]
            points = [origin + right * p.x + up * p.y for p in flat]
            if (points[1] - points[0]).cross(points[2] - points[0]).dot(n) < 0:
                points.reverse()
            self.parts.setdefault(part, []).append((points, paint))
        obj.to_mesh_clear()
        bpy.data.objects.remove(obj)
        bpy.data.curves.remove(curve)

    def build(self, scene, materials):
        """One object for each part: the game draws each in a single call."""
        for name, faces in self.parts.items():
            mesh = bpy.data.meshes.new(name)
            verts = [p for points, _ in faces for p in points]
            sides, start = [], 0
            for points, _ in faces:
                sides.append(tuple(range(start, start + len(points))))
                start += len(points)
            mesh.from_pydata(verts, [], sides)
            colors = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
            flat = [c for points, color in faces for _ in points for c in (*color, 1)]
            colors.data.foreach_set("color", flat)
            mesh.color_attributes.active_color = colors
            mesh.materials.append(materials[name])
            scene.collection.objects.link(bpy.data.objects.new(name, mesh))
