import * as THREE from 'three';
import type { Rig } from '../avatar/rig';
import { BONE_NAMES } from '../avatar/rig';
import { ClothSystem, gridTopology } from './ClothSystem';
import { fabricWithBorder, knit, satin } from '../textures';

export type GarmentKind = 'saree' | 'dress' | 'sportswear' | 'lehenga';

export interface ClothPart {
  id: string;
  sys: ClothSystem;
  U: number;
  V: number;
  closedU: boolean;
  /** per-particle skin bone + local position (pins and "simulation off" mode) */
  skinBone: THREE.Object3D[];
  skinLocal: Float32Array;
  geometry: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  vertexMap: Uint32Array;
  /** relative fabric weight multiplier for this part */
  weight: number;
}

export interface Garment {
  kind: GarmentKind;
  parts: ClothPart[];
  dispose(): void;
}

const resolutionTable = [
  { skirtU: 32, skirtV: 14, stripU: 8, stripV: 16 },
  { skirtU: 44, skirtV: 20, stripU: 11, stripV: 22 },
  { skirtU: 60, skirtV: 28, stripU: 14, stripV: 30 },
];

/** Temporarily put the rig in bind pose (identity rotations) to author garments. */
function withBindPose<T>(rig: Rig, fn: () => T): T {
  const saved = BONE_NAMES.map((b) => rig[b].quaternion.clone());
  const hipsPos = rig.hips.position.clone();
  const chestScale = rig.shapes.chestVolume.scale.clone();
  const rootM = rig.root.matrix.clone();
  BONE_NAMES.forEach((b) => rig[b].quaternion.identity());
  rig.hips.position.set(0, rig.dims.hipsY, 0);
  rig.shapes.chestVolume.scale.set(1, 1, 1);
  rig.root.updateMatrixWorld(true);
  const rootInv = rig.root.matrixWorld.clone().invert();
  void rootInv;
  const out = fn();
  BONE_NAMES.forEach((b, i) => rig[b].quaternion.copy(saved[i]));
  rig.hips.position.copy(hipsPos);
  rig.shapes.chestVolume.scale.copy(chestScale);
  rig.root.matrix.copy(rootM);
  rig.root.updateMatrixWorld(true);
  return out;
}

interface PartSpec {
  id: string;
  U: number;
  V: number;
  closedU: boolean;
  /** bind-pose positions in rig-root space */
  positions: Float32Array;
  pinned: (u: number, v: number) => boolean;
  skin: (u: number, v: number) => THREE.Object3D;
  material: THREE.Material;
  weight: number;
  heavyHem?: boolean;
}

