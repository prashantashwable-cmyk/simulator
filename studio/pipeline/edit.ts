import fs from 'node:fs';
import { computeTimeline, movieDuration, toSRT, transitionOverlap } from '../../src/cinema/planner';
import type { MovieProject } from '../../src/cinema/types';
import { ffmpeg, probe } from './ffmpeg';
import type { ProjectDir } from './project';
import { slug } from './project';

export interface AssembleOptions {
  codec?: 'h264' | 'h265';
  /** final output height (width = height / 2) */
  height?: number;
  burnSubtitles?: boolean;
  /** optional .cube LUT (OpenColorIO adapter) */
  lut?: string | null;
  onLog?: (s: string) => void;
}

const q = (f: string) => `file '${f.replace(/'/g, "'\\''")}'`;

/** A slate standing in for a shot that failed to render, so sync is preserved. */
async function placeholder(out: string, seconds: number, w: number, h: number, fps: number, label: string) {
  const text = label.replace(/[:\\']/g, ' ');
  await ffmpeg([
    '-f', 'lavfi', '-i', `color=c=#140b22:s=${w}x${h}:r=${fps}:d=${seconds.toFixed(3)}`,
    '-vf', `drawtext=text='${text}':fontcolor=white:fontsize=${Math.round(h / 40)}:x=(w-text_w)/2:y=(h-text_h)/2`,
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', out,
  ], true).then(async (r) => {
    if (r.code !== 0) await ffmpeg(['-f', 'lavfi', '-i', `color=c=#140b22:s=${w}x${h}:r=${fps}:d=${seconds.toFixed(3)}`, '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', out]);
  });
}

/**
 * Automated editing: shots → scenes (cuts) → movie (dissolves, fades) →
 * colour pass (optional LUT) → audio mux (48 kHz AAC) → soft subtitles →
 * MP4 (H.264 or H.265) with +faststart.
 */
export async function assemble(pd: ProjectDir, opts: AssembleOptions = {}) {
  const log = opts.onLog ?? (() => undefined);
  const p = pd.load();
  const fps = p.settings.fps;
  const tl = computeTimeline(p);
  pd.ensure('edit', 'scenes');
  const shotFiles: Record<string, string> = {};
  let w = 0;
  let h = 0;
  for (const sc of p.scenes)
    for (const sh of sc.shots) {
      const f = pd.p('shots', `${sh.id}.mp4`);
      if (fs.existsSync(f)) {
        shotFiles[sh.id] = f;
        if (!w) {
          const info = await probe(f);
          w = info.width;
          h = info.height;
        }
      }
    }
  if (!w) throw new Error('No rendered shots found — run the render step first.');
  const missing: string[] = [];
  // 1) scenes: concatenate shots (stream copy; identical encode settings)
  const sceneFiles: { file: string; sceneId: string; transition: string }[] = [];
  for (const sc of p.scenes) {
    const parts: string[] = [];
    for (const sh of sc.shots) {
      let f = shotFiles[sh.id];
      if (!f) {
        f = pd.p('edit', 'scenes', `${sh.id}_missing.mp4`);
        await placeholder(f, sh.duration, w, h, fps, `MISSING SHOT ${sh.id}`);
        missing.push(sh.id);
      }
      parts.push(f);
    }
    const list = pd.p('edit', 'scenes', `${sc.id}.txt`);
    fs.writeFileSync(list, parts.map(q).join('\n'));
    const out = pd.p('edit', 'scenes', `${sc.id}.mp4`);
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
    sceneFiles.push({ file: out, sceneId: sc.id, transition: sc.shots[0]?.transitionIn ?? 'cut' });
  }
  log(`edit: ${sceneFiles.length} scene(s) cut${missing.length ? `, ${missing.length} placeholder(s) for missing shots` : ''}`);

  // 2) join scenes with dissolves (chunked so long movies keep small filtergraphs)
  const sceneDur = async (f: string) => (await probe(f)).duration;
  async function join(files: { file: string; transition: string }[], out: string) {
    if (files.length === 1) {
      fs.copyFileSync(files[0].file, out);
      return;
    }
    const inputs = files.flatMap((f) => ['-i', f.file]);
    const durs = await Promise.all(files.map((f) => sceneDur(f.file)));
    let graph = '';
    let label = '[0:v]';
    let acc = durs[0];
    for (let i = 1; i < files.length; i++) {
      const ov = transitionOverlap(files[i].transition as never);
      const outL = `[v${i}]`;
      if (ov > 0) {
        graph += `${label}[${i}:v]xfade=transition=fade:duration=${ov}:offset=${(acc - ov).toFixed(4)}${outL};`;
        acc += durs[i] - ov;
      } else {
        graph += `${label}[${i}:v]concat=n=2:v=1:a=0${outL};`;
        acc += durs[i];
      }
      label = outL;
    }
    await ffmpeg([...inputs, '-filter_complex', graph.replace(/;$/, ''), '-map', label, '-c:v', 'libx264', '-crf', '14', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-r', String(fps), out]);
  }
  const CHUNK = 40;
  let level = sceneFiles.map((s) => ({ file: s.file, transition: s.transition }));
  let pass = 0;
  while (level.length > 1) {
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += CHUNK) {
      const group = level.slice(i, i + CHUNK);
      const out = pd.p('edit', `join_${pass}_${i / CHUNK}.mp4`);
      await join(group, out);
      next.push({ file: out, transition: group[0].transition });
    }
    level = next;
    pass++;
  }
  const picture = level[0].file;

  // 3) subtitles sidecar
  const srt = pd.p('output', 'subtitles.srt');
  pd.ensure('output');
  fs.writeFileSync(srt, toSRT(p));

  // 4) final encode: fades, optional LUT, scale to delivery size, audio, subtitles
  const outH = opts.height ?? p.settings.height;
  const outW = Math.round(outH / 2);
  const total = movieDuration(p);
  const vf: string[] = [];
  if (w !== outW || h !== outH) vf.push(`scale=${outW}:${outH}:flags=lanczos`);
  if (opts.lut && fs.existsSync(opts.lut)) vf.push(`lut3d='${opts.lut.replace(/'/g, "\\'")}'`);
  vf.push(`fade=t=in:st=0:d=0.6`, `fade=t=out:st=${Math.max(0, total - 0.8).toFixed(3)}:d=0.8`);
  if (opts.burnSubtitles) vf.push(`subtitles='${srt.replace(/'/g, "\\'")}':force_style='Fontsize=11,MarginV=60,Outline=1'`);
  vf.push('format=yuv420p');
  const audio = pd.p('audio', 'mix.wav');
  const hasAudio = fs.existsSync(audio);
  const codec = opts.codec ?? p.settings.codec;
  const vcodec = codec === 'h265' ? ['-c:v', 'libx265', '-crf', '20', '-preset', 'medium', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'] : ['-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-profile:v', 'high'];
  const file = pd.p('output', `${slug(p.title) || 'movie'}_${outW}x${outH}_${fps}fps_${codec}.mp4`);
  const args = ['-i', picture];
  if (hasAudio) args.push('-i', audio);
  args.push('-i', srt);
  const subIdx = hasAudio ? 2 : 1;
  args.push('-map', '0:v');
  if (hasAudio) args.push('-map', '1:a');
  args.push('-map', `${subIdx}:s`);
  args.push('-vf', vf.join(','), ...vcodec, '-r', String(fps), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2');
  args.push('-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-t', total.toFixed(4), '-movflags', '+faststart', '-metadata', `title=${p.title}`, '-metadata', 'comment=Rendered by AIEC Cinematic Studio', file);
  await ffmpeg(args);
  log(`edit: final ${file}`);
  return { file, missing, srt, timeline: tl };
}

export function totalFrames(p: MovieProject) {
  return Math.round(movieDuration(p) * p.settings.fps);
}
