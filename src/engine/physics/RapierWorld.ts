import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { BodyColliders } from '../cloth/bodyColliders';

type RAPIER = typeof RAPIER_NS;

/**
 * Rigid-body layer powered by Rapier (WASM). Handles the ground, scene props
 * (stairs, chair, bed), kinematic character collision proxies and the
 * interactive "drop props" that bounce off the character.
 *
 * Cloth and hair do not use Rapier (it has no cloth solver) – see ClothSystem.
 */
export class RapierWorld {
  private R!: RAPIER;
  private world!: RAPIER_NS.World;
  private bodyProxies: { body: RAPIER_NS.RigidBody; collider: RAPIER_NS.Collider; capsule: number }[] = [];
  private propBodies: RAPIER_NS.RigidBody[] = [];
  private dynamic: { body: RAPIER_NS.RigidBody; mesh: THREE.Mesh; collider: RAPIER_NS.Collider }[] = [];
  readonly group = new THREE.Group();
  ready = false;
  error: string | null = null;
  private accumulator = 0;
  private readonly fixed = 1 / 60;
  private ballGeo = new THREE.SphereGeometry(1, 20, 14);
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private mats = [
    new THREE.MeshPhysicalMaterial({ color: '#ff2e88', roughness: 0.25, clearcoat: 0.8, emissive: '#3a0018' }),
    new THREE.MeshPhysicalMaterial({ color: '#d4af37', roughness: 0.3, metalness: 0.9 }),
    new THREE.MeshPhysicalMaterial({ color: '#8b5cf6', roughness: 0.35, clearcoat: 0.6 }),
  ];

  async init(): Promise<boolean> {
    try {
      const mod = await import('@dimforge/rapier3d-compat');
      const R = (mod.default ?? mod) as RAPIER;
      await R.init();
      this.R = R;
      this.world = new R.World({ x: 0, y: -9.81, z: 0 });
      const ground = this.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
      this.world.createCollider(R.ColliderDesc.cuboid(50, 0.5, 50).setFriction(0.8), ground);
      this.group.name = 'rapierProps';
      this.ready = true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.ready = false;
    }
    return this.ready;
  }

  /** Build kinematic capsules mirroring the cloth body colliders. */
  attachBody(cols: BodyColliders) {
    if (!this.ready) return;
    const R = this.R;
    for (const p of this.bodyProxies) this.world.removeRigidBody(p.body);
    this.bodyProxies = [];
    cols.capsules.forEach((c, i) => {
      const body = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
      const collider = this.world.createCollider(R.ColliderDesc.capsule(0.05, c.r).setRestitution(0.3), body);
      this.bodyProxies.push({ body, collider, capsule: i });
    });
    const head = cols.spheres[0];
    if (head) {
      const body = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
      const collider = this.world.createCollider(R.ColliderDesc.ball(head.r), body);
      this.bodyProxies.push({ body, collider, capsule: -1 });
    }
  }

  private q = new THREE.Quaternion();
  private dir = new THREE.Vector3();
  private mid = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  syncBody(cols: BodyColliders) {
    if (!this.ready) return;
    let k = 0;
    for (const p of this.bodyProxies) {
      if (p.capsule === -1) {
        const s = cols.colliders[cols.capsules.length] as { c: THREE.Vector3 };
        p.body.setNextKinematicTranslation(s.c);
        continue;
      }
      const c = cols.colliders[p.capsule] as { a: THREE.Vector3; b: THREE.Vector3; r: number };
      this.mid.addVectors(c.a, c.b).multiplyScalar(0.5);
      this.dir.subVectors(c.b, c.a);
      const len = this.dir.length();
      if (len > 1e-5) this.q.setFromUnitVectors(this.up, this.dir.multiplyScalar(1 / len));
      p.body.setNextKinematicTranslation(this.mid);
      p.body.setNextKinematicRotation(this.q);
      // keep capsule half-height in sync with bone length
      const shape = p.collider.shape as RAPIER_NS.Capsule;
      if (Math.abs(shape.halfHeight - len / 2) > 0.005 || Math.abs(shape.radius - c.r) > 0.002) {
        p.collider.setHalfHeight(Math.max(0.001, len / 2));
        p.collider.setRadius(c.r);
      }
      k++;
    }
    void k;
  }

