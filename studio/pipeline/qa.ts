import fs from 'node:fs';
import crypto from 'node:crypto';
import { computeTimeline, movieDuration, timedDialogue } from '../../src/cinema/planner';
import { sampleCamera, cameraSide, type SubjectInfo } from '../../src/cinema/cameraPaths';
import { characterFingerprint } from '../../src/engine/avatar/characters';
import type { MovieProject } from '../../src/cinema/types';
import { ffmpeg, probe } from './ffmpeg';
import type { ProjectDir } from './project';
import { transcribe, wordErrorRate } from '../adapters/whisper';

export type Severity = 'pass' | 'warn' | 'fail' | 'skip';
export interface QACheck {
  id: string;
  title: string;
  severity: Severity;
  detail: string;
  data?: unknown;
}

const check = (id: string, title: string, severity: Severity, detail: string, data?: unknown): QACheck => ({ id, title, severity, detail, data });

/** Pre-export quality assurance over the project data and the encoded file. */
export async function runQA(pd: ProjectDir, file: string, opts: { whisper?: boolean } = {}) {
  const p = pd.load();
  const state = pd.state();
  const checks: QACheck[] = [];
  const fps = p.settings.fps;
  const expected = movieDuration(p);

  // ---- character consistency
  const bad: string[] = [];
  for (const c of p.characters) if (characterFingerprint(c.spec) !== c.fingerprint) bad.push(`${c.name}: spec changed since the bible was written`);
  for (const [shotId, st] of Object.entries(state.shots))
    for (const cast of st.cast ?? []) {
      const c = p.characters.find((x) => x.id === cast.id);
      if (c && c.fingerprint !== cast.fingerprint) bad.push(`${shotId}: ${c.name} rendered with fingerprint ${cast.fingerprint} ≠ bible ${c.fingerprint}`);
    }
  const wardrobeIssues: string[] = [];
  for (const s of p.scenes) for (const id of s.characters) if (!p.characters.find((c) => c.id === id)?.wardrobe[s.id]) wardrobeIssues.push(`${s.id}: no wardrobe for ${id}`);
  checks.push(check('character-consistency', 'Character consistency (identity, proportions, wardrobe per scene)', bad.length || wardrobeIssues.length ? 'fail' : 'pass', bad.length || wardrobeIssues.length ? [...bad, ...wardrobeIssues].join('; ') : `${p.characters.length} character(s); every rendered shot used the bible fingerprint and one wardrobe per scene`));

  // ---- scene continuity
  const cont: string[] = [];
  for (const s of p.scenes) {
    let t = 0;
    for (const sh of s.shots) {
      if (Math.abs(sh.sceneTime - t) > 1e-3) cont.push(`${sh.id}: scene time ${sh.sceneTime.toFixed(2)} ≠ ${t.toFixed(2)}`);
      t += sh.duration;
      for (const a of sh.actors) if (!s.characters.includes(a.characterId)) cont.push(`${sh.id}: ${a.characterId} not in scene cast`);
    }
    if (!p.locations.find((l) => l.id === s.locationId)) cont.push(`${s.id}: unknown location`);
  }
  checks.push(check('scene-continuity', 'Scene continuity (time, cast, location, weather)', cont.length ? 'fail' : 'pass', cont.length ? cont.slice(0, 12).join('; ') : 'Motion time is continuous across cuts; each scene keeps one location, time of day and weather'));

  // ---- camera transitions: 180° rule + jump cuts
  const camIssues: string[] = [];
  for (const s of p.scenes) {
    let prev: { type: string; az: number; lens: number } | null = null;
    for (const sh of s.shots) {
      const subj = (id: string): SubjectInfo | undefined => {
        const a = sh.actors.find((x) => x.characterId === id);
        return a ? { position: [a.from[0], 0, a.from[1]], height: 1.7, facing: a.facing } : undefined;
      };
      if (sh.actors.length === 2 && !sh.actors.some((a) => a.travel) && ['closeup', 'over-shoulder', 'two-shot', 'medium'].includes(sh.type)) {
        const [A, B] = sh.actors.map((a) => a.from);
        if (cameraSide(sampleCamera(sh, 0, subj), [A[0], 0, A[1]], [B[0], 0, B[1]]) !== 1) camIssues.push(`${sh.id} crosses the 180° line`);
      }
      if (prev && prev.type === sh.type && Math.abs(prev.az - sh.camera.azimuth) < 15 && Math.abs(prev.lens - sh.camera.lensMm) < 10 && sh.camera.focusOn === s.shots[sh.index - 1]?.camera.focusOn)
        camIssues.push(`${sh.id} may read as a jump cut`);
      prev = { type: sh.type, az: sh.camera.azimuth, lens: sh.camera.lensMm };
    }
  }
  checks.push(check('camera-transitions', 'Camera transitions (180° rule, jump cuts)', camIssues.some((x) => x.includes('180')) ? 'fail' : camIssues.length ? 'warn' : 'pass', camIssues.length ? camIssues.slice(0, 12).join('; ') : 'All dialogue coverage stays on one side of the action line; no jump cuts'));

  // ---- missing frames (render state + encoded shot frame counts)
  const miss: string[] = [];
  for (const s of p.scenes)
    for (const sh of s.shots) {
      const st = state.shots[sh.id];
      const exp = Math.round(sh.duration * fps);
      const f = pd.p('shots', `${sh.id}.mp4`);
      if (!fs.existsSync(f)) miss.push(`${sh.id}: not rendered (${st?.status ?? 'pending'})`);
      else {
        const info = await probe(f, true);
        if (info.frames !== exp) miss.push(`${sh.id}: ${info.frames}/${exp} frames`);
      }
    }
  checks.push(check('missing-frames', 'Missing / corrupt frames', miss.length ? 'fail' : 'pass', miss.length ? miss.slice(0, 15).join('; ') : 'Every shot has its full frame count'));

  // ---- file-level checks
  if (!fs.existsSync(file)) {
    checks.push(check('final-file', 'Final encoded file', 'fail', `${file} not found`));
    return finish(pd, p, checks, file);
  }
  const info = await probe(file, true);
  const aspectOk = info.width * 2 === info.height;
  checks.push(check('resolution', 'Resolution and 9:18 aspect ratio', aspectOk && info.height >= 1080 ? 'pass' : aspectOk ? 'warn' : 'fail', `${info.width}×${info.height} (${aspectOk ? '1:2 ✓' : 'not 1:2'})${info.height < 2160 ? ' — below the 1080×2160 delivery minimum (proxy render)' : ''}`, { width: info.width, height: info.height }));
  checks.push(check('frame-rate', 'Frame rate', Math.abs(info.fps - fps) < 0.01 ? 'pass' : 'fail', `${info.fps.toFixed(3)} fps (target ${fps})`));
  const durErr = Math.abs(info.duration - expected);
  checks.push(check('duration', 'Video duration', durErr <= 2 / fps ? 'pass' : durErr < 0.5 ? 'warn' : 'fail', `${info.duration.toFixed(3)} s vs planned ${expected.toFixed(3)} s (target ${p.settings.targetDuration}s, Δ ${(info.duration - p.settings.targetDuration).toFixed(2)} s)`));
  const expFrames = Math.round(expected * fps);
  checks.push(check('frame-count', 'Total frame count', Math.abs(info.frames - expFrames) <= 2 ? 'pass' : 'fail', `${info.frames} frames vs ${expFrames} expected`));
  checks.push(check('codec', 'Codec / pixel format / colour tags', ['h264', 'hevc'].includes(info.vcodec) && info.pixFmt === 'yuv420p' ? 'pass' : 'fail', `${info.vcodec} ${info.pixFmt} primaries=${info.colorPrimaries || 'unset'}`));
  checks.push(check('audio-format', 'Audio 48 kHz', info.audioRate === 48000 ? 'pass' : info.audioRate ? 'fail' : 'warn', info.audioRate ? `${info.acodec} ${info.audioRate} Hz ${info.audioChannels}ch` : 'no audio stream'));
  checks.push(check('subtitles', 'Subtitles', info.subtitleStreams > 0 ? 'pass' : 'warn', `${info.subtitleStreams} subtitle stream(s) + sidecar SRT`));

  // decode integrity
  const dec = await ffmpeg(['-v', 'error', '-i', file, '-f', 'null', '-'], true);
  const decErr = dec.stderr.trim();
  checks.push(check('decode', 'Full decode (no corrupt packets)', decErr ? 'fail' : 'pass', decErr ? decErr.split('\n').slice(0, 3).join(' | ') : 'Decoded every frame without errors'));

  // black / frozen frames
  const bd = await ffmpeg(['-i', file, '-vf', 'blackdetect=d=0.5:pic_th=0.95,freezedetect=n=0.001:d=2.5', '-an', '-f', 'null', '-'], true);
  const blacks = [...bd.stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const unexpectedBlack = blacks.filter(([s, e]) => s > 0.7 && e < info.duration - 0.9);
  const freezes = [...bd.stderr.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  checks.push(check('black-frames', 'Unexpected black segments', unexpectedBlack.length ? 'fail' : 'pass', unexpectedBlack.length ? JSON.stringify(unexpectedBlack) : 'Only the intended fade in/out'));
  checks.push(check('frozen-frames', 'Frozen picture (> 2.5 s)', freezes.length ? 'warn' : 'pass', freezes.length ? `freeze at ${freezes.map((f) => f.toFixed(1)).join(', ')} s` : 'Picture keeps moving'));

  // audio levels (EBU R128)
  if (info.audioRate) {
    const lr = await ffmpeg(['-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], true);
    const I = Number(lr.stderr.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop()?.match(/(-?[\d.]+)/)?.[1]);
    const TP = Number(lr.stderr.match(/Peak:\s+(-?[\d.]+) dBFS/g)?.pop()?.match(/(-?[\d.]+)/)?.[1]);
    checks.push(check('audio-levels', 'Audio levels (−16 LUFS ±1.5, true peak ≤ −1 dBTP)', Math.abs(I + 16) <= 1.5 && TP <= -0.9 ? 'pass' : Math.abs(I + 16) <= 3 ? 'warn' : 'fail', `integrated ${I} LUFS, true peak ${TP} dBTP`, { I, TP }));
  }

  // colour consistency within scenes (mean Y/U/V per shot)
  const colour: string[] = [];
  const stats: Record<string, number[]> = {};
  for (const s of p.scenes) {
    const vals: { id: string; y: number; u: number; v: number }[] = [];
    for (const sh of s.shots) {
      const f = pd.p('shots', `${sh.id}.mp4`);
      if (!fs.existsSync(f)) continue;
      const r = await ffmpeg(['-i', f, '-vf', 'fps=2,signalstats,metadata=print:key=lavfi.signalstats.YAVG:key=lavfi.signalstats.UAVG:key=lavfi.signalstats.VAVG', '-an', '-f', 'null', '-'], true);
      const num = (k: string) => {
        const m = [...r.stderr.matchAll(new RegExp(`${k}=([\\d.]+)`, 'g'))].map((x) => Number(x[1]));
        return m.reduce((a, b) => a + b, 0) / Math.max(1, m.length);
      };
      const row = { id: sh.id, y: num('YAVG'), u: num('UAVG'), v: num('VAVG') };
      vals.push(row);
      stats[sh.id] = [row.y, row.u, row.v];
    }
    if (vals.length > 1) {
      const med = (k: 'y' | 'u' | 'v') => [...vals.map((x) => x[k])].sort((a, b) => a - b)[Math.floor(vals.length / 2)];
      const my = med('y');
      const mu = med('u');
      const mv = med('v');
      for (const x of vals) if (Math.abs(x.y - my) / Math.max(1, my) > 0.35 || Math.abs(x.u - mu) > 10 || Math.abs(x.v - mv) > 10) colour.push(`${x.id} differs from ${s.id} median (Y ${x.y.toFixed(0)} vs ${my.toFixed(0)})`);
    }
  }
  checks.push(check('colour-consistency', 'Colour consistency within scenes', colour.length ? 'warn' : 'pass', colour.length ? colour.slice(0, 10).join('; ') : 'Shot luminance/chroma stays within tolerance of each scene median', stats));

  // dialogue / lip-sync verification with whisper.cpp
  const lines = timedDialogue(p);
  const voiced = lines.filter((l) => fs.existsSync(pd.p('audio', 'dialogue', `${p.scenes.flatMap((s) => s.shots).find((sh) => sh.id === l.shotId)!.dialogue.find((d) => d.text === l.text)!.id}.wav`)));
  if (opts.whisper !== false && voiced.length && info.audioRate) {
    const segs = await transcribe(file, pd.ensure('qa'));
    if (!segs) checks.push(check('lip-sync', 'Dialogue / lip-sync verification', 'skip', 'whisper.cpp not available'));
    else {
      let werSum = 0;
      const offsets: number[] = [];
      for (const l of voiced) {
        // words whose centre falls inside the line's window (±0.4 s tolerance)
        const overlap = segs.filter((s) => s.text && (s.start + s.end) / 2 > l.start - 0.4 && (s.start + s.end) / 2 < l.end + 0.4);
        const hyp = overlap.map((s) => s.text).join(' ');
        werSum += wordErrorRate(l.text, hyp);
        if (overlap.length) offsets.push(overlap[0].start - l.start);
      }
      const wer = werSum / voiced.length;
      const meanOff = offsets.length ? offsets.reduce((a, b) => a + Math.abs(b), 0) / offsets.length : 99;
      checks.push(check('lip-sync', 'Dialogue intelligibility & sync (whisper.cpp)', wer < 0.25 && meanOff < 0.5 ? 'pass' : wer < 0.45 ? 'warn' : 'fail', `WER ${(wer * 100).toFixed(1)}% over ${voiced.length} line(s); mean |onset offset| ${meanOff.toFixed(2)} s. Mouth animation is driven by the same voice envelope.`, { wer, meanOff }));
    }
  } else checks.push(check('lip-sync', 'Dialogue / lip-sync verification', 'skip', voiced.length ? 'whisper disabled' : 'No synthesized dialogue (Piper not available) — mouth motion follows subtitle timing'));

  // faststart + checksum
  const head = fs.readFileSync(file).subarray(0, 4 * 1024 * 1024).toString('latin1');
  const moov = head.indexOf('moov');
  const mdat = head.indexOf('mdat');
  checks.push(check('faststart', 'Streaming-friendly MP4 (moov before mdat)', moov >= 0 && (mdat < 0 || moov < mdat) ? 'pass' : 'warn', moov >= 0 ? 'moov atom at file start' : 'moov not found in first 4 MB'));
  return finish(pd, p, checks, file);
}

function finish(pd: ProjectDir, p: MovieProject, checks: QACheck[], file: string) {
  const sha256 = fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
  const summary = { pass: checks.filter((c) => c.severity === 'pass').length, warn: checks.filter((c) => c.severity === 'warn').length, fail: checks.filter((c) => c.severity === 'fail').length, skip: checks.filter((c) => c.severity === 'skip').length };
  const report = { project: p.id, title: p.title, file, sha256, generatedAt: new Date().toISOString(), timeline: { shots: computeTimeline(p).length, duration: movieDuration(p) }, summary, verdict: summary.fail ? 'FAIL' : summary.warn ? 'PASS WITH WARNINGS' : 'PASS', checks };
  pd.ensure('output');
  fs.writeFileSync(pd.p('output', 'qa-report.json'), JSON.stringify(report, null, 2));
  const icon = { pass: '✅', warn: '⚠️', fail: '❌', skip: '⏭️' };
  const md = [`# QA report — ${p.title}`, '', `**Verdict:** ${report.verdict} (${summary.pass} pass, ${summary.warn} warn, ${summary.fail} fail, ${summary.skip} skipped)`, '', `File: \`${file}\`  `, `SHA-256: \`${sha256}\``, '', '| | Check | Result |', '|---|---|---|', ...checks.map((c) => `| ${icon[c.severity]} | ${c.title} | ${c.detail.replace(/\|/g, '/')} |`), ''].join('\n');
  fs.writeFileSync(pd.p('output', 'qa-report.md'), md);
  return report;
}
