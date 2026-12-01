import * as THREE from 'three';
import type { CharacterSpec, ClothingPreset } from '../types';
import type { BodyDims, Rig } from './rig';
import { fabricWithBorder, hairTexture, knit, satin } from '../textures';

/**
 * Builds the visual body of a procedural avatar on top of a Rig:
 * lathe-profiled body segments (smooth "designer mannequin" look), face with
 * animatable eyelids and mouth, hairstyle, and fitted (non-simulated)
 * clothing layers. Simulated garments live in cloth/garments.ts.
 */

type Profile = [number, number][]; // [t along segment 0..1, radius]

interface SegmentDef {
  id: string;
  bone: keyof Rig | 'chestVolume';
  profile: Profile;
  length: number;
  /** -1 = segment hangs down from the bone, +1 = grows up */
  dir: 1 | -1;
  offset?: THREE.Vector3;
  scale?: THREE.Vector3;
  /** body region used by fitted clothing */
  region: Region;
}

export type Region =
  | 'pelvis'
  | 'abdomen'
  | 'chest'
  | 'neck'
  | 'upperArm'
  | 'foreArm'
  | 'hand'
  | 'thigh'
  | 'shin'
  | 'foot'
  | 'joint';

function latheGeometry(profile: Profile, length: number, dir: 1 | -1, radial = 24) {
  const pts = profile.map(([t, r]) => new THREE.Vector2(Math.max(0.0005, r), dir * t * length));
  pts.sort((a, b) => a.y - b.y);
  // close ends
  pts.unshift(new THREE.Vector2(0.0002, pts[0].y - 0.0001));
  pts.push(new THREE.Vector2(0.0002, pts[pts.length - 1].y + 0.0001));
  const g = new THREE.LatheGeometry(pts, radial);
  g.computeVertexNormals();
  return g;
}

export function segmentDefs(d: BodyDims): SegmentDef[] {
  const H = d.height;
  const defs: SegmentDef[] = [];
  const zs = new THREE.Vector3(1, 1, d.torsoDepth);
  // pelvis: from crotch up to the waist (hips bone)
  defs.push({
    id: 'pelvis',
    bone: 'hips',
    dir: 1,
    length: d.spineLen + 0.075 * H,
    offset: new THREE.Vector3(0, -0.075 * H, 0),
    scale: zs,
    region: 'pelvis',
    profile: [
      [0, d.hipR * 0.45],
      [0.12, d.hipR * 0.82],
      [0.32, d.hipR * 0.99],
      [0.5, d.hipR],
      [0.75, (d.hipR + d.waistR) / 2],
      [1, d.waistR * 1.02],
    ],
  });
  defs.push({
    id: 'abdomen',
    bone: 'spine',
    dir: 1,
    length: d.chestLen,
    scale: zs,
    region: 'abdomen',
    profile: [
      [0, d.waistR * 1.02],
      [0.35, d.waistR],
      [0.75, (d.waistR + d.chestR) / 2],
      [1, d.chestR * 0.96],
    ],
  });
  defs.push({
    id: 'chest',
    bone: 'chestVolume',
    dir: 1,
    length: d.neckLen + 0.018 * H,
    scale: new THREE.Vector3(1, 1, d.torsoDepth * 1.02),
    region: 'chest',
    profile: [
      [0, d.chestR * 0.96],
      [0.35, d.chestR],
      [0.62, d.chestR * 0.98],
      [0.82, d.chestR * 0.86],
      [0.93, d.neckR * 2.0],
      [1, d.neckR * 1.15],
    ],
  });
  defs.push({
    id: 'neck',
    bone: 'neck',
    dir: 1,
    length: d.headLen + 0.03 * H,
    offset: new THREE.Vector3(0, -0.012 * H, 0),
    region: 'neck',
    profile: [
      [0, d.neckR * 1.15],
      [0.3, d.neckR],
      [1, d.neckR * 0.95],
    ],
  });
  for (const s of ['L', 'R'] as const) {
    defs.push({
      id: `upperArm${s}`,
      bone: `upperArm${s}`,
      dir: -1,
      length: d.upperArm,
      region: 'upperArm',
      profile: [
        [0, d.upperArmR * 1.1],
        [0.25, d.upperArmR],
        [0.7, d.upperArmR * 0.88],
        [1, d.foreArmR * 1.02],
      ],
    });
    defs.push({
      id: `foreArm${s}`,
      bone: `lowerArm${s}`,
      dir: -1,
      length: d.foreArm,
      region: 'foreArm',
      profile: [
        [0, d.foreArmR * 1.02],
        [0.25, d.foreArmR * 1.06],
        [0.7, d.foreArmR * 0.8],
        [1, d.wristR],
      ],
    });
    defs.push({
      id: `thigh${s}`,
      bone: `upperLeg${s}`,
      dir: -1,
      length: d.thigh,
      region: 'thigh',
      profile: [
        [0, d.thighR * 1.02],
        [0.2, d.thighR],
        [0.7, (d.thighR + d.kneeR) * 0.52],
        [1, d.kneeR],
      ],
    });
    defs.push({
      id: `shin${s}`,
      bone: `lowerLeg${s}`,
      dir: -1,
      length: d.shin,
      region: 'shin',
      profile: [
        [0, d.kneeR],
        [0.28, d.calfR],
        [0.7, d.calfR * 0.72],
        [1, d.ankleR],
      ],
    });
  }
  return defs;
}

