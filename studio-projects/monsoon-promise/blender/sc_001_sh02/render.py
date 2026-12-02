
import bpy, sys, math, json
argv = sys.argv[sys.argv.index("--") + 1:]
cfg = json.loads(argv[0])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=cfg["glb"])
scene = bpy.context.scene
cams = [o for o in scene.objects if o.type == "CAMERA"]
if not cams: raise SystemExit("no camera in GLB")
scene.camera = cams[0]
cams[0].data.sensor_fit = "VERTICAL"; cams[0].data.sensor_height = 24.89
scene.render.resolution_x = cfg["width"]; scene.render.resolution_y = cfg["height"]
scene.render.fps = cfg["fps"]
scene.frame_start = 1; scene.frame_end = cfg["frames"]
# glTF animation is imported as an action per object: make sure playback covers it
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = cfg["samples"]
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "AgX"
# physical sky + sun
world = bpy.data.worlds.new("AIEC_World"); scene.world = world
world.use_nodes = True
nt = world.node_tree; nt.nodes.clear()
sky = nt.nodes.new("ShaderNodeTexSky")
try:
    sky.sky_type = "NISHITA"
    sky.sun_elevation = math.radians(max(cfg["sunElev"], -5))
    sky.sun_rotation = math.radians(cfg["sunRot"])
except Exception:
    pass
bg = nt.nodes.new("ShaderNodeBackground"); bg.inputs["Strength"].default_value = 1.0 if cfg["sunElev"] > 0 else 0.05
out = nt.nodes.new("ShaderNodeOutputWorld")
nt.links.new(sky.outputs[0], bg.inputs[0]); nt.links.new(bg.outputs[0], out.inputs[0])
sun = bpy.data.objects.new("AIEC_Sun", bpy.data.lights.new("AIEC_Sun", "SUN"))
sun.data.energy = cfg["sunStrength"]; sun.rotation_euler = (math.radians(90 - max(cfg["sunElev"], 5)), 0, math.radians(cfg["sunRot"]))
scene.collection.objects.link(sun)
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = cfg["out"] + "/"
frames = cfg.get("only") or list(range(1, cfg["frames"] + 1))
for f in frames:
    scene.frame_set(f)
    scene.render.filepath = cfg["out"] + "/%06d.png" % f
    bpy.ops.render.render(write_still=True)
print("AIEC_BLENDER_OK", len(frames))
