"""Reframe the original city scene without saving changes to the blend."""
import bpy, sys
from mathutils import Vector
from pathlib import Path

out = Path(sys.argv[sys.argv.index('--')+1])
s = bpy.context.scene
s.render.engine = 'BLENDER_EEVEE'
s.eevee.taa_render_samples = 16
s.eevee.use_raytracing = True
s.frame_set(709)
bank = bpy.data.objects['Floodplain'].data
water = bank.materials.find('Jade')
assert water >= 0
for face in bank.polygons:
    if face.center.y < -8:
        face.material_index = water
s.camera.animation_data_clear()
s.camera.data.lens = 42
s.world.node_tree.animation_data_clear()
sky = (.62,.58,.48,1)
s.world.node_tree.nodes.get('Background').inputs[0].default_value = sky
s.world.node_tree.nodes.get('Background').inputs[1].default_value = .7
for mat in bpy.data.materials:
    if not mat.node_tree: continue
    mat.node_tree.animation_data_clear()
    for n in mat.node_tree.nodes:
        if n.type == 'MAP_RANGE':
            n.inputs[1].default_value = 10
            n.inputs[2].default_value = 32
        if n.type == 'EMISSION':
            n.inputs[0].default_value = sky
            n.inputs[1].default_value = .7
        if n.type == 'BSDF_PRINCIPLED':
            n.inputs['Emission Strength'].default_value = .04 if mat.name.startswith('Window') else 0
            if mat.name == 'Jade':
                n.inputs['Roughness'].default_value = .16
                n.inputs['Metallic'].default_value = .8
        if n.type == 'BUMP': n.inputs['Strength'].default_value = .12
sun = bpy.data.objects['West light']
sun.animation_data_clear()
sun.data.animation_data_clear()
sun.rotation_euler = (.8,-1.22,.2)
sun.data.energy = 4
sun.data.color = (1,.725,.45)
s.view_settings.look = 'AgX - Medium High Contrast'
for i in (range(72) if '--movie' in sys.argv else [36]):
    s.frame_set(673+i)
    t = i/71
    eye = Vector((11-3*t,-7.9+.6*t,1.2+1.05*t))
    target = Vector((-5,-5.5+t,1.68))
    s.camera.location = eye
    s.camera.rotation_euler = (target-eye).to_track_quat('-Z','Y').to_euler()
    s.render.filepath = str(out/f'b{i:03}.png')
    bpy.ops.render.render(write_still=True)
