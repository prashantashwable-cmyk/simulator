import { DEFAULT_PHYSICS, DEFAULT_WIND, type MotionMode, type PhysicsParams, type WindParams } from '../engine/types';

export const PRESET_IDS = [
  'natural',
  'soft',
  'smooth',
  'dynamic',
  'highEnergy',
  'slowMotion',
  'dance',
  'walking',
  'running',
  'cinematic',
  'custom',
] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export interface QuickPreset {
  id: PresetId;
  label: string;
  description: string;
  physics: Partial<PhysicsParams>;
  wind?: Partial<WindParams>;
  mode?: MotionMode;
  rate?: number;
  camera?: { move?: 'static' | 'dolly' | 'crane' | 'tracking' | 'handheld'; view?: 'front' | 'side' | 'rear' | 'closeup' | 'wide' | 'low'; orbit?: boolean };
}

export const QUICK_PRESETS: QuickPreset[] = [
  { id: 'natural', label: 'Natural', description: 'Earth gravity, balanced fabric, light breeze.', physics: { ...DEFAULT_PHYSICS }, wind: { ...DEFAULT_WIND } },
  {
    id: 'soft',
    label: 'Soft',
    description: 'Flowing, light fabric with gentle folds.',
    physics: { clothFlexibility: 0.85, fabricWeight: 0.18, damping: 0.06, elasticity: 0.4, inertia: 0.75, motionSmoothing: 0.5 },
    wind: { strength: 1.6, turbulence: 0.4 },
  },
  {
    id: 'smooth',
    label: 'Smooth',
    description: 'Long crossfades and filtered motion.',
    physics: { motionSmoothing: 0.8, damping: 0.08, acceleration: 1.2, clothFlexibility: 0.6 },
  },
  {
    id: 'dynamic',
    label: 'Dynamic',
    description: 'Responsive fabric with strong inertia.',
    physics: { inertia: 0.95, damping: 0.015, elasticity: 0.35, acceleration: 5, motionSmoothing: 0.2, clothFlexibility: 0.7 },
    wind: { strength: 2.4, turbulence: 0.6 },
  },
  {
    id: 'highEnergy',
    label: 'High Energy',
    description: 'Fast cadence, gusty wind, lively cloth.',
    physics: { motionSpeed: 1.6, acceleration: 8, inertia: 1, damping: 0.01, motionSmoothing: 0.12 },
    wind: { strength: 4.5, turbulence: 0.8 },
    mode: 'dancing',
  },
  {
    id: 'slowMotion',
    label: 'Slow Motion',
    description: 'Global 0.25× time — every fold visible.',
    physics: { motionSmoothing: 0.4 },
    rate: 0.25,
  },
  { id: 'dance', label: 'Dance', description: '120 BPM step-touch routine.', physics: { inertia: 0.85, clothFlexibility: 0.75, fabricWeight: 0.28 }, mode: 'dancing', camera: { view: 'front' } },
  { id: 'walking', label: 'Walking', description: 'Natural walk on a moving floor.', physics: { ...DEFAULT_PHYSICS }, mode: 'walking', camera: { view: 'side' } },
  { id: 'running', label: 'Running', description: 'Jogging gait with flight phase.', physics: { inertia: 0.8, motionSpeed: 1 }, mode: 'running', camera: { view: 'side', move: 'tracking' } },
  {
    id: 'cinematic',
    label: 'Cinematic',
    description: 'Slow crane move, golden breeze, smoothed motion.',
    physics: { motionSmoothing: 0.6, clothFlexibility: 0.7 },
    wind: { strength: 2.2, turbulence: 0.5, direction: 35 },
    rate: 0.6,
    camera: { move: 'crane', view: 'front' },
  },
  { id: 'custom', label: 'Custom', description: 'Your saved slider values.', physics: {} },
];

export function getPreset(id: PresetId) {
  return QUICK_PRESETS.find((p) => p.id === id) ?? QUICK_PRESETS[0];
}
