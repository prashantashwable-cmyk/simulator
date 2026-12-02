#!/usr/bin/env node
import fs from 'node:fs';
import { generateMovie } from '../src/cinema/writer';
import { estimateStorage, movieDuration, toFountain, toSRT } from '../src/cinema/planner';
import { GENRES, LOCATION_KINDS, type Genre, type LocationKind } from '../src/cinema/types';
import { detectTools } from './tools';
import { ProjectDir, listProjects, slug } from './pipeline/project';
import { renderProject, renderStoryboard } from './pipeline/renderFarm';
import { generateVoices } from './pipeline/voice';
import { buildAudio } from './pipeline/audio';
import { assemble } from './pipeline/edit';
import { buildOtio, validateAndConvert } from './pipeline/otio';
import { runQA } from './pipeline/qa';
import { bakeLookLut } from './adapters/ocio';
import { writeAnthropicStory } from './adapters/llm';

const HELP = `AIEC Cinematic Studio — long-form vertical (9:18) 3D movie pipeline

Usage: npm run studio -- <command> [options]

  tools                              Show which external tools are available
  new --title T --genre G --duration S --cast aria,kiran [--locations beach,forest] [--seed N] [--llm]
                                     Story → screenplay → bibles → scenes → shot list (writes a project)
  list                               List projects
  plan <id>                          Print the shot list, timings and storage estimate
  storyboard <id>                    Render one still per shot (real renderer)
  voice <id>                         Generate dialogue with Piper + lip-sync curves (retimes shots)
  render <id> [--final] [--height 2160] [--mb 4] [--keep-frames] [--shots a,b]
                                     Scene-by-scene render queue (resumable)
  pause <id> | resume <id>           Pause / resume an active render
  audio <id>                         Music, ambience, foley, dialogue mix (−16 LUFS, 48 kHz)
  assemble <id> [--h265] [--height 2160] [--burn-subs] [--no-lut]
                                     Automated edit → MP4 + SRT
  otio <id>                          Export OpenTimelineIO (+ Kdenlive when the adapter is installed)
  qa <id> [--no-whisper]             Final quality assurance report
  produce <id> [--final] [...]       voice → render → audio → assemble → otio → qa
  status <id>                        Render queue status
`;

function args() {
  const a = process.argv.slice(2);
  const cmd = a[0];
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 1; i < a.length; i++) {
    if (a[i].startsWith('--')) {
      const k = a[i].slice(2);
      const v = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
      flags[k] = v;
    } else pos.push(a[i]);
  }
  return { cmd, pos, flags };
}

function need(pd: ProjectDir) {
  if (!pd.exists()) throw new Error(`Project "${pd.id}" not found in ${pd.dir}`);
  return pd;
}