  /** Static/kinematic prop boxes: [center, half extents]. */
  setProps(boxes: { center: THREE.Vector3; half: THREE.Vector3 }[]) {
    if (!this.ready) return;
    const R = this.R;
    for (const b of this.propBodies) this.world.removeRigidBody(b);
    this.propBodies = boxes.map((bx) => {
      const body = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(bx.center.x, bx.center.y, bx.center.z));
      this.world.createCollider(R.ColliderDesc.cuboid(bx.half.x, bx.half.y, bx.half.z).setFriction(0.7), body);
      return body;
    });
  }

  /** Move prop boxes (scrolling stairs). */
  moveProps(centers: THREE.Vector3[]) {
    if (!this.ready) return;
    centers.forEach((c, i) => this.propBodies[i]?.setNextKinematicTranslation(c));
  }

  spawnProps(count: number, elasticity: number) {
    if (!this.ready) return 0;
    const R = this.R;
    for (let i = 0; i < count; i++) {
      const box = i % 3 === 2;
      const size = box ? 0.07 + Math.random() * 0.05 : 0.05 + Math.random() * 0.05;
      const x = (Math.random() - 0.5) * 0.9;
      const z = (Math.random() - 0.5) * 0.7 + 0.1;
      const y = 2.0 + Math.random() * 1.0;
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.05).setAngularDamping(0.1).setCcdEnabled(true),
      );
      const desc = box ? R.ColliderDesc.cuboid(size, size, size) : R.ColliderDesc.ball(size);
      const collider = this.world.createCollider(desc.setRestitution(0.2 + 0.75 * elasticity).setDensity(box ? 300 : 120).setFriction(0.6), body);
      const mesh = new THREE.Mesh(box ? this.boxGeo : this.ballGeo, this.mats[i % this.mats.length]);
      mesh.scale.setScalar(box ? size * 2 : size);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.dynamic.push({ body, mesh, collider });
    }
    // cap the number of live props on mobile
    while (this.dynamic.length > 40) this.removeDynamic(0);
    return this.dynamic.length;
  }

  clearProps() {
    while (this.dynamic.length) this.removeDynamic(0);
  }

  private removeDynamic(i: number) {
    const d = this.dynamic[i];
    this.world.removeRigidBody(d.body);
    this.group.remove(d.mesh);
    this.dynamic.splice(i, 1);
  }

  get dynamicCount() {
    return this.dynamic.length;
  }

  step(dt: number, opts: { gravity: number; damping: number; elasticity: number; floorSpeed: number }) {
    if (!this.ready || dt <= 0) return;
    this.world.gravity = { x: 0, y: -opts.gravity, z: 0 };
    this.accumulator = Math.min(this.accumulator + dt, this.fixed * 4);
    while (this.accumulator >= this.fixed) {
      this.world.timestep = this.fixed;
      // moving floor (character-frame locomotion): drag resting props backwards
      for (const d of this.dynamic) {
        d.body.setLinearDamping(opts.damping * 4);
        d.collider.setRestitution(0.2 + 0.75 * opts.elasticity);
        const t = d.body.translation();
        if (opts.floorSpeed > 0 && t.y < 0.25) {
          const v = d.body.linvel();
          d.body.setLinvel({ x: v.x * 0.98, y: v.y, z: v.z + (-opts.floorSpeed - v.z) * 0.2 }, true);
        }
      }
      this.world.step();
      this.accumulator -= this.fixed;
    }
    for (let i = this.dynamic.length - 1; i >= 0; i--) {
      const d = this.dynamic[i];
      const t = d.body.translation();
      if (t.y < -2 || Math.abs(t.z) > 8 || Math.abs(t.x) > 8) {
        this.removeDynamic(i);
        continue;
      }
      const r = d.body.rotation();
      d.mesh.position.set(t.x, t.y, t.z);
      d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  dispose() {
    this.clearProps();
    this.ballGeo.dispose();
    this.boxGeo.dispose();
    this.mats.forEach((m) => m.dispose());
    if (this.ready) this.world.free();
    this.ready = false;
  }
}
