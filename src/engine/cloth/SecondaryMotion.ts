import * as THREE from 'three';
import { ClothSystem, REF_DT, chainTopology, type ClothStepParams, type Collider } from './ClothSystem';
import type { AvatarVisual } from '../avatar/AvatarBuilder';

/**
 * Secondary motion: hair strands (ponytail / braid) and jhumka earrings,
 * simulated as PBD ropes with weak shape memory, colliding with the head,
 * neck, shoulders and back.
 */

export interface SecondaryParams {
  /** 0 = stiff hair, 1 = loose and flowing */
  hairSway: number;
  /** 0 = rigid, 1 = free swinging earrings */
  jewelrySway: number;
  /** relative mass of hair/jewellery (affects wind response) */
  mass: number;
  /** 0..1 collision softness (friction/bounce) */
  softness: number;
  bodyCollision: boolean;
  realisticDeformation: boolean;
}

export const DEFAULT_SECONDARY: SecondaryParams = {
  hairSway: 0.55,
  jewelrySway: 0.6,
  mass: 1,
  softness: 0.5,
  bodyCollision: true,
  realisticDeformation: true,
};

class StrandMesh {
  geometry = new THREE.BufferGeometry();
  mesh: THREE.Mesh;
  private radial = 10;
  constructor(
    private count: number,
    private radiusAt: (s: number) => number,
    material: THREE.Material,
  ) {
    const vc = count * this.radial;
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vc * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vc * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < count - 1; i++)
      for (let r = 0; r < this.radial; r++) {
        const a = i * this.radial + r;
        const b = i * this.radial + ((r + 1) % this.radial);
        const c = a + this.radial;
        const d = b + this.radial;
        idx.push(a, c, b, b, c, d);
      }
    this.geometry.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
  }

  update(points: THREE.Vector3[]) {
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    const nor = this.geometry.attributes.normal as THREE.BufferAttribute;
    const n = this.count;
    let normal = new THREE.Vector3(1, 0, 0);
    const tangent = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      tangent.subVectors(b, a).normalize();
      // parallel transport of the normal
      normal = tmp.copy(normal).sub(tangent.clone().multiplyScalar(normal.dot(tangent))).normalize();
      if (normal.lengthSq() < 0.5) normal.set(0, 0, 1).cross(tangent).normalize();
      binormal.crossVectors(tangent, normal);
      const r = this.radiusAt(i / (n - 1));
      for (let k = 0; k < this.radial; k++) {
        const ang = (k / this.radial) * Math.PI * 2;
        const cx = Math.cos(ang);
        const sx = Math.sin(ang);
        const nx = normal.x * cx + binormal.x * sx;
        const ny = normal.y * cx + binormal.y * sx;
        const nz = normal.z * cx + binormal.z * sx;
        const j = i * this.radial + k;
        pos.setXYZ(j, points[i].x + nx * r, points[i].y + ny * r, points[i].z + nz * r);
        nor.setXYZ(j, nx, ny, nz);
      }
      normal = normal.clone();
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
  }
}

interface Rope {
  kind: 'hair' | 'earring';
  sys: ClothSystem;
  bone: THREE.Object3D;
  local: THREE.Vector3;
  rest: THREE.Vector3[]; // bone-local rest positions for shape memory
  strand?: StrandMesh;
  bell?: THREE.Object3D;
  points: THREE.Vector3[];
}

export class SecondaryMotion {
  readonly group = new THREE.Group();
  private ropes: Rope[] = [];
  private rootInv = new THREE.Matrix4();

