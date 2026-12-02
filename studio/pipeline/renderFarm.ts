import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type Page } from '@playwright/test';
import type { MovieProject, Shot } from '../../src/cinema/types';
import { ffmpeg, probe } from './ffmpeg';
import { ProjectDir, type RenderState } from './project';

const MIME: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** Minimal static server for the built web app (dist/). */
export function serveDist(distDir = path.resolve('dist')): Promise<{ url: string; close: () => void }> {
  if (!fs.existsSync(path.join(distDir, 'render.html'))) throw new Error(`Build not found at ${distDir}. Run "npm run build" first.`);
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const file = path.normalize(path.join(distDir, urlPath === '/' ? 'index.html' : urlPath));
    if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() })));
}

export const GPU_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'];

/** Launch Chromium; uses the hardware GPU when AIEC_GPU=1, SwiftShader otherwise. */
export async function launchBrowser(): Promise<Browser> {
  const gpu = process.env.AIEC_GPU === '1';
  return chromium.launch({ args: gpu ? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : GPU_ARGS, executablePath: process.env.AIEC_CHROMIUM || undefined });
}

export interface RenderOptions {
  quality: 'proxy' | 'final';
  /** override output height (1080 → 2160) */
  height?: number;
  motionBlurSamples?: number;
  keepFrames?: boolean;
  shots?: string[];
  maxAttempts?: number;
  onProgress?: (s: RenderState) => void;
}

export function renderSize(p: MovieProject, quality: 'proxy' | 'final', height?: number): [number, number] {
  if (quality === 'proxy') return [Math.round(p.settings.width / 2), Math.round(p.settings.height / 2)];
  const h = height ?? p.settings.height;
  return [Math.round(h / 2), h];
}

/** JPEG integrity: SOI/EOI markers and a plausible size. */
export function validFrame(file: string) {
  try {
    const st = fs.statSync(file);
    if (st.size < 2048) return false;
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(2);
    const tail = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    fs.readSync(fd, tail, 0, 2, st.size - 2);
    fs.closeSync(fd);
    return head[0] === 0xff && head[1] === 0xd8 && tail[0] === 0xff && tail[1] === 0xd9;
  } catch {
    return false;
  }
}

const frameName = (i: number) => `${String(i + 1).padStart(6, '0')}.jpg`;

async function openNode(browser: Browser, url: string): Promise<Page> {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('[render-node]', e.message));
  await page.goto(`${url}/render.html`);
  await page.waitForFunction(() => !!(window as unknown as { __AIEC_RENDER__?: { ready: boolean } }).__AIEC_RENDER__?.ready, null, { timeout: 60000 });
  return page;
}

/**
 * Scene-by-scene, shot-by-shot render queue with pause/resume, automatic
 * recovery (fresh render node + retries), failed-frame detection and
 * progress/ETA tracking. Completed shots are never discarded: a failure in a
 * later shot leaves every earlier frame and encoded shot intact.
 */
