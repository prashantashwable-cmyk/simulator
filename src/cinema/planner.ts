import type { MotionMode } from '../engine/types';
import type { ActorBlocking, CameraMoveKind, CameraPlan, CharacterBibleEntry, DialogueLine, Mood, MovieProject, MusicCue, Scene, Shot, ShotType, Transition } from './types';
import { rng } from './rng';

/** Seconds of screen time for a line of dialogue (≈ 2.6 words/s + breath). */
export function lineDuration(text: string, rate = 1) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.3, words / (2.6 * rate) + 0.45);
}

const SHOT_CAMERA: Record<ShotType, Omit<CameraPlan, 'focusOn' | 'rackTo'>> = {
  establishing: { move: 'drone', lensMm: 22, aperture: 8, dof: false, azimuth: 25, elevation: 32, distance: 11, targetHeight: 0.45, handheld: 0, motionBlur: true },
  wide: { move: 'dolly-in', lensMm: 28, aperture: 5.6, dof: false, azimuth: 15, elevation: 8, distance: 6.5, targetHeight: 0.5, handheld: 0, motionBlur: true },
  medium: { move: 'push-in', lensMm: 40, aperture: 2.8, dof: true, azimuth: 20, elevation: 4, distance: 3.2, targetHeight: 0.62, handheld: 0.1, motionBlur: true },
  'two-shot': { move: 'dolly-in', lensMm: 32, aperture: 2.8, dof: true, azimuth: 32, elevation: 5, distance: 4.3, targetHeight: 0.6, handheld: 0.1, motionBlur: true },
  closeup: { move: 'static', lensMm: 85, aperture: 1.8, dof: true, azimuth: 25, elevation: 2, distance: 1.55, targetHeight: 0.92, handheld: 0.25, motionBlur: true },
  'over-shoulder': { move: 'static', lensMm: 50, aperture: 2.2, dof: true, azimuth: 150, elevation: 4, distance: 2.0, targetHeight: 0.85, handheld: 0.2, motionBlur: true },
  insert: { move: 'push-in', lensMm: 100, aperture: 2, dof: true, azimuth: 40, elevation: 25, distance: 0.9, targetHeight: 0.45, handheld: 0.15, motionBlur: true },
  tracking: { move: 'tracking', lensMm: 35, aperture: 4, dof: true, azimuth: 80, elevation: 6, distance: 4.5, targetHeight: 0.55, handheld: 0.15, motionBlur: true },
};

export function cameraFor(type: ShotType, focusOn: string | null, overrides: Partial<CameraPlan> = {}): CameraPlan {
  return { ...SHOT_CAMERA[type], focusOn, rackTo: null, ...overrides };
}

interface PlannedLine {
  characterId: string;
  text: string;
}

/**
 * Coverage planner: establishing → (two-shot | singles | over-shoulders per
 * line, alternating speakers on one side of the 180° line) → closing shot.
 */
