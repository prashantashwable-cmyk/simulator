import * as THREE from 'three';
import type { BodyDims } from '../avatar/rig';
import type { CustomAnimation, MotionMode } from '../types';
import {
  TAU,
  applyLeg,
  armPose,
  clamp01,
  deg,
  keys,
  mix,
  neutralPose,
  q,
  qd,
  setRot,
  smooth,
  smoother,
  type PoseFrame,
} from './poseKit';

export type PropKind = 'none' | 'stairs' | 'chair' | 'bed';

export interface StairsSpec {
  rise: number;
  run: number;
  /** steps climbed per clip cycle */
  stepsPerCycle: number;
  /** ankle height above the tread a foot lands on, relative to rig root */
  yLand: number;
  /** ankle z at landing */
  zLand: number;
  /** distance from landing ankle to the tread nosing */
  noseAhead: number;
  width: number;
}

export interface ChairSpec {
  seatHeight: number;
  seatZ: number;
  seatDepth: number;
  seatWidth: number;
}

export interface BedSpec {
  top: number;
  length: number;
  width: number;
  centerZ: number;
}

export interface Contact {
  time: number;
  side: 'L' | 'R' | 'both';
  kind: 'step' | 'takeoff' | 'land';
}

export interface MotionDefinition {
  mode: MotionMode;
  duration: number;
  sample: (t: number) => PoseFrame;
  /** character forward speed in metres per clip-second (floor scrolls by -speed) */
  forwardSpeed: number;
  prop: PropKind;
  stairs?: StairsSpec;
  chair?: ChairSpec;
  bed?: BedSpec;
  contacts: Contact[];
  /** clip built against this gravity (jump depends on it) */
  gravity: number;
}

export interface ClipContext {
  dims: BodyDims;
  /** 0..1 movement style */
  energy: number;
  gravity: number;
  custom?: CustomAnimation;
}

// ---------------------------------------------------------------------------
// helpers

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function standStance(dims: BodyDims) {
  const w = dims.hipHalfWidth + 0.012 * dims.height;
  return { w, z: 0.01 * dims.height, y: dims.ankleY };
}

/** Max hips height so that a foot at `ankle` is reachable with knee slightly bent. */
function hipsReach(dims: BodyDims, ankle: THREE.Vector3, hipsXZ: THREE.Vector2, side: 'L' | 'R', slack = 0.985) {
  const s = side === 'L' ? 1 : -1;
  const L = (dims.thigh + dims.shin) * slack;
  const dx = ankle.x - (hipsXZ.x + s * dims.hipHalfWidth);
  const dz = ankle.z - hipsXZ.y;
  const h2 = L * L - dx * dx - dz * dz;
  return ankle.y + dims.hipJointDrop + Math.sqrt(Math.max(0, h2));
}

/** Periodic moving-average smoothing of a scalar function over [0,T). */
function periodicSmooth(fn: (t: number) => number, T: number, samples = 240, window = 0.08) {
  const raw = new Float64Array(samples);
  for (let i = 0; i < samples; i++) raw[i] = fn((i / samples) * T);
  const w = Math.max(1, Math.round((window / T) * samples));
  const sm = new Float64Array(samples);
  for (let i = 0; i < samples; i++) {
    let acc = 0;
    for (let k = -w; k <= w; k++) acc += raw[(i + k + samples) % samples];
    sm[i] = acc / (2 * w + 1);
  }
  return (t: number) => {
    const x = (((t / T) % 1) + 1) % 1 * samples;
    const i0 = Math.floor(x) % samples;
    const i1 = (i0 + 1) % samples;
    const f = x - Math.floor(x);
    return sm[i0] * (1 - f) + sm[i1] * f;
  };
}

function breathingScale(b: number, depth: number) {
  return v3(1 + 0.02 * depth * b, 1 + 0.025 * depth * b, 1 + 0.045 * depth * b);
}

// ---------------------------------------------------------------------------
// motion builders

function idle(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const T = 8;
  const st = standStance(dims);
  const H = dims.height;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    const w = Math.sin((TAU * t) / T);
    const br = 0.5 - 0.5 * Math.cos((TAU * t) / 4);
    p.hips.set(0.012 * H * w, dims.hipsY - 0.006 * H - 0.002 * H * Math.abs(w), 0);
    p.rot.hips = qd(1, 2 * Math.sin((TAU * t) / T + 0.6), -2.2 * w);
    p.rot.spine = qd(-1 - br * 1.2, 0, 1.2 * w);
    p.rot.chest = qd(-br * 1.5, -1.5 * Math.sin((TAU * t) / T + 0.6), 0.8 * w);
    p.rot.neck = qd(2, 0, 0);
    p.rot.head = qd(-1 + br, 7 * Math.sin((TAU * t) / T + 2.1), -0.5 * w);
    setRot(p, armPose('L', { abduct: 8 + br * 1.5, elbow: 12, raise: 2 + 1.5 * w, shrug: br * 1.5 }));
    setRot(p, armPose('R', { abduct: 8 + br * 1.5, elbow: 14, raise: 2 - 1.5 * w, shrug: br * 1.5 }));
    applyLeg(p, dims, 'L', v3(st.w, st.y, st.z), 0, deg(6));
    applyLeg(p, dims, 'R', v3(-st.w, st.y, st.z - 0.02 * H), 0, deg(-8));
    p.chestVolume = breathingScale(br, 0.6);
    p.eyelids = blink(t, [2.0, 6.1]);
    p.mouth = 0;
    return p;
  };
  return { mode: 'idle', duration: T, sample, forwardSpeed: 0, prop: 'none', contacts: [], gravity: ctx.gravity };
}

