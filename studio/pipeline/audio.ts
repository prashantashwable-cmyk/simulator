import fs from 'node:fs';
import { buildMotion } from '../../src/engine/motion/clips';
import { computeDims } from '../../src/engine/avatar/rig';
import { computeTimeline, type TimelineEntry } from '../../src/cinema/planner';
import { rng } from '../../src/cinema/rng';
import type { LocationKind, Mood, MovieProject, Scene, Weather } from '../../src/cinema/types';
import { ffmpeg } from './ffmpeg';
import type { ProjectDir } from './project';

export const SR = 48000;

// ------------------------------------------------------------------ WAV I/O
export function writeWav(file: string, left: Float32Array, right: Float32Array = left, sampleRate = SR) {
  const n = left.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4);
  }
  fs.writeFileSync(file, buf);
}

/** Reads a 16-bit PCM WAV (mono or stereo) into a mono Float32Array. */
export function readWavMono(file: string): { samples: Float32Array; sampleRate: number } {
  const b = fs.readFileSync(file);
  let off = 12;
  let ch = 1;
  let sr = SR;
  let bits = 16;
  while (off < b.length - 8) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10);
      sr = b.readUInt32LE(off + 12);
      bits = b.readUInt16LE(off + 22);
    } else if (id === 'data') {
      if (bits !== 16) throw new Error(`${file}: only 16-bit PCM supported`);
      const frames = Math.floor(size / (2 * ch));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) s += b.readInt16LE(off + 8 + (i * ch + c) * 2);
        out[i] = s / ch / 32768;
      }
      return { samples: out, sampleRate: sr };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`${file}: no data chunk`);
}

// ------------------------------------------------------------------ music
const NOTE: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

/** Scale-degree progressions (1-based) per mood. */
const PROGRESSIONS: Record<Mood, number[]> = {
  warm: [1, 6, 4, 5],
  joyful: [1, 5, 6, 4],
  tense: [1, 6, 7, 1],
  melancholy: [6, 4, 1, 5],
  mysterious: [1, 2, 1, 5],
  triumphant: [1, 4, 5, 1],
};

interface Arrangement {
  pad: number;
  bass: number;
  arp: number;
  drums: number;
  bright: number;
}
const ARR: Record<Mood, Arrangement> = {
  warm: { pad: 0.5, bass: 0.35, arp: 0.25, drums: 0, bright: 0.4 },
  joyful: { pad: 0.35, bass: 0.4, arp: 0.35, drums: 0.35, bright: 0.7 },
  tense: { pad: 0.45, bass: 0.5, arp: 0.15, drums: 0.3, bright: 0.2 },
  melancholy: { pad: 0.6, bass: 0.25, arp: 0.18, drums: 0, bright: 0.15 },
  mysterious: { pad: 0.55, bass: 0.3, arp: 0.2, drums: 0.1, bright: 0.1 },
  triumphant: { pad: 0.45, bass: 0.5, arp: 0.3, drums: 0.5, bright: 0.8 },
};

function chordMidi(root: number, mode: 'major' | 'minor', degree: number) {
  const sc = mode === 'major' ? MAJOR : MINOR;
  const d = (degree - 1) % 7;
  return [0, 2, 4].map((k) => 48 + root + sc[(d + k) % 7] + 12 * Math.floor((d + k) / 7));
}

