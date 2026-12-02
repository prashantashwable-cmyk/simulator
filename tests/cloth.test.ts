import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ClothSystem, DEFAULT_STEP, REF_DT, gridTopology, stiffnessForStep, type ClothStepParams } from '../src/engine/cloth/ClothSystem';
import { buildGarment, updatePinTargets, syncPartGeometry } from '../src/engine/cloth/garments';
import { BodyColliders } from '../src/engine/cloth/bodyColliders';
import { buildMotion } from '../src/engine/motion/clips';
import { computeDims } from '../src/engine/avatar/rig';
import { CHARACTERS } from '../src/engine/avatar/characters';
import { applyPose, makeRig } from './helpers';

function sheet(U = 12, V = 12, size = 1) {
  const s = new ClothSystem(U * V);
  const p = new Float32Array(U * V * 3);
  for (let v = 0; v < V; v++)
    for (let u = 0; u < U; u++) {
      const i = (v * U + u) * 3;
      p[i] = (u / (U - 1) - 0.5) * size;
      p[i + 1] = 2;
      p[i + 2] = (v / (V - 1)) * size;
    }
  s.setPositions(p);
  const t = gridTopology(U, V, false);
  s.setConstraints(t.cons);
  s.setFaces(t.faces);
  for (let u = 0; u < U; u++) s.pin(u); // pin first row
  return s;
}

const params = (o: Partial<ClothStepParams> = {}): ClothStepParams => ({ ...DEFAULT_STEP, wind: new THREE.Vector3(), frameAccel: new THREE.Vector3(), colliders: [], ...o });

describe('ClothSystem', () => {
  it('hangs under gravity, stays stable and keeps pins fixed', () => {
    const s = sheet();
    for (let i = 0; i < 600; i++) s.step(1 / 120, params({ groundY: -10 }));
    expect(s.hasNaN()).toBe(false);
    // pinned row unchanged
    expect(s.pos[1]).toBeCloseTo(2, 5);
    // free edge fell below pinned row
    const last = (s.n - 1) * 3;
    expect(s.pos[last + 1]).toBeLessThan(1.2);
    // settles (low residual speed) with limited stretch
    expect(s.meanSpeed(1 / 120)).toBeLessThan(0.05);
    expect(s.lastMaxStrain).toBeLessThan(0.08);
  });

  it('zero gravity leaves the sheet in place', () => {
    const s = sheet();
    for (let i = 0; i < 200; i++) s.step(1 / 120, params({ gravity: 0, groundY: -10 }));
    expect(s.pos[(s.n - 1) * 3 + 1]).toBeCloseTo(2, 3);
  });

  it('pushes particles out of capsule and sphere colliders', () => {
    const s = sheet(10, 10, 0.6);
    const col = { type: 'sphere' as const, c: new THREE.Vector3(0, 1.75, 0.3), r: 0.2 };
    for (let i = 0; i < 400; i++) s.step(1 / 120, params({ colliders: [col], collisionMargin: 0.01, groundY: -10 }));
    let minD = Infinity;
    for (let i = 0; i < s.n; i++) minD = Math.min(minD, new THREE.Vector3().fromArray(s.pos, i * 3).distanceTo(col.c));
    expect(minD).toBeGreaterThan(0.2 - 0.005);
  });

  it('wind pushes cloth downwind and heavier fabric is pushed less', () => {
    const disp = (mass: number) => {
      const s = sheet();
      for (let i = 0; i < 480; i++) s.step(1 / 120, params({ wind: new THREE.Vector3(0, 0, 6), arealMass: mass, groundY: -10 }));
      let z = 0;
      for (let i = 0; i < s.n; i++) z += s.pos[i * 3 + 2];
      return z / s.n;
    };
    const light = disp(0.15);
    const heavy = disp(1.5);
    expect(light).toBeGreaterThan(0.1);
    expect(light).toBeGreaterThan(heavy);
  });

  it('frame acceleration (inertia) swings the cloth opposite to the acceleration', () => {
    const s = sheet();
    for (let i = 0; i < 300; i++) s.step(1 / 120, params({ groundY: -10 }));
    for (let i = 0; i < 30; i++) s.step(1 / 120, params({ frameAccel: new THREE.Vector3(0, 0, -8), groundY: -10 }));
    const last = (s.n - 1) * 3;
    expect(s.pos[last + 2]).toBeLessThan(0.05);
  });

  it('bending stiffness changes the drape (flexibility)', () => {
    const tip = (bend: number) => {
      const s = new ClothSystem(20);
      const p = new Float32Array(60);
      for (let i = 0; i < 20; i++) p[i * 3] = i * 0.05;
      s.setPositions(p);
      const cons: [number, number, 0 | 1 | 2][] = [];
      for (let i = 0; i < 19; i++) cons.push([i, i + 1, 0]);
      for (let i = 0; i < 18; i++) cons.push([i, i + 2, 2]);
      s.setConstraints(cons);
      s.pin(0);
      s.pin(1);
      for (let i = 0; i < 300; i++) s.step(1 / 120, params({ bendStiffness: bend, groundY: -10, iterations: 12 }));
      return s.pos[19 * 3 + 1];
    };
    // stiffer fabric droops less
    expect(tip(0.9)).toBeGreaterThan(tip(0.01));
  });

  it('stiffness remap leaves the reference step unchanged and keeps rigid/off constraints as they are', () => {
    for (const k of [0, 0.05, 0.4, 0.7, 1]) expect(stiffnessForStep(k, REF_DT)).toBeCloseTo(k, 10);
    expect(stiffnessForStep(1, 1 / 480)).toBe(1);
    expect(stiffnessForStep(0, 1 / 30)).toBe(0);
    // smaller steps need softer per-step stiffness, larger steps stiffer
    expect(stiffnessForStep(0.5, 1 / 240)).toBeLessThan(0.5);
    expect(stiffnessForStep(0.5, 1 / 60)).toBeGreaterThan(0.5);
  });

  it('elastic fabric hangs about the same at slow motion, normal speed and low frame rates', () => {
    // Before the timestep remap this sheet dropped 1.016 m at 1/240 s steps,
    // 1.061 m at 1/120 and 1.230 m at 1/60: fabric changed material with playback speed.
    const drop = (sub: number) => {
      const s = sheet(14, 14);
      const P = params({ groundY: -10, iterations: 12, stretchStiffness: 0.7, compressStiffness: 0.35, shearStiffness: 0.5, bendStiffness: 0.05 });
      for (let i = 0, n = Math.round(5 / sub); i < n; i++) s.step(sub, P);
      let y = 0;
      for (let u = 0; u < 14; u++) y += s.pos[(s.n - 14 + u) * 3 + 1];
      return 2 - y / 14;
    };
    const ref = drop(REF_DT);
    expect(Math.abs(drop(1 / 240) - ref)).toBeLessThan(0.03);
    expect(Math.abs(drop(1 / 60) - ref)).toBeLessThan(0.06);
  });

  it('friction does not depend on quality tier or collision sensitivity', () => {
    // a free patch sliding down a 25° ramp
    const slide = (iterations: number, collisionEvery: number) => {
      const s = new ClothSystem(64);
      const p = new Float32Array(64 * 3);
      for (let v = 0; v < 8; v++)
        for (let u = 0; u < 8; u++) {
          const i = (v * 8 + u) * 3;
          p[i] = (u / 7 - 0.5) * 0.3;
          p[i + 1] = 0.62;
          p[i + 2] = (v / 7) * 0.3;
        }
      s.setPositions(p);
      const t = gridTopology(8, 8, false);
      s.setConstraints(t.cons);
      s.setFaces(t.faces);
      const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(25));
      const box = { type: 'box' as const, center: new THREE.Vector3(0, 0, 0.15), half: new THREE.Vector3(2, 0.5, 2), rot, invRot: rot.clone().invert() };
      const P = params({ groundY: -10, iterations, collisionEvery, colliders: [box], friction: 0.3 });
      const com = () => {
        const c = new THREE.Vector3();
        for (let i = 0; i < s.n; i++) c.add(new THREE.Vector3().fromArray(s.pos, i * 3));
        return c.divideScalar(s.n);
      };
      for (let i = 0; i < 36; i++) s.step(REF_DT, P);
      const a = com();
      for (let i = 0; i < 180; i++) s.step(REF_DT, P);
      return a.distanceTo(com());
    };
    const lowTierLooseCollisions = slide(6, 3);
    const highTierTightCollisions = slide(12, 1);
    // it does slide, and by the same amount (was 0.125 m vs 0.075 m)
    expect(highTierTightCollisions).toBeGreaterThan(0.03);
    expect(Math.abs(lowTierLooseCollisions - highTierTightCollisions)).toBeLessThan(0.005);
  });
});

