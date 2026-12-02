import * as THREE from 'three';
import { BONE_NAMES, buildRig, computeDims, type Rig } from './avatar/rig';
import { buildAvatar, dressFitted, type AvatarVisual } from './avatar/AvatarBuilder';
import { buildGarment, skinAll, syncPartGeometry, updatePinTargets, type Garment } from './cloth/garments';
import { BodyColliders } from './cloth/bodyColliders';
import { DEFAULT_STEP, REF_DT, type ClothStepParams, type Collider } from './cloth/ClothSystem';
import { SecondaryMotion, type SecondaryParams } from './cloth/SecondaryMotion';
import { buildMotion, type MotionDefinition, type PropKind } from './motion/clips';
import { bakeClip } from './motion/bake';
import type { ClothingSettings } from './settings';
import type { CharacterSpec, CustomAnimation, MotionMode, PhysicsParams } from './types';

export interface ActorEnv {
  physics: PhysicsParams;
  /** wind in the actor's frame (m/s) */
  wind: THREE.Vector3;
  turbulence: number;
  time: number;
  clothing: ClothingSettings;
  secondary: SecondaryParams;
  propColliders: Collider[];
  groundY: number;
  wetness: number;
  precipitationAir: number;
  iterations: number;
}

interface ClipEntry {
  clip: THREE.AnimationClip;
  def: MotionDefinition;
  key: string;
}

const MAX_SUB = 1 / 120;

/**
 * A simulated character: rig + visuals + motion clips (AnimationMixer) +
 * simulated garments + secondary motion. Engine and the cinematic renderer
 * both drive Actors.
 */
export class Actor {
  readonly spec: CharacterSpec;
  readonly rig: Rig;
  readonly visual: AvatarVisual;
  readonly colliders: BodyColliders;
  readonly mixer: THREE.AnimationMixer;
  readonly clothGroup = new THREE.Group();
  garment: Garment | null = null;
  secondary: SecondaryMotion;
  private clips = new Map<MotionMode, ClipEntry>();
  private action: THREE.AnimationAction | null = null;
  private prevAction: THREE.AnimationAction | null = null;
  mode: MotionMode = 'idle';
  private loop = true;
  private timeScale = 1;
  private targetScale = 1;
  private gravity = 9.81;
  private custom?: CustomAnimation;
  private smoothQ = BONE_NAMES.map(() => new THREE.Quaternion());
  private smoothHips = new THREE.Vector3();
  private smoothValid = false;
  private rootInv = new THREE.Matrix4();
  private hipsPrev = new THREE.Vector3();
  private hipsVel = new THREE.Vector3();
  private lastSpeed = 0;
  /** distance travelled by the virtual floor (m) */
  distance = 0;
  forwardSpeed = 0;
  frameAccel = 0;
  onFinished?: () => void;
  mouthOverride: number | null = null;
  /** extra head/neck yaw (radians), e.g. a listener looking at the speaker */
  lookYaw = 0;
  private lookYawSmoothed = 0;
  eyelidOverride: number | null = null;
  private debug: THREE.Group | null = null;
  private clothingKey = '';

  constructor(spec: CharacterSpec, opts: { earrings: boolean }) {
    this.spec = spec;
    const dims = computeDims(spec);
    this.rig = buildRig(dims);
    this.visual = buildAvatar(spec, this.rig);
    this.rig.root.name = `actor:${spec.id}`;
    this.clothGroup.name = 'cloth';
    this.rig.root.add(this.clothGroup);
    this.rig.root.updateMatrixWorld(true);
    this.colliders = new BodyColliders(this.rig);
    this.mixer = new THREE.AnimationMixer(this.rig.root);
    this.mixer.addEventListener('finished', () => this.onFinished?.());
    this.secondary = new SecondaryMotion(this.visual, this.rig.root, { braid: spec.hairStyle === 'braid', earrings: opts.earrings });
    this.rig.root.add(this.secondary.group);
  }

  get root() {
    return this.rig.root;
  }
  get dims() {
    return this.rig.dims;
  }