/** Procedural score for one cue (scene) — pad, bass, plucked arpeggio, drums. */
export function composeCue(seconds: number, mood: Mood, bpm: number, key: string, mode: 'major' | 'minor', seed: number) {
  const n = Math.round(seconds * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const r = rng(seed);
  const root = NOTE[key] ?? 2;
  const arr = ARR[mood];
  const beat = 60 / bpm;
  const bar = beat * 4;
  const prog = PROGRESSIONS[mood];
  const chordLen = bar * 2;
  // pad: detuned additive voices with slow envelope per chord
  for (let c = 0; c * chordLen < seconds; c++) {
    const notes = chordMidi(root, mode, prog[c % prog.length]);
    const t0 = c * chordLen;
    for (const m of [...notes, notes[0] + 12]) {
      for (const det of [-0.12, 0.12]) {
        const f = hz(m + det * 0.1) * (1 + det * 0.002);
        const start = Math.floor(t0 * SR);
        const len = Math.min(n - start, Math.floor((chordLen + 0.6) * SR));
        const ph = r() * Math.PI * 2;
        for (let i = 0; i < len; i++) {
          const t = i / SR;
          const env = Math.min(1, t / 0.9) * Math.min(1, (chordLen + 0.6 - t) / 0.9);
          const w = Math.sin(2 * Math.PI * f * t + ph) + 0.3 * arr.bright * Math.sin(4 * Math.PI * f * t + ph) + 0.12 * arr.bright * Math.sin(6 * Math.PI * f * t);
          const v = w * env * arr.pad * 0.035;
          L[start + i] += v * (det < 0 ? 1.1 : 0.9);
          R[start + i] += v * (det < 0 ? 0.9 : 1.1);
        }
      }
    }
    // bass
    if (arr.bass > 0) {
      const f = hz(notes[0] - 12);
      const hits = mood === 'melancholy' || mood === 'mysterious' ? [0, 4] : [0, 2, 4, 6];
      for (const hb of hits) {
        const start = Math.floor((t0 + hb * beat) * SR);
        const len = Math.min(n - start, Math.floor(beat * 1.9 * SR));
        for (let i = 0; i < len; i++) {
          const t = i / SR;
          const env = Math.min(1, t / 0.01) * Math.exp(-t * 2.2);
          const v = (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t)) * env * arr.bass * 0.22;
          L[start + i] += v;
          R[start + i] += v;
        }
      }
    }
    // plucked arpeggio (Karplus–Strong)
    if (arr.arp > 0) {
      const steps = mood === 'joyful' || mood === 'triumphant' ? 16 : 8;
      for (let k = 0; k < steps; k++) {
        const m = notes[k % 3] + 12 + (k % 6 >= 3 ? 12 : 0);
        const f = hz(m);
        const start = Math.floor((t0 + k * (chordLen / steps)) * SR);
        const period = Math.max(2, Math.round(SR / f));
        const ring = new Float32Array(period);
        for (let i = 0; i < period; i++) ring[i] = r() * 2 - 1;
        const len = Math.min(n - start, Math.floor(1.2 * SR));
        let idx = 0;
        const pan = 0.5 + 0.35 * Math.sin(k);
        for (let i = 0; i < len; i++) {
          const nxt = (idx + 1) % period;
          const v = ring[idx];
          ring[idx] = 0.497 * (ring[idx] + ring[nxt]);
          idx = nxt;
          const o = v * arr.arp * 0.09;
          L[start + i] += o * (1 - pan);
          R[start + i] += o * pan;
        }
      }
    }
  }
  // drums
  if (arr.drums > 0) {
    for (let b = 0; b * beat < seconds; b++) {
      const start = Math.floor(b * beat * SR);
      if (b % 2 === 0) {
        const len = Math.min(n - start, Math.floor(0.35 * SR));
        for (let i = 0; i < len; i++) {
          const t = i / SR;
          const f = 50 + 90 * Math.exp(-t * 25);
          const v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 9) * arr.drums * 0.5;
          L[start + i] += v;
          R[start + i] += v;
        }
      }
      for (const off of [0, 0.5]) {
        const s2 = Math.floor((b + off) * beat * SR);
        const len = Math.min(n - s2, Math.floor(0.05 * SR));
        let prev = 0;
        for (let i = 0; i < len; i++) {
          const x = r() * 2 - 1;
          const hp = x - prev;
          prev = x;
          const v = hp * Math.exp(-(i / SR) * 70) * arr.drums * 0.06;
          L[s2 + i] += v * 0.8;
          R[s2 + i] += v;
        }
      }
    }
  }
  fadeEdges(L, R, 0.6, 1.0);
  return { L, R };
}

