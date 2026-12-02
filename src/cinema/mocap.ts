import * as THREE from 'three';
import { buildRig, computeDims, type Rig } from '../engine/avatar/rig';
import type { CharacterSpec, CustomAnimation, KeyPose } from '../engine/types';

/**
 * FreeMoCap import: retargets MediaPipe-style 3D landmarks (FreeMoCap's
 * `mediapipe_body_3d_xyz.csv`, columns `<landmark>_x/_y/_z`) onto the AIEC
 * rig and returns a Custom animation (keyframed joint rotations).
 */
export const LANDMARKS = ['nose', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'] as const;
export type Landmark = (typeof LANDMARKS)[number];
export type Frame = Record<Landmark, THREE.Vector3>;

export interface MocapOptions {
  /** 'z-up' (FreeMoCap default) or 'y-up' */
  up?: 'z-up' | 'y-up';
  /** units of the CSV per metre (FreeMoCap writes millimetres) */
  unitsPerMetre?: number;
  fps?: number;
  /** keyframe every N frames */
  step?: number;
}

export function parseFreeMocapCsv(csv: string, opts: MocapOptions = {}): Frame[] {
  const lines = csv.trim().split(/\r?\n/);
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  const scale = 1 / (opts.unitsPerMetre ?? 1000);
  const frames: Frame[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map(Number);
    const f = {} as Frame;
    let ok = true;
    for (const lm of LANDMARKS) {
      const [x, y, z] = ['x', 'y', 'z'].map((a) => cells[idx(`${lm}_${a}`)]);
      if (![x, y, z].every(Number.isFinite)) {
        ok = false;
        break;
      }
      // convert to the rig frame: Y up, character facing +Z
      f[lm] = opts.up === 'y-up' ? new THREE.Vector3(x, y, z).multiplyScalar(scale) : new THREE.Vector3(x, z, -y).multiplyScalar(scale);
    }
    if (ok) frames.push(f);
  }
  if (!frames.length) throw new Error('No complete landmark frames found (expected columns like left_shoulder_x, …)');
  return frames;
}

const mid = (a: THREE.Vector3, b: THREE.Vector3) => a.clone().add(b).multiplyScalar(0.5);
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const r1 = (v: number) => Math.round(THREE.MathUtils.radToDeg(v) * 10) / 10;

/** Solve one frame into local bone rotations on `rig` (mutates the rig pose). */
function solveFrame(rig: Rig, f: Frame, groundY: number, scale: number) {
  const d = rig.dims;
  const hipC = mid(f.left_hip, f.right_hip);
  const shC = mid(f.left_shoulder, f.right_shoulder);
  // pelvis frame: x = towards the character's left (+X), y = up the spine
  const xAxis = f.left_hip.clone().sub(f.right_hip).normalize();
  const yAxis = shC.clone().sub(hipC).normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  const xOrtho = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
  const hipsQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xOrtho, yAxis, zAxis));
  rig.hips.quaternion.copy(hipsQ);
  rig.hips.position.set(hipC.x * scale, (hipC.y - groundY) * scale + d.ankleY * 0, hipC.z * scale);
  for (const b of ['spine', 'chest', 'neck', 'head', 'shoulderL', 'shoulderR', 'handL', 'handR', 'footL', 'footR'] as const) rig[b].quaternion.identity();
  rig.root.updateMatrixWorld(true);
  // head nod from shoulders → nose
  const headDir = f.nose.clone().sub(shC).normalize();
  const neckWorld = new THREE.Quaternion();
  rig.neck.parent!.getWorldQuaternion(neckWorld);
  rig.neck.quaternion.setFromUnitVectors(UP, headDir.clone().applyQuaternion(neckWorld.clone().invert()));
  const aim = (bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    rig.root.updateMatrixWorld(true);
    const parentQ = new THREE.Quaternion();
    bone.parent!.getWorldQuaternion(parentQ);
    const dir = to.clone().sub(from).normalize().applyQuaternion(parentQ.invert());
    bone.quaternion.setFromUnitVectors(DOWN, dir);
  };
  aim(rig.upperArmL, f.left_shoulder, f.left_elbow);
  aim(rig.lowerArmL, f.left_elbow, f.left_wrist);
  aim(rig.upperArmR, f.right_shoulder, f.right_elbow);
  aim(rig.lowerArmR, f.right_elbow, f.right_wrist);
  aim(rig.upperLegL, f.left_hip, f.left_knee);
  aim(rig.lowerLegL, f.left_knee, f.left_ankle);
  aim(rig.upperLegR, f.right_hip, f.right_knee);
  aim(rig.lowerLegR, f.right_knee, f.right_ankle);
  rig.root.updateMatrixWorld(true);
}

export function retargetToCustom(frames: Frame[], spec: CharacterSpec, opts: MocapOptions = {}): CustomAnimation {
  const rig = buildRig(computeDims(spec));
  const fps = opts.fps ?? 30;
  const step = Math.max(1, opts.step ?? Math.round(fps / 10));
  // scale capture to the character by leg length
  const f0 = frames[0];
  const capLeg = f0.left_hip.distanceTo(f0.left_knee) + f0.left_knee.distanceTo(f0.left_ankle);
  const scale = (rig.dims.thigh + rig.dims.shin) / Math.max(1e-6, capLeg);
  const groundY = Math.min(...frames.map((f) => Math.min(f.left_ankle.y, f.right_ankle.y))) - rig.dims.ankleY / scale;
  const keys: KeyPose[] = [];
  const e = new THREE.Euler();
  for (let i = 0; i < frames.length; i += step) {
    solveFrame(rig, frames[i], groundY, scale);
    const rotations: KeyPose['rotations'] = {};
    for (const b of ['hips', 'neck', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR', 'upperLegL', 'lowerLegL', 'upperLegR', 'lowerLegR'] as const) {
      e.setFromQuaternion(rig[b].quaternion, 'XYZ');
      rotations[b] = [r1(e.x), r1(e.y), r1(e.z)];
    }
    const rest = rig.dims.hipsY - 0.006 * rig.dims.height;
    keys.push({ time: Math.round((i / fps) * 1000) / 1000, rotations, hipsOffset: [rig.hips.position.x, rig.hips.position.y - rest, rig.hips.position.z].map((v) => Math.round(v * 1000) / 1000) as [number, number, number] });
  }
  return { name: 'FreeMoCap capture', duration: Math.max(0.5, (frames.length - 1) / fps), keys };
}
