import fs from 'node:fs';
import path from 'node:path';
import { computeTimeline } from '../../src/cinema/planner';
import type { MovieProject } from '../../src/cinema/types';
import { run, toolPaths } from '../tools';
import { ffmpeg } from './ffmpeg';
import { readWavMono } from './audio';
import type { ProjectDir } from './project';

/**
 * Dialogue voice generation with Piper (offline neural TTS). Each character
 * keeps the same voice model, speaking rate and pitch for every line (voice
 * consistency). Generated durations feed back into the edit: shots are
 * extended when a line runs longer than planned ("voice-first" timing).
 */
export async function generateVoices(pd: ProjectDir, onLog: (s: string) => void = () => undefined) {
  const tools = toolPaths();
  const p = pd.load();
  pd.ensure('audio', 'dialogue');
  const available = !!(tools.piper && tools.piperVoices);
  let generated = 0;
  let retimed = 0;
  for (const sc of p.scenes)
    for (const sh of sc.shots)
      for (const d of sh.dialogue) {
        const ch = p.characters.find((c) => c.id === d.characterId);
        if (!ch || ch.voice.provider === 'none') continue;
        const out = pd.p('audio', 'dialogue', `${d.id}.wav`);
        if (!available) continue;
        if (!fs.existsSync(out)) {
          const model = path.join(tools.piperVoices!, `${ch.voice.voiceId}.onnx`);
          if (!fs.existsSync(model)) throw new Error(`Piper voice model missing: ${model}`);
          const raw = pd.p('audio', 'dialogue', `${d.id}.raw.wav`);
          await run(tools.piper!, ['-m', model, '-f', raw, '--length-scale', (1 / ch.voice.rate).toFixed(3), '--sentence-silence', '0.05'], { input: d.text });
          // consistent per-character pitch, resampled to 48 kHz mono
          const pf = Math.pow(2, ch.voice.pitch / 12);
          const af = ch.voice.pitch === 0 ? 'aresample=48000' : `asetrate=22050*${pf.toFixed(5)},aresample=48000,atempo=${(1 / pf).toFixed(5)}`;
          await ffmpeg(['-i', raw, '-af', `${af},silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse`, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', out]);
          fs.rmSync(raw, { force: true });
          generated++;
        }
        const { samples, sampleRate } = readWavMono(out);
        const dur = samples.length / sampleRate;
        if (Math.abs(dur - d.duration) > 0.04) {
          d.duration = Math.round(dur * 1000) / 1000;
          const need = d.start + d.duration + 0.35;
          if (sh.duration < need) {
            sh.duration = Math.round(need * 1000) / 1000;
            retimed++;
          }
        }
      }
  // recompute scene-time offsets after retiming
  for (const sc of p.scenes) {
    let t = 0;
    for (const sh of sc.shots) {
      sh.sceneTime = t;
      t += sh.duration;
    }
  }
  pd.save(p);
  onLog(available ? `voices: ${generated} new line(s), ${retimed} shot(s) retimed to fit speech` : 'voices: Piper not available — dialogue will be subtitles only');
  await buildLipSync(pd);
  return { available, generated, retimed };
}

/** Per-shot, per-character mouth-openness curves (one value per frame) from the voice RMS. */
export async function buildLipSync(pd: ProjectDir) {
  const p = pd.load();
  const fps = p.settings.fps;
  pd.ensure('lipsync');
  for (const sc of p.scenes)
    for (const sh of sc.shots) {
      const frames = Math.max(1, Math.round(sh.duration * fps));
      const curves: Record<string, number[]> = {};
      for (const d of sh.dialogue) {
        const f = pd.p('audio', 'dialogue', `${d.id}.wav`);
        if (!fs.existsSync(f)) continue;
        const { samples, sampleRate } = readWavMono(f);
        const curve = (curves[d.characterId] ??= new Array(frames).fill(0));
        const win = Math.floor(sampleRate / fps);
        let peak = 1e-6;
        const rms: number[] = [];
        for (let i = 0; i * win < samples.length; i++) {
          let acc = 0;
          for (let k = i * win; k < Math.min(samples.length, (i + 1) * win); k++) acc += samples[k] * samples[k];
          const v = Math.sqrt(acc / win);
          rms.push(v);
          peak = Math.max(peak, v);
        }
        const first = Math.round(d.start * fps);
        rms.forEach((v, i) => {
          const fi = first + i;
          if (fi >= 0 && fi < frames) curve[fi] = Math.max(curve[fi], Math.min(1, Math.pow(v / peak, 0.6)));
        });
      }
      fs.writeFileSync(pd.p('lipsync', `${sh.id}.json`), JSON.stringify(curves));
    }
}

/** Timeline dialogue track description (used by OTIO export and QA). */
export function dialogueClips(p: MovieProject, pd: ProjectDir) {
  const tl = computeTimeline(p);
  const out: { file: string; start: number; duration: number; text: string; characterId: string }[] = [];
  for (const sc of p.scenes)
    for (const sh of sc.shots) {
      const e = tl.find((x) => x.shotId === sh.id)!;
      for (const d of sh.dialogue) {
        const f = pd.p('audio', 'dialogue', `${d.id}.wav`);
        if (fs.existsSync(f)) out.push({ file: f, start: e.start + d.start, duration: d.duration, text: d.text, characterId: d.characterId });
      }
    }
  return out;
}
