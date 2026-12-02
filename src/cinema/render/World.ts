import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { LocationBibleEntry, TimeOfDay, Weather } from '../types';
import { rng } from '../rng';

/**
 * Procedural, seed-based world builder. The same LocationBibleEntry always
 * produces the same set, so environments persist across every shot of a
 * scene and across scenes that reuse a location. A clear corridor
 * (|x| < 5 m) is kept along the Z axis for blocking and walking.
 */

interface Lighting {
  sunElevation: number;
  sunAzimuth: number;
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
  fog: string;
  turbidity: number;
  rayleigh: number;
  night: boolean;
}

const LIGHT: Record<TimeOfDay, Lighting> = {
  dawn: { sunElevation: 6, sunAzimuth: 110, sunColor: '#ffc89a', sunIntensity: 1.6, hemiSky: '#ffd8c2', hemiGround: '#3a2a35', hemiIntensity: 0.55, exposure: 0.85, fog: '#d9b8b0', turbidity: 6, rayleigh: 2.5, night: false },
  day: { sunElevation: 52, sunAzimuth: 150, sunColor: '#fff6ea', sunIntensity: 2.6, hemiSky: '#bcd8ff', hemiGround: '#5a5040', hemiIntensity: 0.75, exposure: 0.62, fog: '#c8d8ea', turbidity: 3, rayleigh: 1.2, night: false },
  golden: { sunElevation: 11, sunAzimuth: 235, sunColor: '#ffb469', sunIntensity: 2.4, hemiSky: '#ffd2a1', hemiGround: '#4a3020', hemiIntensity: 0.6, exposure: 0.78, fog: '#e8b88a', turbidity: 8, rayleigh: 2.2, night: false },
  dusk: { sunElevation: 1.5, sunAzimuth: 260, sunColor: '#ff7a59', sunIntensity: 1.2, hemiSky: '#8f7bd6', hemiGround: '#24182c', hemiIntensity: 0.5, exposure: 1.0, fog: '#5d4a78', turbidity: 9, rayleigh: 3, night: false },
  night: { sunElevation: 38, sunAzimuth: 200, sunColor: '#9fb8ff', sunIntensity: 0.35, hemiSky: '#2a3a6a', hemiGround: '#05060c', hemiIntensity: 0.28, exposure: 1.25, fog: '#0b1022', turbidity: 1, rayleigh: 0.2, night: true },
};

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat: [number, number]) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  return t;
}

