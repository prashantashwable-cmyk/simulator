// Shared engine types. Kept free of DOM/WebGL imports so they can be used by
// unit tests, the offline render farm and the UI alike.

export const MOTION_MODES = [
  'idle',
  'breathing',
  'walking',
  'running',
  'jumping',
  'dancing',
  'stairs',
  'bending',
  'leaning',
  'sitting',
  'sleeping',
  'custom',
] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

export const MOTION_LABELS: Record<MotionMode, string> = {
  idle: 'Idle',
  breathing: 'Breathing',
  walking: 'Walking',
  running: 'Running',
  jumping: 'Jumping',
  dancing: 'Dancing',
  stairs: 'Stair Climbing',
  bending: 'Bending',
  leaning: 'Leaning',
  sitting: 'Sitting',
  sleeping: 'Sleeping',
  custom: 'Custom',
};

/** All values are normalised so sliders can map 1:1. Units noted per field. */
export interface PhysicsParams {
  /** m/s², affects cloth, hair, rigid bodies and the ballistic jump arc. */
  gravity: number;
  /** Multiplier on the character's motion cadence (AnimationMixer timeScale). */
  motionSpeed: number;
  /** How quickly the motion speed / locomotion velocity ramps (1/s). */
  acceleration: number;
  /** 0..1 – stretch compliance of fabric + restitution of rigid bodies. */
  elasticity: number;
  /** 0..1 – velocity damping applied to cloth, hair and rigid bodies. */
  damping: number;
  /** 0..1 – how strongly cloth/hair lag behind body accelerations. */
  inertia: number;
  /** 0..1 – low = stiff fabric, high = soft, foldable fabric (bending). */
  clothFlexibility: number;
  /** kg/m² – fabric areal mass. Heavier fabric resists wind and drag. */
  fabricWeight: number;
  /** 0..1 – collider thickness + collision iteration frequency. */
  collisionSensitivity: number;
  /** 0..1 – crossfade duration and pose low-pass filtering. */
  motionSmoothing: number;
}

export interface WindParams {
  enabled: boolean;
  /** m/s */
  strength: number;
  /** degrees, 0 = blowing towards +Z (towards the front camera). */
  direction: number;
  /** 0..1 gustiness */
  turbulence: number;
}

export const CLOTHING_PRESETS = ['saree', 'dress', 'sportswear', 'lehenga'] as const;
export type ClothingPreset = (typeof CLOTHING_PRESETS)[number];

export interface ClothingParams {
  preset: ClothingPreset;
  primaryColor: string;
  accentColor: string;
  /** 0 = low, 1 = medium, 2 = high particle resolution. */
  resolution: 0 | 1 | 2;
  /** Self-explanatory toggles for the simulated parts. */
  simulate: boolean;
  showColliders: boolean;
}

export const CAMERA_VIEWS = ['front', 'side', 'rear', 'closeup', 'wide', 'low'] as const;
export type CameraView = (typeof CAMERA_VIEWS)[number];

export const CAMERA_MOVES = ['static', 'dolly', 'crane', 'tracking', 'handheld'] as const;
export type CameraMove = (typeof CAMERA_MOVES)[number];

export interface CameraParams {
  view: CameraView;
  orbit: boolean;
  orbitSpeed: number;
  shake: boolean;
  shakeIntensity: number;
  move: CameraMove;
  /** focal length in mm on a 9:18 (portrait) super-35-height sensor */
  focalLength: number;
  follow: boolean;
}

export type QualityLevel = 'low' | 'medium' | 'high';
export type QualitySetting = 'auto' | QualityLevel;

export interface CharacterSpec {
  id: string;
  name: string;
  tagline: string;
  /** metres */
  height: number;
  /** 0 = narrow-hipped/broad-shouldered build, 1 = wide-hipped build */
  frame: number;
  /** 0 slim .. 1 athletic/strong */
  build: number;
  skinTone: string;
  hairStyle: HairStyle;
  hairColor: string;
  eyeColor: string;
  defaultClothing: ClothingPreset;
  primaryColor: string;
  accentColor: string;
  /** Movement style: 0 = calm, 1 = energetic. Used by clip builders. */
  energy: number;
  voice: string;
  /** Neutral garment-fit measurements, multipliers clamped to 0.85..1.15. */
  proportions?: BodyProportions;
}