function fadeEdges(L: Float32Array, R: Float32Array, fin: number, fout: number) {
  const a = Math.floor(fin * SR);
  const b = Math.floor(fout * SR);
  for (let i = 0; i < a && i < L.length; i++) {
    L[i] *= i / a;
    R[i] *= i / a;
  }
  for (let i = 0; i < b && i < L.length; i++) {
    const j = L.length - 1 - i;
    L[j] *= i / b;
    R[j] *= i / b;
  }
}

// ------------------------------------------------------------------ ambience
/** Location + weather room tone / atmosphere bed. */
export function synthAmbience(seconds: number, kind: LocationKind, weather: Weather, night: boolean, seed: number) {
  const n = Math.round(seconds * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const r = rng(seed);
  let lpL = 0;
  let lpR = 0;
  let lp2 = 0;
  const windAmt = weather === 'wind' ? 0.35 : weather === 'dust' ? 0.3 : kind === 'mountains' || kind === 'road' ? 0.18 : 0.06;
  const rainAmt = weather === 'rain' ? 0.22 : 0;
  const surf = kind === 'beach' ? 0.28 : 0;
  const hum = kind === 'city-modern' ? 0.05 : kind === 'interior' ? 0.012 : 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const wl = r() * 2 - 1;
    const wr = r() * 2 - 1;
    // wind: low-passed noise with slow gusts
    const gust = 0.55 + 0.45 * Math.sin(t * 0.37 + seed) * Math.sin(t * 0.11);
    lpL += (wl - lpL) * 0.015;
    lpR += (wr - lpR) * 0.015;
    let l = lpL * windAmt * gust * 3;
    let rr = lpR * windAmt * gust * 3;
    // surf: swelling filtered noise
    if (surf) {
      lp2 += ((wl + wr) * 0.5 - lp2) * 0.05;
      const swell = Math.pow(0.5 + 0.5 * Math.sin((t / 7.5) * Math.PI * 2 + seed), 2);
      l += lp2 * surf * swell * 2;
      rr += lp2 * surf * swell * 2;
    }
    // rain: broadband hiss
    if (rainAmt) {
      l += wl * rainAmt * 0.35;
      rr += wr * rainAmt * 0.35;
    }
    // city / room hum
    if (hum) {
      const hv = (Math.sin(2 * Math.PI * 55 * t) * 0.6 + Math.sin(2 * Math.PI * 110 * t) * 0.3) * hum;
      l += hv;
      rr += hv;
    }
    L[i] = l;
    R[i] = rr;
  }
  // sparse events: birds (day, nature), crickets (night), rain drops, distant cars
  const nature = kind === 'forest' || kind === 'village' || kind === 'mountains' || kind === 'beach';
  const events = Math.floor(seconds * (nature ? 1.2 : 0.4));
  for (let e = 0; e < events; e++) {
    const start = Math.floor(r() * n);
    const pan = r();
    if (nature && !night && weather !== 'rain') {
      // bird chirp: fast downward sweeps
      const f0 = 2500 + r() * 2500;
      const len = Math.min(n - start, Math.floor(0.18 * SR));
      for (let k = 0; k < 2 + Math.floor(r() * 3); k++) {
        const s0 = start + k * Math.floor(0.11 * SR);
        for (let i = 0; i < len && s0 + i < n; i++) {
          const t = i / SR;
          const v = Math.sin(2 * Math.PI * (f0 - 9000 * t) * t) * Math.sin((Math.PI * t) / 0.18) * 0.05;
          L[s0 + i] += v * (1 - pan);
          R[s0 + i] += v * pan;
        }
      }
    } else if (night && (nature || kind === 'road')) {
      const len = Math.min(n - start, Math.floor(0.6 * SR));
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        const v = Math.sin(2 * Math.PI * 4400 * t) * (Math.sin(2 * Math.PI * 30 * t) > 0.2 ? 1 : 0) * Math.sin((Math.PI * t) / 0.6) * 0.012;
        L[start + i] += v * (1 - pan);
        R[start + i] += v * pan;
      }
    } else if (kind === 'city-modern' || kind === 'road') {
      const len = Math.min(n - start, Math.floor(3 * SR));
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        lp += (r() * 2 - 1 - lp) * 0.05;
        const v = lp * Math.sin((Math.PI * t) / 3) * 0.18;
        const p = pan + (t / 3 - 0.5) * 0.6;
        L[start + i] += v * (1 - p);
        R[start + i] += v * p;
      }
    }
  }
  fadeEdges(L, R, 0.4, 0.4);
  return { L, R };
}