  // ------------------------------------------------------------------ clothing
  setClothing(c: ClothingSettings) {
    const key = `${c.kind}|${c.primary}|${c.accent}|${c.resolution}`;
    if (key === this.clothingKey) return;
    this.clothingKey = key;
    dressFitted(this.rig, this.visual, { preset: c.kind, primary: c.primary, accent: c.accent });
    if (this.garment) {
      for (const p of this.garment.parts) this.clothGroup.remove(p.mesh);
      this.garment.dispose();
    }
    this.rig.root.updateMatrixWorld(true);
    this.garment = buildGarment(this.rig, { kind: c.kind, primary: c.primary, accent: c.accent, resolution: c.resolution });
    for (const p of this.garment.parts) this.clothGroup.add(p.mesh);
    this.settle(0.6);
  }

  get particleCount() {
    let n = 0;
    for (const p of this.garment?.parts ?? []) n += p.sys.n;
    for (const r of this.secondary.ropeSystems) n += r.n;
    return n;
  }

  // ------------------------------------------------------------------ motion
  private clipFor(mode: MotionMode): ClipEntry {
    const g = mode === 'jumping' || mode === 'running' ? Math.round(this.gravity * 10) / 10 : 0;
    const key = `${mode}|${g}|${mode === 'custom' ? JSON.stringify(this.custom) : ''}`;
    const have = this.clips.get(mode);
    if (have && have.key === key) return have;
    const def = buildMotion(mode, { dims: this.dims, energy: this.spec.energy, gravity: this.gravity, custom: this.custom });
    const clip = bakeClip(def);
    if (have) this.mixer.uncacheClip(have.clip);
    const entry = { clip, def, key };
    this.clips.set(mode, entry);
    return entry;
  }

  get definition(): MotionDefinition {
    return this.clipFor(this.mode).def;
  }

  setMode(mode: MotionMode, crossfade: number) {
    const entry = this.clipFor(mode);
    const next = this.mixer.clipAction(entry.clip);
    if (next === this.action) {
      this.mode = mode;
      return;
    }
    next.reset();
    next.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    next.clampWhenFinished = true;
    next.timeScale = this.timeScale;
    next.play();
    if (this.action && crossfade > 0) {
      if (this.prevAction && this.prevAction !== next) this.prevAction.stop();
      this.action.crossFadeTo(next, crossfade, false);
      this.prevAction = this.action;
    } else {
      this.action?.stop();
      this.prevAction = null;
    }
    this.action = next;
    this.mode = mode;
  }

  /** Rebuild clips that depend on gravity / custom keys, preserving phase. */
  refreshClips(gravity: number, custom: CustomAnimation | undefined) {
    const gChanged = Math.abs(gravity - this.gravity) > 0.05;
    const cChanged = JSON.stringify(custom) !== JSON.stringify(this.custom);
    this.gravity = gravity;
    this.custom = custom;
    if (!this.action) return;
    if ((gChanged && (this.mode === 'jumping' || this.mode === 'running')) || (cChanged && this.mode === 'custom')) {
      const phase = this.action.time / this.action.getClip().duration;
      const old = this.action;
      const entry = this.clipFor(this.mode);
      const next = this.mixer.clipAction(entry.clip);
      next.reset();
      next.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      next.clampWhenFinished = true;
      next.time = phase * entry.clip.duration;
      next.timeScale = this.timeScale;
      next.play();
      old.crossFadeTo(next, 0.15, false);
      this.prevAction = old;
      this.action = next;
    }
  }

  setLoop(loop: boolean) {
    this.loop = loop;
    if (this.action) {
      this.action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      if (loop && !this.action.isRunning()) {
        this.action.paused = false;
        this.action.enabled = true;
      }
    }
  }

  setTargetSpeed(s: number, immediate = false) {
    this.targetScale = s;
    if (immediate) this.timeScale = s;
  }

  get time() {
    return this.action?.time ?? 0;
  }
  get duration() {
    return this.action?.getClip().duration ?? 1;
  }
  get isFinished() {
    return !!this.action && !this.loop && this.action.time >= this.duration - 1e-3;
  }

