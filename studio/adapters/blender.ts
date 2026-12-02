import fs from 'node:fs';
import path from 'node:path';
import type { MovieProject, TimeOfDay } from '../../src/cinema/types';
import { run, toolPaths } from '../tools';
import { ffmpeg } from '../pipeline/ffmpeg';
import { launchBrowser, serveDist } from '../pipeline/renderFarm';
import type { ProjectDir } from '../pipeline/project';

/**
 * Blender final-render backend (Cycles). The browser engine bakes the shot
 * (rigs + fitted clothing + camera + ground) into an animated GLB; Blender
 * imports it, builds a physical sky + sun for the scene's time of day and
 * renders the frames, which FFmpeg encodes into the same shot file the edit
 * uses. Follows the vendored blender-core / blender-rendering / blender-time-
 * of-day skills (headless CLI, Nishita sky, AgX view transform).
 */
const SUN: Record<TimeOfDay, { elev: number; strength: number }> = {
  dawn: { elev: 6, strength: 2 },
  day: { elev: 52, strength: 2.6 },
  golden: { elev: 11, strength: 3 },
  dusk: { elev: 2, strength: 1.2 },
  night: { elev: -10, strength: 0.15 },
};

const BPY = `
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
bg = nt.nodes.new("ShaderNodeBackground"); bg.inputs["Strength"].default_value = 0.45 if cfg["sunElev"] > 0 else 0.03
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
`;

export async function renderShotWithBlender(pd: ProjectDir, project: MovieProject, shotId: string, opts: { width?: number; height?: number; samples?: number; onlyFrames?: number[] } = {}) {
  const blender = toolPaths().blender;
  if (!blender) throw new Error('Blender not found — install Blender 5.2+ or set AIEC_BLENDER');
  const scene = project.scenes.find((s) => s.shots.some((x) => x.id === shotId))!;
  const shot = scene.shots.find((x) => x.id === shotId)!;
  const height = opts.height ?? project.settings.height;
  const width = opts.width ?? Math.round(height / 2);
  // 1) bake the shot to GLB in the render node
  const server = await serveDist();
  const browser = await launchBrowser();
  const dir = pd.ensure('blender', shotId);
  const glb = path.join(dir, `${shotId}.glb`);
  try {
    const page = await browser.newPage();
    await page.goto(`${server.url}/render.html`);
    await page.waitForFunction(() => !!(window as unknown as { __AIEC_RENDER__?: unknown }).__AIEC_RENDER__);
    const b64 = (await page.evaluate(
      ([p, id, o]) => (window as unknown as { __AIEC_RENDER__: { exportGLB: (...a: unknown[]) => Promise<string> } }).__AIEC_RENDER__.exportGLB(p, id, o),
      [project, shotId, { width: 270, height: 540, quality: 'proxy', motionBlurSamples: 1, preroll: 1 }] as const,
    )) as string;
    fs.writeFileSync(glb, Buffer.from(b64, 'base64'));
  } finally {
    await browser.close();
    server.close();
  }
  // 2) render in Blender
  const frames = Math.round(shot.duration * project.settings.fps);
  const sun = SUN[scene.timeOfDay];
  const cfg = { glb, width, height, fps: project.settings.fps, frames, samples: opts.samples ?? 32, out: path.join(dir, 'frames'), sunElev: sun.elev, sunRot: 150, sunStrength: sun.strength, only: opts.onlyFrames ?? null };
  fs.mkdirSync(cfg.out, { recursive: true });
  const script = path.join(dir, 'render.py');
  fs.writeFileSync(script, BPY);
  const r = await run(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '-P', script, '--', JSON.stringify(cfg)], { timeoutMs: 6 * 3600 * 1000 });
  if (!r.stdout.includes('AIEC_BLENDER_OK')) throw new Error(`Blender render failed: ${r.stderr.slice(-500)}`);
  // 3) encode (full renders only)
  if (!opts.onlyFrames) {
    pd.ensure('shots');
    await ffmpeg(['-framerate', String(project.settings.fps), '-start_number', '1', '-i', path.join(cfg.out, '%06d.png'), '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', pd.p('shots', `${shotId}.mp4`)]);
  }
  return { glb, framesDir: cfg.out };
}
