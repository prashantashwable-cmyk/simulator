import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * External tool discovery. Every integration is optional except FFmpeg; the
 * pipeline reports exactly which tools are available and degrades gracefully.
 * Paths can be overridden with environment variables.
 */
export interface ToolStatus {
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
  purpose: string;
  env: string;
}

function which(bin: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const p = path.join(dir, bin);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* next */
    }
  }
  return null;
}

function firstExisting(...cands: (string | undefined | null)[]): string | null {
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  return null;
}

function version(bin: string, args: string[], re = /(\d+\.\d+(\.\d+)?)/): string | null {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 20000 });
  if (r.error) return null;
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return out.match(re)?.[1] ?? (out.trim() ? out.trim().split('\n')[0].slice(0, 60) : null);
}

const HOME_TOOLS = process.env.AIEC_TOOLS_DIR ?? path.resolve(process.env.HOME ?? '/root', '..', 'home', 'user', 'tools');
const localTools = (...p: string[]) => path.join(process.env.AIEC_TOOLS_DIR ?? '/home/user/tools', ...p);
void HOME_TOOLS;

export function toolPaths() {
  return {
    ffmpeg: process.env.AIEC_FFMPEG ?? which('ffmpeg'),
    ffprobe: process.env.AIEC_FFPROBE ?? which('ffprobe'),
    blender: firstExisting(process.env.AIEC_BLENDER, which('blender'), localTools('blender-5.3.0-linux-x64', 'blender')),
    piper: firstExisting(process.env.AIEC_PIPER, which('piper'), localTools('venv', 'bin', 'piper')),
    piperVoices: firstExisting(process.env.AIEC_PIPER_VOICES, localTools('voices')),
    whisper: firstExisting(process.env.AIEC_WHISPER, which('whisper-cli'), localTools('whisper.cpp', 'build', 'bin', 'whisper-cli')),
    whisperModel: firstExisting(process.env.AIEC_WHISPER_MODEL, localTools('whisper.cpp', 'models', 'ggml-base.en.bin')),
    python: firstExisting(process.env.AIEC_PYTHON, localTools('venv', 'bin', 'python'), which('python3')),
    natron: firstExisting(process.env.AIEC_NATRON, which('NatronRenderer')),
    kdenlive: firstExisting(process.env.AIEC_KDENLIVE, which('kdenlive')),
    melt: firstExisting(process.env.AIEC_MELT, which('melt')),
    freemocap: firstExisting(process.env.AIEC_FREEMOCAP, which('freemocap')),
    comfyui: process.env.COMFYUI_URL ?? null,
  };
}

function pyHas(python: string | null, mod: string): string | null {
  if (!python) return null;
  try {
    return execFileSync(python, ['-c', `import ${mod} as m; print(getattr(m, '__version__', 'ok'))`], { encoding: 'utf8', timeout: 20000 }).trim();
  } catch {
    return null;
  }
}

export function detectTools(): ToolStatus[] {
  const p = toolPaths();
  const s = (name: string, pathv: string | null, ver: string | null, purpose: string, env: string): ToolStatus => ({ name, available: !!pathv && ver !== null, path: pathv, version: ver, purpose, env });
  const otio = pyHas(p.python, 'opentimelineio');
  const ocio = pyHas(p.python, 'PyOpenColorIO');
  return [
    s('FFmpeg', p.ffmpeg, p.ffmpeg ? version(p.ffmpeg, ['-version'], /ffmpeg version (\S+)/) : null, 'Encoding, editing, audio mixing, QA analysis (required)', 'AIEC_FFMPEG'),
    s('FFprobe', p.ffprobe, p.ffprobe ? version(p.ffprobe, ['-version'], /ffprobe version (\S+)/) : null, 'Media verification (required)', 'AIEC_FFPROBE'),
    s('Blender', p.blender, p.blender ? version(p.blender, ['-b', '--version'], /Blender (\d+\.\d+\.\d+)/) : null, 'Optional Cycles/EEVEE final-render backend (GLB interchange)', 'AIEC_BLENDER'),
    s('Piper TTS', p.piper && p.piperVoices ? p.piper : null, p.piper ? version(p.piper, ['--help'], /(usage)/i) && 'installed' : null, 'Offline neural voice generation', 'AIEC_PIPER / AIEC_PIPER_VOICES'),
    s('whisper.cpp', p.whisper && p.whisperModel ? p.whisper : null, p.whisper ? (version(p.whisper, ['--help'], /(usage)/i) ? 'installed' : null) : null, 'Speech recognition for subtitle/lip-sync QA', 'AIEC_WHISPER / AIEC_WHISPER_MODEL'),
    s('OpenTimelineIO', otio ? p.python : null, otio, 'Editorial timeline validation / Kdenlive conversion', 'AIEC_PYTHON'),
    s('OpenColorIO', ocio ? p.python : null, ocio, 'Colour management: baked look LUTs (CDL)', 'AIEC_PYTHON'),
    s('Natron', p.natron, p.natron ? version(p.natron, ['--version']) : null, 'Optional compositing (falls back to FFmpeg filters)', 'AIEC_NATRON'),
    s('Kdenlive', p.kdenlive, p.kdenlive ? version(p.kdenlive, ['--version']) : null, 'Final editing UI (opens the exported .kdenlive/.otio)', 'AIEC_KDENLIVE'),
    s('MLT melt', p.melt, p.melt ? version(p.melt, ['-version']) : null, 'Optional render of the Kdenlive/MLT project', 'AIEC_MELT'),
    s('FreeMoCap', p.freemocap, p.freemocap ? 'installed' : null, 'Motion capture (CSV import works without it)', 'AIEC_FREEMOCAP'),
    s('ComfyUI (Wan 2.2 / LTX-2)', p.comfyui, p.comfyui ? 'configured' : null, 'Optional AI enhancement / generation workflows', 'COMFYUI_URL'),
  ];
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Spawn a process and collect output (rejects on non-zero exit unless allowFail). */
export function run(bin: string, args: string[], opts: { cwd?: string; input?: Buffer | string; allowFail?: boolean; timeoutMs?: number } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      const r = { code: code ?? -1, stdout, stderr };
      if (code !== 0 && !opts.allowFail) reject(Object.assign(new Error(`${path.basename(bin)} exited with ${code}: ${stderr.slice(-800)}`), r));
      else resolve(r);
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}
