"""Build "Pip", a small lamp robot, to test the exporter and renderer.

    python tools/make_test_character.py ../characters/pip

Pip is made here from boxes and spheres, so unlike real character files it can be
rebuilt anywhere. It covers what a pack can hold: a toon node graph with a group, an
outline, shape keys and one animation.
"""

import json
import subprocess
import sys
from math import radians
from pathlib import Path

import bpy


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3
    sun.rotation_euler = (radians(60), 0, radians(25))
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("World")

    bpy.ops.object.armature_add(enter_editmode=True)
    rig = bpy.context.object
    rig.name = "Pip rig"
    bones = rig.data.edit_bones
    body = bones[0]
    body.name, body.head, body.tail = "body", (0, 0, 0.1), (0, 0, 0.6)
    head = bones.new("head")
    head.head, head.tail, head.parent = (0, 0, 0.6), (0, 0, 1.0), body
    bpy.ops.object.mode_set(mode="OBJECT")

    toon = toon_material("Shell", (0.1, 0.5, 0.55, 1))
    glow = flat_material("Glow", (1.0, 0.75, 0.2, 1))
    line = flat_material("Line", (0.01, 0.02, 0.05, 1))
    line.use_backface_culling = True

    parts = [
        box("Body", (0, 0, 0.33), (0.2, 0.16, 0.24), "body", toon),
        ball("Head", (0, 0, 0.8), 0.24, "head", toon),
        box("Eye L", (0.09, -0.225, 0.83), (0.035, 0.02, 0.05), "head", glow),
        box("Eye R", (-0.09, -0.225, 0.83), (0.035, 0.02, 0.05), "head", glow),
        box("Mouth", (0, -0.23, 0.71), (0.06, 0.02, 0.012), "head", glow),
    ]
    for part in parts:
        part.parent = rig
        part.modifiers.new("Armature", "ARMATURE").object = rig
    for part in parts[:2]:
        part.data.materials.append(line)
        hull = part.modifiers.new("Outline", "SOLIDIFY")
        hull.thickness, hull.offset = 0.012, 1
        hull.use_flip_normals, hull.material_offset = True, 1

    for eye in parts[2:4]:
        key(eye, "blink", lambda co: (co.x, co.y, 0.83 + (co.z - 0.83) * 0.1))
        key(eye, "wide", lambda co: (co.x, co.y, 0.83 + (co.z - 0.83) * 1.5))
    key(parts[4], "open", lambda co: (co.x * 0.7, co.y, 0.71 + (co.z - 0.71) * 5))
    key(parts[4], "smile", lambda co: (co.x * 1.4, co.y, co.z + abs(co.x) * 0.6))

    action = bpy.data.actions.new("nod")
    rig.animation_data_create().action = action
    bone = rig.pose.bones["head"]
    bone.rotation_mode = "XYZ"
    for frame, angle in ((1, 0), (10, 25), (20, 0)):
        bone.rotation_euler = (radians(angle), 0, 0)
        bone.keyframe_insert("rotation_euler", frame=frame)
    scene.frame_start, scene.frame_end = 1, 20
    scene.frame_set(1)


def flat_material(name, color):
    material = bpy.data.materials.new(name)
    if material.node_tree is None:
        material.use_nodes = True
    tree = material.node_tree
    tree.nodes.clear()
    emission = tree.nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = color
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(emission.outputs[0], output.inputs["Surface"])
    return material


def toon_material(name, color):
    material = flat_material(name, color)
    tree = material.node_tree
    tree.nodes.clear()
    group = bpy.data.node_groups.new("Two tone", "ShaderNodeTree")
    group.interface.new_socket("Color", in_out="INPUT", socket_type="NodeSocketColor")
    group.interface.new_socket("Color", in_out="OUTPUT", socket_type="NodeSocketColor")
    n, link = group.nodes, group.links.new
    enter, leave = n.new("NodeGroupInput"), n.new("NodeGroupOutput")
    diffuse, to_rgb, ramp = (n.new("ShaderNodeBsdfDiffuse"), n.new("ShaderNodeShaderToRGB"),
                             n.new("ShaderNodeValToRGB"))
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.3, 0.32
    ramp.color_ramp.elements[0].color = (0.35, 0.35, 0.5, 1)
    mix = n.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    factor, a, b = [s for s in mix.inputs if s.enabled]
    factor.default_value = 1
    link(diffuse.outputs[0], to_rgb.inputs[0])
    link(to_rgb.outputs[0], ramp.inputs[0])
    link(enter.outputs[0], a)
    link(ramp.outputs[0], b)
    link(next(s for s in mix.outputs if s.enabled), leave.inputs[0])

    use = tree.nodes.new("ShaderNodeGroup")
    use.node_tree = group
    use.inputs[0].default_value = color
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(use.outputs[0], output.inputs["Surface"])
    return material


def finish(name, bone, material):
    part = bpy.context.object
    part.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    part.data.materials.append(material)
    part.vertex_groups.new(name=bone).add(range(len(part.data.vertices)), 1, "REPLACE")
    return part


def box(name, center, half, bone, material):
    bpy.ops.mesh.primitive_cube_add(size=2, location=center)
    bpy.context.object.scale = half
    return finish(name, bone, material)


def ball(name, center, radius, bone, material):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=radius, location=center)
    bpy.ops.object.shade_smooth()
    return finish(name, bone, material)


def key(part, name, move):
    if not part.data.shape_keys:
        part.shape_key_add(name="Basis")
    block = part.shape_key_add(name=name, from_mix=False)
    for point, vertex in zip(block.data, part.data.vertices):
        point.co = move(vertex.co)
    block.value = 0


PROFILE = {
    "name": "Pip",
    "expressions": {
        "neutral": {},
        "happy": {"smile": 1},
        "surprised": {"wide": 1, "open": 0.6},
        "asleep": {"morphs": {"blink": 1}, "blink": False},
    },
    "visemes": {v: {"open": w} for v, w in
                {"aa": 1, "ih": 0.4, "ou": 0.5, "ee": 0.3, "oh": 0.7}.items()},
    "mouthMorphs": ["smile"],
    "blink": {"blink": 1},
    "gaze": {"head": [{"bone": "head", "yaw": 45, "pitch": 25}]},
    "regions": {"head": ["head"], "torso": ["body"]},
}


if __name__ == "__main__":
    out = Path(sys.argv[-1]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    build()
    blend = out / "pip.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend))
    (out / "profile.json").write_text(json.dumps(PROFILE, indent=2), "utf-8")
    exporter = Path(__file__).with_name("export_character.py")
    subprocess.run([sys.executable, exporter, "--blend", blend, "--out", out], check=True)
