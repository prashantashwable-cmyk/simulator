import * as THREE from 'three';
import type { BedSpec, ChairSpec, PropKind, StairsSpec } from '../motion/clips';
import type { Collider } from '../cloth/ClothSystem';
import { floorTexture, stairTexture } from '../textures';

export const ENVIRONMENTS = ['studio', 'rain', 'snow', 'sunset', 'neon'] as const;
export type EnvironmentKind = (typeof ENVIRONMENTS)[number];
export const ENVIRONMENT_LABELS: Record<EnvironmentKind, string> = {
  studio: 'Studio (Neon)',
  rain: 'Rain',
  snow: 'Snow',
  sunset: 'Golden Hour',
  neon: 'Night City',
};

interface EnvLook {
  bg: string;
  fog: string;
  fogNear: number;
  fogFar: number;
  hemiSky: string;
  hemiGround: string;
  hemi: number;
  key: string;
  keyI: number;
  keyPos: [number, number, number];
  rimA: string;
  rimB: string;
  rimI: number;
  floorRough: number;
  backdropTop: string;
  backdropBottom: string;
}

const LOOKS: Record<EnvironmentKind, EnvLook> = {
  studio: { bg: '#07030d', fog: '#0b0614', fogNear: 6, fogFar: 22, hemiSky: '#b9a3ff', hemiGround: '#1a0d22', hemi: 0.55, key: '#fff3e6', keyI: 2.4, keyPos: [2.5, 5, 3.5], rimA: '#ff2e88', rimB: '#d4af37', rimI: 18, floorRough: 0.35, backdropTop: '#05030a', backdropBottom: '#2a0f3d' },
  rain: { bg: '#05070d', fog: '#0b1220', fogNear: 3, fogFar: 14, hemiSky: '#8fb3ff', hemiGround: '#0b0f18', hemi: 0.45, key: '#cfe0ff', keyI: 1.6, keyPos: [-2, 6, 2], rimA: '#ff2e88', rimB: '#5ab0ff', rimI: 16, floorRough: 0.08, backdropTop: '#03050a', backdropBottom: '#132038' },
  snow: { bg: '#0d1018', fog: '#a8b4c8', fogNear: 4, fogFar: 18, hemiSky: '#e8f0ff', hemiGround: '#5b6378', hemi: 0.9, key: '#ffffff', keyI: 1.8, keyPos: [3, 6, 2], rimA: '#9ecbff', rimB: '#ffffff', rimI: 6, floorRough: 0.9, backdropTop: '#5f6b82', backdropBottom: '#d9e2f0' },
  sunset: { bg: '#1a0b06', fog: '#3b1a10', fogNear: 6, fogFar: 24, hemiSky: '#ffb36b', hemiGround: '#2a1208', hemi: 0.6, key: '#ffb067', keyI: 3.2, keyPos: [-4, 2.2, -3], rimA: '#ff6b3d', rimB: '#ffd27a', rimI: 10, floorRough: 0.5, backdropTop: '#2b0f2e', backdropBottom: '#ff8a3d' },
  neon: { bg: '#02020a', fog: '#090418', fogNear: 4, fogFar: 18, hemiSky: '#6a5cff', hemiGround: '#05030a', hemi: 0.35, key: '#d8d0ff', keyI: 1.4, keyPos: [2, 5, 3], rimA: '#00e5ff', rimB: '#ff2e88', rimI: 24, floorRough: 0.12, backdropTop: '#02020a', backdropBottom: '#1b0b3a' },
};

export class Stage {
  readonly group = new THREE.Group();
  readonly floor: THREE.Mesh;
  private floorTex: THREE.Texture | null;
  private hemi: THREE.HemisphereLight;
  readonly key: THREE.DirectionalLight;
  private rimA: THREE.SpotLight;
  private rimB: THREE.SpotLight;
  private backdrop: THREE.Mesh;
  private backdropMat: THREE.ShaderMaterial;
  private propGroup = new THREE.Group();
  private stairs: THREE.Mesh[] = [];
  private stairsSpec?: StairsSpec;
  private precip?: THREE.LineSegments | THREE.Points;
  private precipVel?: Float32Array;
  private skyline = new THREE.Group();
  env: EnvironmentKind = 'studio';
  intensity = 0.6;
  /** cloth box colliders for the current prop */
  propColliders: Collider[] = [];
  /** rapier boxes for the current prop */
  propBoxes: { center: THREE.Vector3; half: THREE.Vector3 }[] = [];
  prop: PropKind = 'none';