function groundTexture(kind: LocationBibleEntry['kind'], r: () => number, snow: boolean) {
  const base: Record<string, string> = {
    'city-modern': '#3a3a40',
    road: '#c2a27a',
    'city-historic': '#8a7a66',
    village: '#6b7f3a',
    forest: '#3f5a2a',
    mountains: '#5b6a48',
    beach: '#e6d2a4',
    interior: '#6b4a32',
  };
  return canvasTex(
    256,
    256,
    (g) => {
      g.fillStyle = snow ? '#e9eef6' : base[kind];
      g.fillRect(0, 0, 256, 256);
      if (kind === 'city-historic' && !snow) {
        for (let y = 0; y < 256; y += 32)
          for (let x = (y / 32) % 2 ? 16 : 0; x < 256; x += 32) {
            g.fillStyle = `hsl(30, 12%, ${38 + r() * 14}%)`;
            g.beginPath();
            g.roundRect(x + 2, y + 2, 28, 28, 6);
            g.fill();
          }
      } else if (kind === 'interior') {
        for (let x = 0; x < 256; x += 32) {
          g.fillStyle = `hsl(25, 40%, ${26 + r() * 10}%)`;
          g.fillRect(x, 0, 30, 256);
        }
      } else {
        for (let i = 0; i < 2600; i++) {
          g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},${0.04 + r() * 0.08})`;
          g.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3);
        }
      }
    },
    kind === 'interior' ? [3, 3] : [60, 60],
  );
}

function windowTexture(r: () => number, night: boolean) {
  return canvasTex(
    64,
    128,
    (g) => {
      g.fillStyle = '#20232c';
      g.fillRect(0, 0, 64, 128);
      for (let y = 4; y < 128; y += 10)
        for (let x = 4; x < 64; x += 10) {
          const lit = r() < (night ? 0.55 : 0.15);
          g.fillStyle = lit ? `hsl(${40 + r() * 15}, 90%, ${60 + r() * 20}%)` : `hsl(210, 20%, ${18 + r() * 12}%)`;
          g.fillRect(x, y, 6, 7);
        }
    },
    [1, 1],
  );
}

export class ParticleField {
  readonly points: THREE.Points | THREE.LineSegments;
  private vel: Float32Array;
  constructor(
    private kind: 'rain' | 'snow' | 'dust' | 'fire' | 'smoke',
    count: number,
    private center: THREE.Vector3,
    private size: THREE.Vector3,
    seed: number,
  ) {
    const r = rng(seed);
    const geo = new THREE.BufferGeometry();
    const n = kind === 'rain' ? count * 2 : count;
    const pos = new Float32Array(n * 3);
    this.vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const x = center.x + (r() - 0.5) * size.x;
      const y = center.y + r() * size.y;
      const z = center.z + (r() - 0.5) * size.z;
      if (kind === 'rain') {
        pos.set([x, y, z, x, y + 0.22, z], i * 6);
        this.vel.set([0, -(9 + r() * 3), 0], i * 3);
      } else {
        pos.set([x, y, z], i * 3);
        const up = kind === 'fire' ? 1.2 + r() : kind === 'smoke' ? 0.5 + r() * 0.4 : kind === 'snow' ? -(0.5 + r() * 0.6) : 0.05 * (r() - 0.5);
        this.vel.set([(r() - 0.5) * 0.3, up, (r() - 0.5) * 0.3], i * 3);
      }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    if (kind === 'rain') {
      this.points = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#b8cff5', transparent: true, opacity: 0.45 }));
    } else {
      const color = { snow: '#ffffff', dust: '#f0d9a8', fire: '#ff9a3c', smoke: '#7c7c84' }[kind];
      const size = { snow: 0.05, dust: 0.03, fire: 0.16, smoke: 0.5 }[kind];
      this.points = new THREE.Points(
        geo,
        new THREE.PointsMaterial({
          color,
          size,
          transparent: true,
          opacity: kind === 'smoke' ? 0.18 : kind === 'fire' ? 0.85 : 0.8,
          depthWrite: false,
          blending: kind === 'fire' ? THREE.AdditiveBlending : THREE.NormalBlending,
        }),
      );
    }
    this.points.frustumCulled = false;
  }

  update(dt: number, wind: THREE.Vector3, t: number) {
    const a = this.points.geometry.attributes.position as THREE.BufferAttribute;
    const p = a.array as Float32Array;
    const n = this.vel.length / 3;
    const c = this.center;
    const s = this.size;
    for (let i = 0; i < n; i++) {
      const vx = this.vel[i * 3] + wind.x * (this.kind === 'rain' ? 0.25 : 0.5);
      const vy = this.vel[i * 3 + 1];
      const vz = this.vel[i * 3 + 2] + wind.z * (this.kind === 'rain' ? 0.25 : 0.5);
      const j = this.kind === 'rain' ? i * 6 : i * 3;
      let x = p[j] + vx * dt + (this.kind === 'snow' ? Math.sin(t * 1.3 + i) * 0.2 * dt : 0);
      let y = p[j + 1] + vy * dt;
      let z = p[j + 2] + vz * dt;
      const top = c.y + s.y;
      if (this.kind === 'fire' || this.kind === 'smoke') {
        if (y > top) {
          y = c.y;
          x = c.x + (Math.sin(i * 12.9898) * 0.5) * s.x;
          z = c.z + (Math.sin(i * 78.233) * 0.5) * s.z;
        }
      } else {
        if (y < c.y) y += s.y;
        if (y > top) y -= s.y;
      }
      x = c.x + ((((x - c.x + s.x / 2) % s.x) + s.x) % s.x) - s.x / 2;
      z = c.z + ((((z - c.z + s.z / 2) % s.z) + s.z) % s.z) - s.z / 2;
      p[j] = x;
      p[j + 1] = y;
      p[j + 2] = z;
      if (this.kind === 'rain') {
        p[j + 3] = x - vx * 0.02;
        p[j + 4] = y + 0.22;
        p[j + 5] = z - vz * 0.02;
      }
    }
    a.needsUpdate = true;
  }

  /** keep the field around the camera */
  follow(v: THREE.Vector3) {
    if (this.kind === 'rain' || this.kind === 'snow' || this.kind === 'dust') {
      this.center.set(v.x, Math.max(0, v.y - 6), v.z);
    }
  }
}

export interface WorldOptions {
  location: LocationBibleEntry;
  timeOfDay: TimeOfDay;
  weather: Weather;
  quality: 'proxy' | 'final';
}

export class World {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly particles: ParticleField[] = [];
  readonly lighting: Lighting;
  private water: THREE.Mesh | null = null;
  private fireLights: THREE.PointLight[] = [];
  readonly wind = new THREE.Vector3();
  readonly windStrength: number;

  constructor(
    private scene: THREE.Scene,
    readonly opts: WorldOptions,
  ) {
    const { location, timeOfDay, weather } = opts;
    const L = (this.lighting = LIGHT[timeOfDay]);
    const r = rng(location.seed);
    const interior = location.kind === 'interior';
    scene.add(this.group);

    // sky
    if (!interior) {
      const sky = new Sky();
      sky.scale.setScalar(4000);
      const u = sky.material.uniforms;
      u.turbidity.value = weather === 'fog' || weather === 'rain' ? 12 : L.turbidity;
      u.rayleigh.value = L.rayleigh;
      u.mieCoefficient.value = 0.006;
      u.mieDirectionalG.value = 0.85;
      const phi = THREE.MathUtils.degToRad(90 - (L.night ? -8 : L.sunElevation));
      const theta = THREE.MathUtils.degToRad(L.sunAzimuth);
      u.sunPosition.value.setFromSphericalCoords(1, phi, theta);
      this.group.add(sky);
      if (L.night) this.addStars(r);
    } else {
      scene.background = new THREE.Color('#1a1210');
    }

    // lights
    this.hemi = new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemiIntensity * (weather === 'rain' || weather === 'fog' ? 0.85 : 1));
    this.sun = new THREE.DirectionalLight(L.sunColor, interior ? 0.6 : L.sunIntensity * (weather === 'rain' || weather === 'fog' || weather === 'snow' ? 0.45 : 1));
    const sp = new THREE.Vector3().setFromSphericalCoords(30, THREE.MathUtils.degToRad(90 - Math.max(8, L.sunElevation)), THREE.MathUtils.degToRad(L.sunAzimuth));
    this.sun.position.copy(sp);
    this.sun.castShadow = true;
    const sh = opts.quality === 'final' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(sh, sh);
    Object.assign(this.sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 80 });
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.03;
    this.group.add(this.hemi, this.sun, this.sun.target);

    // fog
    const fogDensity = { clear: 0.006, wind: 0.007, dust: 0.018, rain: 0.03, snow: 0.028, fog: 0.07 }[weather];
    scene.fog = new THREE.FogExp2(L.fog, interior ? 0.01 : fogDensity * (location.kind === 'forest' ? 1.6 : 1));

    // ground
    const snowy = weather === 'snow' || location.kind === 'mountains';
    const gmat = new THREE.MeshStandardMaterial({ map: groundTexture(location.kind, r, weather === 'snow'), roughness: weather === 'rain' ? 0.25 : 0.9, metalness: weather === 'rain' ? 0.15 : 0 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), gmat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.name = 'ground';
    if (!interior) this.group.add(ground);

    this.windStrength = { clear: 0.8, wind: 4.5, dust: 3.5, rain: 2.2, snow: 1.5, fog: 0.5 }[weather];
    const wa = r() * Math.PI * 2;
    this.wind.set(Math.sin(wa) * this.windStrength, 0, Math.cos(wa) * this.windStrength);

    switch (location.kind) {
      case 'city-modern':
        this.buildCityModern(r, L.night);
        break;
      case 'city-historic':
        this.buildCityHistoric(r, L.night);
        break;
      case 'village':
        this.buildVillage(r, L.night || timeOfDay === 'dusk');
        break;
      case 'forest':
        this.buildForest(r, snowy && weather === 'snow');
        break;
      case 'mountains':
        this.buildMountains(r);
        break;
      case 'beach':
        this.buildBeach(r);
        break;
      case 'interior':
        this.buildInterior(r, L.night);
        break;
      case 'road':
        this.buildRoad(r);
        break;
    }

    // weather particles
    const area = new THREE.Vector3(30, 14, 30);
    if (weather === 'rain') this.addParticles(new ParticleField('rain', opts.quality === 'final' ? 6000 : 2500, new THREE.Vector3(0, 0, 0), area, location.seed));
    if (weather === 'snow') this.addParticles(new ParticleField('snow', opts.quality === 'final' ? 5000 : 2000, new THREE.Vector3(0, 0, 0), area, location.seed));
    if (weather === 'dust') this.addParticles(new ParticleField('dust', 2500, new THREE.Vector3(0, 0, 0), area, location.seed));
  }

  private addParticles(p: ParticleField) {
    this.particles.push(p);
    this.group.add(p.points);
  }

  private addStars(r: () => number) {
    const n = 2500;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().setFromSphericalCoords(1500, Math.acos(r() * 0.95), r() * Math.PI * 2);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.group.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 2.2, sizeAttenuation: false, fog: false })));
    const moon = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 16), new THREE.MeshBasicMaterial({ color: '#f4f1e6', fog: false }));
    moon.position.setFromSphericalCoords(1400, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(200));
    this.group.add(moon);
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    this.group.add(o);
    return o;
  }

  /** random position outside the action corridor */
  private side(r: () => number, minX = 7, maxX = 45, minZ = -70, maxZ = 70) {
    const s = r() < 0.5 ? -1 : 1;
    return [s * (minX + r() * (maxX - minX)), minZ + r() * (maxZ - minZ)] as const;
  }

  private buildCityModern(r: () => number, night: boolean) {
    const tex = windowTexture(r, night);
    for (let i = 0; i < 70; i++) {
      const [x, z] = this.side(r, 8, 60);
      const w = 4 + r() * 6;
      const h = 10 + r() * 45;
      const t = tex.clone();
      t.repeat.set(Math.round(w / 2), Math.round(h / 3));
      t.needsUpdate = true;
      const m = new THREE.MeshStandardMaterial({ color: '#9aa3b5', map: t, emissiveMap: t, emissive: new THREE.Color(night ? '#ffffff' : '#000000'), emissiveIntensity: night ? 0.9 : 0, roughness: 0.4, metalness: 0.5 });
      this.mesh(new THREE.BoxGeometry(w, h, w), m, x, h / 2, z);
    }
    // sidewalks + road markings + streetlights
    const walk = new THREE.MeshStandardMaterial({ color: '#77777f', roughness: 0.8 });
    for (const s of [-1, 1]) this.mesh(new THREE.BoxGeometry(3, 0.15, 160), walk, s * 6.2, 0.075, 0);
    const mark = new THREE.MeshBasicMaterial({ color: '#e8e2c8' });
    for (let z = -70; z < 70; z += 6) this.mesh(new THREE.BoxGeometry(0.15, 0.01, 2.5), mark, 3.2, 0.01, z);
    this.streetlights(r, night, '#ffd9a0');
  }

  private streetlights(r: () => number, night: boolean, color: string) {
    const pole = new THREE.MeshStandardMaterial({ color: '#2b2b30', metalness: 0.6, roughness: 0.4 });
    const head = new THREE.MeshStandardMaterial({ color: '#fff', emissive: color, emissiveIntensity: night ? 3 : 0.2 });
    for (let z = -60; z <= 60; z += 12) {
      for (const s of [-1, 1]) {
        this.mesh(new THREE.CylinderGeometry(0.06, 0.08, 5, 8), pole, s * 5.2, 2.5, z + (s > 0 ? 6 : 0));
        this.mesh(new THREE.SphereGeometry(0.22, 12, 8), head, s * 5.2, 5.1, z + (s > 0 ? 6 : 0));
      }
    }
    if (night)
      for (const z of [-12, 0, 12]) {
        const l = new THREE.PointLight(color, 25, 16, 1.6);
        l.position.set(z === 0 ? 5 : -5, 5, z);
        this.group.add(l);
      }
    void r;
  }

  private buildCityHistoric(r: () => number, night: boolean) {
    const stone = (l: number) => new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.08, 0.25, l), roughness: 0.85 });
    for (let i = 0; i < 40; i++) {
      const s = i % 2 ? 1 : -1;
      const z = -70 + (i >> 1) * 7 + r() * 1.5;
      const w = 5 + r() * 2;
      const h = 5 + r() * 7;
      const x = s * (7.5 + r() * 2);
      this.mesh(new THREE.BoxGeometry(w, h, 6.5), stone(0.45 + r() * 0.2), x, h / 2, z);
      // arched doorway (dark) + dome or tiled roof
      this.mesh(new THREE.BoxGeometry(0.05, 2.4, 1.4), new THREE.MeshStandardMaterial({ color: '#2a1c12' }), x - s * (w / 2 + 0.02), 1.2, z);
      if (r() < 0.25) this.mesh(new THREE.SphereGeometry(2.2, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), stone(0.75), x, h, z);
      else this.mesh(new THREE.ConeGeometry(4.2, 2, 4), new THREE.MeshStandardMaterial({ color: '#8a3b22', roughness: 0.7 }), x, h + 1, z).rotation.y = Math.PI / 4;
    }
    this.streetlights(r, night, '#ffb45a');
  }

  private tree(x: number, z: number, scale: number, kind: 'pine' | 'round' | 'palm', snowy = false) {
    const trunk = new THREE.MeshStandardMaterial({ color: '#4a3220', roughness: 0.9 });
    const leaf = new THREE.MeshStandardMaterial({ color: snowy ? '#dfe8ef' : kind === 'palm' ? '#3f7a2a' : kind === 'pine' ? '#1f4a2a' : '#3c6e2a', roughness: 0.8 });
    if (kind === 'palm') {
      const t = this.mesh(new THREE.CylinderGeometry(0.12 * scale, 0.2 * scale, 6 * scale, 8), trunk, x, 3 * scale, z);
      t.rotation.z = 0.12;
      for (let k = 0; k < 6; k++) {
        const f = this.mesh(new THREE.ConeGeometry(0.4 * scale, 3 * scale, 4), leaf, x + 0.36 * scale, 6 * scale, z);
        f.rotation.set(Math.PI / 2.4, (k / 6) * Math.PI * 2, 0, 'YXZ');
      }
      return;
    }
    this.mesh(new THREE.CylinderGeometry(0.15 * scale, 0.25 * scale, 2.2 * scale, 8), trunk, x, 1.1 * scale, z);
    if (kind === 'pine') for (let k = 0; k < 3; k++) this.mesh(new THREE.ConeGeometry((1.8 - k * 0.45) * scale, 2.4 * scale, 10), leaf, x, (2.4 + k * 1.3) * scale, z);
    else this.mesh(new THREE.SphereGeometry(1.7 * scale, 14, 10), leaf, x, 3.4 * scale, z);
  }

  private buildVillage(r: () => number, fire: boolean) {
    const mud = new THREE.MeshStandardMaterial({ color: '#b38b5d', roughness: 0.95 });
    const thatch = new THREE.MeshStandardMaterial({ color: '#8a6a32', roughness: 1 });
    for (let i = 0; i < 18; i++) {
      const [x, z] = this.side(r, 8, 30, -40, 40);
      const rad = 1.8 + r();
      this.mesh(new THREE.CylinderGeometry(rad, rad, 2.4, 16), mud, x, 1.2, z);
      this.mesh(new THREE.ConeGeometry(rad * 1.3, 2, 16), thatch, x, 3.4, z);
    }
    for (let i = 0; i < 40; i++) {
      const [x, z] = this.side(r, 9, 60);
      this.tree(x, z, 0.8 + r() * 0.8, 'round');
    }
    const fence = new THREE.MeshStandardMaterial({ color: '#6b4a2a' });
    for (let z = -30; z < 30; z += 1.6) for (const s of [-1, 1]) this.mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), fence, s * 5.5, 0.45, z);
    if (fire) this.campfire(3.5, 2.5);
  }

  private campfire(x: number, z: number) {
    const logMat = new THREE.MeshStandardMaterial({ color: '#3a2412' });
    for (let k = 0; k < 4; k++) {
      const l = this.mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.9, 8), logMat, x, 0.1, z);
      l.rotation.set(Math.PI / 2, (k * Math.PI) / 4, 0, 'YXZ');
    }
    this.addParticles(new ParticleField('fire', 260, new THREE.Vector3(x, 0.1, z), new THREE.Vector3(0.5, 1.1, 0.5), 3));
    this.addParticles(new ParticleField('smoke', 120, new THREE.Vector3(x, 0.8, z), new THREE.Vector3(0.6, 4, 0.6), 4));
    const l = new THREE.PointLight('#ff8a3c', 18, 9, 1.8);
    l.position.set(x, 0.8, z);
    this.group.add(l);
    this.fireLights.push(l);
  }

  private buildForest(r: () => number, snowy: boolean) {
    const n = this.opts.quality === 'final' ? 220 : 110;
    for (let i = 0; i < n; i++) {
      const [x, z] = this.side(r, 5.5, 50);
      this.tree(x, z, 0.8 + r() * 1.1, r() < 0.7 ? 'pine' : 'round', snowy);
    }
    const rock = new THREE.MeshStandardMaterial({ color: '#6f6f68', roughness: 1 });
    for (let i = 0; i < 25; i++) {
      const [x, z] = this.side(r, 4, 25);
      this.mesh(new THREE.DodecahedronGeometry(0.3 + r() * 0.7, 0), rock, x, 0.2, z);
    }
  }

  private buildMountains(r: () => number) {
    const g = new THREE.PlaneGeometry(600, 600, 160, 160);
    const p = g.attributes.position as THREE.BufferAttribute;
    const phase = r() * 100;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const d = Math.hypot(x, y);
      const ridge = Math.abs(Math.sin(x * 0.012 + phase) + Math.sin(y * 0.017 - phase * 0.5) * 0.8 + Math.sin((x + y) * 0.031) * 0.4);
      const h = Math.max(0, d - 35) * 0.35 * (0.5 + ridge);
      p.setZ(i, h);
    }
    g.computeVertexNormals();
    const colors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const h = p.getZ(i);
      const c = h > 70 ? new THREE.Color('#f2f5f8') : h > 25 ? new THREE.Color('#6d6a62') : new THREE.Color('#4f6a3a');
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.01;
    m.receiveShadow = true;
    this.group.add(m);
    for (let i = 0; i < 40; i++) {
      const [x, z] = this.side(r, 6, 30);
      this.tree(x, z, 0.7 + r() * 0.6, 'pine', true);
    }
  }

  private buildBeach(r: () => number) {
    const geo = new THREE.PlaneGeometry(400, 200, 200, 80);
    const mat = new THREE.MeshStandardMaterial({ color: '#2a6f8f', roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.95 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = { value: 0 };
      (mat as unknown as { userData: { shader: typeof shader } }).userData.shader = shader;
      shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float w = sin(position.x * 0.12 + uTime * 1.3) * 0.12 + sin(position.y * 0.21 - uTime * 1.7) * 0.09 + sin((position.x + position.y) * 0.5 + uTime * 2.3) * 0.03;
         transformed.z += w;`,
      );
    };
    this.water = new THREE.Mesh(geo, mat);
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.set(0, 0.45, -112);
    this.group.add(this.water);
    for (let i = 0; i < 26; i++) {
      const [x, z] = this.side(r, 7, 40, -10, 60);
      this.tree(x, z, 0.8 + r() * 0.5, 'palm');
    }
  }

  private buildInterior(r: () => number, night: boolean) {
    const wall = new THREE.MeshStandardMaterial({ color: '#d9c8b4', roughness: 0.9, side: THREE.BackSide });
    const room = new THREE.Mesh(new THREE.BoxGeometry(12, 4.2, 16), wall);
    room.position.set(0, 2.1, 0);
    room.receiveShadow = true;
    this.group.add(room);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 16), new THREE.MeshStandardMaterial({ map: groundTexture('interior', r, false), roughness: 0.5 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.01;
    floor.receiveShadow = true;
    this.group.add(floor);
    const glass = new THREE.MeshBasicMaterial({ color: night ? '#16224a' : '#cfe6ff' });
    for (const z of [-4, 0, 4]) this.mesh(new THREE.PlaneGeometry(2, 2.2), glass, -5.98, 2.2, z).rotation.y = Math.PI / 2;
    const fabric = new THREE.MeshStandardMaterial({ color: '#6a1b4a', roughness: 0.85 });
    const wood = new THREE.MeshStandardMaterial({ color: '#5a3a22', roughness: 0.6 });
    this.mesh(new THREE.BoxGeometry(3.2, 0.5, 1), fabric, 3.5, 0.45, -5).rotation.y = -0.2;
    this.mesh(new THREE.BoxGeometry(3.2, 0.9, 0.25), fabric, 3.55, 0.9, -5.5).rotation.y = -0.2;
    this.mesh(new THREE.BoxGeometry(1.4, 0.06, 0.8), wood, 3.2, 0.5, -3.6);
    this.mesh(new THREE.BoxGeometry(2.5, 3, 0.4), wood, -4.2, 1.5, -7.6);
    const rug = new THREE.Mesh(new THREE.CircleGeometry(2.2, 48), new THREE.MeshStandardMaterial({ color: '#8a2d4f', roughness: 1 }));
    rug.rotation.x = -Math.PI / 2;
    rug.position.y = 0.015;
    this.group.add(rug);
    for (const [x, z] of [
      [-2.5, -3],
      [2.5, 3],
    ]) {
      const l = new THREE.PointLight('#ffd7a3', night ? 30 : 12, 12, 1.5);
      l.position.set(x, 3.8, z);
      l.castShadow = this.opts.quality === 'final';
      this.group.add(l);
      this.mesh(new THREE.SphereGeometry(0.18, 12, 8), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffd7a3', emissiveIntensity: 2 }), x, 3.9, z);
    }
    if (night) this.campfire(-4.5, 5.5); // fireplace glow
  }

  private buildRoad(r: () => number) {
    const asphalt = new THREE.MeshStandardMaterial({ color: '#2e2e33', roughness: 0.85 });
    this.mesh(new THREE.BoxGeometry(8, 0.04, 400), asphalt, 0, 0.02, 0).castShadow = false;
    const mark = new THREE.MeshBasicMaterial({ color: '#f1d36b' });
    for (let z = -190; z < 190; z += 8) this.mesh(new THREE.BoxGeometry(0.18, 0.01, 4), mark, 0, 0.045, z);
    const pole = new THREE.MeshStandardMaterial({ color: '#4a3a2a' });
    for (let z = -150; z < 150; z += 20) this.mesh(new THREE.CylinderGeometry(0.1, 0.12, 7, 6), pole, 6.5, 3.5, z);
    this.buildMountains(r);
  }

  /** chair/bed/staircase props for actor motions (scene-space) */
  addChair(x: number, z: number, facing: number, seatHeight: number, seatZ: number, depth: number, width: number) {
    const g = new THREE.Group();
    const velvet = new THREE.MeshStandardMaterial({ color: '#4a1440', roughness: 0.8 });
    const wood = new THREE.MeshStandardMaterial({ color: '#3b2216', roughness: 0.5 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(width, 0.06, depth), velvet);
    seat.position.set(0, seatHeight - 0.03, seatZ);
    const back = new THREE.Mesh(new THREE.BoxGeometry(width, 0.6, 0.06), velvet);
    back.position.set(0, seatHeight + 0.3, seatZ - depth / 2);
    g.add(seat, back);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, seatHeight, 0.04), wood);
        leg.position.set((sx * (width - 0.06)) / 2, seatHeight / 2, seatZ + (sz * (depth - 0.06)) / 2);
        g.add(leg);
      }
    g.traverse((o) => ((o as THREE.Mesh).castShadow = (o as THREE.Mesh).receiveShadow = true));
    g.position.set(x, 0, z);
    g.rotation.y = THREE.MathUtils.degToRad(facing);
    this.group.add(g);
  }

  addBed(x: number, z: number, facing: number, top: number, length: number, width: number, centerZ: number) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: '#3b2216' });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, top - 0.22, length + 0.08), wood);
    frame.position.set(0, (top - 0.22) / 2, centerZ);
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(width, 0.22, length), new THREE.MeshStandardMaterial({ color: '#efe7f5', roughness: 0.9 }));
    mattress.position.set(0, top - 0.11, centerZ);
    const pillow = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 10), new THREE.MeshStandardMaterial({ color: '#4a1440' }));
    pillow.scale.set(1.1, 0.22, 0.6);
    pillow.position.set(0, top + 0.05, centerZ - length / 2 + 0.28);
    g.add(frame, mattress, pillow);
    g.traverse((o) => ((o as THREE.Mesh).castShadow = (o as THREE.Mesh).receiveShadow = true));
    g.position.set(x, 0, z);
    g.rotation.y = THREE.MathUtils.degToRad(facing);
    this.group.add(g);
  }

  /** static staircase aligned with the in-place climb clip (see Stage.updateStairs) */
  addStairs(x: number, z: number, facing: number, spec: { rise: number; run: number; yLand: number; zLand: number; noseAhead: number; width: number }, ankleY: number, steps: number) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#8a7a6a', roughness: 0.8 });
    const treadY0 = spec.yLand - ankleY;
    for (let k = -1; k < steps; k++) {
      const top = treadY0 + k * spec.rise;
      const h = Math.max(0.02, top);
      const m = new THREE.Mesh(new THREE.BoxGeometry(spec.width, h, spec.run), mat);
      m.position.set(0, h / 2, spec.zLand + spec.noseAhead + k * spec.run - spec.run / 2);
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    }
    g.position.set(x, 0, z);
    g.rotation.y = THREE.MathUtils.degToRad(facing);
    this.group.add(g);
  }

  update(dt: number, t: number, cameraPos: THREE.Vector3) {
    for (const p of this.particles) {
      p.follow(cameraPos);
      p.update(dt, this.wind, t);
    }
    if (this.water) {
      const sh = (this.water.material as unknown as { userData: { shader?: { uniforms: { uTime: { value: number } } } } }).userData.shader;
      if (sh) sh.uniforms.uTime.value = t;
    }
    for (const l of this.fireLights) l.intensity = 16 + Math.sin(t * 13) * 2.5 + Math.sin(t * 7.3) * 2;
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.scene.remove(this.group);
  }
}
