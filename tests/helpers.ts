import * as THREE from 'three';
import { buildRig, computeDims, BONE_NAMES, type Rig } from '../src/engine/avatar/rig';
import { getCharacter } from '../src/engine/avatar/characters';
import type { PoseFrame } from '../src/engine/motion/poseKit';

export function makeRig(id = 'aria'): Rig {
  return buildRig(computeDims(getCharacter(id)));
}

export function applyPose(rig: Rig, pose: PoseFrame) {
  rig.hips.position.copy(pose.hips);
  for (const b of BONE_NAMES) {
    const q = pose.rot[b];
    rig[b].quaternion.copy(q ?? new THREE.Quaternion());
  }
  rig.root.updateMatrixWorld(true);
}

export function worldPos(o: THREE.Object3D) {
  return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
}