  restart() {
    if (!this.action) return;
    this.action.reset();
    this.action.play();
    this.prevAction?.stop();
    this.prevAction = null;
    this.smoothValid = false;
  }

  seek(t: number) {
    if (!this.action) return;
    this.prevAction?.stop();
    this.prevAction = null;
    this.action.enabled = true;
    this.action.paused = false;
    this.action.setEffectiveWeight(1);
    this.action.time = THREE.MathUtils.clamp(t, 0, this.duration - 1e-4);
    this.mixer.update(0);
    this.smoothValid = false;
    this.rig.root.updateMatrixWorld(true);
    this.settle(0.35);
  }

  /** Dominant prop of the blended motion (for showing chair/bed/stairs). */
  get prop(): { kind: PropKind; def: MotionDefinition } {
    const e = this.clipFor(this.mode);
    return { kind: e.def.prop, def: e.def };
  }

  /** Steps scrolled for the infinite staircase (frac matters only). */
  get stairsScroll() {
    const def = this.clipFor('stairs').def;
    if (this.mode !== 'stairs' || !this.action) return 0;
    return (def.stairs!.stepsPerCycle * this.action.time) / this.action.getClip().duration;
  }

  // ------------------------------------------------------------------ simulation
  /** Relax cloth/hair onto the current pose (seconds of simulated settling). */
  settle(seconds: number) {
    this.rig.root.updateMatrixWorld(true);
    this.rootInv.copy(this.rig.root.matrixWorld).invert();
    this.colliders.update(1.05, this.rootInv);
    const params = { ...DEFAULT_STEP, wind: new THREE.Vector3(), frameAccel: new THREE.Vector3(), colliders: this.colliders.colliders, iterations: 8 };
    for (const p of this.garment?.parts ?? []) {
      updatePinTargets(p, this.rootInv);
      p.sys.pinPrevTarget.set(p.sys.pinTarget);
      p.sys.snapToPins();
    }
    this.secondary.reset();
    const steps = Math.round(seconds * 60);
    for (let i = 0; i < steps; i++) {
      for (const p of this.garment?.parts ?? []) p.sys.step(1 / 60, { ...params, damping: 0.2 }, 1);
    }
    for (const p of this.garment?.parts ?? []) {
      p.sys.freeze();
      syncPartGeometry(p);
    }
    this.secondary.sync();
  }

  /**
   * Advance animation + physics by `dt` seconds of simulation time.
   * `playing=false` keeps the pose frozen but still renders.
   */
  update(dt: number, env: ActorEnv, playing: boolean) {
    if (!this.action) return;
    const P = env.physics;
    // ramp motion speed (acceleration control)
    const maxDelta = Math.max(0.05, P.acceleration) * dt;
    this.timeScale += THREE.MathUtils.clamp(this.targetScale - this.timeScale, -maxDelta, maxDelta);
    this.action.timeScale = this.timeScale;
    if (this.prevAction) {
      this.prevAction.timeScale = this.timeScale;
      if (this.prevAction.getEffectiveWeight() <= 0.001 && !this.prevAction.isRunning()) this.prevAction = null;
    }
    if (!playing || dt <= 0) {
      this.mixer.update(0);
      this.applyOverrides();
      this.rig.root.updateMatrixWorld(true);
      return;
    }
    this.mixer.update(dt);
    this.applySmoothing(dt, P.motionSmoothing);
    this.applyOverrides();
    this.rig.root.updateMatrixWorld(true);

    // locomotion speed of the blended motion
    let speed = 0;
    for (const a of [this.action, this.prevAction]) {
      if (!a) continue;
      const w = a.getEffectiveWeight();
      speed += w * ((a.getClip().userData.forwardSpeed as number | undefined) ?? 0) * a.getEffectiveTimeScale();
    }
    if (this.isFinished) speed = 0;
    this.forwardSpeed = speed;
    this.frameAccel = (speed - this.lastSpeed) / dt;
    this.lastSpeed = speed;
    this.distance += speed * dt;

    this.rootInv.copy(this.rig.root.matrixWorld).invert();
    const hipsW = new THREE.Vector3().setFromMatrixPosition(this.rig.hips.matrixWorld).applyMatrix4(this.rootInv);
    if (this.hipsPrev.lengthSq() > 0) this.hipsVel.subVectors(hipsW, this.hipsPrev).divideScalar(dt);
    this.hipsPrev.copy(hipsW);

    const radiusScale = 1 + 0.12 * P.collisionSensitivity;
    this.colliders.update(radiusScale, this.rootInv);
    this.stepCloth(dt, env);
    this.updateDebug();
  }

