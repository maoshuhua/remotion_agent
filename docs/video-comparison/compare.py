"""Blender background script. Pass an output directory after --."""
import bpy
import sys
from pathlib import Path

out = Path(sys.argv[-1])
s = bpy.context.scene
s.render.resolution_percentage = 75
s.render.image_settings.file_format = 'PNG'
s.cycles.samples = 16
s.cycles.use_denoising = True
s.eevee.taa_render_samples = 16
for engine in ('BLENDER_EEVEE', 'CYCLES'):
    s.render.engine = engine
    for frame in (505, 721):
        s.frame_set(frame)
        s.render.filepath = str(out / f'{engine}-{frame}.png')
        bpy.ops.render.render(write_still=True)
