import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Actor, type ActorEnv } from './Actor';
import { Stage } from './environment/Stage';
import { CameraRig } from './camera/CameraRig';
import { RapierWorld } from './physics/RapierWorld';
import type { EngineSettings } from './settings';
import type { CameraView, QualityLevel } from './types';
import { BONE_NAMES } from './avatar/rig';

export interface Telemetry {
  fps: number;
  frameMs: number;
  time: number;
  duration: number;
  mode: string;
  playing: boolean;
  quality: QualityLevel;
  particles: number;
  drawCalls: number;
  triangles: number;
  resolution: [number, number];
  rapier: 'loading' | 'ready' | 'unavailable';
  rapierError: string | null;
  props: number;
  finished: boolean;
}

const QUALITY: Record<QualityLevel, { pixelRatio: number; shadows: boolean; shadowSize: number; iterations: number; post: boolean }> = {
  low: { pixelRatio: 0.85, shadows: false, shadowSize: 512, iterations: 6, post: false },
  medium: { pixelRatio: 1.25, shadows: true, shadowSize: 1024, iterations: 9, post: true },
  high: { pixelRatio: 2, shadows: true, shadowSize: 2048, iterations: 12, post: true },
};

const VignetteGrainShader = {
  uniforms: {
    tDiffuse: { value: null },
    vignette: { value: 0.4 },
    grain: { value: 0.1 },
    time: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float vignette; uniform float grain; uniform float time; varying vec2 vUv;
    float rand(vec2 co){ return fract(sin(dot(co, vec2(12.9898,78.233)) + time) * 43758.5453); }
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; d.x *= 0.7;
      float v = smoothstep(0.85, 0.2, length(d)); c.rgb *= mix(1.0, v, vignette);
      c.rgb += (rand(vUv * 731.0) - 0.5) * grain * 0.12; gl_FragColor = c; }`,
};

export interface EngineOptions {
  interactive: boolean;
  /** offline render: fixed timesteps, no adaptive quality */
  deterministic?: boolean;
  preserveDrawingBuffer?: boolean;
}

/**
 * The real-time simulation engine: renderer, scene, stage, camera rig, Rapier
 * world, the primary Actor, adaptive quality, post-processing and exporters.
 */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  readonly rapier = new RapierWorld();
  actor: Actor | null = null;
  settings!: EngineSettings;
  private raf = 0;
  private clock = new THREE.Clock(false);
  private simTime = 0;
  private quality: QualityLevel = 'high';
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 60;
  private frameMs = 16;
  private lowStreak = 0;
  private highStreak = 0;
  private composer: EffectComposer | null = null;
  private bloomPass?: UnrealBloomPass;
  private bokehPass?: BokehPass;
  private vgPass?: ShaderPass;
  private telemetryCb?: (t: Telemetry) => void;
  private telemetryAt = 0;
  private recorder: MediaRecorder | null = null;
  private recordChunks: Blob[] = [];
  private disposed = false;
  private rapierState: Telemetry['rapier'] = 'loading';
  private width = 1;
  private height = 1;
  private finishedFlag = false;
  private propKey = '';

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly opts: EngineOptions = { interactive: true },
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.stage = new Stage(this.scene);
    this.cameraRig = new CameraRig(0.5, opts.interactive ? canvas : undefined);
    this.scene.add(this.rapier.group);
    this.quality = this.detectQuality();
  }

  private detectQuality(): QualityLevel {
    if (typeof navigator === 'undefined') return 'high';
    const nav = navigator as Navigator & { deviceMemory?: number };
    const mobile = /Android|iPhone|iPad|Mobile/i.test(nav.userAgent);
    const cores = nav.hardwareConcurrency ?? 4;
    if (mobile && (cores <= 4 || (nav.deviceMemory ?? 4) <= 3)) return 'low';
    if (mobile) return 'medium';
    return 'high';
  }

  onTelemetry(cb: (t: Telemetry) => void) {
    this.telemetryCb = cb;
  }

  async init(settings: EngineSettings) {
    this.settings = settings;
    this.loadCharacter();
    this.applyAll();
    if (!this.opts.deterministic) {
      this.clock.start();
      this.loop();
    }
    const ok = await this.rapier.init();
    if (this.disposed) return;
    this.rapierState = ok ? 'ready' : 'unavailable';
    if (ok && this.actor) {
      this.rapier.attachBody(this.actor.colliders);
      this.syncProps(true);
    }
  }

  // ------------------------------------------------------------------ settings
  update(next: EngineSettings) {
    const prev = this.settings;
    this.settings = next;
    if (!prev) return;
    const charChanged = JSON.stringify(prev.character) !== JSON.stringify(next.character) || prev.earrings !== next.earrings;
    if (charChanged) {
      this.loadCharacter();
      this.applyAll();
      if (this.rapier.ready && this.actor) this.rapier.attachBody(this.actor.colliders);
      return;
    }
    const a = this.actor!;
    if (JSON.stringify(prev.clothing) !== JSON.stringify(next.clothing)) {
      a.setClothing(next.clothing);
      a.setShowColliders(next.clothing.showColliders);
    }
    if (prev.physics.gravity !== next.physics.gravity || JSON.stringify(prev.custom) !== JSON.stringify(next.custom)) {
      a.refreshClips(next.physics.gravity, next.custom);
    }
    if (prev.playback.mode !== next.playback.mode) {
      this.finishedFlag = false;
      a.setMode(next.playback.mode, this.crossfade());
    }
    if (prev.playback.loop !== next.playback.loop) a.setLoop(next.playback.loop);
    if (prev.physics.motionSpeed !== next.physics.motionSpeed) a.setTargetSpeed(next.physics.motionSpeed);
    if (prev.environment.kind !== next.environment.kind || prev.environment.intensity !== next.environment.intensity) {
      this.stage.setEnvironment(next.environment.kind, next.environment.intensity);
    }
    if (JSON.stringify(prev.camera) !== JSON.stringify(next.camera)) this.cameraRig.setParams(next.camera);
    if (JSON.stringify(prev.effects) !== JSON.stringify(next.effects) || prev.quality !== next.quality) this.applyQuality();
    if (!prev.playback.playing && next.playback.playing && a.isFinished) {
      a.restart();
      this.finishedFlag = false;
    }
  }

  private crossfade() {
    return 0.12 + this.settings.physics.motionSmoothing * 1.1;
  }

  private loadCharacter() {
    const s = this.settings;
    if (this.actor) {
      this.actor.dispose();
    }
    const actor = new Actor(s.character, { earrings: s.earrings });
    this.scene.add(actor.root);
    actor.refreshClips(s.physics.gravity, s.custom);
    actor.setLoop(s.playback.loop);
    actor.setTargetSpeed(s.physics.motionSpeed, true);
    actor.setMode(s.playback.mode, 0);
    actor.update(0, this.actorEnv(), false);
    actor.setClothing(s.clothing);
    actor.setShowColliders(s.clothing.showColliders);
    actor.onFinished = () => {
      this.finishedFlag = true;
    };
    this.actor = actor;
    this.stage.stairsAnkle = actor.dims.ankleY;
    this.cameraRig.setHeight(actor.dims.height);
    this.propKey = '';
    this.syncProps(true);
  }

  private applyAll() {
    const s = this.settings;
    this.stage.setEnvironment(s.environment.kind, s.environment.intensity);
    this.cameraRig.setParams(s.camera);
    this.applyQuality();
  }

  private currentQuality(): QualityLevel {
    return this.settings.quality === 'auto' ? this.quality : this.settings.quality;
  }

  private applyQuality() {
    const q = QUALITY[this.currentQuality()];
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.renderer.setPixelRatio(this.opts.deterministic ? 1 : Math.min(dpr, q.pixelRatio));
    this.renderer.shadowMap.enabled = q.shadows;
    this.stage.setShadows(q.shadows, q.shadowSize);
    this.renderer.toneMappingExposure = this.settings.effects.exposure;
    this.setupComposer(q.post);
    this.resize(this.width, this.height);
  }

  private setupComposer(allowed: boolean) {
    const fx = this.settings.effects;
    const want = allowed && (fx.bloom > 0.01 || fx.vignette > 0.01 || fx.grain > 0.01 || fx.dof);
    if (!want) {
      this.composer?.dispose();
      this.composer = null;
      return;
    }
    if (!this.composer) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.cameraRig.camera));
      this.bokehPass = new BokehPass(this.scene, this.cameraRig.camera, { focus: 3, aperture: 0.004, maxblur: 0.008 });
      this.composer.addPass(this.bokehPass);
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 512), 0.4, 0.5, 0.82);
      this.composer.addPass(this.bloomPass);
      this.vgPass = new ShaderPass(VignetteGrainShader);
      this.composer.addPass(this.vgPass);
      this.composer.addPass(new OutputPass());
    }
    this.bokehPass!.enabled = fx.dof;
    this.bloomPass!.enabled = fx.bloom > 0.01;
    this.bloomPass!.strength = fx.bloom * 1.1;
    this.vgPass!.uniforms.vignette.value = fx.vignette;
    this.vgPass!.uniforms.grain.value = fx.grain;
  }

  resize(w: number, h: number) {
    this.width = Math.max(1, Math.round(w));
    this.height = Math.max(1, Math.round(h));
    this.renderer.setSize(this.width, this.height, false);
    this.cameraRig.setAspect(this.width / this.height);
    this.composer?.setSize(this.width, this.height);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
  }

  // ------------------------------------------------------------------ playback
  restart() {
    this.actor?.restart();
    this.finishedFlag = false;
  }

  seek(t: number) {
    this.actor?.seek(t);
    this.finishedFlag = false;
  }

  spawnProps(n = 8) {
    return this.rapier.spawnProps(n, this.settings.physics.elasticity);
  }

  clearProps() {
    this.rapier.clearProps();
  }

  zoom(f: number) {
    this.cameraRig.zoomBy(f);
  }

  resetCamera() {
    this.cameraRig.reset();
  }

  // ------------------------------------------------------------------ loop
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const real = Math.min(this.clock.getDelta(), 1 / 15);
    this.frame(real);
  };

  private actorEnv(): ActorEnv {
    const s = this.settings;
    const w = s.wind;
    const rad = THREE.MathUtils.degToRad(w.direction);
    const strength = w.enabled ? w.strength : 0;
    return {
      physics: s.physics,
      wind: new THREE.Vector3(Math.sin(rad) * strength, 0, Math.cos(rad) * strength),
      turbulence: w.enabled ? w.turbulence : 0,
      time: this.simTime,
      clothing: s.clothing,
      secondary: s.secondary,
      propColliders: this.stage.propColliders,
      groundY: this.stage.prop === 'stairs' ? -20 : 0,
      wetness: this.stage.fabricWetness,
      precipitationAir: this.stage.precipitationAir,
      iterations: QUALITY[this.currentQuality()].iterations + (s.secondary.realisticDeformation ? 2 : 0),
    };
  }

  private syncProps(force = false) {
    const a = this.actor;
    if (!a) return;
    const { kind, def } = a.prop;
    const key = `${kind}|${a.mode}|${a.spec.id}`;
    if (!force && key === this.propKey) return;
    this.propKey = key;
    this.stage.setProp(kind, { stairs: def.stairs, chair: def.chair, bed: def.bed });
    this.rapier.setProps(this.stage.propBoxes);
  }

  /** Advance and render one frame. `real` = wall-clock seconds. */
  frame(real: number) {
    const s = this.settings;
    const a = this.actor;
    if (!a) return;
    const playing = s.playback.playing && !this.finishedFlag;
    const dt = playing ? real * s.playback.rate : 0;
    this.simTime += dt;
    a.update(dt, this.actorEnv(), playing);
    if (playing && a.isFinished) this.finishedFlag = true;
    this.syncProps();
    if (this.stage.prop === 'stairs') {
      this.stage.updateStairs(a.stairsScroll);
      this.rapier.moveProps(this.stage.propBoxes.map((b) => b.center));
    }
    const env = this.actorEnv();
    this.stage.update(dt, { floorOffset: a.distance, floorSpeed: a.forwardSpeed, wind: env.wind });
    if (this.rapier.ready) {
      this.rapier.syncBody(a.colliders);
      this.rapier.step(dt, { gravity: s.physics.gravity, damping: s.physics.damping, elasticity: s.physics.elasticity, floorSpeed: a.forwardSpeed });
    }
    const focus = new THREE.Vector3().setFromMatrixPosition(a.rig.chest.matrixWorld);
    this.cameraRig.update(real, focus);
    if (this.bokehPass && s.effects.dof) {
      (this.bokehPass.uniforms as Record<string, { value: number }>).focus.value = this.cameraRig.camera.position.distanceTo(focus);
    }
    if (this.vgPass) this.vgPass.uniforms.time.value = this.simTime;
    this.render();
    this.measure(real);
  }

  render() {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.cameraRig.camera);
  }

  private measure(real: number) {
    this.fpsFrames++;
    this.fpsTime += real;
    this.frameMs = this.frameMs * 0.9 + real * 1000 * 0.1;
    if (this.fpsTime >= 1) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
      if (this.settings.quality === 'auto' && !this.opts.deterministic) this.adapt();
    }
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (this.telemetryCb && now - this.telemetryAt > 100) {
      this.telemetryAt = now;
      this.telemetryCb(this.telemetry());
    }
  }

  private adapt() {
    const order: QualityLevel[] = ['low', 'medium', 'high'];
    const i = order.indexOf(this.quality);
    if (this.fps < 40) {
      this.lowStreak++;
      this.highStreak = 0;
    } else if (this.fps > 57) {
      this.highStreak++;
      this.lowStreak = 0;
    } else {
      this.lowStreak = this.highStreak = 0;
    }
    if (this.lowStreak >= 2 && i > 0) {
      this.quality = order[i - 1];
      this.lowStreak = 0;
      this.applyQuality();
    } else if (this.highStreak >= 6 && i < 2) {
      this.quality = order[i + 1];
      this.highStreak = 0;
      this.applyQuality();
    }
  }

  telemetry(): Telemetry {
    const a = this.actor;
    const info = this.renderer.info;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return {
      fps: Math.round(this.fps),
      frameMs: Math.round(this.frameMs * 10) / 10,
      time: a?.time ?? 0,
      duration: a?.duration ?? 1,
      mode: a?.mode ?? 'idle',
      playing: this.settings.playback.playing && !this.finishedFlag,
      quality: this.currentQuality(),
      particles: a?.particleCount ?? 0,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      resolution: [size.x, size.y],
      rapier: this.rapierState,
      rapierError: this.rapier.error,
      props: this.rapier.dynamicCount,
      finished: this.finishedFlag,
    };
  }

  // ------------------------------------------------------------------ capture
  snapshot(type = 'image/png'): Promise<Blob> {
    this.render();
    return new Promise((res, rej) => this.canvas.toBlob((b) => (b ? res(b) : rej(new Error('Snapshot failed'))), type, 0.95));
  }

  private renderTarget: THREE.WebGLRenderTarget | null = null;
  /** Render the scene from an arbitrary camera into a data URL (thumbnails). */
  renderToDataURL(camera: THREE.Camera, w: number, h: number): string {
    if (typeof document === 'undefined') return '';
    if (!this.renderTarget || this.renderTarget.width !== w || this.renderTarget.height !== h) {
      this.renderTarget?.dispose();
      this.renderTarget = new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.SRGBColorSpace, samples: 2 });
    }
    const prevTarget = this.renderer.getRenderTarget();
    const prevShadow = this.renderer.shadowMap.autoUpdate;
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(this.scene, camera);
    const px = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(this.renderTarget, 0, 0, w, h, px);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.shadowMap.autoUpdate = prevShadow;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.8);
  }

  /** Live thumbnails for the camera-view strip. */
  viewThumbnails(views: CameraView[], w = 72, h = 112): Record<string, string> {
    const out: Record<string, string> = {};
    const H = this.actor?.dims.height ?? 1.7;
    const cam = new THREE.PerspectiveCamera(32, w / h, 0.05, 60);
    for (const v of views) {
      const { position, target } = CameraRig.positionFor(v, H);
      cam.position.copy(position);
      cam.lookAt(target);
      out[v] = this.renderToDataURL(cam, w, h);
    }
    return out;
  }

  /** Pose thumbnails sampled across the current clip (timeline filmstrip). */
  filmstrip(count = 10, w = 56, h = 84): { time: number; url: string }[] {
    const a = this.actor;
    if (!a) return [];
    const H = a.dims.height;
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.05, 60);
    const { position, target } = CameraRig.positionFor('front', H);
    cam.position.copy(position);
    cam.lookAt(target);
    const frames: { time: number; url: string }[] = [];
    const clothVisible = a.clothGroup.visible;
    a.clothGroup.visible = false;
    for (let i = 0; i < count; i++) {
      const t = (i / count) * a.duration;
      const restore = a.previewPose(t);
      frames.push({ time: t, url: this.renderToDataURL(cam, w, h) });
      restore();
    }
    a.clothGroup.visible = clothVisible;
    return frames;
  }

  static pickRecorderMime(): string | null {
    if (typeof MediaRecorder === 'undefined') return null;
    for (const m of ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
      if (MediaRecorder.isTypeSupported(m)) return m;
    }
    return null;
  }

  startRecording(fps = 30): string {
    const mime = Engine.pickRecorderMime();
    if (!mime) throw new Error('Video recording is not supported in this browser.');
    const stream = this.canvas.captureStream(fps);
    this.recordChunks = [];
    this.recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    this.recorder.ondataavailable = (e) => e.data.size && this.recordChunks.push(e.data);
    this.recorder.start(250);
    return mime;
  }

  get isRecording() {
    return this.recorder?.state === 'recording';
  }

  stopRecording(): Promise<Blob> {
    const r = this.recorder;
    if (!r) return Promise.reject(new Error('Not recording'));
    return new Promise((res) => {
      r.onstop = () => {
        res(new Blob(this.recordChunks, { type: r.mimeType }));
        this.recorder = null;
      };
      r.stop();
    });
  }

  async exportGLB(): Promise<Blob> {
    const a = this.actor;
    if (!a) throw new Error('No character loaded');
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    const exporter = new GLTFExporter();
    const clip = (a.mixer as unknown as { _actions: THREE.AnimationAction[] })._actions.find((x) => x.isRunning())?.getClip();
    const result = await exporter.parseAsync(a.root, { binary: true, animations: clip ? [clip] : [], onlyVisible: true });
    return new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' });
  }

  /** Capture the current (blended) pose as a custom-animation keyframe. */
  capturePose(): { rotations: Record<string, [number, number, number]>; hipsOffset: [number, number, number] } | null {
    const a = this.actor;
    if (!a) return null;
    const rotations: Record<string, [number, number, number]> = {};
    const e = new THREE.Euler();
    const r2 = (v: number) => Math.round(THREE.MathUtils.radToDeg(v) * 10) / 10;
    for (const b of BONE_NAMES) {
      e.setFromQuaternion(a.rig[b].quaternion, 'XYZ');
      rotations[b] = [r2(e.x), r2(e.y), r2(e.z)];
    }
    const h = a.rig.hips.position;
    const rest = a.dims.hipsY - 0.006 * a.dims.height;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    return { rotations, hipsOffset: [r3(h.x), r3(h.y - rest), r3(h.z)] };
  }

  // ------------------------------------------------------------------ offline
  /** Deterministic fixed step for offline rendering. */
  stepFixed(dt: number) {
    this.frame(dt);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.actor?.dispose();
    this.rapier.dispose();
    this.stage.dispose();
    this.cameraRig.dispose();
    this.composer?.dispose();
    this.renderTarget?.dispose();
    this.renderer.dispose();
  }
}
