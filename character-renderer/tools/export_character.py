"""Export a Blender character to a character pack for the renderer.

Run with Blender 4.2 or newer:

    blender -b character.blend --python tools/export_character.py -- --out ../characters/name

or, with `pip install bpy`:

    python tools/export_character.py --blend character.blend --out ../characters/name

The pack holds:
    model.glb        meshes, skeleton, shape keys and any actions
    character.json   shader graphs, lights and bindings
    textures/        the original images, untouched
    profile.json     expressions, gaze and so on. A blank one is written the
                     first time and never overwritten.

Nothing is baked: every material's node graph is written out as data, and the
renderer turns it into GLSL. Scripts embedded in the .blend are not run.

--clips-only writes just the actions to <out>/animations/<blend name>.glb.
"""

import argparse
import hashlib
import json
import re
import sys
from array import array
from pathlib import Path

import bpy
from mathutils import Euler, Vector

FORMAT_VERSION = 1

# RNA properties that change what a node computes.
NODE_PROPS = (
    "operation", "blend_type", "data_type", "clamp_factor", "clamp_result", "use_clamp", "clamp",
    "mode", "vector_type", "convert_from", "convert_to", "attribute_name", "attribute_type",
    "uv_map", "layer_name", "space", "extension", "interpolation", "interpolation_type",
    "rotation_type", "invert", "factor_mode", "clamp_type",
)

SOCKET_NAMES = {"Fac": "Factor"}


def log(message):
    print(f"[export] {message}", flush=True)


# --------------------------------------------------------------------------
# Shader graphs


class GraphExporter:
    """Flattens one material's node tree, with its groups, into plain data."""

    def __init__(self, textures):
        self.textures = textures
        self.nodes = []
        self.cache = {}
        self.uv_maps = set()
        self.attributes = set()
        self.uses_generated = False

    def export(self, material):
        output = material.node_tree.get_output_node("EEVEE") if material.node_tree else None
        if output is None:
            return None
        surface = self.socket(output.inputs["Surface"], ())
        return {"nodes": self.nodes, "surface": surface}

    @staticmethod
    def value(socket):
        value = getattr(socket, "default_value", None)
        if value is None:
            return None
        if hasattr(value, "__len__") and not isinstance(value, str):
            return [float(v) for v in value]
        return float(value) if isinstance(value, (int, float)) else None

    def socket(self, socket, stack):
        """Resolve an input socket to a constant or to a node's output.

        `chain` lists the socket types the value passes through, source first,
        because Blender converts between types at every link.
        """
        links = [link for link in socket.links if link.is_valid and not link.is_muted]
        if links:
            source = self.output(links[0].from_node, links[0].from_socket, stack)
            if source is not None:
                return {**source, "chain": [*source["chain"], socket.type]}
        # Hidden values mean "use the default", such as the surface normal.
        hidden = getattr(socket, "hide_value", False)
        return {"value": None if hidden else self.value(socket), "chain": [socket.type]}

    def output(self, node, socket, stack):
        """Resolve an output socket, walking through groups and reroutes."""
        if node.type == "REROUTE":
            return self.socket(node.inputs[0], stack)
        if node.mute:
            for link in node.internal_links:
                if link.to_socket == socket:
                    return self.socket(link.from_socket, stack)
            return None
        if node.type == "GROUP":
            inner = next((n for n in node.node_tree.nodes
                          if n.type == "GROUP_OUTPUT" and n.is_active_output), None)
            target = inner and next((s for s in inner.inputs if s.identifier == socket.identifier), None)
            return self.socket(target, stack + (node,)) if target else None
        if node.type == "GROUP_INPUT":
            group = stack[-1]
            target = next((s for s in group.inputs if s.identifier == socket.identifier), None)
            return self.socket(target, stack[:-1]) if target else None

        index = self.node(node, stack)
        enabled = [s for s in node.outputs if s.enabled]
        return {"node": index, "output": enabled.index(socket), "chain": [socket.type]}

    def node(self, node, stack):
        key = (tuple(n.as_pointer() for n in stack), node.as_pointer())
        if key in self.cache:
            return self.cache[key]

        data = {"type": node.type, "props": {}}
        for name in NODE_PROPS:
            if hasattr(node, name):
                value = getattr(node, name)
                if isinstance(value, (str, bool, int, float)):
                    data["props"][name] = value
        data["inputs"] = [
            {"name": SOCKET_NAMES.get(s.name, s.name), **self.socket(s, stack)}
            for s in node.inputs if s.enabled
        ]
        enabled = [s for s in node.outputs if s.enabled]
        data["outputs"] = [SOCKET_NAMES.get(s.name, s.name) for s in enabled]

        if node.type in ("RGB", "VALUE"):
            data["value"] = self.value(node.outputs[0])
        if node.type == "TEX_IMAGE":
            data["texture"] = self.textures.add(node.image)
            # Blender multiplies color by alpha, unless the graph uses the alpha itself.
            data["premultiply"] = bool(
                node.image and node.image.alpha_mode not in {"NONE", "CHANNEL_PACKED"}
                and node.image.colorspace_settings.name != "Non-Color"
                and not node.outputs["Alpha"].is_linked)
        if node.type == "VALTORGB":
            ramp = node.color_ramp
            data["ramp"] = {
                "interpolation": ramp.interpolation,
                "mode": ramp.color_mode,
                "stops": [[e.position, *e.color] for e in ramp.elements],
            }
        if node.type == "TEX_COORD":
            used = {s.name for s in enabled if s.is_linked}
            self.uses_generated |= "Generated" in used
        if node.type in ("UVMAP", "NORMAL_MAP") and node.uv_map:
            self.uv_maps.add(node.uv_map)
        if node.type == "ATTRIBUTE" and node.attribute_type == "GEOMETRY":
            self.attributes.add(node.attribute_name)

        # Inputs are visited first, so nodes are always listed before their users.
        self.nodes.append(data)
        self.cache[key] = len(self.nodes) - 1
        return self.cache[key]


