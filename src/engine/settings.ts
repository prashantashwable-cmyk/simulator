import type { EnvironmentKind } from './environment/Stage';
import type { GarmentKind } from './cloth/garments';
import type { SecondaryParams } from './cloth/SecondaryMotion';
import type {
  CameraParams,
  CharacterSpec,
  CustomAnimation,
  MotionMode,
  PhysicsParams,
  QualitySetting,
  WindParams,
} from './types';

export interface ClothingSettings {
  kind: GarmentKind;
  primary: string;
  accent: string;
  resolution: 0 | 1 | 2;
  /** Fabric Movement toggle — off = garments follow the body rigidly */
  movement: boolean;
  /** Fabric Folding toggle — bending compliance + compression buckling */
  folding: boolean;
  /** Fabric Collision toggle — cloth vs body/prop collision */
  collision: boolean;
  showColliders: boolean;
}

export interface PlaybackSettings {
  mode: MotionMode;
  playing: boolean;
  loop: boolean;
  /** global time scale: 0.25 slow-mo .. 2 fast */
  rate: number;
}

export interface EffectsSettings {
  bloom: number; // 0..1
  vignette: number; // 0..1
  grain: number; // 0..1
  dof: boolean;
  exposure: number; // 0.5..2
}

export interface EnvironmentSettings {
  kind: EnvironmentKind;
  intensity: number;
}

export interface EngineSettings {
  character: CharacterSpec;
  clothing: ClothingSettings;
  physics: PhysicsParams;
  wind: WindParams;
  secondary: SecondaryParams;
  environment: EnvironmentSettings;
  playback: PlaybackSettings;
  custom: CustomAnimation;
  camera: CameraParams;
  effects: EffectsSettings;
  quality: QualitySetting;
  earrings: boolean;
}

export const DEFAULT_EFFECTS: EffectsSettings = { bloom: 0.35, vignette: 0.45, grain: 0.15, dof: false, exposure: 1 };
