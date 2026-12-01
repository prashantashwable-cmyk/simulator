import * as THREE from 'three';
import { BONE_NAMES } from '../avatar/rig';
import type { MotionDefinition } from './clips';
import type { PoseFrame } from './poseKit';

export const BAKE_FPS = 30;

/**
 * Samples a procedural motion definition into a THREE.AnimationClip that the
 * AnimationMixer can play, crossfade and scrub. Every clip animates the same
 * full set of tracks so crossfades between any two modes are clean.
 */
export function bakeClip(def: MotionDefinition, fps = BAKE_FPS): THREE.AnimationClip {
  const frames = Math.max(2, Math.round(def.duration * fps));
  const times = new Float32Array(frames + 1);
  const samples: PoseFrame[] = [];
  for (let i = 0; i <= frames; i++) {
    const t = (i / frames) * def.duration;
    times[i] = t;
    // last sample equals the first so loops are seamless
    samples.push(def.sample(i === frames ? 0 : t));
  }

  const tracks: THREE.KeyframeTrack[] = [];
  const hipsVals = new Float32Array((frames + 1) * 3);
  samples.forEach((s, i) => s.hips.toArray(hipsVals, i * 3));
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hipsVals));

  for (const bone of BONE_NAMES) {
    const vals = new Float32Array((frames + 1) * 4);
    const prev = new THREE.Quaternion();
    samples.forEach((s, i) => {
      const qq = (s.rot[bone] ?? new THREE.Quaternion()).clone().normalize();
      // keep hemisphere continuity for clean interpolation
      if (i > 0 && prev.dot(qq) < 0) qq.set(-qq.x, -qq.y, -qq.z, -qq.w);
      prev.copy(qq);
      qq.toArray(vals, i * 4);
    });
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, vals));
  }

  const chest = new Float32Array((frames + 1) * 3);
  const mouth = new Float32Array((frames + 1) * 3);
  const lids = new Float32Array((frames + 1) * 3);
  samples.forEach((s, i) => {
    (s.chestVolume ?? new THREE.Vector3(1, 1, 1)).toArray(chest, i * 3);
    const m = s.mouth ?? 0;
    mouth.set([1, 0.25 + 1.6 * m, 1], i * 3);
    const l = s.eyelids ?? 0.12;
    lids.set([1, Math.max(0.06, l), 1], i * 3);
  });
  tracks.push(new THREE.VectorKeyframeTrack('chestVolume.scale', times, chest));
  tracks.push(new THREE.VectorKeyframeTrack('mouth.scale', times, mouth));
  tracks.push(new THREE.VectorKeyframeTrack('eyelids.scale', times, lids));

  const clip = new THREE.AnimationClip(def.mode, def.duration, tracks);
  clip.userData = {
    mode: def.mode,
    forwardSpeed: def.forwardSpeed,
    prop: def.prop,
    stairs: def.stairs,
    chair: def.chair,
    bed: def.bed,
    contacts: def.contacts,
    gravity: def.gravity,
  };
  return clip;
}