  private stepCloth(dt: number, env: ActorEnv) {
    const P = env.physics;
    const C = env.clothing;
    const n = Math.min(4, Math.max(1, Math.ceil(dt / MAX_SUB - 1e-6)));
    const sub = dt / n;
    const wind = env.wind.clone();
    wind.z -= this.forwardSpeed;
    wind.y += env.precipitationAir;
    const stretch = THREE.MathUtils.lerp(1, 0.55, P.elasticity);
    const base: ClothStepParams = {
      gravity: P.gravity,
      damping: P.damping,
      stretchStiffness: stretch,
      compressStiffness: C.folding ? stretch * 0.5 : stretch,
      shearStiffness: THREE.MathUtils.lerp(0.85, 0.4, P.elasticity),
      bendStiffness: C.folding ? THREE.MathUtils.lerp(0.45, 0.012, P.clothFlexibility) : 0.95,
      iterations: env.iterations,
      wind,
      turbulence: env.turbulence,
      time: env.time,
      arealMass: P.fabricWeight * env.wetness,
      frameAccel: new THREE.Vector3(0, 0, -this.frameAccel * (0.2 + 1.2 * P.inertia)),
      colliders: C.collision ? [...this.colliders.colliders, ...env.propColliders] : env.propColliders,
      collisionMargin: THREE.MathUtils.lerp(0.002, 0.022, P.collisionSensitivity),
      collisionEvery: P.collisionSensitivity > 0.66 ? 1 : P.collisionSensitivity > 0.33 ? 2 : 3,
      friction: THREE.MathUtils.lerp(0.1, 0.5, env.secondary.softness),
      groundY: env.groundY,
      collide: true,
    };
    const parts = this.garment?.parts ?? [];
    if (!C.movement) {
      for (const p of parts) {
        skinAll(p, this.rootInv);
        syncPartGeometry(p);
      }
    } else {
      for (const p of parts) updatePinTargets(p, this.rootInv);
      // velocity blend towards the body, defined per 1/120 s step so the Inertia
      // slider means the same at every playback speed and frame rate
      const follow = 1 - Math.pow(1 - (1 - P.inertia) * 0.22, sub / REF_DT);
      for (let k = 0; k < n; k++) {
        // move the body colliders with the substep, like the pinned particles
        this.colliders.interpolate((k + 1) / n);
        for (const p of parts) {
          p.sys.step(sub, { ...base, arealMass: base.arealMass * p.weight }, (k + 1) / n);
          p.sys.dragTowardVelocity(this.hipsVel.x, this.hipsVel.y, this.hipsVel.z, sub, follow);
        }
      }
      for (const p of parts) {
        if (p.sys.hasNaN()) {
          // numerical safety net: snap back to the body instead of breaking
          skinAll(p, this.rootInv);
        }
        syncPartGeometry(p);
      }
    }
    // hair & jewellery
    this.secondary.beginFrame();
    const secBase: ClothStepParams = {
      ...base,
      colliders: [],
      collisionEvery: 1,
      frameAccel: base.frameAccel.clone().multiplyScalar(0.8),
    };
    const hairCols = this.colliders.subset(['head', 'neck', 'shoulders', 'chest', 'belly']);
    for (let k = 0; k < n; k++) {
      this.colliders.interpolate((k + 1) / n);
      this.secondary.step(sub, secBase, env.secondary, hairCols, (k + 1) / n);
    }
    this.secondary.sync();
  }