export interface AvatarVisual {
  root: THREE.Object3D;
  skin: THREE.MeshPhysicalMaterial;
  fitted: THREE.Object3D[];
  anchors: {
    ponytail?: { bone: THREE.Object3D; local: THREE.Vector3; radius: number; length: number; segments: number };
    earrings: { bone: THREE.Object3D; local: THREE.Vector3 }[];
  };
  hairMaterial: THREE.MeshPhysicalMaterial;
  goldMaterial: THREE.MeshPhysicalMaterial;
  dispose(): void;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, shadow = true) {
  const o = new THREE.Mesh(g, m);
  o.castShadow = shadow;
  o.receiveShadow = shadow;
  return o;
}

function boneOf(rig: Rig, name: SegmentDef['bone']): THREE.Object3D {
  if (name === 'chestVolume') return rig.shapes.chestVolume;
  return rig[name as keyof Rig] as THREE.Object3D;
}

export function buildAvatar(spec: CharacterSpec, rig: Rig): AvatarVisual {
  const d = rig.dims;
  const H = d.height;
  const skinCol = new THREE.Color(spec.skinTone);
  const skin = new THREE.MeshPhysicalMaterial({
    color: skinCol,
    roughness: 0.5,
    metalness: 0,
    sheen: 0.35,
    sheenColor: skinCol.clone().lerp(new THREE.Color('#ffd9c4'), 0.5),
    sheenRoughness: 0.55,
    clearcoat: 0.06,
    clearcoatRoughness: 0.5,
  });
  skin.name = 'skin';
  const geoms: THREE.BufferGeometry[] = [];
  const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, pos?: THREE.Vector3, scale?: THREE.Vector3, shadow = true) => {
    geoms.push(g);
    const o = mesh(g, m, shadow);
    if (pos) o.position.copy(pos);
    if (scale) o.scale.copy(scale);
    o.userData.avatarPart = true;
    parent.add(o);
    return o;
  };

  for (const def of segmentDefs(d)) {
    add(boneOf(rig, def.bone), latheGeometry(def.profile, def.length, def.dir), skin, def.offset, def.scale);
  }
  // joints
  const sphere = (r: number) => new THREE.SphereGeometry(r, 20, 14);
  for (const s of ['L', 'R'] as const) {
    add(rig[`upperArm${s}`], sphere(d.upperArmR * 1.18), skin, undefined, new THREE.Vector3(1.05, 1, 1));
    add(rig[`lowerArm${s}`], sphere(d.foreArmR * 1.02), skin);
    add(rig[`lowerLeg${s}`], sphere(d.kneeR * 1.02), skin);
    add(rig[`upperLeg${s}`], sphere(d.thighR * 0.98), skin, new THREE.Vector3(0, -0.01 * H, 0));
    add(rig[`foot${s}`], sphere(d.ankleR * 1.05), skin);
    // hands: mitten + thumb
    const hand = add(rig[`hand${s}`], new THREE.CapsuleGeometry(d.wristR * 0.85, d.hand * 0.5, 6, 12), skin, new THREE.Vector3(0, -d.hand * 0.42, 0.002 * H), new THREE.Vector3(1.3, 1, 0.5));
    hand.name = `handMesh${s}`;
    const thumb = add(rig[`hand${s}`], new THREE.CapsuleGeometry(d.wristR * 0.38, d.hand * 0.32, 4, 8), skin, new THREE.Vector3((s === 'L' ? -1 : 1) * -0.012 * H * 0, -d.hand * 0.32, 0.016 * H));
    thumb.rotation.x = 0.5;
    // feet (bare-foot shape; shoes are added as fitted clothing)
    const foot = add(
      rig[`foot${s}`],
      new THREE.CapsuleGeometry(d.ankleY * 0.5, d.footLen * 0.62, 6, 12),
      skin,
      new THREE.Vector3(0, -d.ankleY * 0.55, (d.footLen - d.heel) * 0.5 - d.heel * 0.5),
      new THREE.Vector3(1.15, 1, 1),
    );
    foot.rotation.x = Math.PI / 2;
  }

  // ---- head & face (features are placed on the head ellipsoid surface)
  const hr = d.headR;
  const headC = new THREE.Vector3(0, 0.84 * hr, 0.04 * hr);
  const hs = new THREE.Vector3(0.8, 1.0, 0.92);
  // egg-shaped head profile (relative to the head centre, units of headR)
  const HEAD_PROFILE: [number, number][] = [
    [-1.0, 0.0],
    [-0.96, 0.28],
    [-0.82, 0.52],
    [-0.58, 0.76],
    [-0.28, 0.92],
    [0.08, 1.0],
    [0.45, 0.96],
    [0.75, 0.78],
    [0.93, 0.46],
    [1.0, 0.0],
  ];
  const rAt = (yRel: number) => {
    const t = THREE.MathUtils.clamp(yRel, -1, 1);
    for (let i = 1; i < HEAD_PROFILE.length; i++) {
      const [y0, r0] = HEAD_PROFILE[i - 1];
      const [y1, r1] = HEAD_PROFILE[i];
      if (t <= y1) return r0 + ((r1 - r0) * (t - y0)) / (y1 - y0);
    }
    return 0;
  };
  const surfZ = (x: number, y: number) => {
    const r = rAt((y - headC.y) / hr) * hr;
    return headC.z + hs.z * r * Math.sqrt(Math.max(0, 1 - (x / Math.max(1e-6, hs.x * r)) ** 2));
  };
  const headGeo = new THREE.LatheGeometry(
    HEAD_PROFILE.map(([y, r]) => new THREE.Vector2(Math.max(0.0005, r * hr), y * hr)),
    40,
  );
  headGeo.computeVertexNormals();
  add(rig.head, headGeo, skin, headC, hs);
  const noseY = headC.y - 0.12 * hr;
  add(rig.head, new THREE.SphereGeometry(hr * 0.085, 16, 12), skin, new THREE.Vector3(0, noseY, surfZ(0, noseY) + 0.01 * hr), new THREE.Vector3(0.8, 1.3, 1.0));
  for (const s of [1, -1]) {
    add(rig.head, new THREE.SphereGeometry(hr * 0.17, 16, 12), skin, new THREE.Vector3(s * 0.8 * hr, headC.y - 0.04 * hr, headC.z - 0.04 * hr), new THREE.Vector3(0.42, 1, 0.75));
  }
  const white = new THREE.MeshStandardMaterial({ color: '#f4efe9', roughness: 0.2 });
  const iris = new THREE.MeshStandardMaterial({ color: spec.eyeColor, roughness: 0.1, metalness: 0.1 });
  const pupil = new THREE.MeshBasicMaterial({ color: '#050302' });
  const eyeR = hr * 0.12;
  const eyeY = headC.y + 0.04 * hr;
  const eyeX = 0.3 * hr;
  const eyeZ = surfZ(eyeX, eyeY) - eyeR * 0.5;
  for (const s of [1, -1]) {
    add(rig.head, sphere(eyeR), white, new THREE.Vector3(s * eyeX, eyeY, eyeZ), undefined, false);
    add(rig.head, sphere(eyeR * 0.56), iris, new THREE.Vector3(s * eyeX, eyeY, eyeZ + eyeR * 0.78), new THREE.Vector3(1, 1, 0.5), false);
    add(rig.head, sphere(eyeR * 0.26), pupil, new THREE.Vector3(s * eyeX, eyeY, eyeZ + eyeR * 0.98), new THREE.Vector3(1, 1, 0.35), false);
  }
  // eyelids: front-facing hemispheres in the 'eyelids' group (scale.y animates)
  const lids = rig.shapes.eyelids;
  // group origin at the top of the eye: scale.y 0.06 = open (thin upper lid), 1 = closed
  lids.position.set(0, eyeY + eyeR * 1.08, 0);
  const lidGeo = new THREE.SphereGeometry(eyeR * 1.12, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  lidGeo.rotateX(Math.PI / 2);
  for (const s of [1, -1]) add(lids, lidGeo.clone(), skin, new THREE.Vector3(s * eyeX, -eyeR * 1.08, eyeZ), undefined, false);
  geoms.push(lidGeo);
  // brows
  const hairTex = hairTexture(spec.hairColor);
  const hairMat = new THREE.MeshPhysicalMaterial({
    color: hairTex ? '#ffffff' : spec.hairColor,
    map: hairTex,
    roughness: 0.62,
    sheen: 0.5,
    sheenColor: new THREE.Color(spec.hairColor).lerp(new THREE.Color('#ffffff'), 0.25),
    sheenRoughness: 0.5,
  });
  for (const s of [1, -1]) {
    const by = eyeY + 0.21 * hr;
    const b = add(rig.head, new THREE.CapsuleGeometry(hr * 0.022, hr * 0.2, 3, 6), new THREE.MeshStandardMaterial({ color: spec.hairColor, roughness: 0.8 }), new THREE.Vector3(s * eyeX, by, surfZ(eyeX, by) + 0.004), undefined, false);
    b.rotation.z = Math.PI / 2 + s * 0.14;
  }
  // mouth: lips ellipsoid, scale.y animated through the 'mouth' node
  const mouth = rig.shapes.mouth;
  const mouthY = headC.y - 0.42 * hr;
  mouth.position.set(0, mouthY, surfZ(0, mouthY) + 0.035 * hr);
  const lipMat = new THREE.MeshStandardMaterial({ color: skinCol.clone().lerp(new THREE.Color('#8a2840'), 0.5), roughness: 0.4 });
  add(mouth, sphere(hr * 0.16), lipMat, undefined, new THREE.Vector3(1, 0.3, 0.32), false);
  add(mouth, sphere(hr * 0.12), new THREE.MeshBasicMaterial({ color: '#2a0b12' }), new THREE.Vector3(0, 0, 0.012 * hr), new THREE.Vector3(1, 0.18, 0.3), false);

  // ---- hair: cap tilted back so the forehead and eyes stay visible
  const anchors: AvatarVisual['anchors'] = { earrings: [] };
  const capGeo = new THREE.SphereGeometry(hr * 1.07, 40, 22, 0, Math.PI * 2, 0, Math.PI * 0.55);
  capGeo.rotateX(-0.72);
  add(rig.head, capGeo, hairMat, headC.clone().add(new THREE.Vector3(0, 0.03 * hr, -0.02 * hr)), new THREE.Vector3(0.88, 1.0, 0.98));
  switch (spec.hairStyle) {
    case 'bun':
      add(rig.head, sphere(hr * 0.4), hairMat, headC.clone().add(new THREE.Vector3(0, 0.35 * hr, -0.85 * hr)));
      break;
    case 'ponytail':
      add(rig.head, new THREE.TorusGeometry(hr * 0.11, hr * 0.04, 8, 16), new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.8, roughness: 0.3 }), headC.clone().add(new THREE.Vector3(0, 0.22 * hr, -0.98 * hr)));
      anchors.ponytail = { bone: rig.head, local: headC.clone().add(new THREE.Vector3(0, 0.2 * hr, -1.02 * hr)), radius: hr * 0.13, length: 0.34 * (H / 1.7), segments: 9 };
      break;
    case 'braid':
      add(rig.head, sphere(hr * 0.22), hairMat, headC.clone().add(new THREE.Vector3(0, -0.15 * hr, -0.92 * hr)));
      anchors.ponytail = { bone: rig.head, local: headC.clone().add(new THREE.Vector3(0, -0.18 * hr, -1.0 * hr)), radius: hr * 0.12, length: 0.55 * (H / 1.7), segments: 13 };
      break;
    case 'bob': {
      const gap = 1.5;
      const bob = new THREE.SphereGeometry(hr * 1.12, 40, 18, Math.PI / 2 + gap / 2, Math.PI * 2 - gap, Math.PI * 0.2, Math.PI * 0.46);
      add(rig.head, bob, hairMat, headC.clone().add(new THREE.Vector3(0, -0.02 * hr, -0.05 * hr)), new THREE.Vector3(0.95, 1.05, 1.0));
      break;
    }
    case 'short':
    default:
      add(rig.head, sphere(hr * 0.98), hairMat, headC.clone().add(new THREE.Vector3(0, 0.2 * hr, -0.16 * hr)), new THREE.Vector3(0.88, 0.8, 0.92));
      break;
  }

  const gold = new THREE.MeshPhysicalMaterial({ color: '#d4af37', metalness: 1, roughness: 0.28, clearcoat: 0.6 });
  for (const s of [1, -1]) anchors.earrings.push({ bone: rig.head, local: new THREE.Vector3(s * 0.8 * hr, headC.y - 0.26 * hr, headC.z) });

  return {
    root: rig.root,
    skin,
    fitted: [],
    anchors,
    hairMaterial: hairMat,
    goldMaterial: gold,
    dispose() {
      geoms.forEach((g) => g.dispose());
      skin.dispose();
      hairMat.dispose();
      gold.dispose();
      white.dispose();
      iris.dispose();
      lipMat.dispose();
      pupil.dispose();
      hairTex?.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Fitted (bone-following) clothing layers

export interface FittedOptions {
  preset: ClothingPreset | 'lehenga';
  primary: string;
  accent: string;
}

function fabricMaterial(color: string, map: THREE.Texture | null, opts: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: map ? '#ffffff' : color,
    map: map ?? null,
    roughness: 0.72,
    sheen: 1,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.45),
    sheenRoughness: 0.45,
    side: THREE.FrontSide,
    ...opts,
  });
}