function blink(t: number, at: number[]) {
  let v = 0.12;
  for (const b of at) {
    const d = Math.abs(t - b);
    if (d < 0.09) v = Math.max(v, 1 - d / 0.09);
  }
  return v;
}

function breathing(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const T = 8;
  const st = standStance(dims);
  const H = dims.height;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    const b = 0.5 - 0.5 * Math.cos((TAU * t) / 4); // inhale 0..1
    p.hips.set(0, dims.hipsY - 0.006 * H + 0.002 * H * b, 0);
    p.rot.hips = qd(1, 0, 0);
    p.rot.spine = qd(-1.5 * b, 0, 0);
    p.rot.chest = qd(-4 * b, 0, 0);
    p.rot.neck = qd(2 - 1 * b, 0, 0);
    p.rot.head = qd(-3 * b, 0, 0);
    setRot(p, armPose('L', { abduct: 8 + 3 * b, elbow: 12, shrug: 5 * b }));
    setRot(p, armPose('R', { abduct: 8 + 3 * b, elbow: 12, shrug: 5 * b }));
    applyLeg(p, dims, 'L', v3(st.w, st.y, st.z), 0, deg(6));
    applyLeg(p, dims, 'R', v3(-st.w, st.y, st.z), 0, deg(-6));
    p.chestVolume = breathingScale(b, 1.6);
    p.eyelids = 0.45;
    p.mouth = 0.12 * (1 - b);
    return p;
  };
  return { mode: 'breathing', duration: T, sample, forwardSpeed: 0, prop: 'none', contacts: [], gravity: ctx.gravity };
}