  private applySmoothing(dt: number, smoothing: number) {
    const tau = smoothing * smoothing * 0.14;
    if (tau < 0.004) {
      this.smoothValid = false;
      return;
    }
    const a = 1 - Math.exp(-dt / tau);
    BONE_NAMES.forEach((b, i) => {
      const bone = this.rig[b];
      if (!this.smoothValid) this.smoothQ[i].copy(bone.quaternion);
      else this.smoothQ[i].slerp(bone.quaternion, a);
      bone.quaternion.copy(this.smoothQ[i]);
    });
    if (!this.smoothValid) this.smoothHips.copy(this.rig.hips.position);
    else this.smoothHips.lerp(this.rig.hips.position, a);
    this.rig.hips.position.copy(this.smoothHips);
    this.smoothValid = true;
  }

  private applyOverrides() {
    this.lookYawSmoothed += (this.lookYaw - this.lookYawSmoothed) * 0.15;
    if (Math.abs(this.lookYawSmoothed) > 1e-4) {
      this.rig.neck.rotateY(this.lookYawSmoothed * 0.4);
      this.rig.head.rotateY(this.lookYawSmoothed * 0.6);
    }
    if (this.mouthOverride !== null) this.rig.shapes.mouth.scale.y = 0.25 + 1.6 * this.mouthOverride;
    if (this.eyelidOverride !== null) this.rig.shapes.eyelids.scale.y = Math.max(0.06, this.eyelidOverride);
  }

  /** Apply a raw pose sample (filmstrip thumbnails). Returns a restore fn. */
  previewPose(t: number) {
    const def = this.clipFor(this.mode).def;
    const saved = BONE_NAMES.map((b) => this.rig[b].quaternion.clone());
    const hips = this.rig.hips.position.clone();
    const p = def.sample(THREE.MathUtils.clamp(t, 0, def.duration));
    this.rig.hips.position.copy(p.hips);
    for (const b of BONE_NAMES) if (p.rot[b]) this.rig[b].quaternion.copy(p.rot[b]!);
    this.rig.root.updateMatrixWorld(true);
    return () => {
      BONE_NAMES.forEach((b, i) => this.rig[b].quaternion.copy(saved[i]));
      this.rig.hips.position.copy(hips);
      this.rig.root.updateMatrixWorld(true);
    };
  }

  setShowColliders(show: boolean) {
    if (show && !this.debug) {
      this.debug = new THREE.Group();
      this.debug.name = 'colliders';
      const mat = new THREE.MeshBasicMaterial({ color: '#00e5ff', wireframe: true, transparent: true, opacity: 0.35 });
      for (const c of this.colliders.colliders) {
        const g = c.type === 'capsule' ? new THREE.CapsuleGeometry(1, 1, 3, 8) : new THREE.SphereGeometry(1, 10, 8);
        this.debug.add(new THREE.Mesh(g, mat));
      }
      this.rig.root.add(this.debug);
    } else if (!show && this.debug) {
      this.rig.root.remove(this.debug);
      this.debug.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      this.debug = null;
    }
  }

  private updateDebug() {
    if (!this.debug) return;
    const up = new THREE.Vector3(0, 1, 0);
    this.colliders.colliders.forEach((c, i) => {
      const m = this.debug!.children[i] as THREE.Mesh;
      if (c.type === 'capsule') {
        const d = new THREE.Vector3().subVectors(c.b, c.a);
        const len = d.length();
        m.position.addVectors(c.a, c.b).multiplyScalar(0.5);
        if (len > 1e-5) m.quaternion.setFromUnitVectors(up, d.normalize());
        // CapsuleGeometry(1,1): radius 1, mid-length 1
        m.scale.set(c.r, (len + 2 * c.r) / 3, c.r);
      } else if (c.type === 'sphere') {
        m.position.copy(c.c);
        m.scale.setScalar(c.r);
      }
    });
  }

  dispose() {
    this.mixer.stopAllAction();
    for (const e of this.clips.values()) this.mixer.uncacheClip(e.clip);
    this.garment?.dispose();
    this.secondary.dispose();
    this.setShowColliders(false);
    this.visual.dispose();
    this.rig.root.removeFromParent();
  }
}