class Textures:
    def __init__(self, folder):
        self.folder = folder
        self.by_name = {}
        self.by_content = {}
        self.list = []

    def add(self, image):
        if image is None:
            return None
        if image.name not in self.by_name:
            self.by_name[image.name] = self.write(image)
        return self.by_name[image.name]

    def write(self, image):
        self.folder.mkdir(parents=True, exist_ok=True)
        suffix = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp"}.get(image.file_format)
        source = Path(bpy.path.abspath(image.filepath))
        if suffix and image.packed_file:
            data = bytes(image.packed_file.data)
        elif suffix and source.is_file():
            data = source.read_bytes()
        else:
            suffix = "png"
            converted = self.folder / "converting.png"
            image.file_format = "PNG"
            image.save(filepath=str(converted))
            data = converted.read_bytes()
            converted.unlink()

        srgb = image.colorspace_settings.name == "sRGB"
        key = (hashlib.sha256(data).digest(), srgb)
        if key not in self.by_content:
            stem = re.sub(r"[^A-Za-z0-9_-]+", "_", image.name.split(".")[0]) or "image"
            name = f"{len(self.list):02d}_{stem}.{suffix}"
            (self.folder / name).write_bytes(data)
            self.by_content[key] = len(self.list)
            self.list.append({"file": f"textures/{name}", "srgb": srgb})
        return self.by_content[key]


def blend_mode(graph):
    """A bare transparent surface tints what is behind it. Mixed in, it means alpha."""
    surface = graph["surface"]
    if "node" in surface and graph["nodes"][surface["node"]]["type"] == "BSDF_TRANSPARENT":
        return "multiply"
    transparent = any(n["type"] == "BSDF_TRANSPARENT" for n in graph["nodes"])
    return "alpha" if transparent else "opaque"


# --------------------------------------------------------------------------
# Attributes that geometry nodes work out from an object's rotation