/** Shared gait generator used by walking and running. */
function gait(
  ctx: ClipContext,
  opts: {
    mode: 'walking' | 'running';
    T: number;
    stride: number;
    stance: number;
    lift: number;
    heelKick: number;
    lean: number;
    armSwing: number;
    elbow: number;
    pelvisYaw: number;
    bob: number;
    slack: number;
  },
): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const { T, stride: S, stance: beta } = opts;
  const w = dims.hipHalfWidth + 0.004 * H;
  const half = (beta * S) / 2;
  const toeLever = dims.footLen - dims.heel;

  interface FootState {
    pos: THREE.Vector3;
    pitch: number;
    inStance: boolean;
    u: number;
  }

  const foot = (phase: number, side: 'L' | 'R'): FootState => {
    const s = side === 'L' ? 1 : -1;
    const ph = ((phase % 1) + 1) % 1;
    if (ph < beta) {
      const u = ph / beta;
      const z = half - u * beta * S;
      // heel strike: toes up, then flat, then heel rise to toe-off
      let pitch = 0;
      if (opts.mode === 'walking') {
        pitch = keys(u, [
          [0, deg(14)],
          [0.16, 0],
          [0.62, 0],
          [1, deg(-32)],
        ]);
      } else {
        pitch = keys(u, [
          [0, deg(4)],
          [0.2, 0],
          [0.5, 0],
          [1, deg(-38)],
        ]);
      }
      const y =
        pitch >= 0
          ? dims.ankleY * Math.cos(pitch) + dims.heel * Math.sin(pitch)
          : dims.ankleY * Math.cos(-pitch) + toeLever * Math.sin(-pitch);
      return { pos: v3(s * w, y, z), pitch, inStance: true, u };
    }
    const u = (ph - beta) / (1 - beta);
    const z = -half + smoother(u) * 2 * half + opts.heelKick * 0.25 * Math.sin(TAU * u) * -0.4;
    const kick = opts.heelKick * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u);
    const y = dims.ankleY + opts.lift * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.85)), 1.2) + kick;
    const pitch = keys(u, [
      [0, deg(-32)],
      [0.35, deg(-12)],
      [0.85, deg(8)],
      [1, opts.mode === 'walking' ? deg(14) : deg(4)],
    ]);
    return { pos: v3(s * w, y + toeLever * Math.max(0, Math.sin(-pitch)) * 0.3, z), pitch, inStance: false, u };
  };

  const baseY = dims.hipsY - 0.01 * H;
  // Hips height from the reach constraint of whichever feet are in stance.
  const hipsYRaw = (t: number) => {
    const ph = t / T;
    const fl = foot(ph, 'L');
    const fr = foot(ph + 0.5, 'R');
    const sway = 0.01 * H * Math.cos(TAU * (ph - 0.29));
    const xz = new THREE.Vector2(sway, 0);
    let y = baseY;
    if (fl.inStance) y = Math.min(y, hipsReach(dims, fl.pos, xz, 'L', opts.slack));
    if (fr.inStance) y = Math.min(y, hipsReach(dims, fr.pos, xz, 'R', opts.slack));
    if (!fl.inStance && !fr.inStance) {
      // flight phase (running): ballistic arc between the stance phases
      const flight = T * (0.5 - beta);
      const tf = (ph % 0.5) * T - beta * T; // time since take-off
      const g = Math.max(0.5, ctx.gravity);
      y = baseY - opts.bob + 0.5 * g * tf * (flight - tf);
    }
    if (opts.mode === 'running') {
      // compression at mid-stance
      const stanceU = fl.inStance ? fl.u : fr.inStance ? fr.u : -1;
      if (stanceU >= 0) y = Math.min(y, baseY - opts.bob * Math.sin(Math.PI * stanceU));
    }
    return y;
  };
  const hipsY = periodicSmooth(hipsYRaw, T, 360, opts.mode === 'walking' ? 0.06 : 0.04);

  const contacts: Contact[] = [
    { time: 0, side: 'L', kind: 'step' },
    { time: T / 2, side: 'R', kind: 'step' },
  ];

  const sample = (t: number) => {
    const p = neutralPose(dims);
    const ph = t / T;
    const c = Math.cos(TAU * ph);
    const sway = 0.01 * H * Math.cos(TAU * (ph - 0.29)) * (opts.mode === 'walking' ? 1 : 0.4);
    p.hips.set(sway, hipsY(t), 0);
    const yaw = -opts.pelvisYaw * c;
    const roll = 3 * Math.cos(TAU * (ph - 0.29)) * (opts.mode === 'walking' ? 1 : 0.5);
    p.rot.hips = qd(opts.lean * 0.4, yaw, roll);
    p.rot.spine = qd(opts.lean * 0.3, -yaw * 0.5, -roll * 0.6);
    p.rot.chest = qd(opts.lean * 0.3, -yaw * 0.9, -roll * 0.3);
    p.rot.neck = qd(-opts.lean * 0.4 + 2, -yaw * 0.3, 0);
    p.rot.head = qd(-opts.lean * 0.3, 0, -roll * 0.2);
    const swingL = -opts.armSwing * c;
    setRot(p, armPose('L', { raise: swingL, abduct: opts.mode === 'running' ? 12 : 9, elbow: opts.elbow + Math.max(0, swingL) * 0.5, twist: opts.mode === 'running' ? -10 : 0 }));
    setRot(p, armPose('R', { raise: -swingL, abduct: opts.mode === 'running' ? 12 : 9, elbow: opts.elbow + Math.max(0, -swingL) * 0.5, twist: opts.mode === 'running' ? -10 : 0 }));
    const fl = foot(ph, 'L');
    const fr = foot(ph + 0.5, 'R');
    applyLeg(p, dims, 'L', fl.pos, fl.pitch, deg(4));
    applyLeg(p, dims, 'R', fr.pos, fr.pitch, deg(-4));
    const br = 0.5 - 0.5 * Math.cos(TAU * ph * (opts.mode === 'running' ? 2 : 1));
    p.chestVolume = breathingScale(br, opts.mode === 'running' ? 1.2 : 0.5);
    p.eyelids = 0.12;
    p.mouth = opts.mode === 'running' ? 0.25 + 0.15 * br : 0;
    return p;
  };
  return {
    mode: opts.mode,
    duration: T,
    sample,
    forwardSpeed: S / T,
    prop: 'none',
    contacts,
    gravity: ctx.gravity,
  };
}

function walking(ctx: ClipContext) {
  const H = ctx.dims.height;
  return gait(ctx, {
    mode: 'walking',
    T: 1.12 - 0.08 * ctx.energy,
    stride: 0.66 * H,
    stance: 0.6,
    lift: 0.045 * H,
    heelKick: 0.02 * H,
    lean: 3,
    armSwing: 16 + 8 * ctx.energy,
    elbow: 16,
    pelvisYaw: 5,
    bob: 0.012 * H,
    slack: 0.992,
  });
}

function running(ctx: ClipContext) {
  const H = ctx.dims.height;
  return gait(ctx, {
    mode: 'running',
    T: 0.7 - 0.04 * ctx.energy,
    stride: 1.1 * H,
    stance: 0.34,
    lift: 0.075 * H,
    heelKick: 0.13 * H,
    lean: 8,
    armSwing: 34,
    elbow: 82,
    pelvisYaw: 8,
    bob: 0.028 * H,
    slack: 0.99,
  });
}

