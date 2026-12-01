import * as THREE from 'three';
import { BONE_NAMES, type BodyDims, type BoneName } from '../avatar/rig';

/** A full-body pose sample in rig-local space. */
export interface PoseFrame {
  hips: THREE.Vector3;
  rot: Partial<Record<BoneName, THREE.Quaternion>>;
  /** optional shape-node scales */
  chestVolume?: THREE.Vector3;
  mouth?: number; // 0 closed .. 1 open
  eyelids?: number; // 0 open .. 1 closed
}

const DEG = Math.PI / 180;
export const deg = (d: number) => d * DEG;

const _e = new THREE.Euler();
/** Quaternion from euler angles in radians (default order XYZ). */
export function q(x = 0, y = 0, z = 0, order: THREE.EulerOrder = 'XYZ'): THREE.Quaternion {
  _e.set(x, y, z, order);
  return new THREE.Quaternion().setFromEuler(_e);
}
/** Quaternion from euler angles in degrees. */
export function qd(x = 0, y = 0, z = 0, order: THREE.EulerOrder = 'XYZ'): THREE.Quaternion {
  return q(x * DEG, y * DEG, z * DEG, order);
}

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

export interface ArmPose {
  /** forward raise (shoulder flexion), degrees */
  raise?: number;
  /** sideways raise (abduction), degrees */
  abduct?: number;
  /** twist about the arm axis, degrees */
  twist?: number;
  /** elbow flexion, degrees */
  elbow?: number;
  /** forearm twist, degrees */
  pronate?: number;
  /** wrist flexion, degrees */
  wrist?: number;
  /** clavicle shrug (up), degrees */
  shrug?: number;
}

/** Forward-kinematic arm helper. */
export function armPose(side: 'L' | 'R', p: ArmPose): Partial<Record<BoneName, THREE.Quaternion>> {
  const s = side === 'L' ? 1 : -1;
  const upper = new THREE.Quaternion()
    .setFromAxisAngle(Z, s * deg(p.abduct ?? 8))
    .multiply(new THREE.Quaternion().setFromAxisAngle(X, -deg(p.raise ?? 0)))
    .multiply(qd(0, s * (p.twist ?? 0), 0));
  const lower = qd(-(p.elbow ?? 10), s * (p.pronate ?? 0), 0);
  const hand = qd(-(p.wrist ?? 0), 0, s * 4);
  const shoulder = qd(0, 0, s * (p.shrug ?? 0));
  return {
    [`shoulder${side}`]: shoulder,
    [`upperArm${side}`]: upper,
    [`lowerArm${side}`]: lower,
    [`hand${side}`]: hand,
  } as Partial<Record<BoneName, THREE.Quaternion>>;
}

export interface LegIKResult {
  upper: THREE.Quaternion;
  lower: THREE.Quaternion;
  foot: THREE.Quaternion;
  /** distance shortfall when the target was out of reach (m) */
  reachError: number;
}

const _t = new THREE.Vector3();
const _d = new THREE.Vector3();
const _hj = new THREE.Vector3();
const _qi = new THREE.Quaternion();

/**
 * Analytic two-bone leg IK.
 * @param ankleTarget ankle position in rig-root space
 * @param footPitch foot pitch in root space, radians (positive = toes up)
 * @param footYaw foot yaw in root space, radians
 */
export function legIK(
  dims: BodyDims,
  hipsPos: THREE.Vector3,
  hipsQuat: THREE.Quaternion,
  side: 'L' | 'R',
  ankleTarget: THREE.Vector3,
  footPitch = 0,
  footYaw = 0,
): LegIKResult {
  const s = side === 'L' ? 1 : -1;
  const L1 = dims.thigh;
  const L2 = dims.shin;
  _hj.set(s * dims.hipHalfWidth, -dims.hipJointDrop, 0);
  _qi.copy(hipsQuat).invert();
  _t.copy(ankleTarget).sub(hipsPos).applyQuaternion(_qi);
  _d.copy(_t).sub(_hj);

  const roll = Math.atan2(_d.x, -_d.y);
  // rotate d by -roll about Z so it lies in the sagittal (YZ) plane
  const c = Math.cos(-roll);
  const sn = Math.sin(-roll);
  const dx = _d.x * c - _d.y * sn;
  const dy = _d.x * sn + _d.y * c;
  const dz = _d.z;
  void dx;
  const rawDist = Math.hypot(dy, dz);
  const maxReach = (L1 + L2) * 0.9995;
  const dist = THREE.MathUtils.clamp(rawDist, Math.abs(L1 - L2) + 1e-3, maxReach);
  const pitch = Math.atan2(dz, -dy);
  const cosA = THREE.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
  const cosK = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
  const alpha = Math.acos(cosA);
  const kneeFlex = Math.PI - Math.acos(cosK);
  const thighFwd = pitch + alpha;

  const upper = new THREE.Quaternion()
    .setFromAxisAngle(Z, roll)
    .multiply(new THREE.Quaternion().setFromAxisAngle(X, -thighFwd));
  const lower = new THREE.Quaternion().setFromAxisAngle(X, kneeFlex);

  // foot: desired root-space orientation, expressed relative to the shin
  const desired = q(-footPitch, footYaw, 0, 'YXZ');
  const shinWorld = hipsQuat.clone().multiply(upper).multiply(lower);
  const foot = shinWorld.invert().multiply(desired);

  return { upper, lower, foot, reachError: Math.max(0, rawDist - maxReach) };
}

/** Writes the IK result for one leg into the pose. */
export function applyLeg(
  pose: PoseFrame,
  dims: BodyDims,
  side: 'L' | 'R',
  ankle: THREE.Vector3,
  footPitch = 0,
  footYaw = 0,
) {
  const hq = pose.rot.hips ?? new THREE.Quaternion();
  const r = legIK(dims, pose.hips, hq, side, ankle, footPitch, footYaw);
  pose.rot[`upperLeg${side}`] = r.upper;
  pose.rot[`lowerLeg${side}`] = r.lower;
  pose.rot[`foot${side}`] = r.foot;
  return r;
}

/** A neutral pose: everything identity, hips at rest height. */
export function neutralPose(dims: BodyDims): PoseFrame {
  const rot: Partial<Record<BoneName, THREE.Quaternion>> = {};
  for (const b of BONE_NAMES) rot[b] = new THREE.Quaternion();
  return { hips: new THREE.Vector3(0, dims.hipsY, 0), rot };
}

/** Merge partial bone rotations into a pose. */
export function setRot(pose: PoseFrame, parts: Partial<Record<BoneName, THREE.Quaternion>>) {
  for (const [k, v] of Object.entries(parts)) pose.rot[k as BoneName] = v as THREE.Quaternion;
}

/** Smooth periodic helpers */
export const TAU = Math.PI * 2;
export const smooth = (x: number) => x * x * (3 - 2 * x);
export const smoother = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Piecewise-linear interpolation over [t, value] pairs with smoothstep easing. */
export function keys(t: number, pts: [number, number][]): number {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [t0, v0] = pts[i - 1];
      const [t1, v1] = pts[i];
      const u = smoother((t - t0) / Math.max(1e-6, t1 - t0));
      return v0 + (v1 - v0) * u;
    }
  }
  return pts[pts.length - 1][1];
}