export function dressFitted(rig: Rig, visual: AvatarVisual, o: FittedOptions) {
  for (const f of visual.fitted) {
    f.parent?.remove(f);
    f.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) {
        (c as THREE.Mesh).geometry.dispose();
        const m = (c as THREE.Mesh).material as THREE.Material;
        m.dispose();
      }
    });
  }
  visual.fitted = [];
  const d = rig.dims;
  const H = d.height;
  const defs = segmentDefs(d);
  const inflate = (def: SegmentDef, mat: THREE.Material, extra = 0.006 * H, cut?: [number, number]) => {
    let prof = def.profile.map(([t, r]) => [t, r + extra] as [number, number]);
    if (cut) {
      prof = prof.filter(([t]) => t >= cut[0] && t <= cut[1]);
      if (prof.length < 2) prof = [[cut[0], def.profile[0][1] + extra], [cut[1], def.profile[def.profile.length - 1][1] + extra]];
      prof = prof.map(([t, r]) => [t, r]);
      const len = def.length;
      void len;
    }
    const g = latheGeometry(prof, def.length, def.dir, 28);
    const m = mesh(g, mat);
    if (def.offset) m.position.copy(def.offset);
    if (def.scale) m.scale.copy(def.scale);
    boneOf(rig, def.bone).add(m);
    visual.fitted.push(m);
    return m;
  };
  const joint = (bone: THREE.Object3D, r: number, mat: THREE.Material, pos?: THREE.Vector3) => {
    const m = mesh(new THREE.SphereGeometry(r, 20, 14), mat);
    if (pos) m.position.copy(pos);
    bone.add(m);
    visual.fitted.push(m);
  };
  const shoe = (mat: THREE.Material, height = 1.0) => {
    for (const s of ['L', 'R'] as const) {
      const g = new THREE.CapsuleGeometry(d.ankleY * 0.62 * height, d.footLen * 0.66, 6, 14);
      const m = mesh(g, mat);
      m.rotation.x = Math.PI / 2;
      m.scale.set(1.2, 1, 1.05);
      m.position.set(0, -d.ankleY * 0.5, (d.footLen - d.heel) * 0.5 - d.heel * 0.5);
      rig[`foot${s}`].add(m);
      visual.fitted.push(m);
    }
  };
  const byRegion = (r: Region) => defs.filter((x) => x.region === r);

  if (o.preset === 'sportswear') {
    const top = fabricMaterial(o.primary, knit(o.primary, o.accent), { roughness: 0.8 });
    const legs = fabricMaterial('#1f1f2e', knit('#1f1f2e', o.accent), { roughness: 0.85 });
    for (const r of ['pelvis', 'abdomen', 'chest'] as Region[]) for (const def of byRegion(r)) inflate(def, r === 'pelvis' ? legs : top, 0.007 * H);
    for (const def of [...byRegion('upperArm'), ...byRegion('foreArm')]) inflate(def, top, 0.005 * H);
    for (const def of [...byRegion('thigh'), ...byRegion('shin')]) inflate(def, legs, 0.007 * H);
    for (const s of ['L', 'R'] as const) {
      joint(rig[`upperArm${s}`], d.upperArmR * 1.24, top);
      joint(rig[`lowerArm${s}`], d.foreArmR * 1.1, top);
      joint(rig[`lowerLeg${s}`], d.kneeR * 1.12, legs);
      joint(rig[`upperLeg${s}`], d.thighR * 1.04, legs, new THREE.Vector3(0, -0.01 * H, 0));
    }
    shoe(new THREE.MeshPhysicalMaterial({ color: '#f4f4f5', roughness: 0.4, clearcoat: 0.4 }), 1.08);
  } else if (o.preset === 'dress') {
    const body = fabricMaterial(o.primary, satin(o.primary, o.accent), { roughness: 0.35, sheen: 0.8 });
    const tights = fabricMaterial('#1a1020', null, { roughness: 0.6 });
    for (const r of ['pelvis', 'abdomen', 'chest'] as Region[]) for (const def of byRegion(r)) inflate(def, body, 0.006 * H);
    for (const def of [...byRegion('upperArm'), ...byRegion('foreArm')]) inflate(def, body, 0.004 * H);
    for (const def of [...byRegion('thigh'), ...byRegion('shin')]) inflate(def, tights, 0.003 * H);
    for (const s of ['L', 'R'] as const) {
      joint(rig[`upperArm${s}`], d.upperArmR * 1.22, body);
      joint(rig[`lowerArm${s}`], d.foreArmR * 1.08, body);
      joint(rig[`lowerLeg${s}`], d.kneeR * 1.06, tights);
    }
    shoe(new THREE.MeshPhysicalMaterial({ color: o.accent, metalness: 0.6, roughness: 0.3 }), 0.9);
  } else {
    // saree or lehenga: fitted blouse (choli) + drape band; skirt & pallu are simulated
    const isSaree = o.preset === 'saree';
    const blouseCol = `#${new THREE.Color(o.primary).lerp(new THREE.Color('#000000'), 0.35).getHexString()}`;
    const blouse = fabricMaterial(blouseCol, null, { roughness: 0.42, sheen: 1, sheenColor: new THREE.Color(o.accent) });
    const drape = fabricMaterial(o.primary, fabricWithBorder(isSaree ? 'saree' : 'lehenga', o.primary, o.accent), { roughness: 0.55 });
    const under = fabricMaterial(o.primary, null, { roughness: 0.7 });
    for (const def of byRegion('chest')) inflate(def, blouse, 0.006 * H);
    for (const def of byRegion('upperArm')) inflate(def, blouse, 0.004 * H);
    for (const def of byRegion('foreArm')) inflate(def, blouse, 0.0035 * H);
    for (const def of [...byRegion('abdomen'), ...byRegion('pelvis')]) inflate(def, drape, 0.008 * H);
    for (const def of [...byRegion('thigh'), ...byRegion('shin')]) inflate(def, under, 0.004 * H);
    for (const s of ['L', 'R'] as const) {
      joint(rig[`upperArm${s}`], d.upperArmR * 1.22, blouse);
      joint(rig[`lowerArm${s}`], d.foreArmR * 1.08, blouse);
      // bangles
      for (let k = 0; k < 3; k++) {
        const b = mesh(new THREE.TorusGeometry(d.wristR * 1.35, d.wristR * 0.12, 8, 24), visual.goldMaterial.clone());
        b.rotation.x = Math.PI / 2;
        b.position.set(0, -d.foreArm * (0.86 + k * 0.035), 0);
        rig[`lowerArm${s}`].add(b);
        visual.fitted.push(b);
      }
    }
    // diagonal drape band across the torso (right hip → left shoulder)
    const pts = [
      new THREE.Vector3(-d.waistR * 0.95, -0.16 * H, d.waistR * d.torsoDepth * 0.9),
      new THREE.Vector3(-d.waistR * 0.2, -0.07 * H, d.waistR * d.torsoDepth * 1.08),
      new THREE.Vector3(d.chestR * 0.35, 0.02 * H, d.chestR * d.torsoDepth * 1.12),
      new THREE.Vector3(d.shoulderHalf * 0.72, 0.085 * H, d.chestR * d.torsoDepth * 0.7),
      new THREE.Vector3(d.shoulderHalf * 0.78, 0.112 * H, 0),
      new THREE.Vector3(d.shoulderHalf * 0.6, 0.095 * H, -d.chestR * d.torsoDepth * 0.85),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const band = new THREE.TubeGeometry(curve, 48, 0.026 * H, 12, false);
    const bandMesh = mesh(band, drape);
    bandMesh.scale.set(1, 1, 1);
    rig.chest.add(bandMesh);
    visual.fitted.push(bandMesh);
    // sandals
    shoe(new THREE.MeshPhysicalMaterial({ color: '#7a4a1e', roughness: 0.6 }), 0.7);
    // necklace
    const neck = mesh(new THREE.TorusGeometry(d.neckR * 1.55, d.neckR * 0.09, 8, 32), visual.goldMaterial.clone());
    neck.rotation.x = Math.PI / 2 - 0.35;
    neck.position.set(0, d.neckLen * 0.86, d.neckR * 0.25);
    rig.chest.add(neck);
    visual.fitted.push(neck);
  }
}
