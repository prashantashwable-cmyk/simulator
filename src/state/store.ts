import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { CHARACTERS, getCharacter } from '../engine/avatar/characters';
import { DEFAULT_SECONDARY, type SecondaryParams } from '../engine/cloth/SecondaryMotion';
import { DEFAULT_CUSTOM } from '../engine/motion/clips';
import type { Telemetry } from '../engine/Engine';
import { DEFAULT_EFFECTS, type ClothingSettings, type EffectsSettings, type EngineSettings, type EnvironmentSettings, type PlaybackSettings } from '../engine/settings';
import {
  BODY_TYPES,
  DEFAULT_PHYSICS,
  DEFAULT_WIND,
  type BodyProportions,
  type BodyType,
  type CameraParams,
  type CharacterSpec,
  type CustomAnimation,
  type KeyPose,
  type MotionMode,
  type PhysicsParams,
  type QualitySetting,
  type WindParams,
} from '../engine/types';
import { getPreset, type PresetId } from './presets';

export interface UserPrefs {
  onboarded: boolean;
  showFps: boolean;
  haptics: boolean;
  reduceMotion: boolean;
  units: 'metric' | 'imperial';
  displayName: string;
}

export interface SimState {
  characterId: string;
  bodyType: BodyType;
  proportions: BodyProportions;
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
  activePreset: PresetId;
  customPreset: { physics: PhysicsParams; wind: WindParams } | null;
  prefs: UserPrefs;
  selectedKey: number;
}

export interface SimActions {
  setCharacter: (id: string) => void;
  setBodyType: (t: BodyType) => void;
  setProportion: (k: keyof BodyProportions, v: number) => void;
  setPhysics: (k: keyof PhysicsParams, v: number) => void;
  setWind: (p: Partial<WindParams>) => void;
  setSecondary: (p: Partial<SecondaryParams>) => void;
  setClothing: (p: Partial<ClothingSettings>) => void;
  setEnvironment: (p: Partial<EnvironmentSettings>) => void;
  setMode: (m: MotionMode) => void;
  setPlayback: (p: Partial<PlaybackSettings>) => void;
  setCamera: (p: Partial<CameraParams>) => void;
  setEffects: (p: Partial<EffectsSettings>) => void;
  setQuality: (q: QualitySetting) => void;
  setEarrings: (v: boolean) => void;
  applyPreset: (id: PresetId) => void;
  saveCustomPreset: () => void;
  resetPhysics: () => void;
  resetAll: () => void;
  setPrefs: (p: Partial<UserPrefs>) => void;
  // custom animation keyframes
  setCustom: (c: CustomAnimation) => void;
  addKeyframe: (time: number) => void;
  captureKeyframe: (time: number, pose: { rotations: Record<string, [number, number, number]>; hipsOffset: [number, number, number] }) => void;
  updateKeyframe: (index: number, k: Partial<KeyPose>) => void;
  deleteKeyframe: (index: number) => void;
  selectKey: (i: number) => void;
  loadSnapshot: (s: Partial<SimState>) => void;
}

export function defaultClothing(characterId: string): ClothingSettings {
  const c = getCharacter(characterId);
  return {
    kind: c.defaultClothing,
    primary: c.primaryColor,
    accent: c.accentColor,
    resolution: 1,
    movement: true,
    folding: true,
    collision: true,
    showColliders: false,
  };
}

export const DEFAULT_CAMERA: CameraParams = {
  view: 'front',
  orbit: false,
  orbitSpeed: 0.4,
  shake: false,
  shakeIntensity: 0.4,
  move: 'static',
  focalLength: 35,
  follow: true,
};

export function initialSimState(): SimState {
  const id = CHARACTERS[0].id;
  return {
    characterId: id,
    bodyType: 'average',
    proportions: { shoulders: 1, waist: 1, hips: 1 },
    clothing: defaultClothing(id),
    physics: { ...DEFAULT_PHYSICS },
    wind: { ...DEFAULT_WIND },
    secondary: { ...DEFAULT_SECONDARY },
    environment: { kind: 'studio', intensity: 0.6 },
    playback: { mode: 'dancing', playing: true, loop: true, rate: 1 },
    custom: structuredClone(DEFAULT_CUSTOM),
    camera: { ...DEFAULT_CAMERA },
    effects: { ...DEFAULT_EFFECTS },
    quality: 'auto',
    earrings: true,
    activePreset: 'dance',
    customPreset: null,
    prefs: { onboarded: false, showFps: true, haptics: true, reduceMotion: false, units: 'metric', displayName: '' },
    selectedKey: 0,
  };
}

