import fs from 'node:fs';
import path from 'node:path';
import type { MovieProject } from '../../src/cinema/types';

export const PROJECTS_ROOT = path.resolve(process.env.AIEC_STUDIO_PROJECTS ?? 'studio-projects');

export type ShotStatus = 'pending' | 'rendering' | 'rendered' | 'encoded' | 'failed';

export interface ShotState {
  status: ShotStatus;
  framesDone: number;
  frames: number;
  attempts: number;
  error?: string;
  cast?: { id: string; fingerprint: string }[];
  renderSeconds?: number;
  quality?: 'proxy' | 'final';
}

export interface RenderState {
  quality: 'proxy' | 'final';
  startedAt?: string;
  updatedAt?: string;
  shots: Record<string, ShotState>;
  stage: string;
  log: string[];
}

export class ProjectDir {
  readonly dir: string;
  constructor(readonly id: string) {
    this.dir = path.join(PROJECTS_ROOT, id);
  }
  p(...parts: string[]) {
    return path.join(this.dir, ...parts);
  }
  ensure(...parts: string[]) {
    const d = this.p(...parts);
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  exists() {
    return fs.existsSync(this.p('project.json'));
  }
  load(): MovieProject {
    return JSON.parse(fs.readFileSync(this.p('project.json'), 'utf8'));
  }
  save(p: MovieProject) {
    this.ensure();
    const tmp = this.p('project.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
    fs.renameSync(tmp, this.p('project.json'));
  }
  state(): RenderState {
    try {
      return JSON.parse(fs.readFileSync(this.p('state.json'), 'utf8'));
    } catch {
      return { quality: 'proxy', shots: {}, stage: 'planned', log: [] };
    }
  }
  saveState(s: RenderState) {
    s.updatedAt = new Date().toISOString();
    s.log = s.log.slice(-400);
    const tmp = this.p('state.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, this.p('state.json'));
  }
  log(msg: string) {
    const s = this.state();
    const line = `[${new Date().toISOString()}] ${msg}`;
    s.log.push(line);
    this.saveState(s);
    console.log(line);
  }
  get paused() {
    return fs.existsSync(this.p('PAUSE'));
  }
  pause() {
    fs.writeFileSync(this.p('PAUSE'), new Date().toISOString());
  }
  resume() {
    fs.rmSync(this.p('PAUSE'), { force: true });
  }
}

export function listProjects() {
  if (!fs.existsSync(PROJECTS_ROOT)) return [];
  return fs
    .readdirSync(PROJECTS_ROOT)
    .filter((d) => fs.existsSync(path.join(PROJECTS_ROOT, d, 'project.json')))
    .map((d) => {
      const pd = new ProjectDir(d);
      const p = pd.load();
      return { id: d, title: p.title, scenes: p.scenes.length, createdAt: p.createdAt, stage: pd.state().stage };
    });
}

export function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}