def find_axis_bindings(mesh_object, scene_lights, depsgraph):
    """Read attributes such as "light direction" out of a geometry node setup.

    Toon face shading needs the light's and the head's axes. Rigs provide them
    with geometry nodes that rotate a fixed vector by an object's rotation.
    Those are followed here, so that the renderer can update them every frame.
    """
    bindings = {}
    for modifier in list(mesh_object.modifiers):
        if modifier.type != "NODES" or not modifier.node_group:
            continue
        complete = True
        for node in modifier.node_group.nodes:
            if node.type != "GROUP_OUTPUT" or not node.is_active_output:
                continue
            for socket in node.inputs:
                if not socket.is_linked or socket.type != "VECTOR":
                    continue
                binding = trace_axis(socket, scene_lights, depsgraph)
                if binding:
                    bindings[socket.name] = binding
                else:
                    complete = False
                    log(f"warning: can't follow attribute {socket.name!r} on {mesh_object.name!r}")
        if bindings and complete:
            # The renderer supplies these now. Other setups are applied to the mesh.
            mesh_object.modifiers.remove(modifier)
    return bindings


def trace_axis(socket, scene_lights, depsgraph):
    node = socket.links[0].from_node
    while node.type == "VECT_MATH" and node.operation == "NORMALIZE":
        if not node.inputs[0].is_linked:
            return None
        node = node.inputs[0].links[0].from_node
    if node.type != "VECTOR_ROTATE" or not node.inputs["Rotation"].is_linked:
        return None
    info = node.inputs["Rotation"].links[0].from_node
    vector = node.inputs["Vector"]
    if info.type != "OBJECT_INFO" or info.inputs["Object"].default_value is None:
        return None
    if vector.is_linked:
        source = vector.links[0].from_node
        if source.type != "COMBXYZ" or any(s.is_linked for s in source.inputs):
            return None
        axis = Vector([s.default_value for s in source.inputs])
    else:
        axis = Vector(vector.default_value)

    target = info.inputs["Object"].default_value
    if target.name in scene_lights:
        if axis.normalized().dot(Vector((0, 0, 1))) > 0.999:
            return {"kind": "light", "light": scene_lights.index(target.name)}
    rotation = target.evaluated_get(depsgraph).matrix_world.to_euler()
    direction = (Euler(rotation).to_matrix() @ axis).normalized()
    bone = target.parent_bone if target.parent_type == "BONE" else None
    for constraint in target.constraints:
        if constraint.type in {"CHILD_OF", "COPY_ROTATION", "COPY_TRANSFORMS"} and constraint.subtarget:
            bone = constraint.subtarget
    # `direction` is in Blender's world axes, in the exported pose.
    return {"kind": "bone", "bone": bone, "direction": list(direction)}


# --------------------------------------------------------------------------
# Meshes


def add_generated(mesh):
    """Store Blender's "Generated" coordinates. They come from the undeformed mesh."""
    location, size = mesh.texspace_location, mesh.texspace_size
    attribute = mesh.attributes.new("_GENERATED", "FLOAT_VECTOR", "POINT")
    attribute.data.foreach_set("vector", [
        (v.co[i] - location[i]) / (2.0 * (size[i] or 1.0)) + 0.5
        for v in mesh.vertices for i in range(3)
    ])


def outline_material(obj):
    """The material of an inverted-hull outline, when a Solidify modifier makes one."""
    for modifier in obj.modifiers:
        if (modifier.type == "SOLIDIFY" and modifier.show_render
                and modifier.use_flip_normals and modifier.material_offset):
            slot = min(modifier.material_offset, len(obj.material_slots) - 1)
            return obj.material_slots[slot].material
    return None