export function planShots(
  scene: Scene,
  lines: PlannedLine[],
  activity: { motion: MotionMode; travel: boolean; partner?: MotionMode },
  characters: CharacterBibleEntry[],
  seed: number,
): Shot[] {
  const r = rng(seed);
  const shots: Shot[] = [];
  const ids = scene.characters;
  const two = ids.length > 1;
  // blocking: face each other across the scene axis (X), or walk side by side along +Z
  const blocking: ActorBlocking[] = ids.map((cid, i) => {
    const motion: MotionMode = i === 0 ? activity.motion : (activity.partner ?? activity.motion);
    if (activity.travel) return { characterId: cid, motion, from: [two ? (i === 0 ? -0.45 : 0.45) : 0, -6], facing: 0, travel: true };
    if (motion === 'sleeping' || motion === 'sitting') return { characterId: cid, motion, from: [two ? (i === 0 ? -0.75 : 0.75) : 0, 0], facing: two ? (i === 0 ? 25 : -25) : 0, travel: false };
    return { characterId: cid, motion, from: [two ? (i === 0 ? -0.5 : 0.5) : 0, two ? (i === 0 ? 0.15 : -0.15) : 0], facing: two ? (i === 0 ? 70 : -70) : 0, travel: false };
  });
  let sceneTime = 0;
  const push = (type: ShotType, duration: number, focusOn: string | null, dialogue: DialogueLine[], extra: Partial<CameraPlan> = {}, transitionIn: Transition = 'cut', description = '') => {
    const id = `${scene.id}_sh${String(shots.length + 1).padStart(2, '0')}`;
    shots.push({
      id,
      sceneId: scene.id,
      index: shots.length,
      type,
      duration: Math.round(duration * 1000) / 1000,
      description: description || `${type} — ${scene.synopsis}`,
      camera: cameraFor(type, focusOn, extra),
      actors: blocking.map((b) => ({ ...b, from: [...b.from] as [number, number] })),
      dialogue: dialogue.map((d) => ({ ...d })),
      sfx: [],
      transitionIn,
      sceneTime,
    });
    sceneTime += duration;
  };

  const mood = scene.mood;
  const firstMove: CameraMoveKind = activity.travel ? 'tracking' : mood === 'tense' || mood === 'mysterious' ? 'crane-down' : 'drone';
  push('establishing', 4.2 + r() * 1.2, ids[0], [], { move: firstMove }, scene.number === 1 ? 'fade-black' : 'dissolve', `Establishing: ${scene.heading}`);

  const speakerSide = (cid: string) => (ids.indexOf(cid) === 0 ? -1 : 1);
  lines.forEach((ln, i) => {
    const ch = characters.find((c) => c.id === ln.characterId);
    const dur = lineDuration(ln.text, ch?.voice.rate ?? 1);
    const dl: DialogueLine = { id: `${scene.id}_l${i + 1}`, characterId: ln.characterId, text: ln.text, start: 0.35, duration: dur, emotion: mood };
    const listener = ids.find((x) => x !== ln.characterId) ?? null;
    const shotDur = dur + 0.8;
    if (activity.travel) {
      push(i % 2 === 0 ? 'tracking' : 'medium', shotDur, ln.characterId, [dl], i % 2 === 0 ? { move: 'tracking' } : { move: 'handheld', azimuth: 10 });
    } else if (i === 0 && two) {
      push('two-shot', shotDur, ln.characterId, [dl], { rackTo: listener });
    } else if (i % 3 === 2 && two) {
      push('over-shoulder', shotDur, ln.characterId, [dl], { azimuth: -speakerSide(ln.characterId) * 75 });
    } else {
      push('closeup', shotDur, ln.characterId, [dl], { azimuth: two ? -speakerSide(ln.characterId) * 30 : 12, handheld: mood === 'tense' ? 0.5 : 0.2 });
    }
  });

  if (activity.motion === 'bending' || activity.motion === 'sitting') push('insert', 2.4, ids[0], [], {}, 'cut', 'Insert: detail');
  const closeMove: CameraMoveKind = mood === 'joyful' || mood === 'triumphant' ? 'orbit' : mood === 'melancholy' ? 'dolly-out' : 'crane-up';
  push('wide', 3.4 + r() * 0.8, ids[0], [], { move: closeMove }, 'cut', 'Closing wide');
  return shots;
}

export function sceneDuration(s: Scene) {
  return s.shots.reduce((a, b) => a + b.duration, 0);
}

/** Overlap (seconds) consumed by a transition into a shot. */
export function transitionOverlap(t: Transition) {
  return t === 'dissolve' ? 0.5 : 0;
}

export interface TimelineEntry {
  shotId: string;
  sceneId: string;
  /** timeline start (s) */
  start: number;
  end: number;
  overlapIn: number;
}

/** Shot placement on the final timeline (dissolves overlap the previous shot). */
export function computeTimeline(p: MovieProject): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  let t = 0;
  for (const sc of p.scenes)
    for (const sh of sc.shots) {
      const ov = out.length === 0 ? 0 : transitionOverlap(sh.transitionIn);
      const start = Math.max(0, t - ov);
      out.push({ shotId: sh.id, sceneId: sc.id, start, end: start + sh.duration, overlapIn: ov });
      t = start + sh.duration;
    }
  return out;
}

export function movieDuration(p: MovieProject) {
  const tl = computeTimeline(p);
  return tl.length ? tl[tl.length - 1].end : 0;
}

/**
 * Scales non-dialogue holds (and adds atmosphere shots when needed) so the
 * movie lands close to the requested running time without cutting dialogue.
 */
export function fitToDuration(p: MovieProject, target: number) {
  for (let pass = 0; pass < 4; pass++) {
    const cur = movieDuration(p);
    const diff = target - cur;
    if (Math.abs(diff) < Math.max(0.5, target * 0.01)) break;
    const flexible = p.scenes.flatMap((s) => s.shots).filter((s) => s.dialogue.length === 0);
    const flexTotal = flexible.reduce((a, s) => a + s.duration, 0);
    if (flexTotal <= 0) break;
    const k = Math.min(3, Math.max(0.45, (flexTotal + diff) / flexTotal));
    for (const s of flexible) s.duration = Math.max(1.6, Math.round(s.duration * k * 1000) / 1000);
    // dialogue shots can breathe a little too
    if (Math.abs(target - movieDuration(p)) > target * 0.02) {
      const talk = p.scenes.flatMap((s) => s.shots).filter((s) => s.dialogue.length > 0);
      const remain = target - movieDuration(p);
      const per = remain / Math.max(1, talk.length);
      for (const s of talk) {
        const minDur = Math.max(...s.dialogue.map((d) => d.start + d.duration)) + 0.3;
        s.duration = Math.max(minDur, Math.round((s.duration + Math.max(-0.5, Math.min(1.5, per))) * 1000) / 1000);
      }
    }
  }
  // recompute scene-time offsets
  for (const sc of p.scenes) {
    let t = 0;
    for (const sh of sc.shots) {
      sh.sceneTime = t;
      t += sh.duration;
    }
  }
}