  constructor(private scene: THREE.Scene) {
    this.group.name = 'stage';
    this.floorTex = floorTexture();
    const floorMat = new THREE.MeshPhysicalMaterial({
      color: this.floorTex ? '#ffffff' : '#140b22',
      map: this.floorTex ?? null,
      roughness: 0.35,
      metalness: 0.2,
      clearcoat: 0.6,
      clearcoatRoughness: 0.25,
    });
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.floor.name = 'floor';
    this.group.add(this.floor);

    // glowing ring under the character
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.66, 96),
      new THREE.MeshBasicMaterial({ color: '#ff2e88', transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.002;
    ring.name = 'ring';
    this.group.add(ring);

    this.backdropMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 vP; void main(){ vP = (modelMatrix*vec4(position,1.0)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vP,1.0); }',
      fragmentShader: [
        'uniform vec3 top;',
        'uniform vec3 bottom;',
        'varying vec3 vP;',
        'void main(){',
        '  float h = clamp((vP.y + 1.0) / 9.0, 0.0, 1.0);',
        '  vec3 c = mix(bottom, top, pow(h, 0.6));',
        '  gl_FragColor = vec4(c, 1.0);',
        '  #include <colorspace_fragment>',
        '}',
      ].join('\n'),
    });
    this.backdrop = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), this.backdropMat);
    this.backdrop.name = 'backdrop';
    this.group.add(this.backdrop);

    this.hemi = new THREE.HemisphereLight('#ffffff', '#000000', 0.5);
    this.key = new THREE.DirectionalLight('#ffffff', 2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.camera.left = -2.5;
    this.key.shadow.camera.right = 2.5;
    this.key.shadow.camera.top = 3;
    this.key.shadow.camera.bottom = -1;
    this.key.shadow.camera.near = 0.5;
    this.key.shadow.camera.far = 15;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.rimA = new THREE.SpotLight('#ff2e88', 15, 12, Math.PI / 5, 0.6, 1.5);
    this.rimA.position.set(-2.6, 2.8, -2.2);
    this.rimB = new THREE.SpotLight('#d4af37', 15, 12, Math.PI / 5, 0.6, 1.5);
    this.rimB.position.set(2.6, 2.6, -2.0);
    for (const l of [this.rimA, this.rimB, this.key]) {
      l.target.position.set(0, 1, 0);
      this.group.add(l.target);
    }
    this.group.add(this.hemi, this.key, this.rimA, this.rimB, this.propGroup, this.skyline);
    this.scene.add(this.group);
    this.setEnvironment('studio', 0.6);
  }

  setShadows(enabled: boolean, size: number) {
    this.key.castShadow = enabled;
    if (this.key.shadow.mapSize.x !== size) {
      this.key.shadow.mapSize.set(size, size);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
  }

  setEnvironment(kind: EnvironmentKind, intensity: number) {
    const look = LOOKS[kind];
    this.env = kind;
    this.intensity = intensity;
    this.scene.background = new THREE.Color(look.bg);
    this.scene.fog = new THREE.Fog(look.fog, look.fogNear, look.fogFar * (kind === 'rain' || kind === 'snow' ? 1.4 - 0.6 * intensity : 1));
    this.hemi.color.set(look.hemiSky);
    this.hemi.groundColor.set(look.hemiGround);
    this.hemi.intensity = look.hemi;
    this.key.color.set(look.key);
    this.key.intensity = look.keyI * (kind === 'sunset' || kind === 'studio' ? 0.7 + 0.6 * intensity : 1);
    this.key.position.set(...look.keyPos);
    this.rimA.color.set(look.rimA);
    this.rimB.color.set(look.rimB);
    this.rimA.intensity = this.rimB.intensity = look.rimI * (kind === 'neon' || kind === 'studio' ? 0.5 + intensity : 1);
    (this.floor.material as THREE.MeshPhysicalMaterial).roughness = look.floorRough;
    (this.floor.material as THREE.MeshPhysicalMaterial).color.set(kind === 'snow' ? '#dfe6f2' : this.floorTex ? '#ffffff' : '#140b22');
    this.backdropMat.uniforms.top.value.set(look.backdropTop);
    this.backdropMat.uniforms.bottom.value.set(look.backdropBottom);
    this.buildPrecipitation(kind, intensity);
    this.buildSkyline(kind);
  }

  private buildSkyline(kind: EnvironmentKind) {
    this.skyline.clear();
    if (kind !== 'neon' && kind !== 'sunset') return;
    const rand = mulberry(42);
    const colors = kind === 'neon' ? ['#00e5ff', '#ff2e88', '#8b5cf6', '#d4af37'] : ['#2b1410', '#3a1a12', '#24100c'];
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2;
      const r = 13 + rand() * 5;
      const h = 2 + rand() * 9;
      const w = 0.8 + rand() * 1.6;
      const mat =
        kind === 'neon'
          ? new THREE.MeshStandardMaterial({ color: '#0b0820', emissive: colors[i % colors.length], emissiveIntensity: 0.08 + rand() * 0.25 })
          : new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 1 });
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat);
      b.position.set(Math.sin(a) * r, h / 2, Math.cos(a) * r);
      this.skyline.add(b);
      if (kind === 'neon' && rand() > 0.4) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(w * 1.02, 0.06, w * 1.02), new THREE.MeshBasicMaterial({ color: colors[(i + 1) % colors.length] }));
        stripe.position.set(b.position.x, h * (0.3 + rand() * 0.6), b.position.z);
        this.skyline.add(stripe);
      }
    }
  }

  private buildPrecipitation(kind: EnvironmentKind, intensity: number) {
    if (this.precip) {
      this.group.remove(this.precip);
      this.precip.geometry.dispose();
      (this.precip.material as THREE.Material).dispose();
      this.precip = undefined;
    }
    if (kind !== 'rain' && kind !== 'snow') return;
    const count = Math.round((kind === 'rain' ? 2600 : 1800) * (0.25 + intensity));
    const rand = mulberry(7);
    if (kind === 'rain') {
      const pos = new Float32Array(count * 6);
      this.precipVel = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const x = (rand() - 0.5) * 12;
        const y = rand() * 8;
        const z = (rand() - 0.5) * 12;
        pos.set([x, y, z, x, y + 0.18, z], i * 6);
        this.precipVel[i] = 8 + rand() * 4;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      this.precip = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#a9c7ff', transparent: true, opacity: 0.35 + 0.3 * intensity }));
    } else {
      const pos = new Float32Array(count * 3);
      this.precipVel = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        pos.set([(rand() - 0.5) * 12, rand() * 8, (rand() - 0.5) * 12], i * 3);
        this.precipVel[i] = 0.5 + rand() * 0.7;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      this.precip = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.035, transparent: true, opacity: 0.9, depthWrite: false }));
    }
    this.precip.frustumCulled = false;
    this.precip.name = 'precipitation';
    this.group.add(this.precip);
  }

  /** Cloth mass multiplier from the environment (wet fabric is heavier). */
  get fabricWetness() {
    return this.env === 'rain' ? 1 + 0.7 * this.intensity : this.env === 'snow' ? 1 + 0.15 * this.intensity : 1;
  }

  /** Extra downward air drag from precipitation. */
  get precipitationAir() {
    return this.env === 'rain' ? -1.5 * this.intensity : this.env === 'snow' ? -0.3 * this.intensity : 0;
  }

  setProp(kind: PropKind, spec: { stairs?: StairsSpec; chair?: ChairSpec; bed?: BedSpec }) {
    this.propGroup.clear();
    this.stairs = [];
    this.propColliders = [];
    this.propBoxes = [];
    this.prop = kind;
    this.floor.visible = kind !== 'stairs';
    const wood = new THREE.MeshPhysicalMaterial({ color: '#3b2216', roughness: 0.45, clearcoat: 0.5 });
    const velvet = new THREE.MeshPhysicalMaterial({ color: '#4a1440', roughness: 0.8, sheen: 1, sheenColor: new THREE.Color('#ff7ac0') });
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, collide = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      this.propGroup.add(m);
      if (collide) {
        const half = new THREE.Vector3(w / 2, h / 2, d / 2);
        const center = new THREE.Vector3(x, y, z);
        this.propColliders.push({ type: 'box', center, half, invRot: new THREE.Quaternion(), rot: new THREE.Quaternion() });
        this.propBoxes.push({ center: center.clone(), half: half.clone() });
      }
      return m;
    };
    if (kind === 'chair' && spec.chair) {
      const c = spec.chair;
      box(c.seatWidth, 0.06, c.seatDepth, velvet, 0, c.seatHeight - 0.03, c.seatZ);
      box(c.seatWidth, 0.62, 0.06, velvet, 0, c.seatHeight + 0.31, c.seatZ - c.seatDepth / 2 - 0.02);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) box(0.04, c.seatHeight - 0.06, 0.04, wood, (sx * (c.seatWidth - 0.06)) / 2, (c.seatHeight - 0.06) / 2, c.seatZ + (sz * (c.seatDepth - 0.06)) / 2, false);
    } else if (kind === 'bed' && spec.bed) {
      const b = spec.bed;
      box(b.width + 0.08, b.top - 0.22, b.length + 0.08, wood, 0, (b.top - 0.22) / 2, b.centerZ, false);
      box(b.width, 0.22, b.length, new THREE.MeshPhysicalMaterial({ color: '#efe7f5', roughness: 0.9, sheen: 0.6 }), 0, b.top - 0.11, b.centerZ);
      box(b.width + 0.08, 0.9, 0.08, wood, 0, 0.45 + b.top * 0.5, b.centerZ - b.length / 2 - 0.04, false);
      const pillow = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 12), velvet);
      pillow.scale.set(1.1, 0.22, 0.6);
      pillow.position.set(0, b.top + 0.05, b.centerZ - b.length / 2 + 0.28);
      pillow.castShadow = pillow.receiveShadow = true;
      this.propGroup.add(pillow);
    } else if (kind === 'stairs' && spec.stairs) {
      this.stairsSpec = spec.stairs;
      const tex = stairTexture();
      const mat = new THREE.MeshPhysicalMaterial({ color: tex ? '#ffffff' : '#2a1b3d', map: tex ?? null, roughness: 0.4, clearcoat: 0.4 });
      const s = spec.stairs;
      for (let j = 0; j < 16; j++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(s.width, 4, s.run), mat);
        m.castShadow = m.receiveShadow = true;
        this.propGroup.add(m);
        this.stairs.push(m);
      }
      for (let j = 0; j < 6; j++) {
        const half = new THREE.Vector3(s.width / 2, 2, s.run / 2);
        const center = new THREE.Vector3();
        this.propColliders.push({ type: 'box', center, half, invRot: new THREE.Quaternion(), rot: new THREE.Quaternion() });
        this.propBoxes.push({ center: center.clone(), half: half.clone() });
      }
      this.updateStairs(0);
    }
  }

  /** Position the infinite staircase for `s` steps scrolled (continuous). */
  updateStairs(s: number) {
    const sp = this.stairsSpec;
    if (!sp || this.prop !== 'stairs') return;
    const base = Math.floor(s);
    const frac = s - base;
    const treadY0 = sp.yLand - this.stairsAnkle;
    this.stairs.forEach((m, j) => {
      const k = j - 6;
      const y = treadY0 + (k - frac) * sp.rise;
      const zNose = sp.zLand + sp.noseAhead + (k - frac) * sp.run;
      m.position.set(0, y - 2, zNose - sp.run / 2);
    });
    for (let j = 0; j < 6; j++) {
      const k = j - 2;
      const c = (this.propColliders[j] as Extract<Collider, { type: 'box' }>).center;
      c.set(0, treadY0 + (k - frac) * sp.rise - 2, sp.zLand + sp.noseAhead + (k - frac) * sp.run - sp.run / 2);
      this.propBoxes[j].center.copy(c);
    }
  }
  stairsAnkle = 0.066;

  update(dt: number, opts: { floorOffset: number; floorSpeed: number; wind: THREE.Vector3 }) {
    if (this.floorTex) {
      // floor texture repeats 12× over 28 m → 1 tile = 28/12 m
      const tile = 28 / 12;
      this.floorTex.offset.y = ((-(opts.floorOffset / tile) % 1) + 1) % 1;
    }
    if (this.precip && this.precipVel) {
      const pos = this.precip.geometry.attributes.position as THREE.BufferAttribute;
      const a = pos.array as Float32Array;
      const n = this.precipVel.length;
      if (this.precip instanceof THREE.LineSegments) {
        for (let i = 0; i < n; i++) {
          const v = this.precipVel[i];
          const dx = opts.wind.x * 0.25 * dt;
          const dz = (opts.wind.z * 0.25 + -opts.floorSpeed) * dt;
          let y = a[i * 6 + 1] - v * dt;
          let x = a[i * 6] + dx;
          let z = a[i * 6 + 2] + dz;
          if (y < 0) {
            y += 8;
            x = ((x + 6) % 12 + 12) % 12 - 6;
            z = ((z + 6) % 12 + 12) % 12 - 6;
          }
          a[i * 6] = x;
          a[i * 6 + 1] = y;
          a[i * 6 + 2] = z;
          a[i * 6 + 3] = x - opts.wind.x * 0.02;
          a[i * 6 + 4] = y + 0.18;
          a[i * 6 + 5] = z - opts.wind.z * 0.02;
        }
      } else {
        const t = performance.now() * 0.001;
        for (let i = 0; i < n; i++) {
          let x = a[i * 3] + (opts.wind.x * 0.4 + Math.sin(t + i) * 0.15) * dt;
          let y = a[i * 3 + 1] - this.precipVel[i] * dt;
          let z = a[i * 3 + 2] + (opts.wind.z * 0.4 + -opts.floorSpeed) * dt;
          if (y < 0) y += 8;
          x = ((x + 6) % 12 + 12) % 12 - 6;
          z = ((z + 6) % 12 + 12) % 12 - 6;
          a[i * 3] = x;
          a[i * 3 + 1] = y;
          a[i * 3 + 2] = z;
        }
      }
      pos.needsUpdate = true;
    }
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.scene.remove(this.group);
  }
}

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