def apply_modifiers(obj):
    """Apply every modifier but the armature, keeping the shape keys.

    This matters for more than outlines. Solidify also adds rim faces and changes
    the normals along open edges, which toon and matcap shading shows clearly.
    """
    for modifier in [m for m in obj.modifiers if m.type != "ARMATURE" and not m.show_render]:
        obj.modifiers.remove(modifier)
    applied = [m for m in obj.modifiers if m.type != "ARMATURE"]
    if not applied:
        return
    for modifier in obj.modifiers:
        modifier.show_viewport = modifier.type != "ARMATURE"
    obj.hide_viewport = False

    def evaluate():
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        return obj.evaluated_get(depsgraph), depsgraph

    def coordinates(mesh):
        values = array("f", [0.0]) * (len(mesh.vertices) * 3)
        mesh.vertices.foreach_get("co", values)
        return values

    old_keys = obj.data.shape_keys
    blocks = list(old_keys.key_blocks) if old_keys else []
    ranges = [(b.slider_min, b.slider_max, b.value) for b in blocks]
    shapes = []
    obj.show_only_shape_key = True
    for index, block in enumerate(blocks):
        block.mute = False
        obj.active_shape_key_index = index
        shapes.append((block.name, coordinates(evaluate()[0].data)))
    obj.active_shape_key_index = 0
    evaluated, depsgraph = evaluate()
    normals = [n.vector.copy() for n in evaluated.data.corner_normals]
    mesh = bpy.data.meshes.new_from_object(
        evaluated, preserve_all_data_layers=True, depsgraph=depsgraph)
    if any(len(shape) != len(mesh.vertices) * 3 for _, shape in shapes):
        sys.exit(f"The modifiers on {obj.name!r} give each shape key a different vertex count.")

    drivers = list(old_keys.animation_data.drivers) if old_keys and old_keys.animation_data else []
    if mesh.shape_keys:
        sys.exit(f"Unexpected shape keys on the evaluated copy of {obj.name!r}.")
    obj.data = mesh
    for modifier in applied:
        obj.modifiers.remove(modifier)
    mesh.normals_split_custom_set(normals)
    for (name, shape), (low, high, value) in zip(shapes, ranges):
        key = obj.shape_key_add(name=name, from_mix=False)
        key.data.foreach_set("co", shape)
        key.slider_min, key.slider_max, key.value = low, high, value
    # Drivers let animations of the rig's face controls carry over.
    if drivers:
        animation = mesh.shape_keys.animation_data_create()
        for driver in drivers:
            animation.drivers.from_existing(src_driver=driver)
    obj.show_only_shape_key = False
    for modifier in obj.modifiers:
        modifier.show_viewport = True


def character_meshes(scene):
    return [
        o for o in scene.objects
        if o.type == "MESH" and not o.hide_render and o.data.polygons
        and any(s.material for s in o.material_slots)
        and any(m.type == "ARMATURE" and m.object for m in o.modifiers)
    ]


# --------------------------------------------------------------------------


def export_glb(path, objects, animations):
    for obj in bpy.context.view_layer.objects:
        obj.select_set(False)
    for obj in objects:
        obj.hide_viewport = False
        obj.hide_set(False)
        obj.hide_select = False
        obj.select_set(True)
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True,
        export_yup=True, export_apply=False,
        export_materials="EXPORT", export_image_format="NONE",
        export_normals=True, export_tangents=True, export_attributes=True,
        export_skins=True, export_morph=True, export_morph_normal=True,
        export_rest_position_armature=False, export_def_bones=False,
        export_animations=animations, export_animation_mode="ACTIONS",
        export_force_sampling=True, export_optimize_animation_size=True,
        # A clip that starts on frame 1 would otherwise hold still for a frame on every loop.
        export_anim_slide_to_zero=True,
    )


def real_actions():
    return [a for a in bpy.data.actions if a.frame_range[1] - a.frame_range[0] > 0]