async function main() {
  const { cmd, pos, flags } = args();
  const log = (s: string) => console.log(s);
  switch (cmd) {
    case 'tools': {
      for (const t of detectTools()) console.log(`${t.available ? '✔' : '✖'} ${t.name.padEnd(26)} ${t.available ? (t.version ?? '') : `not available (${t.env})`}  — ${t.purpose}`);
      return;
    }
    case 'new': {
      const genre = (flags.genre as Genre) ?? 'drama';
      if (!GENRES.includes(genre)) throw new Error(`genre must be one of ${GENRES.join(', ')}`);
      const locations = typeof flags.locations === 'string' ? (flags.locations.split(',') as LocationKind[]) : undefined;
      for (const l of locations ?? []) if (!LOCATION_KINDS.includes(l)) throw new Error(`unknown location ${l}`);
      const duration = Number(flags.duration ?? 60);
      if (!(duration > 0)) throw new Error('--duration must be a positive number of seconds');
      const cast = typeof flags.cast === 'string' ? flags.cast.split(',') : ['aria', 'kiran'];
      let project = generateMovie({ title: flags.title as string | undefined, premise: flags.premise as string | undefined, genre, duration, cast, locations, seed: Number(flags.seed ?? Math.floor(Math.random() * 1e6)) });
      if (flags.llm) project = await writeAnthropicStory(project, { premise: flags.premise as string | undefined });
      const id = (flags.id as string) ?? `${slug(project.title)}-${project.settings.seed}`;
      project.id = id;
      const pd = new ProjectDir(id);
      pd.save(project);
      fs.writeFileSync(pd.p('screenplay.fountain'), toFountain(project));
      fs.writeFileSync(pd.p('subtitles.srt'), toSRT(project));
      pd.ensure('bibles');
      fs.writeFileSync(pd.p('bibles', 'characters.json'), JSON.stringify(project.characters, null, 2));
      fs.writeFileSync(pd.p('bibles', 'locations.json'), JSON.stringify(project.locations, null, 2));
      const shots = project.scenes.flatMap((s) => s.shots);
      console.log(`Created ${id}: "${project.title}" — ${project.scenes.length} scenes, ${shots.length} shots, ${movieDuration(project).toFixed(1)} s`);
      console.log(`  ${pd.dir}`);
      return;
    }
    case 'list':
      console.table(listProjects());
      return;
    case 'plan': {
      const pd = need(new ProjectDir(pos[0]));
      const p = pd.load();
      for (const s of p.scenes) {
        console.log(`\n${s.number}. ${s.heading}  [${s.mood}, ${s.weather}]  ${s.synopsis}`);
        for (const sh of s.shots) console.log(`   ${sh.id}  ${sh.type.padEnd(13)} ${sh.camera.move.padEnd(9)} ${String(sh.camera.lensMm).padStart(3)}mm  ${sh.duration.toFixed(2)}s  ${sh.actors.map((a) => `${a.characterId}:${a.motion}`).join(' ')}  ${sh.dialogue.map((d) => `"${d.text}"`).join(' ')}`);
      }
      const est = estimateStorage(p);
      console.log(`\nDuration ${movieDuration(p).toFixed(1)} s · ${est.frames} frames · peak frame cache ${(est.peakFramesBytes / 1e9).toFixed(2)} GB · final ≈ ${(est.finalBytes / 1e6).toFixed(0)} MB`);
      return;
    }
    case 'storyboard': {
      const pd = need(new ProjectDir(pos[0]));
      console.log(`storyboard → ${await renderStoryboard(pd)}`);
      return;
    }
    case 'voice': {
      const pd = need(new ProjectDir(pos[0]));
      await generateVoices(pd, log);
      return;
    }
    case 'render': {
      const pd = need(new ProjectDir(pos[0]));
      pd.resume();
      const r = await renderProject(pd, { quality: flags.final ? 'final' : 'proxy', height: flags.height ? Number(flags.height) : undefined, motionBlurSamples: flags.mb ? Number(flags.mb) : undefined, keepFrames: !!flags['keep-frames'], shots: typeof flags.shots === 'string' ? flags.shots.split(',') : undefined });
      console.log(r.paused ? 'Render paused.' : `Render finished: ${r.state.stage}`);
      return;
    }
    case 'pause':
      need(new ProjectDir(pos[0])).pause();
      console.log('Pause requested — the renderer stops after the current frame.');
      return;
    case 'resume': {
      const pd = need(new ProjectDir(pos[0]));
      pd.resume();
      console.log('Resumed — re-run "render" to continue from the last finished frame.');
      return;
    }
    case 'audio': {
      const pd = need(new ProjectDir(pos[0]));
      console.log(`mix → ${await buildAudio(pd, log)}`);
      return;
    }
    case 'assemble': {
      const pd = need(new ProjectDir(pos[0]));
      const lut = flags['no-lut'] ? null : await bakeLookLut(pd, pd.load()).catch(() => null);
      const r = await assemble(pd, { codec: flags.h265 ? 'h265' : undefined, height: flags.height ? Number(flags.height) : undefined, burnSubtitles: !!flags['burn-subs'], lut, onLog: log });
      console.log(`final → ${r.file}`);
      return;
    }
    case 'otio': {
      const pd = need(new ProjectDir(pos[0]));
      const f = buildOtio(pd);
      console.log(`otio → ${f}`, await validateAndConvert(f));
      return;
    }
    case 'qa': {
      const pd = need(new ProjectDir(pos[0]));
      const out = fs.readdirSync(pd.p('output')).find((f) => f.endsWith('.mp4'));
      if (!out) throw new Error('No final MP4 — run assemble first');
      const r = await runQA(pd, pd.p('output', out), { whisper: !flags['no-whisper'] });
      for (const c of r.checks) console.log(`${{ pass: '✔', warn: '⚠', fail: '✖', skip: '·' }[c.severity]} ${c.title}: ${c.detail}`);
      console.log(`\nVerdict: ${r.verdict}  → ${pd.p('output', 'qa-report.md')}`);
      return;
    }
    case 'produce': {
      const pd = need(new ProjectDir(pos[0]));
      const t0 = Date.now();
      await generateVoices(pd, log);
      pd.resume();
      const r = await renderProject(pd, { quality: flags.final ? 'final' : 'proxy', height: flags.height ? Number(flags.height) : undefined, motionBlurSamples: flags.mb ? Number(flags.mb) : undefined, keepFrames: !!flags['keep-frames'] });
      if (r.paused) return console.log('Paused.');
      await buildAudio(pd, log);
      const lut = flags['no-lut'] ? null : await bakeLookLut(pd, pd.load()).catch(() => null);
      const a = await assemble(pd, { codec: flags.h265 ? 'h265' : undefined, height: flags.height ? Number(flags.height) : flags.final ? undefined : pd.load().settings.height / 2, burnSubtitles: !!flags['burn-subs'], lut, onLog: log });
      const otio = buildOtio(pd);
      log(`otio → ${otio} ${JSON.stringify(await validateAndConvert(otio))}`);
      const q = await runQA(pd, a.file, { whisper: !flags['no-whisper'] });
      for (const c of q.checks) console.log(`${{ pass: '✔', warn: '⚠', fail: '✖', skip: '·' }[c.severity]} ${c.title}: ${c.detail}`);
      console.log(`\n${q.verdict} — ${a.file} (${((Date.now() - t0) / 1000).toFixed(0)} s total)`);
      return;
    }
    case 'status': {
      const pd = need(new ProjectDir(pos[0]));
      const s = pd.state();
      const shots = Object.entries(s.shots);
      const by = (k: string) => shots.filter(([, v]) => v.status === k).length;
      console.log(`${s.stage} — ${by('encoded')}/${shots.length} shots encoded, ${by('failed')} failed${pd.paused ? ' (PAUSED)' : ''}`);
      for (const [id, v] of shots) if (v.status !== 'encoded') console.log(`  ${id}: ${v.status} ${v.framesDone}/${v.frames}${v.error ? ` — ${v.error}` : ''}`);
      return;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`Error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
