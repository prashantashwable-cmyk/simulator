import * as THREE from 'three';

/**
 * Procedural canvas textures (no downloaded assets → fully offline, tiny
 * bundle, deterministic across renders). Returns null outside the browser.
 */

const cache = new Map<string, THREE.Texture>();

function canvas(w: number, h: number) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finish(key: string, c: HTMLCanvasElement, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  } else {
    t.wrapS = THREE.RepeatWrapping;
  }
  cache.set(key, t);
  return t;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shade(hex: string, f: number) {
  const c = new THREE.Color(hex);
  if (f >= 0) c.lerp(new THREE.Color('#ffffff'), f);
  else c.lerp(new THREE.Color('#000000'), -f);
  return `#${c.getHexString()}`;
}

/** Silk saree / lehenga body with a woven zari border along v = 1 (hem). */
export function fabricWithBorder(kind: 'saree' | 'lehenga' | 'dupatta', primary: string, accent: string): THREE.Texture | null {
  const key = `border:${kind}:${primary}:${accent}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = canvas(1024, 1024);
  if (!c) return null;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 1024);
  grd.addColorStop(0, shade(primary, 0.05));
  grd.addColorStop(0.5, primary);
  grd.addColorStop(1, shade(primary, -0.15));
  g.fillStyle = grd;
  g.fillRect(0, 0, 1024, 1024);
  // silk sheen streaks
  const r = rng(kind.length * 977);
  g.globalAlpha = 0.06;
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() > 0.5 ? '#ffffff' : '#000000';
    g.fillRect(r() * 1024, 0, 1 + r() * 2, 1024);
  }
  g.globalAlpha = 1;
  // butis (small motifs)
  const motif = (x: number, y: number, s: number) => {
    g.save();
    g.translate(x, y);
    g.fillStyle = accent;
    for (let k = 0; k < 6; k++) {
      g.rotate(Math.PI / 3);
      g.beginPath();
      g.ellipse(0, s * 0.55, s * 0.22, s * 0.5, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.beginPath();
    g.arc(0, 0, s * 0.25, 0, Math.PI * 2);
    g.fillStyle = shade(accent, 0.3);
    g.fill();
    g.restore();
  };
  const density = kind === 'lehenga' ? 9 : 7;
  for (let y = 0; y < 760; y += 1024 / density) {
    for (let x = 0; x < 1024; x += 1024 / density) {
      const off = (Math.round(y / (1024 / density)) % 2) * (512 / density);
      motif(x + off + 30, y + 40, kind === 'lehenga' ? 16 : 11);
    }
  }
  // border bands near the hem (v=1 → canvas bottom since flipY)
  const band = (y0: number, h: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(0, y0, 1024, h);
  };
  const top = kind === 'lehenga' ? 760 : 820;
  band(top, 1024 - top, shade(primary, -0.25));
  band(top + 10, 16, accent);
  band(top + 34, 1024 - top - 60, shade(accent, -0.1));
  // zigzag + paisley-ish loops in the border
  g.strokeStyle = shade(primary, -0.35);
  g.lineWidth = 6;
  g.beginPath();
  for (let x = 0; x <= 1024; x += 32) g.lineTo(x, top + 70 + (x / 32) % 2 * 40);
  g.stroke();
  g.fillStyle = shade(accent, 0.35);
  for (let x = 16; x < 1024; x += 64) {
    g.beginPath();
    g.arc(x, top + (1024 - top) * 0.72, 9, 0, Math.PI * 2);
    g.fill();
  }
  band(1024 - 22, 14, accent);
  return finish(key, c);
}

/** Evening-dress satin with subtle damask. */
export function satin(primary: string, accent: string): THREE.Texture | null {
  const key = `satin:${primary}:${accent}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = canvas(512, 512);
  if (!c) return null;
  const g = c.getContext('2d')!;
  g.fillStyle = primary;
  g.fillRect(0, 0, 512, 512);
  g.globalAlpha = 0.08;
  g.strokeStyle = accent;
  g.lineWidth = 3;
  for (let y = 0; y < 512; y += 64) {
    for (let x = 0; x < 512; x += 64) {
      g.beginPath();
      g.moveTo(x + 32, y + 6);
      g.bezierCurveTo(x + 60, y + 20, x + 60, y + 44, x + 32, y + 58);
      g.bezierCurveTo(x + 4, y + 44, x + 4, y + 20, x + 32, y + 6);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
  // hem trim
  g.fillStyle = accent;
  g.fillRect(0, 498, 512, 8);
  return finish(key, c);
}

/** Technical knit for sportswear with contrast stripes. */
export function knit(primary: string, accent: string): THREE.Texture | null {
  const key = `knit:${primary}:${accent}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = canvas(256, 256);
  if (!c) return null;
  const g = c.getContext('2d')!;
  g.fillStyle = primary;
  g.fillRect(0, 0, 256, 256);
  g.globalAlpha = 0.12;
  for (let y = 0; y < 256; y += 4) {
    g.fillStyle = y % 8 === 0 ? '#ffffff' : '#000000';
    g.fillRect(0, y, 256, 1);
  }
  g.globalAlpha = 1;
  g.fillStyle = accent;
  g.fillRect(0, 236, 256, 8);
  g.fillRect(0, 220, 256, 4);
  return finish(key, c);
}

/** Glossy studio floor with a subtle hex grid. */
export function floorTexture(): THREE.Texture | null {
  const key = 'floor';
  if (cache.has(key)) return cache.get(key)!;
  const c = canvas(512, 512);
  if (!c) return null;
  const g = c.getContext('2d')!;
  g.fillStyle = '#120a1f';
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(255,46,136,0.28)';
  g.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 512);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(512, i);
    g.stroke();
  }
  g.strokeStyle = 'rgba(212,175,55,0.18)';
  g.lineWidth = 1;
  for (let i = 32; i < 512; i += 64) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 512);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(512, i);
    g.stroke();
  }
  return finish(key, c, [12, 12]);
}

export function stairTexture(): THREE.Texture | null {
  const key = 'stairs';
  if (cache.has(key)) return cache.get(key)!;
  const c = canvas(256, 64);
  if (!c) return null;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a1b3d';
  g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#d4af37';
  g.fillRect(0, 0, 256, 5);
  return finish(key, c);
}

/** Combed-hair streaks along the V direction (sphere meridians). */
export function hairTexture(color: string): THREE.Texture | null {
  const key = `hair:${color}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = canvas(256, 256);
  if (!c) return null;
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 256);
  const r = rng(99);
  for (let i = 0; i < 700; i++) {
    const x = r() * 256;
    const w = 0.5 + r() * 1.5;
    g.globalAlpha = 0.05 + r() * 0.12;
    g.fillStyle = r() > 0.55 ? shade(color, 0.35) : shade(color, -0.4);
    g.fillRect(x, 0, w, 256);
  }
  g.globalAlpha = 1;
  return finish(key, c);
}