function buildPart(rig: Rig, spec: PartSpec): ClothPart {
  const { U, V, closedU } = spec;
  const n = U * V;
  const sys = new ClothSystem(n);
  // bind-pose → skin-local coordinates
  const skinBone: THREE.Object3D[] = new Array(n);
  const skinLocal = new Float32Array(n * 3);
  const tmp = new THREE.Vector3();
  const rootInv = rig.root.matrixWorld.clone().invert();
  withBindPose(rig, () => {
    for (let v = 0; v < V; v++)
      for (let u = 0; u < U; u++) {
        const i = v * U + u;
        const b = spec.skin(u, v);
        skinBone[i] = b;
        tmp.fromArray(spec.positions, i * 3).applyMatrix4(rig.root.matrixWorld);
        b.worldToLocal(tmp);
        tmp.toArray(skinLocal, i * 3);
      }
  });
  // current-pose world positions in rig-root space
  const cur = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    tmp.fromArray(skinLocal, i * 3);
    skinBone[i].localToWorld(tmp);
    tmp.applyMatrix4(rootInv);
    tmp.toArray(cur, i * 3);
  }
  // rest lengths come from the authored (bind-pose) shape
  sys.setPositions(spec.positions);
  const topo = gridTopology(U, V, closedU);
  sys.setConstraints(topo.cons);
  sys.setFaces(topo.faces);
  sys.setPositions(cur);
  for (let v = 0; v < V; v++)
    for (let u = 0; u < U; u++) {
      const i = v * U + u;
      if (spec.pinned(u, v)) sys.pin(i);
      else if (spec.heavyHem && v >= V - 2) sys.invMass[i] = 0.6;
    }
  // render geometry (duplicate seam column for tubes so UVs wrap cleanly)
  const RU = closedU ? U + 1 : U;
  const vcount = RU * V;
  const geometry = new THREE.BufferGeometry();
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const uv = new Float32Array(vcount * 2);
  const map = new Uint32Array(vcount);
  for (let v = 0; v < V; v++)
    for (let u = 0; u < RU; u++) {
      const k = v * RU + u;
      map[k] = v * U + (u % U);
      uv[k * 2] = u / (RU - 1);
      uv[k * 2 + 1] = 1 - v / (V - 1);
    }
  const idx: number[] = [];
  for (let v = 0; v < V - 1; v++)
    for (let u = 0; u < RU - 1; u++) {
      const a = v * RU + u;
      const b = (v + 1) * RU + u;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  const mesh = new THREE.Mesh(geometry, spec.material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = `cloth:${spec.id}`;
  const part: ClothPart = { id: spec.id, sys, U, V, closedU, skinBone, skinLocal, geometry, mesh, vertexMap: map, weight: spec.weight };
  syncPartGeometry(part);
  return part;
}

/** Copy particle positions/normals into the render geometry. */
export function syncPartGeometry(part: ClothPart) {
  part.sys.computeNormals();
  const pos = part.geometry.attributes.position as THREE.BufferAttribute;
  const nor = part.geometry.attributes.normal as THREE.BufferAttribute;
  const P = part.sys.pos;
  const N = part.sys.normals;
  const pa = pos.array as Float32Array;
  const na = nor.array as Float32Array;
  const m = part.vertexMap;
  for (let k = 0; k < m.length; k++) {
    const i = m[k] * 3;
    pa[k * 3] = P[i];
    pa[k * 3 + 1] = P[i + 1];
    pa[k * 3 + 2] = P[i + 2];
    na[k * 3] = N[i];
    na[k * 3 + 1] = N[i + 1];
    na[k * 3 + 2] = N[i + 2];
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  part.geometry.computeBoundingSphere();
}

/** Writes current skinned (bone-following) positions for pinned particles. */
export function updatePinTargets(part: ClothPart, rootInv: THREE.Matrix4) {
  const s = part.sys;
  s.pinPrevTarget.set(s.pinTarget);
  const tmp = _t;
  for (let i = 0; i < s.n; i++) {
    if (s.invMass[i] !== 0) continue;
    tmp.fromArray(part.skinLocal, i * 3);
    part.skinBone[i].localToWorld(tmp);
    tmp.applyMatrix4(rootInv);
    tmp.toArray(s.pinTarget, i * 3);
  }
}

/** Snaps every particle to its skinned position (used when simulation is off). */
export function skinAll(part: ClothPart, rootInv: THREE.Matrix4) {
  const s = part.sys;
  const tmp = _t;
  for (let i = 0; i < s.n; i++) {
    tmp.fromArray(part.skinLocal, i * 3);
    part.skinBone[i].localToWorld(tmp);
    tmp.applyMatrix4(rootInv);
    tmp.toArray(s.pos, i * 3);
  }
  s.prev.set(s.pos);
  s.pinTarget.set(s.pos);
  s.pinPrevTarget.set(s.pos);
}
const _t = new THREE.Vector3();

function clothMaterial(color: string, map: THREE.Texture | null, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: map ? '#ffffff' : color,
    map: map ?? null,
    side: THREE.DoubleSide,
    roughness: 0.6,
    sheen: 1,
    sheenRoughness: 0.4,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.5),
    ...extra,
  });
}

interface SkirtOpts {
  id: string;
  U: number;
  V: number;
  topY: number; // rig-root Y of the waistband
  hemY: number;
  waist: [number, number]; // rx, rz
  hip: [number, number];
  hipY: number;
  hem: [number, number];
  pleats?: { amp: number; count: number; sector: number };
  material: THREE.Material;
  weight: number;
}

function skirt(rig: Rig, o: SkirtOpts): ClothPart {
  const { U, V } = o;
  const positions = new Float32Array(U * V * 3);
  const hipT = (o.topY - o.hipY) / (o.topY - o.hemY);
  for (let v = 0; v < V; v++) {
    const s = v / (V - 1);
    const y = THREE.MathUtils.lerp(o.topY, o.hemY, s);
    let rx: number;
    let rz: number;
    if (s <= hipT) {
      const k = Math.sin((s / hipT) * Math.PI * 0.5);
      rx = THREE.MathUtils.lerp(o.waist[0], o.hip[0], k);
      rz = THREE.MathUtils.lerp(o.waist[1], o.hip[1], k);
    } else {
      const k = Math.pow((s - hipT) / (1 - hipT), 0.9);
      rx = THREE.MathUtils.lerp(o.hip[0], o.hem[0], k);
      rz = THREE.MathUtils.lerp(o.hip[1], o.hem[1], k);
    }
    for (let u = 0; u < U; u++) {
      const th = (u / U) * Math.PI * 2;
      let r = 1;
      if (o.pleats && v > 0) {
        const front = Math.max(0, Math.cos(th));
        const inSector = Math.abs(Math.atan2(Math.sin(th), Math.cos(th))) < o.pleats.sector;
        if (inSector) {
          const tri = Math.abs(((u * o.pleats.count) / U) % 2 - 1) * 2 - 1;
          r += (o.pleats.amp * tri * front * Math.min(1, s * 3)) / Math.max(rx, 0.05);
        }
      }
      const i = (v * U + u) * 3;
      positions[i] = Math.sin(th) * rx * r;
      positions[i + 1] = y;
      positions[i + 2] = Math.cos(th) * rz * r + 0.004;
    }
  }
  return buildPart(rig, {
    id: o.id,
    U,
    V,
    closedU: true,
    positions,
    pinned: (_u, v) => v === 0,
    skin: () => rig.hips,
    material: o.material,
    weight: o.weight,
    heavyHem: true,
  });
}

