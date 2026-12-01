import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildMotion } from '../src/engine/motion/clips';
import { bakeClip } from '../src/engine/motion/bake';
import { legIK } from '../src/engine/motion/poseKit';
import { MOTION_MODES } from '../src/engine/types';
import { computeDims, BONE_NAMES } from '../src/engine/avatar/rig';
import { CHARACTERS } from '../src/engine/avatar/characters';
import { applyPose, makeRig, worldPos } from './helpers';

describe('leg IK', () => {
  it('places the ankle exactly on reachable targets', () => {
    const rig = makeRig('maya');
    const d = rig.dims;
    const hips = new THREE.Vector3(0.02, d.hipsY - 0.05, 0.01);
    const hq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.15, -0.05));
    for (const target of [
      new THREE.Vector3(0.1, d.ankleY, 0.2),
      new THREE.Vector3(0.12, 0.2, -0.15),
      new THREE.Vector3(0.05, d.ankleY + 0.1, 0.05),
    ]) {
      const r = legIK(d, hips, hq, 'L', target);
      rig.hips.position.copy(hips);
      rig.hips.quaternion.copy(hq);
      rig.upperLegL.quaternion.copy(r.upper);
      rig.lowerLegL.quaternion.copy(r.lower);
      rig.root.updateMatrixWorld(true);
      const ankle = worldPos(rig.footL);
      expect(ankle.distanceTo(target)).toBeLessThan(1e-3);
      expect(r.reachError).toBe(0);
    }
  });
});

describe('motion library', () => {
  for (const mode of MOTION_MODES) {
    for (const ch of [CHARACTERS[0], CHARACTERS[2]]) {
      it(`${mode} (${ch.id}) produces valid, grounded poses`, () => {
        const dims = computeDims(ch);
        const def = buildMotion(mode, { dims, energy: ch.energy, gravity: 9.81 });
        expect(def.duration).toBeGreaterThan(0.3);
        const rig = makeRig(ch.id);
        let minFootY = Infinity;
        for (let i = 0; i <= 60; i++) {
          const t = (i / 60) * def.duration;
          const pose = def.sample(t);
          for (const b of BONE_NAMES) {
            const qq = pose.rot[b]!;
            expect(Number.isFinite(qq.x + qq.y + qq.z + qq.w)).toBe(true);
          }
          applyPose(rig, pose);
          const fl = worldPos(rig.footL).y;
          const fr = worldPos(rig.footR).y;
          minFootY = Math.min(minFootY, fl, fr);
        }
        if (mode !== 'sleeping' && mode !== 'stairs') {
          // ankles should never sink below ~ground level
          expect(minFootY).toBeGreaterThan(dims.ankleY * 0.6);
        }
      });
    }
  }

  it('gait feet stay planted on the scrolling floor during stance', () => {
    const ch = CHARACTERS[1];
    const dims = computeDims(ch);
    for (const mode of ['walking', 'running'] as const) {
      const def = buildMotion(mode, { dims, energy: ch.energy, gravity: 9.81 });
      const rig = makeRig(ch.id);
      // during early stance of the left foot the ankle should move at -forwardSpeed
      const T = def.duration;
      const t0 = T * 0.15 * (mode === 'walking' ? 1 : 0.5);
      const t1 = t0 + T * 0.1;
      applyPose(rig, def.sample(t0));
      const a0 = worldPos(rig.footL);
      applyPose(rig, def.sample(t1));
      const a1 = worldPos(rig.footL);
      const v = (a1.z - a0.z) / (t1 - t0);
      expect(v).toBeCloseTo(-def.forwardSpeed, 0);
      expect(Math.abs(a1.y - a0.y)).toBeLessThan(0.02);
    }
  });

  it('jump airtime follows gravity', () => {
    const dims = computeDims(CHARACTERS[0]);
    const earth = buildMotion('jumping', { dims, energy: 0.5, gravity: 9.81 });
    const moon = buildMotion('jumping', { dims, energy: 0.5, gravity: 1.62 });
    expect(moon.duration).toBeGreaterThan(earth.duration + 0.5);
    const air = (d: typeof earth) => d.contacts[1].time - d.contacts[0].time;
    expect(air(moon) / air(earth)).toBeGreaterThan(4);
  });

  it('bakes every mode into a looping AnimationClip with all tracks', () => {
    const dims = computeDims(CHARACTERS[0]);
    for (const mode of MOTION_MODES) {
      const clip = bakeClip(buildMotion(mode, { dims, energy: 0.5, gravity: 9.81 }));
      expect(clip.tracks.length).toBe(BONE_NAMES.length + 4);
      expect(clip.validate()).toBe(true);
      const hips = clip.tracks[0];
      const n = hips.values.length;
      // seamless loop: first and last samples identical
      expect(hips.values[0]).toBeCloseTo(hips.values[n - 3], 5);
      expect(hips.values[1]).toBeCloseTo(hips.values[n - 2], 5);
    }
  });
});
