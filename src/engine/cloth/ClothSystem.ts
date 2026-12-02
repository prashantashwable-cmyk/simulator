import * as THREE from 'three';

/**
 * Position-based-dynamics (Verlet) cloth / rope solver.
 *
 *  - structural, shear and bending distance constraints (Gauss–Seidel)
 *  - iteration-count-independent stiffness, timestep-corrected stiffness and
 *    friction, so fabric looks close to the same at 0.25x slow motion, 2x playback,
 *    on a 20 fps phone and in the fixed-step offline render
 *  - per-triangle aerodynamic wind + drag (fabric weight aware)
 *  - fictitious frame acceleration (inertia) for character-frame simulation
 *  - capsule, sphere, oriented-box and ground collisions with friction
 *  - kinematic pins driven by bone attachments
 *
 * Pure TypeScript with Float32Array storage so it runs in Node tests, the
 * browser and the offline render farm.
 */

export const ConstraintKind = { Stretch: 0, Shear: 1, Bend: 2 } as const;
export type ConstraintKind = (typeof ConstraintKind)[keyof typeof ConstraintKind];

export type Collider =
  | { type: 'capsule'; a: THREE.Vector3; b: THREE.Vector3; r: number }
  | { type: 'sphere'; c: THREE.Vector3; r: number }
  | { type: 'box'; center: THREE.Vector3; half: THREE.Vector3; invRot: THREE.Quaternion; rot: THREE.Quaternion };

/**
 * Reference substep. Stiffness and friction values are defined as "per step at
 * 1/120 s" and remapped for other step sizes, the same way `damping` is defined
 * per 1/60 s. At exactly 1/120 s stiffness is unchanged.
 */
export const REF_DT = 1 / 120;
/**
 * Friction is applied once per step to every particle that touched a collider,
 * instead of once per collision pass (which made quality tier and the
 * collision-sensitivity slider change how slippery fabric is). This exponent
 * converts the per-pass `friction` value into the per-step bleed so the default
 * desktop look (12 iterations, collision every 2nd iteration) is unchanged.
 */
export const FRICTION_STEP_EXPONENT = 2.5;

/**
 * Remaps a per-step PBD stiffness defined at `REF_DT` to step size `dt`.
 *
 * Plain PBD stiffness is timestep dependent: smaller steps make constraints
 * stiffer, larger ones make them stretchier. Matching the equivalent XPBD
 * compliance (alpha / dt^2) for a single constraint gives
 *   k(dt) = 1 / (1 + (REF_DT / dt)^2 * (1 / k_ref - 1)).
 * k_ref = 1 stays rigid and k_ref = 0 stays off.
 */
export function stiffnessForStep(kRef: number, dt: number) {
  const k = THREE.MathUtils.clamp(kRef, 0, 1);
  if (k <= 0 || k >= 1 || dt <= 0) return k;
  const r = REF_DT / dt;
  return 1 / (1 + r * r * (1 / k - 1));
}

export interface ClothStepParams {
  gravity: number;
  /** 0..1 damping per 1/60 s */
  damping: number;
  stretchStiffness: number;
  compressStiffness: number;
  shearStiffness: number;
  bendStiffness: number;
  iterations: number;
  /** air velocity in simulation frame (m/s), before turbulence */
  wind: THREE.Vector3;
  turbulence: number;
  time: number;
  /** kg/m² */
  arealMass: number;
  /** fictitious acceleration of the simulation frame (m/s²) */
  frameAccel: THREE.Vector3;
  colliders: Collider[];
  collisionMargin: number;
  /** run collision projection every N constraint iterations (>=1) */
  collisionEvery: number;
  friction: number;
  groundY: number;
  collide: boolean;
}

export const DEFAULT_STEP: ClothStepParams = {
  gravity: 9.81,
  damping: 0.03,
  stretchStiffness: 1,
  compressStiffness: 0.6,
  shearStiffness: 0.6,
  bendStiffness: 0.1,
  iterations: 8,
  wind: new THREE.Vector3(),
  turbulence: 0,
  time: 0,
  arealMass: 0.3,
  frameAccel: new THREE.Vector3(),
  colliders: [],
  collisionMargin: 0.01,
  collisionEvery: 2,
  friction: 0.3,
  groundY: 0,
  collide: true,
};