describe('garments on a moving avatar', () => {
  for (const kind of ['saree', 'dress', 'sportswear', 'lehenga'] as const) {
    it(`${kind} simulates a walking cycle without exploding or tunnelling`, () => {
      const ch = CHARACTERS[0];
      const rig = makeRig(ch.id);
      const def = buildMotion('walking', { dims: computeDims(ch), energy: 0.5, gravity: 9.81 });
      applyPose(rig, def.sample(0));
      const g = buildGarment(rig, { kind, primary: '#c2185b', accent: '#d4af37', resolution: 0 });
      const cols = new BodyColliders(rig);
      const rootInv = new THREE.Matrix4();
      const dt = 1 / 60;
      for (let f = 0; f < 150; f++) {
        applyPose(rig, def.sample((f * dt) % def.duration));
        cols.update(1.05);
        for (const p of g.parts) updatePinTargets(p, rootInv);
        for (let sub = 0; sub < 2; sub++)
          for (const p of g.parts)
            p.sys.step(dt / 2, params({ colliders: cols.colliders, wind: new THREE.Vector3(0, 0, -def.forwardSpeed), arealMass: 0.35 }), (sub + 1) / 2);
      }
      for (const p of g.parts) {
        expect(p.sys.hasNaN()).toBe(false);
        syncPartGeometry(p);
        // bounded: nothing flew away
        let maxR = 0;
        for (let i = 0; i < p.sys.n; i++) maxR = Math.max(maxR, Math.hypot(p.sys.pos[i * 3], p.sys.pos[i * 3 + 2]));
        expect(maxR).toBeLessThan(1.2);
        expect(p.sys.lastMaxStrain).toBeLessThan(0.6);
      }
      g.dispose();
    });
  }
});
