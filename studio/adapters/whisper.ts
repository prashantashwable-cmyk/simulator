import fs from 'node:fs';
import { run, toolPaths } from '../tools';
import { ffmpeg } from '../pipeline/ffmpeg';

export interface Segment {
  start: number;
  end: number;
  text: string;
}

/** Transcribe audio with whisper.cpp (16 kHz mono WAV is prepared automatically). */
export async function transcribe(audioFile: string, workDir: string): Promise<Segment[] | null> {
  const t = toolPaths();
  if (!t.whisper || !t.whisperModel) return null;
  const wav16 = `${workDir}/whisper_16k.wav`;
  await ffmpeg(['-i', audioFile, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav16]);
  const outBase = `${workDir}/whisper_out`;
  // word-level segments (-ml 1 -sow) give accurate onsets for sync checks
  await run(t.whisper, ['-m', t.whisperModel, '-f', wav16, '-oj', '-of', outBase, '-np', '-t', '4', '-ml', '1', '-sow'], { timeoutMs: 30 * 60 * 1000 });
  const j = JSON.parse(fs.readFileSync(`${outBase}.json`, 'utf8'));
  return (j.transcription ?? []).map((s: { offsets: { from: number; to: number }; text: string }) => ({ start: s.offsets.from / 1000, end: s.offsets.to / 1000, text: s.text.trim() }));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);

/** Word error rate (Levenshtein over words). */
export function wordErrorRate(reference: string, hypothesis: string) {
  const r = norm(reference);
  const h = norm(hypothesis);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...new Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++)
    for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return r.length ? d[r.length][h.length] / r.length : 0;
}