function jumping(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const st = standStance(dims);
  const g = Math.max(0.6, ctx.gravity);
  const jumpH = (0.28 + 0.14 * ctx.energy) * (H / 1.7);
  const v0 = Math.sqrt(2 * 9.81 * jumpH); // same leg push regardless of gravity
  const air = Math.min(4, (2 * v0) / g);
  const peak = Math.min((v0 * v0) / (2 * g), 3.5);
  const t0 = 0.35; // stand
  const t1 = t0 + 0.45; // crouch done
  const t2 = t1 + 0.16; // take-off
  const t3 = t2 + air; // land
  const t4 = t3 + 0.32; // absorb
  const t5 = t4 + 0.55; // rise
  const T = t5 + 0.35;
  const standY = dims.hipsY - 0.006 * H;
  const crouchY = standY - 0.13 * H;
  const takeY = standY + 0.02 * H;

  const sample = (t: number) => {
    const p = neutralPose(dims);
    let y = standY;
    let crouch = 0; // 0..1
    let armUp = 0; // -1 back .. 1 up
    let tuck = 0;
    if (t < t0) {
      y = standY;
    } else if (t < t1) {
      const u = smooth((t - t0) / (t1 - t0));
      y = mix(standY, crouchY, u);
      crouch = u;
      armUp = -u;
    } else if (t < t2) {
      const u = smooth((t - t1) / (t2 - t1));
      y = mix(crouchY, takeY, u);
      crouch = 1 - u;
      armUp = mix(-1, 1, u);
    } else if (t < t3) {
      const tau = t - t2;
      const yy = v0 * tau - 0.5 * g * tau * tau;
      y = takeY + Math.min(yy, peak);
      const u = tau / air;
      tuck = Math.sin(Math.PI * u);
      armUp = mix(1, 0.2, smooth(u));
    } else if (t < t4) {
      const u = (t - t3) / (t4 - t3);
      const e = Math.sin((Math.PI / 2) * u);
      y = mix(takeY, crouchY + 0.04 * H, e);
      crouch = e * 0.8;
      armUp = mix(0.2, -0.3, e);
    } else if (t < t5) {
      const u = smooth((t - t4) / (t5 - t4));
      y = mix(crouchY + 0.04 * H, standY, u);
      crouch = 0.8 * (1 - u);
      armUp = mix(-0.3, 0, u);
    }
    p.hips.set(0, y, -0.02 * H * crouch);
    p.rot.hips = qd(18 * crouch + 4 * tuck, 0, 0);
    p.rot.spine = qd(8 * crouch - 4 * Math.max(0, armUp), 0, 0);
    p.rot.chest = qd(6 * crouch - 3 * Math.max(0, armUp), 0, 0);
    p.rot.neck = qd(-12 * crouch, 0, 0);
    p.rot.head = qd(-6 * crouch - 4 * Math.max(0, armUp), 0, 0);
    const raise = armUp >= 0 ? armUp * 150 : armUp * 45;
    setRot(p, armPose('L', { raise, abduct: 12 + 10 * Math.max(0, armUp), elbow: 20 + 15 * crouch }));
    setRot(p, armPose('R', { raise, abduct: 12 + 10 * Math.max(0, armUp), elbow: 20 + 15 * crouch }));
    const airborne = t >= t2 && t < t3;
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const ground = v3(s * st.w, st.y, st.z);
      if (!airborne) {
        applyLeg(p, dims, side, ground, 0, s * deg(6));
      } else {
        const reach = dims.thigh + dims.shin;
        const hang = y - dims.hipJointDrop - reach * (0.97 - 0.32 * tuck);
        const ank = v3(s * st.w, Math.max(st.y, hang), st.z - 0.04 * H * tuck);
        applyLeg(p, dims, side, ank, deg(-25) * (1 - tuck) + deg(-10), s * deg(6));
      }
    }
    p.chestVolume = breathingScale(clamp01(armUp), 0.8);
    p.eyelids = 0.1;
    p.mouth = 0.1 * tuck;
    return p;
  };
  return {
    mode: 'jumping',
    duration: T,
    sample,
    forwardSpeed: 0,
    prop: 'none',
    contacts: [
      { time: t2, side: 'both', kind: 'takeoff' },
      { time: t3, side: 'both', kind: 'land' },
    ],
    gravity: ctx.gravity,
  };
}