def main(argv):
    parser = argparse.ArgumentParser(prog="export_character.py")
    parser.add_argument("--blend", help="the .blend file, when not already open in Blender")
    parser.add_argument("--out", required=True, type=Path, help="folder for the character pack")
    parser.add_argument("--clips-only", action="store_true", help="export only the actions")
    args = parser.parse_args(argv)
    if args.blend:
        bpy.ops.wm.open_mainfile(filepath=args.blend, load_ui=False, use_scripts=False)
    out = args.out.resolve()
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()

    meshes = character_meshes(scene)
    if not meshes:
        sys.exit("No rendered, rigged meshes with materials were found.")
    armatures = {m.object for o in meshes for m in o.modifiers if m.type == "ARMATURE" and m.object}

    if args.clips_only:
        if not real_actions():
            sys.exit("This file has no actions to export.")
        stem = Path(bpy.data.filepath).stem
        export_glb(out / "animations" / f"{stem}.glb", armatures, True)
        log(f"wrote animations/{stem}.glb with {[a.name for a in real_actions()]}")
        return

    lights, light_names = [], []
    for obj in scene.objects:
        if obj.type != "LIGHT" or obj.hide_render:
            continue
        if obj.data.type != "SUN":
            log(f"warning: {obj.data.type.lower()} light {obj.name!r} skipped, only suns are supported")
            continue
        direction = obj.evaluated_get(depsgraph).matrix_world.to_3x3() @ Vector((0, 0, 1))
        light_names.append(obj.name)
        lights.append({
            "direction": list(direction.normalized()),
            "color": [c * obj.data.energy for c in obj.data.color],
        })

    ambient = [0.0, 0.0, 0.0]
    if scene.world and scene.world.node_tree:
        for node in scene.world.node_tree.nodes:
            if node.type == "BACKGROUND":
                strength = node.inputs["Strength"].default_value
                ambient = [c * strength for c in node.inputs["Color"].default_value[:3]]

    textures = Textures(out / "textures")
    materials, attributes, outlines = {}, {}, set()
    generated = set()

    def add_material(material):
        if material.name in materials:
            return
        exporter = GraphExporter(textures)
        graph = exporter.export(material)
        if graph is None:
            log(f"warning: material {material.name!r} has no surface")
            return
        materials[material.name] = {
            "doubleSided": not material.use_backface_culling,
            "blend": blend_mode(graph),
            "graph": graph,
        }
        if exporter.uses_generated:
            generated.add(material.name)

    for obj in meshes:
        used = {p.material_index for p in obj.data.polygons}
        names = set()
        for index, slot in enumerate(obj.material_slots):
            if index in used and slot.material:
                add_material(slot.material)
                names.add(slot.material.name)
        attributes.update(find_axis_bindings(obj, light_names, depsgraph))
        outline = outline_material(obj)
        if outline:
            add_material(outline)
            outlines.add(outline.name)
        if names & generated:
            add_generated(obj.data)

    # UV layer order decides TEXCOORD_n, so note which layer ends up where.
    uv_layers = {}
    for obj in meshes:
        apply_modifiers(obj)
        layers = obj.data.uv_layers
        uv_layers[obj.name] = {
            "names": [layer.name for layer in layers],
            "active": next((i for i, layer in enumerate(layers) if layer.active_render), 0),
        }

    # Plain stand-ins keep the names but stop the glTF exporter guessing at the shaders.
    for obj in meshes:
        for slot in obj.material_slots:
            if slot.material and not slot.material.name.startswith("pack:"):
                name = "pack:" + slot.material.name
                slot.material = bpy.data.materials.get(name) or bpy.data.materials.new(name)

    export_glb(out / "model.glb", [*meshes, *armatures], bool(real_actions()))

    manifest = {
        "version": FORMAT_VERSION,
        "model": "model.glb",
        "textures": textures.list,
        "materials": materials,
        "outlines": sorted(outlines),
        "uvLayers": uv_layers,
        "lights": lights,
        "ambient": ambient,
        "attributes": attributes,
    }
    (out / "character.json").write_text(json.dumps(manifest, ensure_ascii=False), "utf-8")

    profile = out / "profile.json"
    if not profile.exists():
        keys = sorted({k.name for o in meshes if o.data.shape_keys
                       for k in o.data.shape_keys.key_blocks[1:]})
        profile.write_text(json.dumps({
            "name": out.name, "expressions": {"neutral": {}}, "visemes": {},
            "availableMorphs": keys,
        }, ensure_ascii=False, indent=2), "utf-8")
    log(f"wrote {len(meshes)} meshes, {len(materials)} materials, {len(textures.list)} textures to {out}")


if __name__ == "__main__":
    arguments = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    main(arguments)