/** Drape strip hanging from a set of pinned points on a bone (pallu / dupatta). */
function strip(
  rig: Rig,
  o: {
    id: string;
    U: number;
    V: number;
    top: THREE.Vector3[]; // bind-pose rig-root points (U of them, left → right)
    length: number;
    backOffset: number;
    bone: THREE.Object3D;
    material: THREE.Material;
    weight: number;
  },
): ClothPart {
  const { U, V } = o;
  const positions = new Float32Array(U * V * 3);
  for (let v = 0; v < V; v++) {
    const s = v / (V - 1);
    for (let u = 0; u < U; u++) {
      const t = o.top[u];
      const i = (v * U + u) * 3;
      positions[i] = t.x * (1 - 0.15 * s);
      positions[i + 1] = t.y - s * o.length;
      positions[i + 2] = t.z - o.backOffset * Math.sin(Math.min(1, s * 4) * Math.PI * 0.5);
    }
  }
  return buildPart(rig, {
    id: o.id,
    U,
    V,
    closedU: false,
    positions,
    pinned: (_u, v) => v === 0,
    skin: (_u, v) => (v < 2 ? o.bone : rig.hips),
    material: o.material,
    weight: o.weight,
    heavyHem: true,
  });
}

export interface GarmentOptions {
  kind: GarmentKind;
  primary: string;
  accent: string;
  resolution: 0 | 1 | 2;
}

