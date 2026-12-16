"""Run in Blender's embedded Python, in a fresh job directory."""
import json
import random
import runpy
import sys
from pathlib import Path

import bpy
from types import SimpleNamespace

job = Path.cwd()
args = json.loads(sys.argv[sys.argv.index("--") + 1])
action = args["action"]


def cycles_device(scene):
    # Factory startup discards user preferences on every invocation.
    scene.cycles.device = "CPU"
    report["cyclesDevice"] = "CPU"
    if sys.platform != "darwin" or args.get("cyclesDevice") == "CPU":
        return
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.refresh_devices()
        metal = [d for d in prefs.devices if d.type == "METAL"]
        if not metal:
            report["deviceFallback"] = "No Metal GPU detected"
            return
        for device in prefs.devices:
            device.use = device.type == "METAL"
        scene.cycles.device = "GPU"
        report.update(cyclesDevice="METAL", gpuNames=[d.name for d in metal])
    except (AttributeError, KeyError, TypeError, ValueError, RuntimeError) as error:
        scene.cycles.device = "CPU"
        report["deviceFallback"] = str(error)[:200]


def configure(scene):
    r = scene.render
    r.engine = "BLENDER_EEVEE" if args["engine"] == "EEVEE" else "CYCLES"
    r.resolution_x, r.resolution_y = args["width"], args["height"]
    r.resolution_percentage = 100
    r.pixel_aspect_x = r.pixel_aspect_y = 1
    r.fps, r.fps_base = args["fps"], 1
    scene.frame_start, scene.frame_end, scene.frame_step = 1, args["frames"], 1
    r.use_border = r.use_sequencer = r.film_transparent = False
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.image_settings.color_depth = "8"
    r.image_settings.compression = 15
    r.use_file_extension = r.use_overwrite = True
    r.filepath = "//frames/shot_"
    if r.engine == "CYCLES":
        cycles_device(scene)
        scene.cycles.samples = args["samples"]
        scene.cycles.use_denoising = True
    elif hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = args["samples"]


report = {"version": bpy.app.version_string}
if action == "doctor":
    scene = bpy.context.scene
    configure(scene)
    scene.render.filepath = str(job / "test.png")
    bpy.ops.render.render(write_still=True)
    if not (job / "test.png").is_file():
        raise RuntimeError("Blender test render failed")
elif action == "build":
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("World")
    configure(scene)
    random.seed(0)
    studio = SimpleNamespace(**runpy.run_path(str(Path(__file__).with_name('studio.py'))))
    runpy.run_path(str(job / "build.py"), init_globals={"scene": scene, "studio": studio}, run_name="__main__")
    scene = bpy.context.scene
    configure(scene)
    scene.frame_set(1)
    if not scene.camera or scene.camera.type != "CAMERA":
        raise ValueError("Set scene.camera to an active camera")
    objects = [o for o in scene.objects if not o.hide_render and o.type in
               {"MESH", "CURVE", "SURFACE", "FONT", "META", "VOLUME", "POINTCLOUD", "EMPTY"}]
    if not objects:
        raise ValueError("No renderable objects in the scene")
    bpy.ops.file.pack_all()
    missing = [p for p in bpy.utils.blend_paths(absolute=True, packed=False) if p and not Path(p).exists()]
    if missing:
        raise ValueError(f"Missing assets: {missing[:5]}")
    report.update(camera=scene.camera.name,
                  cameras=[o.name for o in scene.objects if o.type == 'CAMERA'],
                  cameraCuts=any(marker.camera for marker in scene.timeline_markers),
                  objectCount=len(objects),
                  objects=[o.name for o in objects[:32]])
    bpy.ops.wm.save_as_mainfile(filepath=str(job / "scene.blend"))
else:
    scene = bpy.context.scene
    configure(scene)
    if action == "preview":
        scene.render.resolution_percentage = min(100, max(1, round(48000 / max(args["width"], args["height"]))))
        for i, frame in enumerate(args["framesToCheck"]):
            scene.frame_set(frame)
            for j, name in enumerate(args["candidates"]):
                if not args["cameraCuts"]:
                    scene.camera = scene.objects[name]
                index = i * len(args["candidates"]) + j
                scene.render.filepath = str(job / f"preview-{index}.png")
                bpy.ops.render.render(write_still=True)
    elif action in ("render", "preview_range"):
        if action == "preview_range":
            if args.get("camera"):
                scene.camera = scene.objects[args["camera"]]
            scene.frame_set(args["detailFrame"])
            lights = [o.data for o in scene.objects if o.type == "LIGHT" and not o.hide_render]
            report["lighting"] = {
                "engine": scene.render.engine,
                "viewTransform": scene.view_settings.view_transform,
                "exposureEV": scene.view_settings.exposure,
                "eeveeRayTracing": getattr(scene.eevee, "use_raytracing", None)
                    if scene.render.engine == "BLENDER_EEVEE" else None,
                "lightObjects": len(lights),
                "lightSample": [{"type": light.type, "energy": round(light.energy, 3),
                                 "shadows": getattr(light, "use_shadow", None)} for light in lights[:8]],
            }
            scene.render.resolution_x = args["detailWidth"]
            scene.render.resolution_y = args["detailHeight"]
            if scene.render.engine == 'CYCLES':
                scene.cycles.samples = args['detailSamples']
            else:
                scene.eevee.taa_render_samples = args['detailSamples']
            scene.render.filepath = str(job / "detail.png")
            bpy.ops.render.render(write_still=True)
            configure(scene)
            scene.frame_start, scene.frame_end = args["startFrame"], args["endFrame"]
            scene.frame_step = args["step"]
        if args.get("camera"):
            scene.camera = scene.objects[args["camera"]]
        def progress(current, *_):
            print(f"MOTION_FRAME={(current.frame_current - current.frame_start) // current.frame_step + 1}", flush=True)

        bpy.app.handlers.render_write.append(progress)
        scene.render.filepath = str(job / "shot_######")
        bpy.ops.render.render(animation=True)
        # FFmpeg reads numbered images consecutively, even for a sparse trial.
        if scene.frame_step > 1:
            for index, frame in enumerate(range(scene.frame_start, scene.frame_end + 1, scene.frame_step)):
                (job / f"shot_{frame:06d}.png").rename(job / f"shot_{scene.frame_start + index:06d}.png")
    else:
        raise ValueError("Unknown action")

(job / "report.json").write_text(json.dumps(report), encoding="utf-8")
