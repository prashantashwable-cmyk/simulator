import * as THREE from 'three';
import type { Rig } from '../avatar/rig';
import type { Collider } from './ClothSystem';

interface CapsuleDef {
  id: string;
  a: { bone: THREE.Object3D; local: THREE.Vector3 };
  b: { bone: THREE.Object3D; local: THREE.Vector3 };
  r: number;
}
interface SphereDef {
  id: string;
  c: { bone: THREE.Object3D; local: THREE.Vector3 };
  r: number;
}

/**
 * Body collision proxies for cloth/hair (and the Rapier kinematic bodies).
 * Positions are recomputed from the bone world matrices every step.
 */
export class BodyColliders {
  readonly capsules: CapsuleDef[] = [];
  readonly spheres: SphereDef[] = [];
  readonly colliders: Collider[] = [];
  private byId = new Map<string, Collider>();
  scale = 1;
  /** collider centres at the previous and current update, for per-substep interpolation */
  private from: THREE.Vector3[] = [];
  private to: THREE.Vector3[] = [];
  private hasPrev = false;

  constructor(rig: Rig) {
    const d = rig.dims;
    const H = d.height;
    const o = new THREE.Vector3();
    const cap = (id: string, ba: THREE.Object3D, la: THREE.Vector3, bb: THREE.Object3D, lb: THREE.Vector3, r: number) =>
      this.capsules.push({ id, a: { bone: ba, local: la }, b: { bone: bb, local: lb }, r });
    const pr = d.hipR * d.torsoDepth;
    cap('pelvis', rig.hips, new THREE.Vector3(d.hipR - pr, -0.012 * H, 0), rig.hips, new THREE.Vector3(-(d.hipR - pr), -0.012 * H, 0), pr);
    const wr = d.waistR * d.torsoDepth;
    cap('belly', rig.spine, new THREE.Vector3(d.waistR - wr, 0.02 * H, 0), rig.spine, new THREE.Vector3(-(d.waistR - wr), 0.02 * H, 0), wr);
    const cr = d.chestR * d.torsoDepth;
    cap('chest', rig.chest, new THREE.Vector3(d.chestR - cr, 0.045 * H, 0), rig.chest, new THREE.Vector3(-(d.chestR - cr), 0.045 * H, 0), cr);
    cap('shoulders', rig.upperArmL, o.clone(), rig.upperArmR, o.clone(), d.upperArmR * 1.25);
    cap('neck', rig.neck, new THREE.Vector3(0, -0.01 * H, 0), rig.head, new THREE.Vector3(0, 0.01 * H, 0), d.neckR);
    for (const s of ['L', 'R'] as const) {
      cap(`thigh${s}`, rig[`upperLeg${s}`], o.clone(), rig[`lowerLeg${s}`], o.clone(), (d.thighR + d.kneeR) * 0.5);
      cap(`shin${s}`, rig[`lowerLeg${s}`], o.clone(), rig[`foot${s}`], o.clone(), d.calfR * 0.95);
      cap(`foot${s}`, rig[`foot${s}`], new THREE.Vector3(0, -d.ankleY * 0.5, -d.heel), rig[`foot${s}`], new THREE.Vector3(0, -d.ankleY * 0.5, d.footLen - d.heel), d.ankleY * 0.55);
      cap(`upperArm${s}`, rig[`upperArm${s}`], o.clone(), rig[`lowerArm${s}`], o.clone(), d.upperArmR);
      cap(`foreArm${s}`, rig[`lowerArm${s}`], o.clone(), rig[`hand${s}`], o.clone(), d.foreArmR);
      cap(`hand${s}`, rig[`hand${s}`], o.clone(), rig[`hand${s}`], new THREE.Vector3(0, -d.hand * 0.75, 0), d.wristR * 1.2);
    }
    this.spheres.push({ id: 'head', c: { bone: rig.head, local: new THREE.Vector3(0, 0.84 * d.headR, 0.04 * d.headR) }, r: d.headR * 0.98 });

    for (const c of this.capsules) {
      const col: Collider = { type: 'capsule', a: new THREE.Vector3(), b: new THREE.Vector3(), r: c.r };
      this.colliders.push(col);
      this.byId.set(c.id, col);
    }
    for (const s of this.spheres) {
      const col: Collider = { type: 'sphere', c: new THREE.Vector3(), r: s.r };
      this.colliders.push(col);
      this.byId.set(s.id, col);
    }
  }

  /**
   * Update positions from bone matrices, expressed in rig-root space
   * (pass the inverse of the root's world matrix). Call after updateMatrixWorld.
   */
  update(radiusScale = 1, rootInv?: THREE.Matrix4) {
    this.scale = radiusScale;
    // remember where the colliders were, so substeps can sweep them instead of
    // teleporting a whole frame of motion (matters at 2x playback / low fps)
    const pts = this.points();
    if (this.to.length !== pts.length) {
      this.from = pts.map((p) => p.clone());
      this.to = pts.map((p) => p.clone());
    }
    for (let i = 0; i < pts.length; i++) this.from[i].copy(this.to[i]);
    let k = 0;
    for (const c of this.capsules) {
      const col = this.colliders[k++] as Extract<Collider, { type: 'capsule' }>;
      col.a.copy(c.a.local).applyMatrix4(c.a.bone.matrixWorld);
      col.b.copy(c.b.local).applyMatrix4(c.b.bone.matrixWorld);
      if (rootInv) {
        col.a.applyMatrix4(rootInv);
        col.b.applyMatrix4(rootInv);
      }
      col.r = c.r * radiusScale;
    }
    for (const s of this.spheres) {
      const col = this.colliders[k++] as Extract<Collider, { type: 'sphere' }>;
      col.c.copy(s.c.local).applyMatrix4(s.c.bone.matrixWorld);
      if (rootInv) col.c.applyMatrix4(rootInv);
      col.r = s.r * radiusScale;
    }
    for (let i = 0; i < pts.length; i++) this.to[i].copy(pts[i]);
    this.hasPrev = true;
  }

  /**
   * Places the colliders at fraction `alpha` (0..1) between the previous and the
   * current update. `interpolate(1)` restores the current pose.
   */
  interpolate(alpha: number) {
    if (!this.hasPrev) return;
    const pts = this.points();
    for (let i = 0; i < pts.length; i++) pts[i].lerpVectors(this.from[i], this.to[i], alpha);
  }

  /** the live collider points (capsule ends, sphere centres) in a stable order */
  private points(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (const c of this.colliders) {
      if (c.type === 'capsule') out.push(c.a, c.b);
      else if (c.type === 'sphere') out.push(c.c);
    }
    return out;
  }

  get(id: string) {
    return this.byId.get(id);
  }

  /** Subset by id (e.g. hair only needs head/neck/shoulders/chest). */
  subset(ids: string[]): Collider[] {
    return ids.map((i) => this.byId.get(i)).filter((c): c is Collider => !!c);
  }
}