function dancing(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const beat = 0.5; // 120 BPM
  const T = 8 * beat;
  const st = standStance(dims);
  const D = 0.16 * H;
  const e = ctx.energy;

  // foot x displacement timelines: [beat, value]
  const stepAt = (b: number, b0: number) => smoother(clamp01((b - b0) / 0.45));
  const footX = (side: 'L' | 'R', b: number) => {
    // L: +D at 0, -D at 3, -D at 5, +D at 6 ; R: +D at 1, -D at 2, -D at 4, +D at 7
    const seq = side === 'L' ? [[0, 1], [3, -1], [5, -1], [6, 1]] : [[1, 1], [2, -1], [4, -1], [7, 1]];
    let x = 0;
    for (const [b0, dir] of seq) x += dir * D * stepAt(b, b0);
    return x;
  };
  const footLift = (side: 'L' | 'R', b: number) => {
    const seq = side === 'L' ? [0, 3, 5, 6] : [1, 2, 4, 7];
    let l = 0;
    for (const b0 of seq) {
      const u = (b - b0) / 0.45;
      if (u > 0 && u < 1) l = Math.max(l, Math.sin(Math.PI * u));
    }
    return l * 0.05 * H;
  };

  const sample = (t: number) => {
    const p = neutralPose(dims);
    const b = t / beat;
    const bounce = 0.5 + 0.5 * Math.cos(TAU * b);
    const xl = st.w + footX('L', b);
    const xr = -st.w + footX('R', b);
    const center = (xl + xr) / 2;
    const swayX = 0.025 * H * Math.sin(Math.PI * b);
    const yaw = 14 * Math.sin((TAU * b) / 8) * (0.6 + 0.4 * e);
    p.hips.set(center + swayX, dims.hipsY - 0.02 * H - 0.022 * H * bounce * (0.7 + 0.5 * e), 0);
    p.rot.hips = qd(3, yaw, -6 * Math.sin(Math.PI * b));
    p.rot.spine = qd(2, -yaw * 0.4, 4 * Math.sin(Math.PI * b));
    p.rot.chest = qd(-2 + 3 * bounce, -yaw * 0.5, 3 * Math.sin(Math.PI * b + 0.6));
    p.rot.neck = qd(3, 0, 0);
    p.rot.head = qd(6 * bounce - 2, yaw * 0.3, -4 * Math.sin(Math.PI * b));
    // arms: phase A (beats 0-3.5) alternating waves, phase B (4-7.5) arms up V
    const up = smooth(clamp01((b - 3.5) / 1)) * (1 - smooth(clamp01((b - 7.3) / 0.7)));
    const altL = 0.5 + 0.5 * Math.sin(Math.PI * b);
    const altR = 1 - altL;
    const vSway = Math.sin(Math.PI * b);
    setRot(
      p,
      armPose('L', {
        raise: mix(15 + 45 * altL, 20, up),
        abduct: mix(20 + 30 * altL, 150 + 10 * vSway, up),
        elbow: mix(70 - 30 * altL, 20, up),
        twist: mix(-20, 0, up),
        wrist: 20 * Math.sin(TAU * b),
      }),
    );
    setRot(
      p,
      armPose('R', {
        raise: mix(15 + 45 * altR, 20, up),
        abduct: mix(20 + 30 * altR, 150 - 10 * vSway, up),
        elbow: mix(70 - 30 * altR, 20, up),
        twist: mix(-20, 0, up),
        wrist: -20 * Math.sin(TAU * b),
      }),
    );
    applyLeg(p, dims, 'L', v3(xl, st.y + footLift('L', b), st.z), 0, deg(8) + deg(yaw) * 0.4);
    applyLeg(p, dims, 'R', v3(xr, st.y + footLift('R', b), st.z), 0, deg(-8) + deg(yaw) * 0.4);
    p.chestVolume = breathingScale(bounce, 0.7);
    p.eyelids = blink(t, [1.3, 3.2]);
    p.mouth = 0.1 + 0.2 * up;
    return p;
  };
  const contacts: Contact[] = [];
  for (let i = 0; i < 8; i++) contacts.push({ time: i * beat + 0.45 * beat, side: [0, 3, 5, 6].includes(i) ? 'L' : 'R', kind: 'step' });
  return { mode: 'dancing', duration: T, sample, forwardSpeed: 0, prop: 'none', contacts, gravity: ctx.gravity };
}

