import type { CharacterSpec } from '../types';

/**
 * Built-in adult avatars. Every avatar is a deterministic, parametric model:
 * the same spec always produces the same mesh, proportions and movement
 * style — this is the foundation of the Character Consistency Engine used by
 * the cinematic pipeline.
 */
export const CHARACTERS: CharacterSpec[] = [
  {
    id: 'aria',
    name: 'Aria',
    tagline: 'Classical dancer · silk saree',
    height: 1.64,
    frame: 0.85,
    build: 0.35,
    skinTone: '#b07a55',
    hairStyle: 'braid',
    hairColor: '#1b120e',
    eyeColor: '#3b2414',
    defaultClothing: 'saree',
    primaryColor: '#c2185b',
    accentColor: '#d4af37',
    energy: 0.55,
    voice: 'alloy',
  },
  {
    id: 'maya',
    name: 'Maya',
    tagline: 'Runway model · evening gown',
    height: 1.74,
    frame: 0.8,
    build: 0.3,
    skinTone: '#e2b896',
    hairStyle: 'ponytail',
    hairColor: '#4a2a17',
    eyeColor: '#2c5b3c',
    defaultClothing: 'dress',
    primaryColor: '#6a1b9a',
    accentColor: '#f5d27a',
    energy: 0.45,
    voice: 'nova',
  },
  {
    id: 'kiran',
    name: 'Kiran',
    tagline: 'Sprinter · performance kit',
    height: 1.79,
    frame: 0.15,
    build: 0.75,
    skinTone: '#8d5a3b',
    hairStyle: 'short',
    hairColor: '#120c0a',
    eyeColor: '#2a1a10',
    defaultClothing: 'sportswear',
    primaryColor: '#111827',
    accentColor: '#ff2e88',
    energy: 0.9,
    voice: 'onyx',
  },
  {
    id: 'zara',
    name: 'Zara',
    tagline: 'Street dancer · athleisure',
    height: 1.68,
    frame: 0.7,
    build: 0.6,
    skinTone: '#5c3a26',
    hairStyle: 'ponytail',
    hairColor: '#0f0a08',
    eyeColor: '#24160d',
    defaultClothing: 'sportswear',
    primaryColor: '#ff2e88',
    accentColor: '#f4f4f5',
    energy: 1,
    voice: 'shimmer',
  },
  {
    id: 'dev',
    name: 'Dev',
    tagline: 'Choreographer · tailored layers',
    height: 1.83,
    frame: 0.1,
    build: 0.55,
    skinTone: '#c68e63',
    hairStyle: 'short',
    hairColor: '#2b1a10',
    eyeColor: '#3a2716',
    defaultClothing: 'sportswear',
    primaryColor: '#1e3a8a',
    accentColor: '#d4af37',
    energy: 0.7,
    voice: 'echo',
  },
  {
    id: 'leela',
    name: 'Leela',
    tagline: 'Storyteller · bob cut',
    height: 1.6,
    frame: 0.75,
    build: 0.4,
    skinTone: '#d9a07a',
    hairStyle: 'bob',
    hairColor: '#231511',
    eyeColor: '#3d2a1a',
    defaultClothing: 'dress',
    primaryColor: '#0f766e',
    accentColor: '#d4af37',
    energy: 0.4,
    voice: 'fable',
  },
];

export function getCharacter(id: string): CharacterSpec {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}

/** Stable fingerprint of everything that defines a character's identity. */
export function characterFingerprint(spec: CharacterSpec): string {
  const s = JSON.stringify([
    spec.id,
    spec.height,
    spec.frame,
    spec.build,
    spec.skinTone,
    spec.hairStyle,
    spec.hairColor,
    spec.eyeColor,
    spec.energy,
    spec.voice,
  ]);
  // FNV-1a 32-bit — deterministic, dependency free.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
