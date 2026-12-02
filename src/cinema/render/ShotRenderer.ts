import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Actor, type ActorEnv } from '../../engine/Actor';
import { DEFAULT_PHYSICS, type MotionMode } from '../../engine/types';
import { DEFAULT_SECONDARY } from '../../engine/cloth/SecondaryMotion';
import type { Collider } from '../../engine/cloth/ClothSystem';
import { buildMotion } from '../../engine/motion/clips';
import { World } from './World';
import { sampleCamera, type SubjectInfo } from '../cameraPaths';
import type { MovieProject, Scene, Shot } from '../types';

export interface ShotRenderOptions {
  width: number;
  height: number;
  quality: 'proxy' | 'final';
  /** temporal samples per frame (motion blur); 1 = off */
  motionBlurSamples: number;
  /** per-character mouth openness (0..1) per output frame, from the voice track */
  lipSync?: Record<string, number[]>;
  jpegQuality?: number;
  /** seconds simulated before frame 0 so cloth/hair are settled and in motion */
  preroll?: number;
}

interface CastMember {
  actor: Actor;
  id: string;
  dir: THREE.Vector3;
  travel: boolean;
  stairs: boolean;
  climbRatio: number;
  facing: number;
}

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, vignette: { value: 0.35 }, grain: { value: 0.05 }, time: { value: 0 }, lift: { value: new THREE.Vector3(0.0, 0.0, 0.01) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float vignette; uniform float grain; uniform float time; uniform vec3 lift; varying vec2 vUv;
    float rand(vec2 co){ return fract(sin(dot(co, vec2(12.9898,78.233)) + time) * 43758.5453); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; d.x *= 0.6;
      c.rgb *= mix(1.0, smoothstep(0.9, 0.25, length(d)), vignette);
      c.rgb += lift; c.rgb += (rand(vUv * 913.0) - 0.5) * grain * 0.06; gl_FragColor = c; }`,
};

/** Box colliders (actor-root space) for chair/bed props of a motion. */
function propColliders(mode: MotionMode, dims: Actor['dims']): Collider[] {
  const def = buildMotion(mode, { dims, energy: 0.5, gravity: 9.81 });
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): Collider => ({
    type: 'box',
    center: new THREE.Vector3(cx, cy, cz),
    half: new THREE.Vector3(hx, hy, hz),
    invRot: new THREE.Quaternion(),
    rot: new THREE.Quaternion(),
  });
  if (def.chair) {
    const c = def.chair;
    return [box(0, c.seatHeight - 0.03, c.seatZ, c.seatWidth / 2, 0.03, c.seatDepth / 2), box(0, c.seatHeight + 0.31, c.seatZ - c.seatDepth / 2 - 0.02, c.seatWidth / 2, 0.31, 0.03)];
  }
  if (def.bed) {
    const b = def.bed;
    return [box(0, b.top - 0.11, b.centerZ, b.width / 2, 0.11, b.length / 2)];
  }
  return [];
}

/**
 * Deterministic offline shot renderer used by the render farm (render.html in
 * headless Chromium) and by the in-app storyboard. Every frame is a pure
 * function of (project, shot, frame index).
 */
export class ShotRenderer {
  readonly renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 0.5, 0.05, 6000);
  private composer!: EffectComposer;
  private bokeh: BokehPass | null = null;
  private grade!: ShaderPass;
  /** soft fill from the camera side so faces read in low sun / night scenes */
  private fill = new THREE.DirectionalLight('#ffe8d6', 0.6);
  private world: World | null = null;
  private cast: CastMember[] = [];
  private project!: MovieProject;
  private shot!: Shot;
  private sceneDef!: Scene;
  private opts!: ShotRenderOptions;
  private t = 0;
  private accum: Uint16Array | null = null;
  private readBuf: Uint8Array | null = null;
  private out2d: HTMLCanvasElement | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  get fps() {
    return this.project.settings.fps;
  }

  get frameCount() {
    return Math.max(1, Math.round(this.shot.duration * this.fps));
  }

  load(project: MovieProject, shotId: string, opts: ShotRenderOptions) {
    this.dispose(false);
    this.project = project;
    this.opts = { jpegQuality: 0.92, preroll: 1.0, ...opts };
    const scene = project.scenes.find((s) => s.shots.some((x) => x.id === shotId));
    if (!scene) throw new Error(`Shot ${shotId} not found`);
    this.sceneDef = scene;
    this.shot = scene.shots.find((x) => x.id === shotId)!;
    const loc = project.locations.find((l) => l.id === scene.locationId);
    if (!loc) throw new Error(`Location ${scene.locationId} missing from the location bible`);

    this.renderer.setSize(opts.width, opts.height, false);
    this.camera.aspect = opts.width / opts.height;
    this.scene = new THREE.Scene();
    this.world = new World(this.scene, { location: loc, timeOfDay: scene.timeOfDay, weather: scene.weather, quality: opts.quality });
    this.renderer.toneMappingExposure = this.world.lighting.exposure;
    const lowLight = this.world.lighting.night || scene.timeOfDay === 'dusk' || scene.timeOfDay === 'dawn';
    this.fill = new THREE.DirectionalLight(this.world.lighting.night ? '#b8c8ff' : '#ffe8d6', lowLight ? 1.1 : scene.timeOfDay === 'golden' ? 0.8 : 0.45);
    this.scene.add(this.fill, this.fill.target);

    // cast with per-scene wardrobe (character bible → Actor)
    this.cast = [];
    for (const b of this.shot.actors) {
      const entry = project.characters.find((c) => c.id === b.characterId);
      if (!entry) throw new Error(`Character ${b.characterId} missing from the character bible`);
      const actor = new Actor(entry.spec, { earrings: entry.spec.frame >= 0.5 });
      const w = entry.wardrobe[scene.id] ?? entry.defaultWardrobe;
      actor.setClothing({ kind: w.kind, primary: w.primary, accent: w.accent, resolution: opts.quality === 'final' ? 1 : 0, movement: true, folding: true, collision: true, showColliders: false });
      actor.refreshClips(9.81, undefined);
      actor.setLoop(true);
      actor.setTargetSpeed(b.travel ? entry.movement.walkRate : 1, true);
      actor.setMode(b.motion, 0);
      const dir = new THREE.Vector3(Math.sin(THREE.MathUtils.degToRad(b.facing)), 0, Math.cos(THREE.MathUtils.degToRad(b.facing)));
      const def = actor.definition;
      const stairs = b.motion === 'stairs';
      const climbRatio = stairs && def.stairs ? def.stairs.rise / def.stairs.run : 0;
      // position at shot start: travellers have already covered sceneTime of distance
      const speed = def.forwardSpeed * (b.travel ? entry.movement.walkRate : 1);
      const pre = this.opts.preroll!;
      const travelled = b.travel ? speed * (stairs ? Math.max(0, this.shot.sceneTime - pre) : this.shot.sceneTime - pre) : 0;
      actor.root.position.set(b.from[0] + dir.x * travelled, b.travel && stairs ? climbRatio * travelled : 0, b.from[1] + dir.z * travelled);
      actor.root.rotation.y = THREE.MathUtils.degToRad(b.facing);
      this.scene.add(actor.root);
      // props this motion needs, placed in scene space
      const yaw = b.facing;
      if (def.chair) this.world.addChair(b.from[0], b.from[1], yaw, def.chair.seatHeight, def.chair.seatZ, def.chair.seatDepth, def.chair.seatWidth);
      if (def.bed) this.world.addBed(b.from[0], b.from[1], yaw, def.bed.top, def.bed.length, def.bed.width, def.bed.centerZ);
      if (stairs && def.stairs && b.travel) {
        const total = Math.ceil(((this.shot.sceneTime + this.shot.duration + 2) * speed) / def.stairs.run) + 4;
        this.world.addStairs(b.from[0], b.from[1], yaw, def.stairs, actor.dims.ankleY, total);
      }
      // start the clip at the matching scene time so cuts stay continuous
      const dur = actor.duration;
      actor.seek((((this.shot.sceneTime - pre) % dur) + dur) % dur);
      this.cast.push({ actor, id: b.characterId, dir, travel: b.travel, stairs, climbRatio, facing: b.facing });
    }

    // post-processing
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(1);
    this.composer.setSize(opts.width, opts.height);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.shot.camera.dof) {
      this.bokeh = new BokehPass(this.scene, this.camera, { focus: 3, aperture: 0.002, maxblur: 0.008 });
      this.composer.addPass(this.bokeh);
    }
    if (this.world.lighting.night || scene.timeOfDay === 'dusk') this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(opts.width / 2, opts.height / 2), 0.55, 0.6, 0.78));
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

    // pre-roll: simulate so motion and fabric are already alive at frame 0
    this.t = -this.opts.preroll!;
    this.advanceTo(0);
    return { frames: this.frameCount, duration: this.shot.duration, fps: this.fps };
  }

  private env(m: CastMember): ActorEnv {
    // world wind expressed in the actor's root frame
    const w = this.world!.wind.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(m.facing));
    return {
      physics: DEFAULT_PHYSICS,
      wind: w,
      turbulence: 0.4,
      time: this.t,
      clothing: { kind: 'saree', primary: '#000', accent: '#000', resolution: 1, movement: true, folding: true, collision: true, showColliders: false },
      secondary: DEFAULT_SECONDARY,
      propColliders: propColliders(m.actor.mode, m.actor.dims),
      groundY: -m.actor.root.position.y,
      wetness: this.sceneDef.weather === 'rain' ? 1.6 : 1,
      precipitationAir: this.sceneDef.weather === 'rain' ? -1.2 : 0,
      iterations: this.opts.quality === 'final' ? 12 : 8,
    };
  }

  private subject = (id: string): SubjectInfo | undefined => {
    const m = this.cast.find((c) => c.id === id);
    if (!m) return undefined;
    const p = m.actor.root.position;
    const h = new THREE.Vector3(0, m.actor.dims.headR * 0.84, 0).applyMatrix4(m.actor.rig.head.matrixWorld);
    return { position: [p.x, p.y, p.z], height: m.actor.dims.height, facing: m.facing, head: [h.x, h.y, h.z] };
  };

  /** speaking state of a character at shot time t (0..1 mouth openness or null) */
  private mouthAt(id: string, t: number): number | null {
    const frame = Math.round(t * this.fps);
    const ls = this.opts.lipSync?.[id];
    if (ls && frame >= 0 && frame < ls.length) return ls[frame] > 0.02 ? Math.min(1, ls[frame]) : null;
    for (const d of this.shot.dialogue) {
      if (d.characterId !== id) continue;
      if (t >= d.start && t <= d.start + d.duration) {
        const u = t - d.start;
        const syll = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 4.2 + Math.sin(u * 3.1) * 1.5);
        const env = Math.min(1, u * 8, (d.start + d.duration - t) * 8);
        return Math.max(0.05, syll * 0.8 * env);
      }
    }
    return null;
  }

  private advanceTo(target: number) {
    const dt = 1 / (this.fps * 2);
    while (this.t < target - 1e-9) {
      const step = Math.min(dt, target - this.t);
      this.t += step;
      for (const m of this.cast) {
        const speaking = this.shot.dialogue.find((d) => this.t >= d.start && this.t <= d.start + d.duration);
        m.actor.mouthOverride = this.mouthAt(m.id, this.t);
        // listeners look at the current speaker
        if (speaking && speaking.characterId !== m.id) {
          const s = this.subject(speaking.characterId);
          if (s) {
            const a = Math.atan2(s.position[0] - m.actor.root.position.x, s.position[2] - m.actor.root.position.z);
            let rel = a - THREE.MathUtils.degToRad(m.facing);
            rel = Math.atan2(Math.sin(rel), Math.cos(rel));
            m.actor.lookYaw = THREE.MathUtils.clamp(rel, -0.7, 0.7);
          }
        } else m.actor.lookYaw = 0;
        m.actor.update(step, this.env(m), true);
        if (m.travel) {
          const v = m.actor.forwardSpeed * step;
          m.actor.root.position.addScaledVector(m.dir, v);
          if (m.stairs) m.actor.root.position.y += m.climbRatio * v;
          m.actor.root.updateMatrixWorld(true);
        }
      }
      this.world!.update(step, this.t, this.camera.position);
    }
  }

  private placeCamera() {
    const c = sampleCamera(this.shot, Math.max(0, this.t), this.subject);
    this.camera.position.set(...c.position);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(...c.target);
    this.camera.rotateZ(c.roll);
    this.camera.fov = c.fov;
    // fill light rides with the camera, slightly above and to the side
    this.fill.position.set(c.position[0] + 0.6, c.position[1] + 0.8, c.position[2]);
    this.fill.target.position.set(...c.target);
    this.camera.updateProjectionMatrix();
    if (this.bokeh) {
      const u = this.bokeh.uniforms as Record<string, { value: number }>;
      u.focus.value = c.focus;
      // physically-inspired blur: longer lens + wider aperture → shallower depth of field
      u.aperture.value = (0.0009 * (this.shot.camera.lensMm / 50) ** 2) / (c.aperture / 2.8);
      u.maxblur.value = 0.012;
    }
    this.grade.uniforms.time.value = this.t;
  }

  private renderNow() {
    this.placeCamera();
    this.composer.render();
  }

  /** Render frame i (0-based) and return it as a JPEG data URL. */
  renderFrame(i: number): string {
    const { width: w, height: h } = this.opts;
    const N = Math.max(1, Math.round(this.opts.motionBlurSamples));
    const t0 = i / this.fps;
    if (N === 1) {
      this.advanceTo(t0);
      this.renderNow();
      return this.canvas.toDataURL('image/jpeg', this.opts.jpegQuality);
    }
    // temporal supersampling over a 180° shutter
    const shutter = 0.5 / this.fps;
    const gl = this.renderer.getContext();
    if (!this.accum || this.accum.length !== w * h * 4) {
      this.accum = new Uint16Array(w * h * 4);
      this.readBuf = new Uint8Array(w * h * 4);
    }
    this.accum.fill(0);
    for (let k = 0; k < N; k++) {
      const ts = t0 + (k / (N - 1) - 0.5) * shutter;
      this.advanceTo(Math.max(this.t, ts));
      this.renderNow();
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.readBuf!);
      const a = this.accum;
      const b = this.readBuf!;
      for (let p = 0; p < a.length; p++) a[p] += b[p];
    }
    if (!this.out2d) this.out2d = document.createElement('canvas');
    this.out2d.width = w;
    this.out2d.height = h;
    const ctx = this.out2d.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4;
      const dst = y * w * 4;
      for (let x = 0; x < w * 4; x++) img.data[dst + x] = this.accum[src + x] / N;
    }
    ctx.putImageData(img, 0, 0);
    return this.out2d.toDataURL('image/jpeg', this.opts.jpegQuality);
  }

  /** Advance the simulation to frame i without drawing (resume support). */
  skipTo(i: number) {
    this.advanceTo(i / this.fps);
  }

  /** Storyboard still at normalised shot time u (0..1). */
  still(u = 0.4): string {
    return this.renderFrame(Math.min(this.frameCount - 1, Math.round(u * (this.frameCount - 1))));
  }

  /**
   * Bakes the shot into an animated glTF scene (character rigs + fitted
   * clothing + camera + ground) for the Blender final-render backend.
   * Simulated cloth/hair are not baked; Blender re-simulates or omits them.
   */
  async exportGLB(): Promise<ArrayBuffer> {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    const n = this.frameCount;
    const times = new Float32Array(n);
    const nodes: THREE.Object3D[] = [];
    const exportRoot = new THREE.Group();
    exportRoot.name = 'AIEC_Shot';
    const cam = new THREE.PerspectiveCamera(this.camera.fov, this.camera.aspect, 0.05, 2000);
    cam.name = 'AIEC_Camera';
    for (const m of this.cast) {
      m.actor.clothGroup.visible = false;
      m.actor.secondary.group.visible = false;
      m.actor.root.traverse((o) => {
        if (o.type === 'Group' || o === m.actor.root) nodes.push(o);
      });
    }
    const values = nodes.map(() => ({ p: new Float32Array(n * 3), q: new Float32Array(n * 4) }));
    const camP = new Float32Array(n * 3);
    const camQ = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      times[i] = i / this.fps;
      this.skipTo(i);
      this.placeCamera();
      nodes.forEach((o, k) => {
        o.position.toArray(values[k].p, i * 3);
        o.quaternion.toArray(values[k].q, i * 4);
      });
      this.camera.position.toArray(camP, i * 3);
      this.camera.quaternion.toArray(camQ, i * 4);
    }
    // unique, binding-safe node names per actor
    this.cast.forEach((m, a) => m.actor.root.traverse((o) => (o.name = `a${a}_${(o.name || o.type).replace(/[^A-Za-z0-9_]/g, '_')}`)));
    const tracks: THREE.KeyframeTrack[] = [];
    nodes.forEach((o, k) => {
      tracks.push(new THREE.VectorKeyframeTrack(`${o.name}.position`, times, values[k].p));
      tracks.push(new THREE.QuaternionKeyframeTrack(`${o.name}.quaternion`, times, values[k].q));
    });
    tracks.push(new THREE.VectorKeyframeTrack(`${cam.name}.position`, times, camP), new THREE.QuaternionKeyframeTrack(`${cam.name}.quaternion`, times, camQ));
    const ground = this.scene.getObjectByName('ground');
    for (const m of this.cast) exportRoot.add(m.actor.root);
    exportRoot.add(cam);
    if (ground) exportRoot.add(ground.clone());
    const clip = new THREE.AnimationClip(this.shot.id, n / this.fps, tracks);
    const out = await new GLTFExporter().parseAsync(exportRoot, { binary: true, animations: [clip], onlyVisible: true });
    return out as ArrayBuffer;
  }

  /** Character identity fingerprints actually used in this shot (QA). */
  castFingerprints() {
    return this.cast.map((c) => ({ id: c.id, spec: c.actor.spec }));
  }

  dispose(full = true) {
    for (const c of this.cast) c.actor.dispose();
    this.cast = [];
    this.world?.dispose();
    this.world = null;
    this.composer?.dispose();
    this.bokeh = null;
    if (full) this.renderer.dispose();
  }
}
