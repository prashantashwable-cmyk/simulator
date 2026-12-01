import * as THREE from 'three';
import type { CharacterSpec } from '../types';

/**
 * Skeleton definition shared by the avatar mesh builder, the procedural clip
 * builders, the cloth colliders and the motion-capture retargeter.
 *
 * Conventions (rest pose, all bone rotations = identity):
 *  - Y is up, the character faces +Z, the character's left side is +X.
 *  - Legs and arms hang along -Y from their joints; the spine points +Y.
 *  - Leg/arm forward swing = negative X rotation, knee flexion = +X,
 *    elbow flexion = -X, spine/neck forward bend = +X.
 */
export const BONE_NAMES = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulderL',
  'upperArmL',
  'lowerArmL',
  'handL',
  'shoulderR',
  'upperArmR',
  'lowerArmR',
  'handR',
  'upperLegL',
  'lowerLegL',
  'footL',
  'upperLegR',
  'lowerLegR',
  'footR',
] as const;
export type BoneName = (typeof BONE_NAMES)[number];

/** Extra animatable (non-skeletal) nodes. */
export const SHAPE_NODES = ['chestVolume', 'mouth', 'eyelids'] as const;
export type ShapeNode = (typeof SHAPE_NODES)[number];

export interface BodyDims {
  height: number;
  /** pelvis-centre height in the rest pose */
  hipsY: number;
  hipHalfWidth: number;
  hipJointDrop: number;
  thigh: number;
  shin: number;
  ankleY: number;
  footLen: number;
  heel: number;
  spineLen: number;
  chestLen: number;
  neckLen: number;
  headLen: number;
  clavicleX: number;
  clavicleY: number;
  shoulderHalf: number;
  upperArm: number;
  foreArm: number;
  hand: number;
  // girths (radii, metres)
  waistR: number;
  hipR: number;
  chestR: number;
  thighR: number;
  kneeR: number;
  calfR: number;
  ankleR: number;
  upperArmR: number;
  foreArmR: number;
  wristR: number;
  neckR: number;
  headR: number;
  /** torso depth/width ratio */
  torsoDepth: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function computeDims(spec: Pick<CharacterSpec, 'height' | 'frame' | 'build' | 'proportions'>): BodyDims {
  const H = spec.height;
  const pr = spec.proportions;
  const ps = THREE.MathUtils.clamp(pr?.shoulders ?? 1, 0.85, 1.15);
  const pw = THREE.MathUtils.clamp(pr?.waist ?? 1, 0.85, 1.15);
  const ph = THREE.MathUtils.clamp(pr?.hips ?? 1, 0.85, 1.15);
  const f = THREE.MathUtils.clamp(spec.frame, 0, 1);
  const b = THREE.MathUtils.clamp(spec.build, 0, 1);
  const limb = 0.92 + 0.22 * b;
  return {
    height: H,
    hipsY: 0.55 * H,
    hipHalfWidth: lerp(0.05, 0.058, f) * H * (0.5 + 0.5 * ph),
    hipJointDrop: 0.03 * H,
    thigh: 0.236 * H,
    shin: 0.245 * H,
    ankleY: 0.039 * H,
    footLen: 0.145 * H,
    heel: 0.028 * H,
    spineLen: 0.055 * H,
    chestLen: 0.11 * H,
    neckLen: 0.125 * H,
    headLen: 0.045 * H,
    clavicleX: 0.022 * H,
    clavicleY: 0.098 * H,
    shoulderHalf: lerp(0.128, 0.112, f) * H * (0.96 + 0.08 * b) * ps,
    upperArm: 0.186 * H,
    foreArm: 0.146 * H,
    hand: 0.105 * H,
    waistR: lerp(0.078, 0.066, f) * H * (0.95 + 0.1 * b) * pw,
    hipR: lerp(0.088, 0.1, f) * H * ph,
    chestR: lerp(0.104, 0.092, f) * H * (0.95 + 0.12 * b),
    thighR: lerp(0.047, 0.054, f) * H * limb,
    kneeR: 0.03 * H * limb,
    calfR: lerp(0.032, 0.031, f) * H * limb,
    ankleR: 0.018 * H,
    upperArmR: lerp(0.029, 0.025, f) * H * limb,
    foreArmR: lerp(0.023, 0.02, f) * H * limb,
    wristR: 0.015 * H,
    neckR: lerp(0.032, 0.027, f) * H,
    headR: 0.064 * H,
    torsoDepth: lerp(0.68, 0.72, f),
  };
}

export type Rig = Record<BoneName, THREE.Object3D> & {
  root: THREE.Object3D;
  shapes: Record<ShapeNode, THREE.Object3D>;
  dims: BodyDims;
};

/**
 * Builds the bone hierarchy (plain Object3D nodes, named so that
 * THREE.AnimationMixer PropertyBindings like `hips.quaternion` resolve).
 */
export function buildRig(dims: BodyDims): Rig {
  const make = (name: string, parent: THREE.Object3D | null, x = 0, y = 0, z = 0) => {
    const o = new THREE.Group();
    o.name = name;
    o.position.set(x, y, z);
    parent?.add(o);
    return o;
  };
  const root = make('avatarRoot', null);
  const hips = make('hips', root, 0, dims.hipsY, 0);
  const spine = make('spine', hips, 0, dims.spineLen, 0);
  const chest = make('chest', spine, 0, dims.chestLen, 0);
  const neck = make('neck', chest, 0, dims.neckLen, 0);
  const head = make('head', neck, 0, dims.headLen, 0);

  const bones: Partial<Record<BoneName, THREE.Object3D>> = { hips, spine, chest, neck, head };
  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const shoulder = make(`shoulder${side}`, chest, s * dims.clavicleX, dims.clavicleY, -0.004 * dims.height);
    const upperArm = make(`upperArm${side}`, shoulder, s * (dims.shoulderHalf - dims.clavicleX), 0, 0);
    const lowerArm = make(`lowerArm${side}`, upperArm, 0, -dims.upperArm, 0);
    const hand = make(`hand${side}`, lowerArm, 0, -dims.foreArm, 0);
    const upperLeg = make(`upperLeg${side}`, hips, s * dims.hipHalfWidth, -dims.hipJointDrop, 0);
    const lowerLeg = make(`lowerLeg${side}`, upperLeg, 0, -dims.thigh, 0);
    const foot = make(`foot${side}`, lowerLeg, 0, -dims.shin, 0);
    bones[`shoulder${side}`] = shoulder;
    bones[`upperArm${side}`] = upperArm;
    bones[`lowerArm${side}`] = lowerArm;
    bones[`hand${side}`] = hand;
    bones[`upperLeg${side}`] = upperLeg;
    bones[`lowerLeg${side}`] = lowerLeg;
    bones[`foot${side}`] = foot;
  }
  const chestVolume = make('chestVolume', chest);
  const mouth = make('mouth', head, 0, dims.headR * 0.42, dims.headR * 0.86);
  const eyelids = make('eyelids', head, 0, dims.headR * 0.95, dims.headR * 0.8);

  return {
    ...(bones as Record<BoneName, THREE.Object3D>),
    root,
    shapes: { chestVolume, mouth, eyelids },
    dims,
  };
}

/** Rest-pose local position of each bone (used by clip builders for hips). */
export function restHipsPosition(dims: BodyDims): THREE.Vector3 {
  return new THREE.Vector3(0, dims.hipsY, 0);
}

/** Total leg length from hip joint to ground with straight leg. */
export function legLength(dims: BodyDims): number {
  return dims.thigh + dims.shin + dims.ankleY;
}