export async function renderProject(pd: ProjectDir, opts: RenderOptions) {
  const project = pd.load();
  const lipDir = pd.p('lipsync');
  const [w, h] = renderSize(project, opts.quality, opts.height);
  const mb = opts.quality === 'proxy' ? 1 : opts.motionBlurSamples ?? project.settings.motionBlurSamples;
  const state = pd.state();
  state.quality = opts.quality;
  state.stage = 'rendering';
  state.startedAt ??= new Date().toISOString();
  const all: Shot[] = project.scenes.flatMap((s) => s.shots).filter((s) => !opts.shots || opts.shots.includes(s.id));
  for (const s of all) {
    const st = state.shots[s.id];
    const frames = Math.max(1, Math.round(s.duration * project.settings.fps));
    // a quality change invalidates earlier renders of that shot
    if (!st || st.quality !== opts.quality || st.frames !== frames) state.shots[s.id] = { status: 'pending', framesDone: 0, frames, attempts: 0, quality: opts.quality };
  }
  pd.saveState(state);

  const server = await serveDist();
  let browser = await launchBrowser();
  let page = await openNode(browser, server.url);
  const t0 = Date.now();
  let framesRendered = 0;
  try {
    for (const shot of all) {
      const st = state.shots[shot.id];
      if (st.status === 'encoded' && fs.existsSync(pd.p('shots', `${shot.id}.mp4`))) continue;
      if (pd.paused) {
        pd.log('Paused — run "studio resume" to continue');
        state.stage = 'paused';
        pd.saveState(state);
        return { paused: true, state };
      }
      const frameDir = pd.ensure('frames', shot.id);
      const maxAttempts = opts.maxAttempts ?? 3;
      let ok = false;
      while (!ok && st.attempts < maxAttempts) {
        st.attempts++;
        st.status = 'rendering';
        pd.saveState(state);
        const shotStart = Date.now();
        try {
          const lipFile = path.join(lipDir, `${shot.id}.json`);
          const lipSync = fs.existsSync(lipFile) ? JSON.parse(fs.readFileSync(lipFile, 'utf8')) : undefined;
          const info = (await page.evaluate(
            ([p, id, o]) => (window as unknown as { __AIEC_RENDER__: { load: (...a: unknown[]) => unknown } }).__AIEC_RENDER__.load(p, id, o),
            [project, shot.id, { width: w, height: h, quality: opts.quality, motionBlurSamples: mb, lipSync, jpegQuality: 0.92, preroll: 1 }] as const,
          )) as { frames: number; cast: { id: string; fingerprint: string }[] };
          st.cast = info.cast;
          st.frames = info.frames;
          let done = 0;
          for (let i = 0; i < info.frames; i++) {
            const f = path.join(frameDir, frameName(i));
            // frames must be rendered sequentially (simulation state), but finished
            // valid frames are reused when resuming
            if (validFrame(f)) {
              // resume: advance the simulation without drawing
              await page.evaluate((k) => (window as unknown as { __AIEC_RENDER__: { skip: (k: number) => boolean } }).__AIEC_RENDER__.skip(k), i);
            } else {
              const url = (await page.evaluate((k) => (window as unknown as { __AIEC_RENDER__: { frame: (k: number) => string } }).__AIEC_RENDER__.frame(k), i)) as string;
              fs.writeFileSync(f, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
            }
            if (!validFrame(f)) throw new Error(`Frame ${i + 1} failed validation`);
            done++;
            framesRendered++;
            if (done % 6 === 0 || done === info.frames) {
              st.framesDone = done;
              const elapsed = (Date.now() - t0) / 1000;
              const remaining = all.reduce((a, s) => a + (state.shots[s.id].status === 'encoded' ? 0 : state.shots[s.id].frames - (s.id === shot.id ? done : state.shots[s.id].framesDone)), 0);
              state.stage = `rendering ${shot.id} ${done}/${info.frames} · ETA ${Math.round((elapsed / Math.max(1, framesRendered)) * remaining)}s`;
              pd.saveState(state);
              opts.onProgress?.(state);
            }
            if (pd.paused && i < info.frames - 1) {
              // finish the frame in flight, then stop; frames on disk are kept
              st.status = 'pending';
              state.stage = 'paused';
              pd.saveState(state);
              pd.log(`Paused during ${shot.id} at frame ${done}`);
              return { paused: true, state };
            }
          }
          // failed-frame detection before encoding
          const missing: number[] = [];
          for (let i = 0; i < info.frames; i++) if (!validFrame(path.join(frameDir, frameName(i)))) missing.push(i + 1);
          if (missing.length) throw new Error(`Missing/corrupt frames: ${missing.slice(0, 10).join(', ')}`);
          st.status = 'rendered';
          await encodeShot(pd, shot.id, project.settings.fps, info.frames);
          st.status = 'encoded';
          st.renderSeconds = (Date.now() - shotStart) / 1000;
          st.error = undefined;
          if (!opts.keepFrames) fs.rmSync(frameDir, { recursive: true, force: true });
          ok = true;
          pd.log(`✔ ${shot.id} (${info.frames} frames, ${st.renderSeconds.toFixed(1)}s)`);
        } catch (e) {
          st.error = e instanceof Error ? e.message : String(e);
          st.status = 'failed';
          pd.log(`✖ ${shot.id} attempt ${st.attempts}: ${st.error}`);
          // automatic recovery: restart the render node (and browser if needed)
          try {
            await page.close();
          } catch {
            /* ignore */
          }
          if (!browser.isConnected()) browser = await launchBrowser();
          page = await openNode(browser, server.url);
        }
        pd.saveState(state);
      }
    }
  } finally {
    await browser.close().catch(() => undefined);
    server.close();
  }
  const failed = Object.entries(state.shots).filter(([, s]) => s.status === 'failed').map(([k]) => k);
  state.stage = failed.length ? `rendered with ${failed.length} failed shot(s)` : 'rendered';
  pd.saveState(state);
  return { paused: false, failed, state };
}

/** Encode a frame sequence to an intermediate H.264 shot file and verify it. */
export async function encodeShot(pd: ProjectDir, shotId: string, fps: number, frames: number) {
  pd.ensure('shots');
  const out = pd.p('shots', `${shotId}.mp4`);
  await ffmpeg(['-framerate', String(fps), '-i', pd.p('frames', shotId, '%06d.jpg'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', out]);
  const info = await probe(out, true);
  if (Math.abs(info.frames - frames) > 0) throw new Error(`Encoded ${shotId} has ${info.frames} frames, expected ${frames}`);
  return out;
}

/** Storyboard: one still per shot (rendered by the real renderer). */
export async function renderStoryboard(pd: ProjectDir, width = 270) {
  const project = pd.load();
  const server = await serveDist();
  const browser = await launchBrowser();
  const page = await openNode(browser, server.url);
  const out = pd.ensure('storyboard');
  const h = width * 2;
  try {
    for (const shot of project.scenes.flatMap((s) => s.shots)) {
      await page.evaluate(([p, id, o]) => (window as unknown as { __AIEC_RENDER__: { load: (...a: unknown[]) => unknown } }).__AIEC_RENDER__.load(p, id, o), [project, shot.id, { width, height: h, quality: 'proxy', motionBlurSamples: 1, preroll: 0.5 }] as const);
      const url = (await page.evaluate(() => (window as unknown as { __AIEC_RENDER__: { still: (u: number) => string } }).__AIEC_RENDER__.still(0.45))) as string;
      fs.writeFileSync(path.join(out, `${shot.id}.jpg`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    }
  } finally {
    await browser.close();
    server.close();
  }
  return out;
}