export class ClothSystem {
  readonly n: number;
  pos: Float32Array;
  prev: Float32Array;
  /** 0 = pinned (kinematic) */
  invMass: Float32Array;
  pinTarget: Float32Array;
  pinPrevTarget: Float32Array;
  normals: Float32Array;
  faces: Uint32Array = new Uint32Array(0);
  // constraints
  ca: Uint32Array = new Uint32Array(0);
  cb: Uint32Array = new Uint32Array(0);
  crest: Float32Array = new Float32Array(0);
  ckind: Uint8Array = new Uint8Array(0);
  /** last measured max constraint strain (for tests / diagnostics) */
  lastMaxStrain = 0;

  constructor(n: number) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.invMass = new Float32Array(n).fill(1);
    this.pinTarget = new Float32Array(n * 3);
    this.pinPrevTarget = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
  }

  setPositions(src: ArrayLike<number>) {
    this.pos.set(src);
    this.prev.set(src);
    this.pinTarget.set(src);
    this.pinPrevTarget.set(src);
  }

  pin(i: number) {
    this.invMass[i] = 0;
  }

  /** Builds constraints from a list of [i, j, kind] using the current positions as rest. */
  setConstraints(list: [number, number, ConstraintKind][]) {
    const m = list.length;
    this.ca = new Uint32Array(m);
    this.cb = new Uint32Array(m);
    this.crest = new Float32Array(m);
    this.ckind = new Uint8Array(m);
    const p = this.pos;
    list.forEach(([i, j, k], c) => {
      this.ca[c] = i;
      this.cb[c] = j;
      this.ckind[c] = k;
      const dx = p[j * 3] - p[i * 3];
      const dy = p[j * 3 + 1] - p[i * 3 + 1];
      const dz = p[j * 3 + 2] - p[i * 3 + 2];
      this.crest[c] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    });
  }

  setFaces(faces: number[]) {
    this.faces = new Uint32Array(faces);
  }

  /** Moves the whole system (positions + history) – keeps velocities intact. */
  translate(dx: number, dy: number, dz: number) {
    for (let i = 0; i < this.n; i++) {
      this.pos[i * 3] += dx;
      this.pos[i * 3 + 1] += dy;
      this.pos[i * 3 + 2] += dz;
      this.prev[i * 3] += dx;
      this.prev[i * 3 + 1] += dy;
      this.prev[i * 3 + 2] += dz;
    }
  }

  /** Teleport pinned particles to targets and relax everything with zero velocity. */
  snapToPins() {
    for (let i = 0; i < this.n; i++) {
      if (this.invMass[i] === 0) {
        for (let k = 0; k < 3; k++) {
          this.pos[i * 3 + k] = this.pinTarget[i * 3 + k];
          this.prev[i * 3 + k] = this.pinTarget[i * 3 + k];
        }
      }
    }
  }

  /**
   * Blends free-particle velocities towards a reference velocity (m/s).
   * Used for the inertia control: low inertia = fabric moves with the body.
   */
  dragTowardVelocity(vx: number, vy: number, vz: number, dt: number, f: number) {
    if (f <= 0) return;
    const { pos, prev, invMass } = this;
    const tx = vx * dt;
    const ty = vy * dt;
    const tz = vz * dt;
    for (let i = 0; i < this.n; i++) {
      if (invMass[i] === 0) continue;
      const i3 = i * 3;
      const cx = pos[i3] - prev[i3];
      const cy = pos[i3 + 1] - prev[i3 + 1];
      const cz = pos[i3 + 2] - prev[i3 + 2];
      prev[i3] = pos[i3] - (cx + (tx - cx) * f);
      prev[i3 + 1] = pos[i3 + 1] - (cy + (ty - cy) * f);
      prev[i3 + 2] = pos[i3 + 2] - (cz + (tz - cz) * f);
    }
  }

  /** Zeroes all velocities. */
  freeze() {
    this.prev.set(this.pos);
  }

  /**
   * Advances the simulation by dt seconds.
   * @param alpha0/alpha1 interpolation factors of pin targets at start/end of step
   */
  step(dt: number, P: ClothStepParams, alpha1 = 1) {
    const { pos, prev, invMass, n } = this;
    const dt2 = dt * dt;
    const damp = Math.pow(1 - THREE.MathUtils.clamp(P.damping, 0, 0.95), dt * 60);
    const ax = P.frameAccel.x;
    const ay = P.frameAccel.y - P.gravity;
    const az = P.frameAccel.z;

    // --- external forces (aerodynamics) accumulated per particle
    const acc = this.accumulateAero(dt, P);

    // --- integrate
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      if (invMass[i] === 0) {
        // kinematic: interpolate towards target
        for (let k = 0; k < 3; k++) {
          const tgt = this.pinPrevTarget[i3 + k] + (this.pinTarget[i3 + k] - this.pinPrevTarget[i3 + k]) * alpha1;
          prev[i3 + k] = pos[i3 + k];
          pos[i3 + k] = tgt;
        }
        continue;
      }
      const vx = (pos[i3] - prev[i3]) * damp;
      const vy = (pos[i3 + 1] - prev[i3 + 1]) * damp;
      const vz = (pos[i3 + 2] - prev[i3 + 2]) * damp;
      prev[i3] = pos[i3];
      prev[i3 + 1] = pos[i3 + 1];
      prev[i3 + 2] = pos[i3 + 2];
      pos[i3] += vx + (ax + acc[i3]) * dt2;
      pos[i3 + 1] += vy + (ay + acc[i3 + 1]) * dt2;
      pos[i3 + 2] += vz + (az + acc[i3 + 2]) * dt2;
    }

    // --- constraints
    // per-step stiffness (timestep corrected), then split across iterations
    const iters = Math.max(1, Math.round(P.iterations));
    const perIter = (k: number) => 1 - Math.pow(1 - stiffnessForStep(k, dt), 1 / iters);
    const kStretch = perIter(P.stretchStiffness);
    const kCompress = perIter(P.compressStiffness);
    const kShear = perIter(P.shearStiffness);
    const kBend = perIter(P.bendStiffness);
    const every = Math.max(1, Math.round(P.collisionEvery));
    const isPass = (it: number) => it % every === every - 1 || it === iters - 1;
    if (this.hit.length !== n) this.hit = new Uint8Array(n);
    this.hit.fill(0);
    for (let it = 0; it < iters; it++) {
      this.solveConstraints(kStretch, kCompress, kShear, kBend);
      if (P.collide && isPass(it)) this.collide(P);
    }
    if (!P.collide) this.collideGround(P);
    // friction: one velocity bleed per step for particles in contact, scaled to the step size
    const fr = THREE.MathUtils.clamp(P.friction, 0, 1);
    const bleed = 1 - Math.pow(1 - fr, FRICTION_STEP_EXPONENT * (dt / REF_DT));
    const { hit } = this;
    for (let i = 0; i < n; i++) {
      if (!hit[i]) continue;
      const i3 = i * 3;
      prev[i3] += (pos[i3] - prev[i3]) * bleed;
      prev[i3 + 1] += (pos[i3 + 1] - prev[i3 + 1]) * bleed;
      prev[i3 + 2] += (pos[i3 + 2] - prev[i3 + 2]) * bleed;
    }
  }

  /** particles that touched a collider during the current step */
  private hit: Uint8Array = new Uint8Array(0);

  private aero: Float32Array | null = null;
  private accumulateAero(dt: number, P: ClothStepParams): Float32Array {
    if (!this.aero || this.aero.length !== this.n * 3) this.aero = new Float32Array(this.n * 3);
    const acc = this.aero;
    acc.fill(0);
    const f = this.faces;
    if (f.length === 0) {
      // ropes: simple isotropic drag towards the air velocity
      const kd = 0.35 / Math.max(0.05, P.arealMass);
      for (let i = 0; i < this.n; i++) {
        if (this.invMass[i] === 0) continue;
        const i3 = i * 3;
        const g = 1 + P.turbulence * gust(this.pos[i3], this.pos[i3 + 2], P.time);
        for (let k = 0; k < 3; k++) {
          const v = (this.pos[i3 + k] - this.prev[i3 + k]) / dt;
          acc[i3 + k] = (P.wind.getComponent(k) * g - v) * kd;
        }
      }
      return acc;
    }
    const p = this.pos;
    const pr = this.prev;
    const cAero = 0.55 / Math.max(0.05, P.arealMass);
    const wx0 = P.wind.x;
    const wy0 = P.wind.y;
    const wz0 = P.wind.z;
    for (let t = 0; t < f.length; t += 3) {
      const a = f[t] * 3;
      const b = f[t + 1] * 3;
      const c = f[t + 2] * 3;
      const e1x = p[b] - p[a];
      const e1y = p[b + 1] - p[a + 1];
      const e1z = p[b + 2] - p[a + 2];
      const e2x = p[c] - p[a];
      const e2y = p[c + 1] - p[a + 1];
      const e2z = p[c + 2] - p[a + 2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len < 1e-12) continue;
      nx /= len;
      ny /= len;
      nz /= len;
      // triangle velocity
      const vx = (p[a] + p[b] + p[c] - pr[a] - pr[b] - pr[c]) / (3 * dt);
      const vy = (p[a + 1] + p[b + 1] + p[c + 1] - pr[a + 1] - pr[b + 1] - pr[c + 1]) / (3 * dt);
      const vz = (p[a + 2] + p[b + 2] + p[c + 2] - pr[a + 2] - pr[b + 2] - pr[c + 2]) / (3 * dt);
      const cx = (p[a] + p[b] + p[c]) / 3;
      const cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
      const g = 1 + P.turbulence * gust(cx, cz, P.time);
      const rx = wx0 * g - vx;
      const ry = wy0 * g - vy;
      const rz = wz0 * g - vz;
      const vn = rx * nx + ry * ny + rz * nz;
      // linear + quadratic normal pressure, plus light tangential drag
      const pn = cAero * vn * (0.6 + 0.4 * Math.min(6, Math.abs(vn)));
      const td = 0.04 * cAero;
      const fx = (pn * nx + td * (rx - vn * nx)) / 3;
      const fy = (pn * ny + td * (ry - vn * ny)) / 3;
      const fz = (pn * nz + td * (rz - vn * nz)) / 3;
      acc[a] += fx;
      acc[a + 1] += fy;
      acc[a + 2] += fz;
      acc[b] += fx;
      acc[b + 1] += fy;
      acc[b + 2] += fz;
      acc[c] += fx;
      acc[c + 1] += fy;
      acc[c + 2] += fz;
    }
    // faces contribute up to ~6x per vertex; normalise roughly and clamp
    const maxA = 80;
    for (let i = 0; i < acc.length; i++) acc[i] = THREE.MathUtils.clamp(acc[i] / 2, -maxA, maxA);
    return acc;
  }

  private solveConstraints(kS: number, kC: number, kSh: number, kB: number) {
    const { pos: p, invMass: w, ca, cb, crest, ckind } = this;
    let maxStrain = 0;
    for (let c = 0; c < ca.length; c++) {
      const i = ca[c] * 3;
      const j = cb[c] * 3;
      const wi = w[ca[c]];
      const wj = w[cb[c]];
      const ws = wi + wj;
      if (ws === 0) continue;
      const dx = p[j] - p[i];
      const dy = p[j + 1] - p[i + 1];
      const dz = p[j + 2] - p[i + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-9) continue;
      const rest = crest[c];
      const diff = (d - rest) / d;
      const kind = ckind[c];
      let k: number;
      if (kind === ConstraintKind.Stretch) {
        k = diff > 0 ? kS : kC;
        const s = Math.abs(d - rest) / rest;
        if (s > maxStrain && diff > 0) maxStrain = s;
      } else if (kind === ConstraintKind.Shear) k = kSh;
      else k = kB;
      const s = (diff * k) / ws;
      p[i] += dx * s * wi;
      p[i + 1] += dy * s * wi;
      p[i + 2] += dz * s * wi;
      p[j] -= dx * s * wj;
      p[j + 1] -= dy * s * wj;
      p[j + 2] -= dz * s * wj;
    }
    this.lastMaxStrain = maxStrain;
  }

  private collideGround(P: ClothStepParams) {
    const { pos: p, invMass: w, hit } = this;
    const g = P.groundY + P.collisionMargin * 0.5;
    for (let i = 0; i < this.n; i++) {
      if (w[i] === 0) continue;
      const i3 = i * 3;
      if (p[i3 + 1] < g) {
        p[i3 + 1] = g;
        hit[i] = 1;
      }
    }
  }

  private collide(P: ClothStepParams) {
    const { pos: p, invMass: w, hit: hitFlag } = this;
    const m = P.collisionMargin;
    const cols = P.colliders;
    const tmp = _v;
    for (let i = 0; i < this.n; i++) {
      if (w[i] === 0) continue;
      const i3 = i * 3;
      let px = p[i3];
      let py = p[i3 + 1];
      let pz = p[i3 + 2];
      let hit = false;
      for (let c = 0; c < cols.length; c++) {
        const col = cols[c];
        if (col.type === 'capsule') {
          const ax = col.a.x;
          const ay = col.a.y;
          const az = col.a.z;
          const bx = col.b.x - ax;
          const by = col.b.y - ay;
          const bz = col.b.z - az;
          const bb = bx * bx + by * by + bz * bz;
          let t = bb > 0 ? ((px - ax) * bx + (py - ay) * by + (pz - az) * bz) / bb : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = ax + bx * t;
          const qy = ay + by * t;
          const qz = az + bz * t;
          const dx = px - qx;
          const dy = py - qy;
          const dz = pz - qz;
          const R = col.r + m;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) || 1e-6;
            const s = R / d;
            px = qx + dx * s;
            py = qy + dy * s;
            pz = qz + dz * s;
            hit = true;
          }
        } else if (col.type === 'sphere') {
          const dx = px - col.c.x;
          const dy = py - col.c.y;
          const dz = pz - col.c.z;
          const R = col.r + m;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) || 1e-6;
            const s = R / d;
            px = col.c.x + dx * s;
            py = col.c.y + dy * s;
            pz = col.c.z + dz * s;
            hit = true;
          }
        } else {
          tmp.set(px - col.center.x, py - col.center.y, pz - col.center.z).applyQuaternion(col.invRot);
          const hx = col.half.x + m;
          const hy = col.half.y + m;
          const hz = col.half.z + m;
          if (Math.abs(tmp.x) < hx && Math.abs(tmp.y) < hy && Math.abs(tmp.z) < hz) {
            const ox = hx - Math.abs(tmp.x);
            const oy = hy - Math.abs(tmp.y);
            const oz = hz - Math.abs(tmp.z);
            if (oy <= ox && oy <= oz) tmp.y = Math.sign(tmp.y || 1) * hy;
            else if (ox <= oz) tmp.x = Math.sign(tmp.x || 1) * hx;
            else tmp.z = Math.sign(tmp.z || 1) * hz;
            tmp.applyQuaternion(col.rot);
            px = tmp.x + col.center.x;
            py = tmp.y + col.center.y;
            pz = tmp.z + col.center.z;
            hit = true;
          }
        }
      }
      const g = P.groundY + m * 0.5;
      if (py < g) {
        py = g;
        hit = true;
      }
      if (hit) {
        p[i3] = px;
        p[i3 + 1] = py;
        p[i3 + 2] = pz;
        hitFlag[i] = 1;
      }
    }
  }

  /** Recomputes smooth vertex normals from the triangle topology. */
  computeNormals() {
    const nr = this.normals;
    nr.fill(0);
    const p = this.pos;
    const f = this.faces;
    for (let t = 0; t < f.length; t += 3) {
      const a = f[t] * 3;
      const b = f[t + 1] * 3;
      const c = f[t + 2] * 3;
      const e1x = p[b] - p[a];
      const e1y = p[b + 1] - p[a + 1];
      const e1z = p[b + 2] - p[a + 2];
      const e2x = p[c] - p[a];
      const e2y = p[c + 1] - p[a + 1];
      const e2z = p[c + 2] - p[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      nr[a] += nx;
      nr[a + 1] += ny;
      nr[a + 2] += nz;
      nr[b] += nx;
      nr[b + 1] += ny;
      nr[b + 2] += nz;
      nr[c] += nx;
      nr[c + 1] += ny;
      nr[c + 2] += nz;
    }
    for (let i = 0; i < this.n; i++) {
      const i3 = i * 3;
      const l = Math.hypot(nr[i3], nr[i3 + 1], nr[i3 + 2]) || 1;
      nr[i3] /= l;
      nr[i3 + 1] /= l;
      nr[i3 + 2] /= l;
    }
  }

  /** Mean speed of free particles (m/s) – diagnostics/tests. */
  meanSpeed(dt: number) {
    let s = 0;
    let c = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.invMass[i] === 0) continue;
      const i3 = i * 3;
      s += Math.hypot(this.pos[i3] - this.prev[i3], this.pos[i3 + 1] - this.prev[i3 + 1], this.pos[i3 + 2] - this.prev[i3 + 2]);
      c++;
    }
    return c ? s / c / dt : 0;
  }

  hasNaN() {
    for (let i = 0; i < this.pos.length; i++) if (!Number.isFinite(this.pos[i])) return true;
    return false;
  }
}

