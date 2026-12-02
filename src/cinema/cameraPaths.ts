import type { Shot } from './types';

export type Vec3 = [number, number, number];

export interface CameraSample {
  position: Vec3;
  target: Vec3;
  /** vertical field of view in degrees (9:18 sensor, 24.89 mm tall) */
  fov: number;
  /** focus distance in metres */
  focus: number;
  /** f-number */
  aperture: number;
  /** roll in radians */
  roll: number;
}

export interface SubjectInfo {
  /** ground position of the actor root */
  position: Vec3;
  height: number;
  /** heading in degrees */
  facing: number;
  /** live head position (follows sway, jumps and bends) */
  head?: Vec3;
}

const SENSOR_H = 24.89;
export const lensToFov = (mm: number) => (2 * Math.atan(SENSOR_H / (2 * mm)) * 180) / Math.PI;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const deg = (d: number) => (d * Math.PI) / 180;

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

function noise(t: number, seed: number, f: number) {
  return Math.sin(t * f + seed * 17.3) * 0.55 + Math.sin(t * f * 2.13 + seed * 5.1) * 0.3 + Math.sin(t * f * 4.7 + seed * 11.9) * 0.15;
}

/**
 * Evaluates the cinematic camera for a shot at time t (seconds from the shot
 * start). Pure function: used by the browser renderer, the storyboard and
 * the unit tests.
 */
export function sampleCamera(shot: Shot, t: number, subject: (characterId: string) => SubjectInfo | undefined): CameraSample {
  const cam = shot.camera;
  const u = smooth(t / Math.max(0.001, shot.duration));
  const ids = shot.actors.map((a) => a.characterId);
  const focusId = cam.focusOn ?? ids[0];
  const main = subject(focusId) ?? { position: [0, 0, 0] as Vec3, height: 1.7, facing: 0 };
  let tx = main.position[0];
  let tz = main.position[2];
  let H = main.height;
  if (shot.type === 'two-shot' || shot.type === 'establishing' || shot.type === 'wide') {
    const all = ids.map(subject).filter((x): x is SubjectInfo => !!x);
    if (all.length) {
      tx = all.reduce((a, s) => a + s.position[0], 0) / all.length;
      tz = all.reduce((a, s) => a + s.position[2], 0) / all.length;
      H = all.reduce((a, s) => a + s.height, 0) / all.length;
    }
  }
  let az = cam.azimuth;
  let el = cam.elevation;
  let dist = cam.distance;
  let th = cam.targetHeight;
  switch (cam.move) {
    case 'dolly-in':
      dist *= 1.18 - 0.26 * u;
      break;
    case 'dolly-out':
      dist *= 0.92 + 0.33 * u;
      break;
    case 'push-in':
      dist *= 1.06 - 0.12 * u;
      break;
    case 'tracking':
      az += -6 + 12 * u;
      break;
    case 'crane-up':
      el += -4 + 30 * u;
      th += 0.15 * u;
      break;
    case 'crane-down':
      el += 26 - 30 * u;
      break;
    case 'drone':
      dist *= 1.25 - 0.4 * u;
      el += 8 - 14 * u;
      az += 20 * u;
      break;
    case 'orbit':
      az += 100 * u;
      break;
    default:
      break;
  }
  let ty = (main.position[1] ?? 0) + H * th;
  if (main.head && shot.type !== 'two-shot' && shot.type !== 'establishing' && shot.type !== 'wide') {
    // frame the live body: blend from the root towards the head by framing height
    const k = Math.min(1, th / 0.93);
    tx = tx + (main.head[0] - tx) * k;
    tz = tz + (main.head[2] - tz) * k;
    ty = main.position[1] + (main.head[1] - main.position[1]) * k;
  }
  const target: Vec3 = [tx, ty, tz];
  let position: Vec3;
  if (shot.type === 'over-shoulder') {
    // behind the listener's shoulder, looking at the speaker
    const listenerId = ids.find((i) => i !== focusId);
    const L = listenerId ? subject(listenerId) : undefined;
    if (L) {
      const dx = L.position[0] - tx;
      const dz = L.position[2] - tz;
      const len = Math.hypot(dx, dz) || 1;
      const nx = dx / len;
      const nz = dz / len;
      // perpendicular towards the camera side (+Z)
      let px = -nz;
      let pz = nx;
      if (pz < 0) {
        px = -px;
        pz = -pz;
      }
      position = [L.position[0] + nx * 0.7 + px * 0.42, L.position[1] + L.height * 0.88, L.position[2] + nz * 0.7 + pz * 0.42];
    } else {
      position = [tx + Math.sin(deg(az)) * dist, target[1], tz + Math.cos(deg(az)) * dist];
    }
  } else {
    const horiz = Math.cos(deg(el)) * dist;
    position = [tx + Math.sin(deg(az)) * horiz, target[1] + Math.sin(deg(el)) * dist, tz + Math.cos(deg(az)) * horiz];
  }
  // handheld micro-motion (deterministic per shot)
  let roll = 0;
  if (cam.handheld > 0 || cam.move === 'handheld') {
    const a = (cam.move === 'handheld' ? 0.6 : 0) + cam.handheld;
    const s = hash(shot.id);
    position = [position[0] + noise(t, s, 1.1) * 0.025 * a, position[1] + noise(t, s + 1, 1.3) * 0.02 * a, position[2] + noise(t, s + 2, 0.9) * 0.02 * a];
    roll = noise(t, s + 3, 0.8) * deg(0.8) * a;
  }
  position[1] = Math.max(0.15, position[1]);
  // focus (with rack focus to a second subject mid-shot)
  const dTo = (p: Vec3) => Math.hypot(p[0] - position[0], p[1] - position[1], p[2] - position[2]);
  let focus = dTo(target);
  if (cam.rackTo) {
    const R = subject(cam.rackTo);
    if (R) {
      const rt: Vec3 = [R.position[0], R.position[1] + R.height * th, R.position[2]];
      const k = smooth((t / shot.duration - 0.45) / 0.2);
      focus = focus * (1 - k) + dTo(rt) * k;
    }
  }
  return { position, target, fov: lensToFov(cam.lensMm), focus, aperture: cam.aperture, roll };
}

/** Signed angle (deg) of the camera around the subject, used by the 180° rule QA. */
export function cameraSide(sample: CameraSample, axisA: Vec3, axisB: Vec3) {
  const ax = axisB[0] - axisA[0];
  const az = axisB[2] - axisA[2];
  const cx = sample.position[0] - axisA[0];
  const cz = sample.position[2] - axisA[2];
  return Math.sign(ax * cz - az * cx);
}