// ------------------------------------------------------------------ foley
export interface FootstepEvent {
  time: number;
  gain: number;
  pan: number;
}

/** Footstep / landing events derived from the motion clips' contact markers. */
export function footsteps(p: MovieProject, scene: Scene, sceneStart: number, tl: TimelineEntry[]): FootstepEvent[] {
  const ev: FootstepEvent[] = [];
  for (const sh of scene.shots) {
    const e = tl.find((x) => x.shotId === sh.id)!;
    for (const a of sh.actors) {
      const ch = p.characters.find((c) => c.id === a.characterId);
      if (!ch) continue;
      const def = buildMotion(a.motion, { dims: computeDims(ch.spec), energy: ch.spec.energy, gravity: 9.81 });
      if (!def.contacts.length) continue;
      const rate = a.travel ? ch.movement.walkRate : 1;
      const T = def.duration / rate;
      const clip0 = ((sh.sceneTime % T) + T) % T;
      for (let k = -1; k < sh.duration / T + 1; k++) {
        for (const c of def.contacts) {
          const tShot = k * T + c.time / rate - clip0;
          if (tShot < 0 || tShot >= sh.duration) continue;
          const loud = a.motion === 'running' ? 0.9 : a.motion === 'jumping' ? 1 : a.motion === 'dancing' ? 0.6 : 0.45;
          ev.push({ time: e.start - sceneStart + tShot, gain: loud, pan: a.from[0] < 0 ? 0.35 : a.from[0] > 0 ? 0.65 : 0.5 });
        }
      }
    }
  }
  return ev;
}

export function synthFoley(seconds: number, events: FootstepEvent[], surface: LocationKind, seed: number) {
  const n = Math.round(seconds * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const r = rng(seed);
  const soft = surface === 'beach' || surface === 'forest' || surface === 'village' || surface === 'mountains';
  for (const e of events) {
    const start = Math.floor(e.time * SR);
    if (start < 0 || start >= n) continue;
    const len = Math.min(n - start, Math.floor(0.12 * SR));
    let lp = 0;
    const f = soft ? 0.08 : 0.35;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      lp += (r() * 2 - 1 - lp) * f;
      const thump = Math.sin(2 * Math.PI * (soft ? 70 : 110) * t) * Math.exp(-t * 40);
      const v = (lp * (soft ? 0.9 : 0.6) + thump * 0.6) * Math.exp(-t * (soft ? 30 : 45)) * e.gain * 0.35;
      L[start + i] += v * (1 - e.pan) * 2;
      R[start + i] += v * e.pan * 2;
    }
  }
  return { L, R };
}

// ------------------------------------------------------------------ per-scene mix
export interface SceneAudioPlan {
  sceneId: string;
  start: number;
  length: number;
}

/** Scene audio spans tile the timeline exactly (dissolves are absorbed). */
export function sceneSpans(p: MovieProject): SceneAudioPlan[] {
  const tl = computeTimeline(p);
  const total = tl[tl.length - 1].end;
  return p.scenes.map((s, i) => {
    const start = tl.find((e) => e.sceneId === s.id)!.start;
    const next = p.scenes[i + 1] ? tl.find((e) => e.sceneId === p.scenes[i + 1].id)!.start : total;
    return { sceneId: s.id, start, length: next - start };
  });
}