export function buildGarment(rig: Rig, o: GarmentOptions): Garment {
  const d = rig.dims;
  const H = d.height;
  const R = resolutionTable[o.resolution];
  const parts: ClothPart[] = [];
  const depth = d.torsoDepth;
  // waistband sits exactly at the spine joint so no gap shows at the midriff
  const topY = d.hipsY + d.spineLen * 1.04;
  const hipY = d.hipsY - 0.01 * H;
  const ground = d.ankleY * 0.6;

  if (o.kind === 'dress') {
    const mat = clothMaterial(o.primary, satin(o.primary, o.accent), { roughness: 0.32, sheen: 0.9, clearcoat: 0.15 });
    parts.push(
      skirt(rig, {
        id: 'skirt',
        U: R.skirtU,
        V: R.skirtV,
        topY,
        hemY: ground + 0.035 * H,
        waist: [d.waistR + 0.008 * H, (d.waistR + 0.008 * H) * depth * 1.05],
        hip: [d.hipR + 0.012 * H, (d.hipR + 0.012 * H) * depth * 1.1],
        hipY,
        hem: [d.hipR * 2.15, d.hipR * 2.0],
        material: mat,
        weight: 1,
      }),
    );
  } else if (o.kind === 'saree' || o.kind === 'lehenga') {
    const isSaree = o.kind === 'saree';
    const mat = clothMaterial(o.primary, fabricWithBorder(isSaree ? 'saree' : 'lehenga', o.primary, o.accent), { roughness: isSaree ? 0.45 : 0.55 });
    parts.push(
      skirt(rig, {
        id: 'skirt',
        U: R.skirtU,
        V: R.skirtV,
        topY,
        hemY: ground + 0.012 * H,
        waist: [d.waistR + 0.012 * H, (d.waistR + 0.012 * H) * depth * 1.05],
        hip: [d.hipR + 0.014 * H, (d.hipR + 0.014 * H) * depth * 1.12],
        hipY,
        hem: isSaree ? [d.hipR * 1.55, d.hipR * 1.45] : [d.hipR * 2.7, d.hipR * 2.55],
        pleats: isSaree ? { amp: (0.017 * H) / 1.7, count: 12, sector: 0.8 } : { amp: 0.009, count: 18, sector: Math.PI },
        material: mat,
        weight: isSaree ? 1 : 1.35,
      }),
    );
    // pallu (saree, over the left shoulder) or dupatta (lehenga, across the back)
    const chestY = d.hipsY + d.spineLen + d.chestLen;
    const shoulderTop = chestY + d.clavicleY + 0.012 * H;
    const back = -d.chestR * depth * 0.95;
    const U = R.stripU;
    const top: THREE.Vector3[] = [];
    for (let u = 0; u < U; u++) {
      const s = u / (U - 1);
      if (isSaree) {
        // from the shoulder blade centre to the top of the left shoulder
        top.push(new THREE.Vector3(THREE.MathUtils.lerp(0.02 * H, d.shoulderHalf * 0.85, s), THREE.MathUtils.lerp(shoulderTop - 0.035 * H, shoulderTop, s), THREE.MathUtils.lerp(back, back * 0.35, s)));
      } else {
        const x = THREE.MathUtils.lerp(-d.shoulderHalf * 0.85, d.shoulderHalf * 0.85, s);
        top.push(new THREE.Vector3(x, shoulderTop - 0.01 * H * (1 - Math.abs(2 * s - 1)), back * (0.55 + 0.4 * (1 - Math.abs(2 * s - 1)))));
      }
    }
    const pmat = clothMaterial(isSaree ? o.primary : o.accent, fabricWithBorder(isSaree ? 'saree' : 'dupatta', isSaree ? o.primary : o.accent, isSaree ? o.accent : o.primary), {
      roughness: 0.5,
      transmission: 0,
    });
    parts.push(
      strip(rig, {
        id: isSaree ? 'pallu' : 'dupatta',
        U,
        V: R.stripV,
        top,
        length: isSaree ? 0.62 * H : 0.5 * H,
        backOffset: 0.05 * H,
        bone: rig.chest,
        material: pmat,
        weight: isSaree ? 0.8 : 0.55,
      }),
    );
  } else {
    // sportswear: loose longline tee hem (tube) from mid-chest to below hips
    const mat = clothMaterial(o.primary, knit(o.primary, o.accent), { roughness: 0.82, sheen: 0.6 });
    const chestY = d.hipsY + d.spineLen + d.chestLen;
    parts.push(
      skirtFromChest(rig, {
        U: Math.round(R.skirtU * 0.8),
        V: Math.max(8, Math.round(R.skirtV * 0.55)),
        topY: chestY + 0.02 * H,
        hemY: d.hipsY - 0.06 * H,
        top: [d.chestR + 0.01 * H, (d.chestR + 0.01 * H) * depth * 1.05],
        mid: [d.waistR + 0.02 * H, (d.waistR + 0.02 * H) * depth * 1.15],
        hem: [d.hipR + 0.025 * H, (d.hipR + 0.025 * H) * depth * 1.15],
        material: mat,
      }),
    );
  }

  return {
    kind: o.kind,
    parts,
    dispose() {
      for (const p of parts) {
        p.geometry.dispose();
        const m = p.mesh.material as THREE.MeshPhysicalMaterial;
        m.dispose();
      }
    },
  };
}

function skirtFromChest(
  rig: Rig,
  o: { U: number; V: number; topY: number; hemY: number; top: [number, number]; mid: [number, number]; hem: [number, number]; material: THREE.Material },
): ClothPart {
  const { U, V } = o;
  const positions = new Float32Array(U * V * 3);
  for (let v = 0; v < V; v++) {
    const s = v / (V - 1);
    const y = THREE.MathUtils.lerp(o.topY, o.hemY, s);
    const a = s < 0.5 ? s / 0.5 : 1;
    const b = s < 0.5 ? 0 : (s - 0.5) / 0.5;
    const rx = s < 0.5 ? THREE.MathUtils.lerp(o.top[0], o.mid[0], a) : THREE.MathUtils.lerp(o.mid[0], o.hem[0], b);
    const rz = s < 0.5 ? THREE.MathUtils.lerp(o.top[1], o.mid[1], a) : THREE.MathUtils.lerp(o.mid[1], o.hem[1], b);
    for (let u = 0; u < U; u++) {
      const th = (u / U) * Math.PI * 2;
      const i = (v * U + u) * 3;
      positions[i] = Math.sin(th) * rx;
      positions[i + 1] = y;
      positions[i + 2] = Math.cos(th) * rz;
    }
  }
  const chestY = rig.dims.hipsY + rig.dims.spineLen + rig.dims.chestLen;
  return buildPart(rig, {
    id: 'tee',
    U,
    V,
    closedU: true,
    positions,
    pinned: (_u, v) => v === 0,
    skin: (_u, v) => {
      const y = THREE.MathUtils.lerp(o.topY, o.hemY, v / (V - 1));
      return y > chestY ? rig.chest : y > rig.dims.hipsY + rig.dims.spineLen * 0.5 ? rig.spine : rig.hips;
    },
    material: o.material,
    weight: 0.7,
  });
}