  constructor(
    visual: AvatarVisual,
    private root: THREE.Object3D,
    opts: { braid: boolean; earrings: boolean },
  ) {
    this.group.name = 'secondaryMotion';
    const a = visual.anchors.ponytail;
    if (a) {
      const n = a.segments;
      const seg = a.length / (n - 1);
      const rest: THREE.Vector3[] = [];
      for (let i = 0; i < n; i++) {
        // hang backwards then down
        const s = i / (n - 1);
        rest.push(a.local.clone().add(new THREE.Vector3(0, -seg * i * 0.92, -seg * i * 0.35 * (1 - s))));
      }
      const radiusAt = opts.braid
        ? (s: number) => a.radius * (1 - 0.55 * s) * (0.82 + 0.18 * Math.abs(Math.sin(s * Math.PI * (n * 1.6))))
        : (s: number) => a.radius * (1.0 - 0.75 * Math.pow(s, 1.4)) * (s < 0.08 ? 0.7 + s * 3.7 : 1);
      this.ropes.push(this.makeRope('hair', a.bone, rest, new StrandMesh(n, radiusAt, visual.hairMaterial)));
    }
    if (opts.earrings) {
      for (const e of visual.anchors.earrings) {
        const rest = [0, 1, 2].map((i) => e.local.clone().add(new THREE.Vector3(0, -0.012 * i, 0)));
        const r = this.makeRope('earring', e.bone, rest);
        const bell = new THREE.Group();
        const dome = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), visual.goldMaterial);
        const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.013, 0.012, 16, 1, true), visual.goldMaterial);
        cone.position.y = -0.006;
        const stud = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), new THREE.MeshStandardMaterial({ color: '#ff2e88', roughness: 0.2, metalness: 0.3 }));
        stud.position.y = 0.012;
        bell.add(dome, cone, stud);
        bell.traverse((o) => ((o as THREE.Mesh).castShadow = true));
        r.bell = bell;
        this.group.add(bell);
      }
    }
  }

  private makeRope(kind: Rope['kind'], bone: THREE.Object3D, rest: THREE.Vector3[], strand?: StrandMesh): Rope {
    const n = rest.length;
    const sys = new ClothSystem(n);
    const world = new Float32Array(n * 3);
    this.root.updateMatrixWorld(true);
    this.rootInv.copy(this.root.matrixWorld).invert();
    rest.forEach((p, i) => p.clone().applyMatrix4(bone.matrixWorld).applyMatrix4(this.rootInv).toArray(world, i * 3));
    // rest lengths from bone-local spacing
    const restFlat = new Float32Array(n * 3);
    rest.forEach((p, i) => p.toArray(restFlat, i * 3));
    sys.setPositions(restFlat);
    sys.setConstraints(chainTopology(n).cons);
    sys.setPositions(world);
    sys.pin(0);
    if (strand) this.group.add(strand.mesh);
    return { kind, sys, bone, local: rest[0].clone(), rest, strand, points: rest.map(() => new THREE.Vector3()) };
  }

  reset() {
    this.root.updateMatrixWorld(true);
    this.rootInv.copy(this.root.matrixWorld).invert();
    for (const r of this.ropes) {
      r.rest.forEach((p, i) => p.clone().applyMatrix4(r.bone.matrixWorld).applyMatrix4(this.rootInv).toArray(r.sys.pos, i * 3));
      r.sys.prev.set(r.sys.pos);
      r.sys.pinTarget.set(r.sys.pos);
      r.sys.pinPrevTarget.set(r.sys.pos);
    }
  }

  private memTmp = new THREE.Vector3();
  /** Capture this frame's anchor targets (call once per rendered frame). */
  beginFrame() {
    this.rootInv.copy(this.root.matrixWorld).invert();
    for (const r of this.ropes) {
      r.sys.pinPrevTarget.set(r.sys.pinTarget);
      this.memTmp.copy(r.local).applyMatrix4(r.bone.matrixWorld).applyMatrix4(this.rootInv).toArray(r.sys.pinTarget, 0);
    }
  }

  step(dt: number, base: ClothStepParams, P: SecondaryParams, bodyColliders: Collider[], alpha: number) {
    for (const r of this.ropes) {
      const s = r.sys;
      const isHair = r.kind === 'hair';
      const sway = isHair ? P.hairSway : P.jewelrySway;
      const params: ClothStepParams = {
        ...base,
        arealMass: Math.max(0.05, (isHair ? 0.35 : 1.2) * P.mass),
        damping: base.damping + (isHair ? 0.02 : 0.01) * (1 - sway),
        stretchStiffness: 1,
        compressStiffness: 1,
        bendStiffness: isHair ? THREE.MathUtils.lerp(0.5, 0.04, sway) : 0.05,
        iterations: P.realisticDeformation ? 10 : 5,
        colliders: P.bodyCollision ? bodyColliders : [],
        collide: P.bodyCollision,
        friction: THREE.MathUtils.lerp(0.05, 0.6, P.softness),
        collisionMargin: isHair ? 0.012 : 0.004,
      };
      s.step(dt, params, alpha);
      // weak shape memory towards the bone-local rest shape (stiff when sway is low);
      // defined per 1/120 s step so slow motion and low frame rates don't change it
      const kRef = (isHair ? 1 - sway : (1 - sway) * 0.6) * 0.18;
      const k = 1 - Math.pow(1 - kRef, dt / REF_DT);
      if (k > 0) {
        for (let i = 1; i < s.n; i++) {
          this.memTmp.copy(r.rest[i]).applyMatrix4(r.bone.matrixWorld).applyMatrix4(this.rootInv);
          const i3 = i * 3;
          s.pos[i3] += (this.memTmp.x - s.pos[i3]) * k;
          s.pos[i3 + 1] += (this.memTmp.y - s.pos[i3 + 1]) * k;
          s.pos[i3 + 2] += (this.memTmp.z - s.pos[i3 + 2]) * k;
        }
      }
    }
  }

  /** Update meshes (in rig-root space; group is parented to the stage root). */
  sync() {
    for (const r of this.ropes) {
      const s = r.sys;
      for (let i = 0; i < s.n; i++) r.points[i].fromArray(s.pos, i * 3);
      if (r.strand) r.strand.update(r.points);
      if (r.bell) {
        const a = r.points[s.n - 2];
        const b = r.points[s.n - 1];
        r.bell.position.copy(b);
        const dir = new THREE.Vector3().subVectors(a, b).normalize();
        r.bell.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      }
    }
  }

  translate(dx: number, dy: number, dz: number) {
    for (const r of this.ropes) r.sys.translate(dx, dy, dz);
  }

  get ropeSystems() {
    return this.ropes.map((r) => r.sys);
  }

  dispose() {
    for (const r of this.ropes) {
      r.strand?.dispose();
      r.bell?.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    this.group.clear();
  }
}