function stairs(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const rise = 0.165;
  const run = 0.28;
  const T = 1.3 - 0.1 * ctx.energy;
  const beta = 0.56;
  const travel = beta * 2; // steps travelled during stance (2 steps per cycle)
  const zLand = 0.02 * H + (travel / 2) * run;
  const yLand = (travel / 2) * rise + dims.ankleY;
  const w = dims.hipHalfWidth + 0.006 * H;
  const toeLever = dims.footLen - dims.heel;
  const spec: StairsSpec = {
    rise,
    run,
    stepsPerCycle: 2,
    yLand,
    zLand,
    noseAhead: toeLever + 0.03,
    width: 1.1,
  };

  const foot = (phase: number, side: 'L' | 'R') => {
    const s = side === 'L' ? 1 : -1;
    const ph = ((phase % 1) + 1) % 1;
    if (ph < beta) {
      const u = ph / beta;
      const pitch = keys(u, [
        [0, 0],
        [0.7, 0],
        [1, deg(-22)],
      ]);
      const lift = toeLever * Math.sin(-pitch);
      return { pos: v3(s * w, yLand - u * travel * rise + lift, zLand - u * travel * run), pitch, stance: true };
    }
    const u = (ph - beta) / (1 - beta);
    const z0 = zLand - travel * run;
    const y0 = yLand - travel * rise;
    const z = mix(z0, zLand, smoother(u));
    const y = mix(y0, yLand, smooth(u)) + 0.11 * Math.sin(Math.PI * Math.pow(u, 0.8));
    const pitch = keys(u, [
      [0, deg(-22)],
      [0.5, deg(5)],
      [1, 0],
    ]);
    return { pos: v3(s * w, y, z), pitch, stance: false };
  };

  const meanY = dims.hipsY - 0.085 * H;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    const ph = t / T;
    const c = Math.cos(TAU * ph);
    const bob = 0.012 * H * Math.cos(TAU * 2 * (ph - 0.25));
    p.hips.set(0.008 * H * Math.cos(TAU * (ph - 0.3)), meanY + bob, 0.01 * H);
    p.rot.hips = qd(10, -4 * c, 2.5 * Math.cos(TAU * (ph - 0.3)));
    p.rot.spine = qd(4, 2 * c, -1.5 * Math.cos(TAU * (ph - 0.3)));
    p.rot.chest = qd(2, 3 * c, 0);
    p.rot.neck = qd(-6, 0, 0);
    p.rot.head = qd(-4, 0, 0);
    setRot(p, armPose('L', { raise: -12 * c, abduct: 10, elbow: 20 + 6 * Math.max(0, -c) }));
    setRot(p, armPose('R', { raise: 12 * c, abduct: 10, elbow: 20 + 6 * Math.max(0, c) }));
    const fl = foot(ph, 'L');
    const fr = foot(ph + 0.5, 'R');
    applyLeg(p, dims, 'L', fl.pos, fl.pitch, deg(3));
    applyLeg(p, dims, 'R', fr.pos, fr.pitch, deg(-3));
    p.chestVolume = breathingScale(0.5 - 0.5 * Math.cos(TAU * ph), 0.9);
    p.eyelids = 0.12;
    p.mouth = 0.05;
    return p;
  };
  return {
    mode: 'stairs',
    duration: T,
    sample,
    forwardSpeed: (2 * run) / T,
    prop: 'stairs',
    stairs: spec,
    contacts: [
      { time: 0, side: 'L', kind: 'step' },
      { time: T / 2, side: 'R', kind: 'step' },
    ],
    gravity: ctx.gravity,
  };
}

function bending(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const st = standStance(dims);
  const T = 5;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    const b = keys(t, [
      [0, 0],
      [0.6, 0],
      [2.0, 1],
      [2.8, 1],
      [4.2, 0],
      [5, 0],
    ]);
    const hipPitch = 58 * b;
    const spineP = 16 * b;
    const chestP = 12 * b;
    p.hips.set(0, dims.hipsY - 0.006 * H - 0.12 * H * b, -0.1 * H * b);
    p.rot.hips = qd(hipPitch, 0, 0);
    p.rot.spine = qd(spineP, 0, 0);
    p.rot.chest = qd(chestP, 0, 0);
    p.rot.neck = qd(-14 * b, 0, 0);
    p.rot.head = qd(-10 * b, 0, 0);
    const trunk = hipPitch + spineP + chestP;
    const reach = 0.5 + 0.5 * Math.sin(TAU * t * 0.8) * b * 0.1;
    setRot(p, armPose('L', { raise: trunk * 0.92 * b + 2, abduct: 8, elbow: 12 + 6 * reach, wrist: 10 * b }));
    setRot(p, armPose('R', { raise: trunk * 0.92 * b + 2, abduct: 8, elbow: 12 + 6 * reach, wrist: 10 * b }));
    applyLeg(p, dims, 'L', v3(st.w, st.y, st.z), 0, deg(6));
    applyLeg(p, dims, 'R', v3(-st.w, st.y, st.z), 0, deg(-6));
    p.chestVolume = breathingScale(0.5 - 0.5 * Math.cos((TAU * t) / 2.5), 0.8);
    p.eyelids = blink(t, [0.4, 3.6]);
    p.mouth = 0;
    return p;
  };
  return { mode: 'bending', duration: T, sample, forwardSpeed: 0, prop: 'none', contacts: [], gravity: ctx.gravity };
}

