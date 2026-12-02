import type { CharacterSpec, MotionMode } from '../engine/types';
import type { GarmentKind } from '../engine/cloth/garments';

/**
 * AIEC Cinematic Studio data model. A MovieProject is a plain JSON document:
 * it is produced by the planners (story → screenplay → bibles → scenes →
 * shots), edited in the UI, rendered by the render farm and assembled by the
 * editor. Everything needed to reproduce a frame lives in this document.
 */

export const GENRES = ['drama', 'romance', 'adventure', 'comedy', 'mystery', 'inspirational'] as const;
export type Genre = (typeof GENRES)[number];

export const LOCATION_KINDS = ['city-modern', 'city-historic', 'village', 'forest', 'mountains', 'beach', 'interior', 'road'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

export const TIMES_OF_DAY = ['dawn', 'day', 'golden', 'dusk', 'night'] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

export const WEATHERS = ['clear', 'rain', 'snow', 'fog', 'wind', 'dust'] as const;
export type Weather = (typeof WEATHERS)[number];

export type Mood = 'warm' | 'tense' | 'joyful' | 'melancholy' | 'mysterious' | 'triumphant';

export const SHOT_TYPES = ['establishing', 'wide', 'medium', 'two-shot', 'closeup', 'over-shoulder', 'insert', 'tracking'] as const;
export type ShotType = (typeof SHOT_TYPES)[number];

export const CAMERA_MOVES = ['static', 'dolly-in', 'dolly-out', 'tracking', 'crane-up', 'crane-down', 'drone', 'orbit', 'handheld', 'push-in'] as const;
export type CameraMoveKind = (typeof CAMERA_MOVES)[number];

export type Transition = 'cut' | 'dissolve' | 'fade-black' | 'fade-white';

export interface VoiceProfile {
  /** 'piper' (offline neural), 'none' (subtitles only) */
  provider: 'piper' | 'none';
  voiceId: string;
  /** speaking rate multiplier (piper length_scale = 1 / rate) */
  rate: number;
  /** pitch shift in semitones applied consistently to every line */
  pitch: number;
}

export interface Wardrobe {
  kind: GarmentKind;
  primary: string;
  accent: string;
}

export interface CharacterBibleEntry {
  id: string;
  name: string;
  role: string;
  personality: string;
  spec: CharacterSpec;
  /** identity hash of spec — must match on every shot (QA) */
  fingerprint: string;
  voice: VoiceProfile;
  movement: { energy: number; walkRate: number };
  /** wardrobe per scene id (same within a scene) */
  wardrobe: Record<string, Wardrobe>;
  defaultWardrobe: Wardrobe;
}

export interface LocationBibleEntry {
  id: string;
  name: string;
  kind: LocationKind;
  seed: number;
  description: string;
}

export interface DialogueLine {
  id: string;
  characterId: string;
  text: string;
  /** seconds from the start of the shot */
  start: number;
  duration: number;
  emotion: Mood;
}

export interface ActorBlocking {
  characterId: string;
  motion: MotionMode;
  /** scene-space start position (metres) */
  from: [number, number];
  /** heading in degrees (0 = +Z) */
  facing: number;
  /** when true the actor travels along its heading at the motion's natural speed */
  travel: boolean;
}

export interface CameraPlan {
  move: CameraMoveKind;
  lensMm: number;
  /** f-number for depth of field */
  aperture: number;
  dof: boolean;
  focusOn: string | null;
  rackTo: string | null;
  /** degrees around the subject relative to the scene's camera side */
  azimuth: number;
  /** degrees above the horizon */
  elevation: number;
  /** metres from the subject */
  distance: number;
  /** subject framing height as a fraction of character height */
  targetHeight: number;
  handheld: number;
  motionBlur: boolean;
}

export interface Shot {
  id: string;
  sceneId: string;
  index: number;
  type: ShotType;
  /** seconds */
  duration: number;
  description: string;
  camera: CameraPlan;
  actors: ActorBlocking[];
  dialogue: DialogueLine[];
  sfx: string[];
  transitionIn: Transition;
  /** scene-time offset of this shot (keeps motion continuous across cuts) */
  sceneTime: number;
}

export interface Scene {
  id: string;
  number: number;
  heading: string;
  locationId: string;
  timeOfDay: TimeOfDay;
  weather: Weather;
  mood: Mood;
  beat: string;
  synopsis: string;
  characters: string[];
  action: string[];
  shots: Shot[];
}

export interface StoryAct {
  name: string;
  summary: string;
  beats: string[];
}

export interface Story {
  title: string;
  logline: string;
  genre: Genre;
  synopsis: string;
  acts: StoryAct[];
}

export interface MusicCue {
  sceneId: string;
  mood: Mood;
  /** seconds on the final timeline */
  start: number;
  duration: number;
}

export interface MovieSettings {
  fps: number;
  width: number;
  height: number;
  /** requested running time (seconds) */
  targetDuration: number;
  codec: 'h264' | 'h265';
  seed: number;
  /** temporal samples per frame for motion blur (1 = off) */
  motionBlurSamples: number;
  audioSampleRate: number;
}

export interface MovieProject {
  version: 1;
  id: string;
  title: string;
  createdAt: string;
  generator: { kind: 'offline' | 'anthropic'; model?: string };
  settings: MovieSettings;
  story: Story;
  characters: CharacterBibleEntry[];
  locations: LocationBibleEntry[];
  scenes: Scene[];
  music: { bpm: number; key: string; mode: 'major' | 'minor'; cues: MusicCue[] };
}

export interface StoryRequest {
  title?: string;
  premise?: string;
  genre: Genre;
  /** seconds */
  duration: number;
  cast: string[];
  locations?: LocationKind[];
  seed?: number;
}

export const RESOLUTIONS: Record<'1080' | '1440' | '2160', [number, number]> = {
  '1080': [1080, 2160],
  '1440': [1440, 2880],
  '2160': [2160, 4320],
};