/**
 * Builds music/ambience/foley stems per scene, mixes them with the dialogue
 * (music ducked under speech by a sidechain compressor), concatenates the
 * scenes and loudness-normalises to −16 LUFS / −1.5 dBTP at 48 kHz.
 */
export async function buildAudio(pd: ProjectDir, onLog: (s: string) => void = () => undefined) {
  const p = pd.load();
  const tl = computeTimeline(p);
  const spans = sceneSpans(p);
  pd.ensure('audio', 'scenes');
  pd.ensure('audio', 'stems');
  const list: string[] = [];
  for (const span of spans) {
    const scene = p.scenes.find((s) => s.id === span.sceneId)!;
    const loc = p.locations.find((l) => l.id === scene.locationId)!;
    const seed = p.settings.seed + scene.number * 7919;
    const music = composeCue(span.length + 0.01, scene.mood, p.music.bpm, p.music.key, p.music.mode, seed);
    const amb = synthAmbience(span.length + 0.01, loc.kind, scene.weather, scene.timeOfDay === 'night', seed + 1);
    const foley = synthFoley(span.length + 0.01, footsteps(p, scene, span.start, tl), loc.kind, seed + 2);
    const mf = pd.p('audio', 'stems', `${scene.id}_music.wav`);
    const af = pd.p('audio', 'stems', `${scene.id}_amb.wav`);
    const ff = pd.p('audio', 'stems', `${scene.id}_foley.wav`);
    writeWav(mf, music.L, music.R);
    writeWav(af, amb.L, amb.R);
    writeWav(ff, foley.L, foley.R);
    // dialogue lines for this scene
    const lines: { file: string; at: number }[] = [];
    for (const sh of scene.shots) {
      const e = tl.find((x) => x.shotId === sh.id)!;
      for (const d of sh.dialogue) {
        const f = pd.p('audio', 'dialogue', `${d.id}.wav`);
        if (fs.existsSync(f)) lines.push({ file: f, at: e.start - span.start + d.start });
      }
    }
    const out = pd.p('audio', 'scenes', `${scene.id}.wav`);
    const inputs = ['-i', mf, '-i', af, '-i', ff, ...lines.flatMap((l) => ['-i', l.file])];
    const len = span.length.toFixed(4);
    let graph: string;
    if (lines.length) {
      const dl = lines.map((l, i) => `[${i + 3}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${Math.round(l.at * 1000)}|${Math.round(l.at * 1000)}[d${i}]`).join(';');
      const dmix = `${lines.map((_, i) => `[d${i}]`).join('')}amix=inputs=${lines.length}:normalize=0,apad,atrim=0:${len}[dlg]`;
      graph = `${dl};${dmix};[dlg]asplit=2[dlgA][dlgSC];[0:a]volume=0.55[mus];[mus][dlgSC]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[duck];[1:a]volume=0.8[amb];[2:a]volume=1.0[fol];[duck][amb][fol][dlgA]amix=inputs=4:normalize=0,atrim=0:${len},apad=whole_len=${Math.round(span.length * SR)}[out]`;
    } else {
      graph = `[0:a]volume=0.55[mus];[1:a]volume=0.8[amb];[2:a]volume=1.0[fol];[mus][amb][fol]amix=inputs=3:normalize=0,atrim=0:${len},apad=whole_len=${Math.round(span.length * SR)}[out]`;
    }
    await ffmpeg([...inputs, '-filter_complex', graph, '-map', '[out]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
    list.push(out);
    onLog(`audio ${scene.id}: ${span.length.toFixed(2)}s, ${lines.length} dialogue line(s)`);
  }
  const concatList = pd.p('audio', 'scenes.txt');
  fs.writeFileSync(concatList, list.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  const raw = pd.p('audio', 'mix_raw.wav');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', concatList, '-c:a', 'pcm_s16le', raw]);
  const mix = pd.p('audio', 'mix.wav');
  await ffmpeg(['-i', raw, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', mix]);
  return mix;
}
