"""Optional shot building blocks. All effects are baked into ordinary Blender nodes."""
import bpy
from mathutils import Vector


def surface(name, color, roughness=.5, metallic=0, scale=0, grain=(1, 1, 1),
            relief=0, variation=.15, flow=0, coat=0):
    """Linear RGB. Scale is inverse scene units, relief is in scene units."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    p = nodes.get("Principled BSDF").inputs
    p["Base Color"].default_value = (*color, 1)
    p["Metallic"].default_value = metallic
    p["Roughness"].default_value = roughness
    p["Coat Weight"].default_value = coat
    if scale <= 0:
        return m
    uv = nodes.new("ShaderNodeTexCoord")
    stretch = nodes.new("ShaderNodeVectorMath")
    stretch.operation = "MULTIPLY"
    stretch.inputs[1].default_value = grain
    link(uv.outputs["Object"], stretch.inputs[0])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 4
    link(stretch.outputs[0], noise.inputs["Vector"])
    if flow:
        scene = bpy.context.scene
        noise.noise_dimensions = "4D"
        w = noise.inputs["W"]
        for frame in (1, scene.frame_end):
            w.default_value = flow * (frame - 1) / scene.render.fps
            w.keyframe_insert(data_path="default_value", frame=frame)
    fac = noise.outputs["Fac"]
    for socket, values in [('Base Color', color), ('Roughness', [roughness] * 3)]:
        ramp = nodes.new("ShaderNodeValToRGB")
        for e, sign in zip(ramp.color_ramp.elements, (-1, 1)):
            e.position = .5 + sign * .24
            e.color = (*[min(1, max(0, c * (1 + variation * sign))) for c in values], 1)
        link(fac, ramp.inputs[0])
        link(ramp.outputs[0], p[socket])
    if relief:
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = .32
        bump.inputs["Distance"].default_value = relief
        link(fac, bump.inputs["Height"])
        link(bump.outputs[0], p["Normal"])
    return m


def haze(material, near, far, color, strength=.86):
    """Distance-dependent aerial perspective, with animatable emission color."""
    if far <= near:
        raise ValueError("haze requires far > near")
    nt = material.node_tree
    new, link = nt.nodes.new, nt.links.new
    output = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
    surface_input = output.inputs["Surface"]
    curve = new('ShaderNodeMapRange')
    curve.interpolation_type = 'SMOOTHERSTEP'
    curve.inputs[1].default_value = near
    curve.inputs[2].default_value = far
    curve.inputs[4].default_value = strength
    link(new('ShaderNodeCameraData').outputs['View Distance'], curve.inputs[0])
    mist = new('ShaderNodeEmission')
    mist.inputs[0].default_value = (*color, 1)
    mix = new('ShaderNodeMixShader')
    link(curve.outputs[0], mix.inputs[0])
    link(surface_input.links[0].from_socket, mix.inputs[1])
    link(mist.outputs[0], mix.inputs[2])
    link(mix.outputs[0], surface_input)
    return mist.inputs[0]


def lighting(direction=(4, -3, 5), energy=3, color=(1, .82, .62),
             sky=(.38, .48, .63), fill=.5, softness=.10, reflections=False):
    """Set a directional key and independent world fill. Direction points to source."""
    scene = bpy.context.scene
    scene.world.use_nodes = True
    bg = next(n for n in scene.world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (*sky, 1)
    bg.inputs[1].default_value = fill
    light = bpy.data.lights.new('Key', 'SUN')
    light.energy, light.color, light.angle = energy, color, softness
    key = bpy.data.objects.new('Key', light)
    scene.collection.objects.link(key)
    key.rotation_euler = (-Vector(direction)).to_track_quat('-Z', 'Y').to_euler()
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    if reflections and scene.render.engine == 'BLENDER_EEVEE':
        scene.eevee.use_raytracing = True
    return key, bg


def softbox(location, target, size, power, color=(1, 1, 1)):
    light = bpy.data.lights.new('Softbox', 'AREA')
    light.size, light.energy, light.color = size, power, color
    panel = bpy.data.objects.new('Softbox', light)
    bpy.context.scene.collection.objects.link(panel)
    panel.location = location
    panel.rotation_euler = (Vector(target) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()
    return panel