export interface BodyProportions {
  shoulders: number;
  waist: number;
  hips: number;
}

export const BODY_TYPES = {
  slim: { frameShift: 0, build: 0.2, proportions: { shoulders: 0.96, waist: 0.92, hips: 0.95 } },
  average: { frameShift: 0, build: 0.45, proportions: { shoulders: 1, waist: 1, hips: 1 } },
  athletic: { frameShift: 0, build: 0.8, proportions: { shoulders: 1.06, waist: 0.97, hips: 1 } },
  broad: { frameShift: 0, build: 0.65, proportions: { shoulders: 1.1, waist: 1.08, hips: 1.04 } },
} as const;
export type BodyType = keyof typeof BODY_TYPES;

export const HAIR_STYLES = ['bun', 'ponytail', 'braid', 'short', 'bob'] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export interface KeyPose {
  /** seconds */
  time: number;
  /** bone name -> euler degrees [x, y, z] */
  rotations: Record<string, [number, number, number]>;
  /** hips offset in metres relative to rest */
  hipsOffset: [number, number, number];
}

export interface CustomAnimation {
  name: string;
  duration: number;
  keys: KeyPose[];
}

export const DEFAULT_PHYSICS: PhysicsParams = {
  gravity: 9.81,
  motionSpeed: 1,
  acceleration: 2.5,
  elasticity: 0.25,
  damping: 0.04,
  inertia: 0.6,
  clothFlexibility: 0.55,
  fabricWeight: 0.35,
  collisionSensitivity: 0.6,
  motionSmoothing: 0.35,
};

export const DEFAULT_WIND: WindParams = {
  enabled: true,
  strength: 1.2,
  direction: 20,
  turbulence: 0.35,
};

/** Slider metadata – the single source of truth for ranges used by UI + tests. */
export interface SliderSpec<K extends string> {
  key: K;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  hint: string;
}

export const PHYSICS_SLIDERS: SliderSpec<keyof PhysicsParams>[] = [
  { key: 'gravity', label: 'Gravity', min: 0, max: 25, step: 0.01, unit: 'm/s²', hint: 'Pulls cloth, hair and props down; changes jump airtime.' },
  { key: 'motionSpeed', label: 'Motion speed', min: 0.1, max: 3, step: 0.01, unit: '×', hint: 'Cadence of the character animation.' },
  { key: 'acceleration', label: 'Acceleration', min: 0.2, max: 10, step: 0.1, unit: '/s', hint: 'How fast speed changes ramp in and out.' },
  { key: 'elasticity', label: 'Elasticity', min: 0, max: 1, step: 0.01, hint: 'Fabric stretch and rigid-body bounce.' },
  { key: 'damping', label: 'Damping', min: 0, max: 0.3, step: 0.001, hint: 'Energy loss per step for cloth, hair and props.' },
  { key: 'inertia', label: 'Inertia', min: 0, max: 1, step: 0.01, hint: 'How much fabric lags behind body motion.' },
  { key: 'clothFlexibility', label: 'Cloth flexibility', min: 0, max: 1, step: 0.01, hint: 'Soft folds (high) or stiff fabric (low).' },
  { key: 'fabricWeight', label: 'Fabric weight', min: 0.05, max: 2, step: 0.01, unit: 'kg/m²', hint: 'Heavier fabric resists wind and swings slower.' },
  { key: 'collisionSensitivity', label: 'Collision sensitivity', min: 0, max: 1, step: 0.01, hint: 'Collider thickness and collision passes.' },
  { key: 'motionSmoothing', label: 'Motion smoothing', min: 0, max: 1, step: 0.01, hint: 'Crossfade length and pose filtering.' },
];

export const WIND_SLIDERS: SliderSpec<'strength' | 'direction' | 'turbulence'>[] = [
  { key: 'strength', label: 'Wind strength', min: 0, max: 12, step: 0.1, unit: 'm/s', hint: 'Air speed acting on fabric and hair.' },
  { key: 'direction', label: 'Wind direction', min: -180, max: 180, step: 1, unit: '°', hint: '0° blows toward the front camera.' },
  { key: 'turbulence', label: 'Turbulence', min: 0, max: 1, step: 0.01, hint: 'Gust variation over time.' },
];