function leaning(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const st = standStance(dims);
  const T = 6;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    // l > 0 lean to the character's right (-X), l < 0 lean left
    const l = keys(t, [
      [0, 0],
      [0.3, 0],
      [1.3, 1],
      [2.3, 1],
      [3.0, 0],
      [3.3, 0],
      [4.3, -1],
      [5.3, -1],
      [6, 0],
    ]);
    p.hips.set(0.035 * H * l, dims.hipsY - 0.008 * H - 0.008 * H * Math.abs(l), 0);
    p.rot.hips = qd(0, 0, -4 * l);
    p.rot.spine = qd(0, 0, 13 * l);
    p.rot.chest = qd(0, 4 * l, 12 * l);
    p.rot.neck = qd(0, 0, 4 * l);
    p.rot.head = qd(0, 0, -2 * l);
    const overL = clamp01(l); // left arm overhead when leaning right
    const overR = clamp01(-l);
    setRot(p, armPose('L', { abduct: mix(8, 165, overL), elbow: mix(12, 35, overL) + 4 * overR, raise: 6 * overL }));
    setRot(p, armPose('R', { abduct: mix(8, 165, overR), elbow: mix(12, 35, overR) + 4 * overL, raise: 6 * overR }));
    applyLeg(p, dims, 'L', v3(st.w + 0.02 * H, st.y, st.z), 0, deg(6));
    applyLeg(p, dims, 'R', v3(-st.w - 0.02 * H, st.y, st.z), 0, deg(-6));
    p.chestVolume = breathingScale(Math.abs(l), 1);
    p.eyelids = 0.15;
    p.mouth = 0;
    return p;
  };
  return { mode: 'leaning', duration: T, sample, forwardSpeed: 0, prop: 'none', contacts: [], gravity: ctx.gravity };
}

function sitting(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const k = H / 1.7;
  const chair: ChairSpec = { seatHeight: 0.46 * k, seatZ: -0.3 * k, seatDepth: 0.46 * k, seatWidth: 0.5 * k };
  const T = 9;
  const st = standStance(dims);
  const footZ = 0.08 * H;
  const seatedY = chair.seatHeight + 0.085 * k;
  const seatedZ = chair.seatZ + 0.04 * k;
  const standY = dims.hipsY - 0.008 * H;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    const s = keys(t, [
      [0, 0],
      [0.6, 0],
      [2.3, 1],
      [6.8, 1],
      [8.4, 0],
      [9, 0],
    ]);
    // forward trunk lean peaks mid-transition
    const trans = Math.sin(Math.PI * clamp01(s)) * (s > 0 && s < 1 ? 1 : 0);
    const seatedBreath = 0.5 - 0.5 * Math.cos((TAU * t) / 4.5);
    p.hips.set(0, mix(standY, seatedY, s), mix(0, seatedZ, smooth(s)));
    p.rot.hips = qd(mix(0, -6, s) + 38 * trans, 0, 0);
    p.rot.spine = qd(6 * trans + 2 * s, 0, 0);
    p.rot.chest = qd(4 * trans - 2 * seatedBreath * s, 3 * Math.sin((TAU * t) / 9) * s, 0);
    p.rot.neck = qd(-10 * trans + 3 * s, 0, 0);
    p.rot.head = qd(-6 * trans, 8 * Math.sin((TAU * t) / 4.5) * s, 0);
    setRot(p, armPose('L', { raise: mix(4, 38, s) - 20 * trans, abduct: 10 + 6 * trans, elbow: mix(14, 48, s) }));
    setRot(p, armPose('R', { raise: mix(4, 38, s) - 20 * trans, abduct: 10 + 6 * trans, elbow: mix(14, 48, s) }));
    applyLeg(p, dims, 'L', v3(st.w + 0.01 * H * s, st.y, footZ), 0, deg(6));
    applyLeg(p, dims, 'R', v3(-st.w - 0.01 * H * s, st.y, footZ), 0, deg(-6));
    p.chestVolume = breathingScale(seatedBreath, 0.8);
    p.eyelids = blink(t, [1.0, 4.4, 7.6]);
    p.mouth = 0;
    return p;
  };
  return { mode: 'sitting', duration: T, sample, forwardSpeed: 0, prop: 'chair', chair, contacts: [], gravity: ctx.gravity };
}

function sleeping(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const H = dims.height;
  const bed: BedSpec = { top: 0.5, length: 2.1, width: 1.05, centerZ: -0.06 * H };
  const T = 10;
  const back = dims.hipR * dims.torsoDepth * 0.95;
  const sample = (t: number) => {
    const p = neutralPose(dims);
    const br = 0.5 - 0.5 * Math.cos((TAU * t) / 5);
    p.hips.set(0, bed.top + back + 0.002 * H * br, 0);
    p.rot.hips = q(-Math.PI / 2 + deg(1.5), 0, 0);
    p.rot.spine = qd(-1 - 1.2 * br, 0, 0);
    p.rot.chest = qd(-1.5 * br, 0, 0);
    p.rot.neck = qd(14, 0, 0);
    p.rot.head = qd(4, 10 * Math.sin((TAU * t) / T), 0);
    setRot(p, armPose('L', { raise: 34, abduct: 10, elbow: 82, pronate: -60, twist: 0 }));
    setRot(p, armPose('R', { raise: -2, abduct: 14, elbow: 10, twist: 0 }));
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      p.rot[`upperLeg${side}`] = qd(5, 0, s * 4);
      p.rot[`lowerLeg${side}`] = qd(4, 0, 0);
      p.rot[`foot${side}`] = qd(18, s * 10, 0);
    }
    p.chestVolume = breathingScale(br, 1.3);
    p.eyelids = 1;
    p.mouth = 0.05;
    return p;
  };
  return { mode: 'sleeping', duration: T, sample, forwardSpeed: 0, prop: 'bed', bed, contacts: [], gravity: ctx.gravity };
}