const safeStorage = createJSONStorage(() => {
  try {
    const k = '__aiec_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    const mem = new Map<string, string>();
    return {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
  }
});

const haptic = () => {
  try {
    if (useSim.getState().prefs.haptics && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(8);
  } catch {
    /* ignore */
  }
};

export const useSim = create<SimState & SimActions>()(
  persist(
    (set, get) => ({
      ...initialSimState(),
      setCharacter: (id) => {
        haptic();
        set({ characterId: id, clothing: { ...defaultClothing(id), resolution: get().clothing.resolution, showColliders: get().clothing.showColliders } });
      },
      setBodyType: (t) => set({ bodyType: t, proportions: { ...BODY_TYPES[t].proportions } }),
      setProportion: (k, v) => set((s) => ({ proportions: { ...s.proportions, [k]: v } })),
      setPhysics: (k, v) => set((s) => ({ physics: { ...s.physics, [k]: v }, activePreset: 'custom' })),
      setWind: (p) => set((s) => ({ wind: { ...s.wind, ...p } })),
      setSecondary: (p) => set((s) => ({ secondary: { ...s.secondary, ...p } })),
      setClothing: (p) => set((s) => ({ clothing: { ...s.clothing, ...p } })),
      setEnvironment: (p) => set((s) => ({ environment: { ...s.environment, ...p } })),
      setMode: (m) => {
        haptic();
        set((s) => ({ playback: { ...s.playback, mode: m, playing: true } }));
      },
      setPlayback: (p) => set((s) => ({ playback: { ...s.playback, ...p } })),
      setCamera: (p) => set((s) => ({ camera: { ...s.camera, ...p } })),
      setEffects: (p) => set((s) => ({ effects: { ...s.effects, ...p } })),
      setQuality: (q) => set({ quality: q }),
      setEarrings: (v) => set({ earrings: v }),
      applyPreset: (id) => {
        haptic();
        const s = get();
        if (id === 'custom') {
          if (s.customPreset) set({ physics: { ...s.customPreset.physics }, wind: { ...s.customPreset.wind }, activePreset: 'custom' });
          else set({ activePreset: 'custom' });
          return;
        }
        const p = getPreset(id);
        set({
          physics: { ...DEFAULT_PHYSICS, ...p.physics },
          wind: { ...DEFAULT_WIND, ...(p.wind ?? {}) },
          playback: { ...s.playback, mode: p.mode ?? s.playback.mode, rate: p.rate ?? 1, playing: true },
          camera: { ...s.camera, move: p.camera?.move ?? 'static', view: p.camera?.view ?? s.camera.view, orbit: p.camera?.orbit ?? false },
          activePreset: id,
        });
      },
      saveCustomPreset: () => set((s) => ({ customPreset: { physics: { ...s.physics }, wind: { ...s.wind } }, activePreset: 'custom' })),
      resetPhysics: () => set({ physics: { ...DEFAULT_PHYSICS }, wind: { ...DEFAULT_WIND }, secondary: { ...DEFAULT_SECONDARY }, activePreset: 'natural' }),
      resetAll: () => set({ ...initialSimState(), prefs: { ...get().prefs } }),
      setPrefs: (p) => set((s) => ({ prefs: { ...s.prefs, ...p } })),
      setCustom: (c) => set({ custom: c }),
      addKeyframe: (time) =>
        set((s) => {
          const keys = [...s.custom.keys];
          // copy the nearest previous key so the new key starts from the current pose
          const prev = [...keys].reverse().find((k) => k.time <= time) ?? keys[0];
          const k: KeyPose = { time: Math.round(time * 100) / 100, rotations: structuredClone(prev?.rotations ?? {}), hipsOffset: [...(prev?.hipsOffset ?? [0, 0, 0])] as [number, number, number] };
          keys.push(k);
          keys.sort((a, b) => a.time - b.time);
          const duration = Math.max(s.custom.duration, k.time);
          return { custom: { ...s.custom, keys, duration }, selectedKey: keys.indexOf(k) };
        }),
      captureKeyframe: (time, pose) =>
        set((s) => {
          const fromCustom = s.playback.mode === 'custom';
          // Capturing from another motion appends to a "Captured poses" animation
          // (1 s apart); inside Custom mode the key is inserted at the playhead.
          const continuing = !fromCustom && s.custom.name === 'Captured poses';
          const base = fromCustom || continuing ? s.custom : { name: 'Captured poses', duration: 1, keys: [] as KeyPose[] };
          const last = base.keys.length ? base.keys[base.keys.length - 1].time : -1;
          const t = fromCustom ? Math.round(time * 100) / 100 : base.keys.length === 0 ? 0 : Math.round((last + 1) * 100) / 100;
          const keys = base.keys.filter((k) => Math.abs(k.time - t) > 0.01);
          const k: KeyPose = { time: t, rotations: pose.rotations, hipsOffset: pose.hipsOffset };
          keys.push(k);
          keys.sort((a, b) => a.time - b.time);
          const duration = Math.max(fromCustom ? base.duration : 0, keys[keys.length - 1].time, 1);
          return { custom: { ...base, keys, duration }, selectedKey: keys.indexOf(k) };
        }),
      updateKeyframe: (index, k) =>
        set((s) => {
          const keys = s.custom.keys.map((x, i) => (i === index ? { ...x, ...k } : x));
          return { custom: { ...s.custom, keys } };
        }),
      deleteKeyframe: (index) =>
        set((s) => {
          if (s.custom.keys.length <= 2) return {};
          const keys = s.custom.keys.filter((_, i) => i !== index);
          return { custom: { ...s.custom, keys }, selectedKey: Math.max(0, Math.min(index, keys.length - 1)) };
        }),
      selectKey: (i) => set({ selectedKey: i }),
      loadSnapshot: (snap) => set((s) => ({ ...s, ...snap, prefs: s.prefs })),
    }),
    {
      name: 'aiec-sim-v1',
      storage: safeStorage,
      version: 1,
      partialize: (s) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { selectedKey, ...rest } = s;
        return Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v !== 'function')) as Partial<SimState>;
      },
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SimState>;
        const init = initialSimState();
        return {
          ...current,
          ...p,
          physics: { ...init.physics, ...(p.physics ?? {}) },
          wind: { ...init.wind, ...(p.wind ?? {}) },
          secondary: { ...init.secondary, ...(p.secondary ?? {}) },
          clothing: { ...init.clothing, ...(p.clothing ?? {}) },
          camera: { ...init.camera, ...(p.camera ?? {}) },
          effects: { ...init.effects, ...(p.effects ?? {}) },
          playback: { ...init.playback, ...(p.playback ?? {}), playing: true },
          prefs: { ...init.prefs, ...(p.prefs ?? {}) },
        };
      },
    },
  ),
);

/** Resolved character spec (base character + body type + proportions). */
export function resolveCharacter(s: Pick<SimState, 'characterId' | 'bodyType' | 'proportions'>): CharacterSpec {
  const base = getCharacter(s.characterId);
  const bt = BODY_TYPES[s.bodyType];
  return { ...base, build: s.bodyType === 'average' ? base.build : bt.build, proportions: { ...s.proportions } };
}

export function selectEngineSettings(s: SimState): EngineSettings {
  return {
    character: resolveCharacter(s),
    clothing: s.clothing,
    physics: s.physics,
    wind: s.wind,
    secondary: s.secondary,
    environment: s.environment,
    playback: s.playback,
    custom: s.custom,
    camera: s.camera,
    effects: s.effects,
    quality: s.quality,
    earrings: s.earrings,
  };
}

/** Engine telemetry lives in its own store so 10 Hz updates don't re-render the whole app. */
export const useTelemetry = create<{ t: Telemetry | null; thumbs: Record<string, string>; film: { time: number; url: string }[]; engineError: string | null; ready: boolean }>(() => ({
  t: null,
  thumbs: {},
  film: [],
  engineError: null,
  ready: false,
}));
