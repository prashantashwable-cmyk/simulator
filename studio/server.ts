import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { generateMovie } from '../src/cinema/writer';
import { toFountain, toSRT } from '../src/cinema/planner';
import type { MovieProject, StoryRequest } from '../src/cinema/types';
import { detectTools } from './tools';
import { ProjectDir, listProjects, slug, PROJECTS_ROOT } from './pipeline/project';
import { renderProject, renderStoryboard } from './pipeline/renderFarm';
import { generateVoices } from './pipeline/voice';
import { buildAudio } from './pipeline/audio';
import { assemble } from './pipeline/edit';
import { buildOtio, validateAndConvert } from './pipeline/otio';
import { runQA } from './pipeline/qa';
import { bakeLookLut } from './adapters/ocio';
import { writeAnthropicStory } from './adapters/llm';

/**
 * Local render-farm API for the in-app Cinematic Studio screen.
 * Binds to 127.0.0.1 by default (set AIEC_STUDIO_HOST to expose it).
 */
const PORT = Number(process.env.AIEC_STUDIO_PORT ?? 8787);
const HOST = process.env.AIEC_STUDIO_HOST ?? '127.0.0.1';

interface Job {
  step: string;
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  error?: string;
  result?: unknown;
}
const jobs = new Map<string, Job>();
// tool detection spawns several processes (Blender, Python…): do it once, refresh on demand
let toolCache = detectTools();

function send(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function body(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > 50e6) reject(new Error('payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(d ? JSON.parse(d) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.json': 'application/json', '.md': 'text/markdown', '.srt': 'text/plain', '.fountain': 'text/plain', '.otio': 'application/json', '.kdenlive': 'application/xml', '.wav': 'audio/wav' };

async function runStep(pd: ProjectDir, step: string, opts: Record<string, unknown>) {
  const log = (s: string) => pd.log(s);
  switch (step) {
    case 'voice':
      return generateVoices(pd, log);
    case 'storyboard':
      return { dir: await renderStoryboard(pd, 216) };
    case 'render':
      pd.resume();
      return renderProject(pd, { quality: opts.quality === 'final' ? 'final' : 'proxy', height: opts.height ? Number(opts.height) : undefined, motionBlurSamples: opts.mb ? Number(opts.mb) : undefined });
    case 'audio':
      return { mix: await buildAudio(pd, log) };
    case 'assemble': {
      const lut = await bakeLookLut(pd, pd.load()).catch(() => null);
      return assemble(pd, { codec: opts.codec === 'h265' ? 'h265' : 'h264', height: opts.height ? Number(opts.height) : undefined, burnSubtitles: !!opts.burnSubs, lut, onLog: log });
    }
    case 'otio': {
      const f = buildOtio(pd);
      return { file: f, ...(await validateAndConvert(f)) };
    }
    case 'qa': {
      const out = fs.readdirSync(pd.p('output')).find((f) => f.endsWith('.mp4'));
      if (!out) throw new Error('No final MP4 — run assemble first');
      return runQA(pd, pd.p('output', out));
    }
    case 'produce': {
      await generateVoices(pd, log);
      pd.resume();
      const r = await renderProject(pd, { quality: opts.quality === 'final' ? 'final' : 'proxy', height: opts.height ? Number(opts.height) : undefined });
      if (r.paused) return { paused: true };
      await buildAudio(pd, log);
      const lut = await bakeLookLut(pd, pd.load()).catch(() => null);
      const a = await assemble(pd, { codec: opts.codec === 'h265' ? 'h265' : 'h264', height: opts.height ? Number(opts.height) : opts.quality === 'final' ? undefined : pd.load().settings.height / 2, lut, onLog: log });
      const f = buildOtio(pd);
      await validateAndConvert(f);
      return runQA(pd, a.file);
    }
    default:
      throw new Error(`unknown step ${step}`);
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin ?? '';
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || origin === 'capacitor://localhost') {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-methods', 'GET,POST,PUT,OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
  }
  if (req.method === 'OPTIONS') return void res.writeHead(204).end();
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (url.pathname === '/api/tools/refresh') {
      toolCache = detectTools();
      return send(res, 200, toolCache);
    }
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, tools: toolCache, projectsRoot: PROJECTS_ROOT, llm: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) });
    if (url.pathname === '/api/projects' && req.method === 'GET') return send(res, 200, listProjects());
    if (url.pathname === '/api/projects' && req.method === 'POST') {
      const b = (await body(req)) as StoryRequest & { llm?: boolean; project?: MovieProject };
      let p = b.project ?? generateMovie(b);
      if (b.llm) p = await writeAnthropicStory(p, { premise: b.premise });
      p.id = b.project?.id?.replace(/[^a-z0-9._-]/gi, '') || slug(`${p.title}-${p.settings.seed}`) || p.id;
      const pd = new ProjectDir(p.id);
      pd.save(p);
      fs.writeFileSync(pd.p('screenplay.fountain'), toFountain(p));
      fs.writeFileSync(pd.p('subtitles.srt'), toSRT(p));
      return send(res, 201, p);
    }
    if (parts[0] === 'api' && parts[1] === 'projects' && parts[2]) {
      const pd = new ProjectDir(parts[2].replace(/[^a-z0-9._-]/gi, ''));
      if (!pd.exists()) return send(res, 404, { error: 'project not found' });
      if (parts.length === 3 && req.method === 'GET') return send(res, 200, { project: pd.load(), state: pd.state(), job: jobs.get(pd.id) ?? null, paused: pd.paused });
      if (parts.length === 3 && req.method === 'PUT') {
        pd.save((await body(req)) as MovieProject);
        return send(res, 200, { ok: true });
      }
      if (parts[3] === 'pause') {
        pd.pause();
        return send(res, 200, { ok: true });
      }
      if (parts[3] === 'resume') {
        pd.resume();
        return send(res, 200, { ok: true });
      }
      if (parts.length === 4 && req.method === 'POST') {
        const running = jobs.get(pd.id);
        if (running?.status === 'running') return send(res, 409, { error: `job "${running.step}" already running` });
        const opts = (await body(req)) as Record<string, unknown>;
        const job: Job = { step: parts[3], status: 'running', startedAt: new Date().toISOString() };
        jobs.set(pd.id, job);
        runStep(pd, parts[3], opts)
          .then((r) => Object.assign(job, { status: 'done', result: r, finishedAt: new Date().toISOString() }))
          .catch((e) => {
            Object.assign(job, { status: 'failed', error: e instanceof Error ? e.message : String(e), finishedAt: new Date().toISOString() });
            pd.log(`job ${job.step} failed: ${job.error}`);
          });
        return send(res, 202, job);
      }
    }
    if (parts[0] === 'files' && parts[1]) {
      const pd = new ProjectDir(parts[1].replace(/[^a-z0-9._-]/gi, ''));
      const rel = parts.slice(2).join('/');
      const file = path.normalize(path.join(pd.dir, rel));
      if (!file.startsWith(pd.dir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, { error: 'not found' });
      const stat = fs.statSync(file);
      const type = MIME[path.extname(file)] ?? 'application/octet-stream';
      const range = req.headers.range;
      if (range && type === 'video/mp4') {
        const [s, e] = range.replace('bytes=', '').split('-');
        const start = Number(s);
        const end = e ? Number(e) : stat.size - 1;
        res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 });
        return void fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'accept-ranges': 'bytes' });
      return void fs.createReadStream(file).pipe(res);
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
});

server.listen(PORT, HOST, () => console.log(`AIEC Cinematic Studio render server on http://${HOST}:${PORT} (projects in ${PROJECTS_ROOT})`));