export const DEFAULT_CUSTOM: CustomAnimation = {
  name: 'Wave & greet',
  duration: 4,
  keys: [
    { time: 0, rotations: { upperArmR: [0, 0, -8], lowerArmR: [-12, 0, 0] }, hipsOffset: [0, 0, 0] },
    { time: 1, rotations: { upperArmR: [-10, 0, -150], lowerArmR: [-30, 0, 0], head: [0, -10, 4] }, hipsOffset: [-0.02, 0, 0] },
    { time: 1.5, rotations: { upperArmR: [-10, 0, -150], lowerArmR: [-60, 0, 0], head: [0, -10, 4] }, hipsOffset: [-0.02, 0, 0] },
    { time: 2, rotations: { upperArmR: [-10, 0, -150], lowerArmR: [-25, 0, 0], head: [0, -10, 4] }, hipsOffset: [-0.02, 0, 0] },
    { time: 2.5, rotations: { upperArmR: [-10, 0, -150], lowerArmR: [-60, 0, 0], head: [-4, -8, 2] }, hipsOffset: [-0.02, 0, 0] },
    { time: 3.2, rotations: { upperArmR: [-20, 0, -30], lowerArmR: [-40, 0, 0], chest: [8, 0, 0], head: [10, 0, 0] }, hipsOffset: [0, -0.02, 0] },
    { time: 4, rotations: { upperArmR: [0, 0, -8], lowerArmR: [-12, 0, 0] }, hipsOffset: [0, 0, 0] },
  ],
};

function custom(ctx: ClipContext): MotionDefinition {
  const { dims } = ctx;
  const anim = ctx.custom && ctx.custom.keys.length > 0 ? ctx.custom : DEFAULT_CUSTOM;
  const T = Math.max(0.5, anim.duration);
  const st = standStance(dims);
  const sorted = [...anim.keys].sort((a, b) => a.time - b.time);
  const boneSet = new Set<string>();
  for (const k of sorted) for (const b of Object.keys(k.rotations)) boneSet.add(b);
  const legBones = new Set(['upperLegL', 'lowerLegL', 'footL', 'upperLegR', 'lowerLegR', 'footR']);
  const usesLegs = [...boneSet].some((b) => legBones.has(b));

  const sample = (t: number) => {
    const p = neutralPose(dims);
    setRot(p, armPose('L', { abduct: 8, elbow: 12 }));
    setRot(p, armPose('R', { abduct: 8, elbow: 12 }));
    // find segment
    let i1 = sorted.findIndex((k) => k.time >= t);
    if (i1 === -1) i1 = sorted.length - 1;
    const i0 = Math.max(0, i1 - 1);
    const k0 = sorted[i0];
    const k1 = sorted[i1];
    const u = k1.time === k0.time ? 1 : smoother(clamp01((t - k0.time) / (k1.time - k0.time)));
    for (const b of boneSet) {
      const r0 = k0.rotations[b] ?? [0, 0, 0];
      const r1 = k1.rotations[b] ?? [0, 0, 0];
      const qa = qd(...r0);
      const qb = qd(...r1);
      if (!k0.rotations[b] && !k1.rotations[b]) continue;
      // bones absent from a key keep the default pose for that key
      const base = p.rot[b as keyof typeof p.rot] ?? new THREE.Quaternion();
      const a = k0.rotations[b] ? qa : base.clone();
      const c = k1.rotations[b] ? qb : base.clone();
      p.rot[b as keyof typeof p.rot] = a.slerp(c, u);
    }
    const ho = k0.hipsOffset.map((v, j) => mix(v, k1.hipsOffset[j], u));
    p.hips.set(ho[0], dims.hipsY - 0.006 * dims.height + ho[1], ho[2]);
    if (!usesLegs) {
      applyLeg(p, dims, 'L', v3(st.w, st.y, st.z), 0, deg(6));
      applyLeg(p, dims, 'R', v3(-st.w, st.y, st.z), 0, deg(-6));
    }
    p.chestVolume = breathingScale(0.5 - 0.5 * Math.cos((TAU * t) / T), 0.6);
    p.eyelids = 0.12;
    p.mouth = 0;
    return p;
  };
  return { mode: 'custom', duration: T, sample, forwardSpeed: 0, prop: 'none', contacts: [], gravity: ctx.gravity };
}

const BUILDERS: Record<MotionMode, (ctx: ClipContext) => MotionDefinition> = {
  idle,
  breathing,
  walking,
  running,
  jumping,
  dancing,
  stairs,
  bending,
  leaning,
  sitting,
  sleeping,
  custom,
};

export function buildMotion(mode: MotionMode, ctx: ClipContext): MotionDefinition {
  return BUILDERS[mode](ctx);
}