const GENRE_BPM: Record<string, number> = { drama: 72, romance: 76, adventure: 108, comedy: 116, mystery: 84, inspirational: 96 };

export function buildMusic(p: MovieProject): MovieProject['music'] {
  const r = rng(p.settings.seed ^ 0x51ed);
  const keys = ['C', 'D', 'E', 'F', 'G', 'A', 'Bb'];
  const tl = computeTimeline(p);
  const cues: MusicCue[] = p.scenes.map((s) => {
    const shots = tl.filter((e) => e.sceneId === s.id);
    return { sceneId: s.id, mood: s.mood, start: shots[0].start, duration: shots[shots.length - 1].end - shots[0].start };
  });
  const minor = p.story.genre === 'mystery' || p.story.genre === 'drama';
  return { bpm: GENRE_BPM[p.story.genre] ?? 90, key: keys[Math.floor(r() * keys.length)], mode: minor ? 'minor' : 'major', cues };
}

// ---------------------------------------------------------------- exports

/** Screenplay in Fountain (https://fountain.io) — industry plain-text format. */
export function toFountain(p: MovieProject): string {
  const name = (id: string) => p.characters.find((c) => c.id === id)?.name.toUpperCase() ?? id;
  const out: string[] = [`Title: ${p.title}`, `Credit: Written by`, `Author: AIEC Cinematic Studio (${p.generator.kind} writer)`, `Draft date: ${p.createdAt.slice(0, 10)}`, '', '===', ''];
  for (const s of p.scenes) {
    const first = s.shots[0];
    if (first?.transitionIn === 'fade-black' && s.number === 1) out.push('FADE IN:', '');
    out.push(`${s.heading.replace('—', '-')}`, '');
    for (const a of s.action) out.push(a, '');
    for (const sh of s.shots)
      for (const d of sh.dialogue) {
        out.push(name(d.characterId));
        out.push(d.text, '');
      }
    out.push('> CUT TO:', '');
  }
  out.push('> FADE OUT.', '');
  return out.join('\n');
}

function srtTime(t: number) {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
}

export interface TimedLine {
  index: number;
  characterId: string;
  text: string;
  start: number;
  end: number;
  shotId: string;
}

export function timedDialogue(p: MovieProject): TimedLine[] {
  const tl = computeTimeline(p);
  const out: TimedLine[] = [];
  for (const sc of p.scenes)
    for (const sh of sc.shots) {
      const e = tl.find((x) => x.shotId === sh.id)!;
      for (const d of sh.dialogue) out.push({ index: out.length + 1, characterId: d.characterId, text: d.text, start: e.start + d.start, end: e.start + d.start + d.duration, shotId: sh.id });
    }
  return out;
}

export function toSRT(p: MovieProject): string {
  const name = (id: string) => p.characters.find((c) => c.id === id)?.name ?? '';
  return timedDialogue(p)
    .map((l) => `${l.index}\n${srtTime(l.start)} --> ${srtTime(l.end)}\n${name(l.characterId)}: ${l.text}\n`)
    .join('\n');
}

/** Storage estimate for a render (frames as JPEG + encoded shots). */
export function estimateStorage(p: MovieProject, keepFrames = false) {
  const frames = Math.round(movieDuration(p) * p.settings.fps);
  const px = p.settings.width * p.settings.height;
  const jpeg = px * 0.28; // bytes per frame at q≈92 for rendered CG
  const mp4 = (px / (1080 * 2160)) * 1.6e6; // bytes per second at CRF 18
  return {
    frames,
    peakFramesBytes: keepFrames ? frames * jpeg : Math.max(...p.scenes.flatMap((s) => s.shots.map((sh) => sh.duration))) * p.settings.fps * jpeg,
    shotsBytes: movieDuration(p) * mp4,
    finalBytes: movieDuration(p) * mp4 * 1.05,
  };
}

export const MOOD_COLORS: Record<Mood, string> = {
  warm: '#f5b15b',
  tense: '#ff4d6d',
  joyful: '#ffd166',
  melancholy: '#7aa2f7',
  mysterious: '#9d7cff',
  triumphant: '#d4af37',
};