const _v = new THREE.Vector3();

/** Cheap travelling-gust noise in [-1, 1]. */
export function gust(x: number, z: number, t: number) {
  return (
    0.55 * Math.sin(0.9 * t + 1.7 * x + 0.6 * z) +
    0.3 * Math.sin(2.3 * t - 2.9 * z + 0.4 * x + 1.3) +
    0.15 * Math.sin(5.1 * t + 4.3 * x - 3.7 * z + 2.1)
  );
}

// ---------------------------------------------------------------------------
// topology helpers

/**
 * Creates grid topology. If `closedU`, column U-1 connects back to column 0
 * (tube). Particle index = v * U + u.
 */
export function gridTopology(U: number, V: number, closedU: boolean) {
  const cons: [number, number, ConstraintKind][] = [];
  const faces: number[] = [];
  const id = (u: number, v: number) => v * U + (((u % U) + U) % U);
  const uMax = closedU ? U : U - 1;
  for (let v = 0; v < V; v++) {
    for (let u = 0; u < U; u++) {
      if (u < uMax) cons.push([id(u, v), id(u + 1, v), ConstraintKind.Stretch]);
      if (v < V - 1) cons.push([id(u, v), id(u, v + 1), ConstraintKind.Stretch]);
      if (v < V - 1 && u < uMax) {
        cons.push([id(u, v), id(u + 1, v + 1), ConstraintKind.Shear]);
        cons.push([id(u + 1, v), id(u, v + 1), ConstraintKind.Shear]);
        faces.push(id(u, v), id(u, v + 1), id(u + 1, v));
        faces.push(id(u + 1, v), id(u, v + 1), id(u + 1, v + 1));
      }
      if (u < uMax - 1 || (closedU && U > 4)) cons.push([id(u, v), id(u + 2, v), ConstraintKind.Bend]);
      if (v < V - 2) cons.push([id(u, v), id(u, v + 2), ConstraintKind.Bend]);
    }
  }
  return { cons, faces };
}

/** Chain topology for ropes (hair strands, earrings). */
export function chainTopology(n: number) {
  const cons: [number, number, ConstraintKind][] = [];
  for (let i = 0; i < n - 1; i++) cons.push([i, i + 1, ConstraintKind.Stretch]);
  for (let i = 0; i < n - 2; i++) cons.push([i, i + 2, ConstraintKind.Bend]);
  return { cons };
}
