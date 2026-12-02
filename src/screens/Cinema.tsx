import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Film, BookOpen, Users, MapPin, Clapperboard, Image as ImageIcon, Server, ShieldCheck, Download, Play, Pause, Wand2, Loader2, Music } from 'lucide-react';
import { generateMovie } from '../cinema/writer';
import { computeTimeline, estimateStorage, movieDuration, toFountain, toSRT, MOOD_COLORS } from '../cinema/planner';
import { GENRES, LOCATION_KINDS, type Genre, type LocationKind, type MovieProject } from '../cinema/types';
import { CHARACTERS } from '../engine/avatar/characters';
import { AvatarThumb } from '../components/AvatarThumb';
import { GlassPanel, Segmented, Slider, Unavailable, cx } from '../components/ui';
import { downloadBlob } from '../lib/engineHost';
import { toast } from '../components/Toast';

type Tab = 'story' | 'screenplay' | 'characters' | 'locations' | 'shots' | 'storyboard' | 'render' | 'qa';
const LS_PROJECT = 'aiec-cinema-project';
const LS_SERVER = 'aiec-cinema-server';

const fmtDur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`);

function loadProject(): MovieProject | null {
  try {
    return JSON.parse(localStorage.getItem(LS_PROJECT) ?? 'null');
  } catch {
    return null;
  }
}

interface Health {
  ok: boolean;
  tools: { name: string; available: boolean; version: string | null; purpose: string }[];
  llm: boolean;
}

function useServer() {
  const [url, setUrl] = useState(() => localStorage.getItem(LS_SERVER) ?? 'http://127.0.0.1:8787');
  const [health, setHealth] = useState<Health | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(6000) });
      setHealth(r.ok ? await r.json() : null);
    } catch {
      setHealth(null);
    } finally {
      setChecking(false);
    }
  }, [url]);
  useEffect(() => {
    localStorage.setItem(LS_SERVER, url);
    check();
  }, [url, check]);
  return { url, setUrl, health, check, checking };
}

export default function Cinema() {
  const [project, setProject] = useState<MovieProject | null>(loadProject);
  const [tab, setTab] = useState<Tab>('story');
  const server = useServer();
  useEffect(() => {
    try {
      if (project) localStorage.setItem(LS_PROJECT, JSON.stringify(project));
    } catch {
      /* quota: very long projects stay in memory only */
    }
  }, [project]);

  return (
    <div className="mx-auto max-w-[1200px] space-y-3 px-2 py-3 md:px-4" data-testid="screen-cinema">
      <div className="flex flex-wrap items-center gap-2 px-1">
        <Film className="h-7 w-7 text-gold" />
        <div>
          <h1 className="font-display text-2xl font-bold">AIEC Cinematic Studio</h1>
          <p className="text-[13px] text-mist">Long-form vertical (9:18) 3D movies: story → screenplay → bibles → shots → render → edit → QA</p>
        </div>
        <ServerPill server={server} />
      </div>
      <NewMovie onCreate={(p) => (setProject(p), setTab('story'))} llm={!!server.health?.llm} serverUrl={server.health ? server.url : null} />
      {project && (
        <>
          <ProjectHeader p={project} />
          <Segmented
            className="no-scrollbar overflow-x-auto"
            testId="cinema-tabs"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'story', label: 'Story', icon: BookOpen },
              { value: 'screenplay', label: 'Screenplay', icon: Clapperboard },
              { value: 'characters', label: 'Characters', icon: Users },
              { value: 'locations', label: 'Locations', icon: MapPin },
              { value: 'shots', label: 'Shots', icon: Film },
              { value: 'storyboard', label: 'Storyboard', icon: ImageIcon },
              { value: 'render', label: 'Render', icon: Server },
              { value: 'qa', label: 'QA', icon: ShieldCheck },
            ]}
          />
          {tab === 'story' && <StoryTab p={project} />}
          {tab === 'screenplay' && <ScreenplayTab p={project} />}
          {tab === 'characters' && <CharactersTab p={project} />}
          {tab === 'locations' && <LocationsTab p={project} />}
          {tab === 'shots' && <ShotsTab p={project} />}
          {tab === 'storyboard' && <StoryboardTab p={project} />}
          {tab === 'render' && <RenderTab p={project} server={server} />}
          {tab === 'qa' && <QATab p={project} server={server} />}
        </>
      )}
    </div>
  );
}

function ServerPill({ server }: { server: ReturnType<typeof useServer> }) {
  return (
    <div className="ml-auto flex items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-2 py-1 text-[12px]" data-testid="server-status">
      <span className={cx('h-2 w-2 rounded-full', server.health ? 'bg-emerald-400' : 'bg-white/30')} />
      {server.health ? 'Render server online' : 'Render server offline'}
      <input aria-label="Render server URL" className="w-40 rounded bg-black/40 px-1.5 py-0.5 text-[11px]" value={server.url} onChange={(e) => server.setUrl(e.target.value)} />
      <button className="text-neon-soft" onClick={server.check}>
        {server.checking ? '…' : 'Check'}
      </button>
    </div>
  );
}

function NewMovie({ onCreate, llm, serverUrl }: { onCreate: (p: MovieProject) => void; llm: boolean; serverUrl: string | null }) {
  const [title, setTitle] = useState('');
  const [premise, setPremise] = useState('');
  const [genre, setGenre] = useState<Genre>('romance');
  const [minutes, setMinutes] = useState(1);
  const [cast, setCast] = useState<string[]>(['aria', 'kiran']);
  const [locs, setLocs] = useState<LocationKind[]>([]);
  const [writer, setWriter] = useState<'offline' | 'claude'>('offline');
  const [busy, setBusy] = useState(false);
  const seconds = Math.round(minutes * 60);
  const create = async () => {
    setBusy(true);
    try {
      const req = { title, premise, genre, duration: seconds, cast, locations: locs.length ? locs : undefined, seed: Math.floor(Math.random() * 1e6) };
      if (writer === 'claude' && serverUrl) {
        const r = await fetch(`${serverUrl}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req, llm: true }) });
        if (!r.ok) throw new Error((await r.json()).error ?? r.statusText);
        onCreate(await r.json());
      } else onCreate(generateMovie(req));
      toast('Movie plan generated');
    } catch (e) {
      toast(`Generation failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <GlassPanel title="New movie" icon={Wand2} testId="cinema-new">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          <input data-testid="movie-title" className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm" rows={2} placeholder="Premise (optional)" value={premise} onChange={(e) => setPremise(e.target.value)} />
          <div className="flex items-center gap-2 text-[12.5px] text-mist">
            Genre
            <select data-testid="movie-genre" value={genre} onChange={(e) => setGenre(e.target.value as Genre)} className="rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-white">
              {GENRES.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </div>
          <Slider label="Duration (min)" value={minutes} min={0.25} max={120} step={0.25} onChange={setMinutes} format={(v) => fmtDur(v * 60)} testId="movie-duration" />
          <p className="text-[11.5px] text-mist">≈ {Math.max(1, Math.round(seconds / 26))} scenes · {Math.round(seconds * 24).toLocaleString()} frames at 24 fps. Any length works; render time and storage grow linearly.</p>
        </div>
        <div className="space-y-2">
          <div className="text-[12.5px] text-mist">Cast</div>
          <div className="flex flex-wrap gap-1.5">
            {CHARACTERS.map((c) => (
              <button
                key={c.id}
                data-testid={`cast-${c.id}`}
                onClick={() => setCast((x) => (x.includes(c.id) ? x.filter((y) => y !== c.id) : [...x, c.id].slice(-2)))}
                className={cx('flex items-center gap-1 rounded-xl border-2 p-1 pr-2 text-[12px]', cast.includes(c.id) ? 'border-neon' : 'border-white/10')}
              >
                <AvatarThumb spec={c} size={32} /> {c.name}
              </button>
            ))}
          </div>
          <div className="text-[12.5px] text-mist">Locations (optional)</div>
          <div className="flex flex-wrap gap-1.5">
            {LOCATION_KINDS.map((l) => (
              <button key={l} onClick={() => setLocs((x) => (x.includes(l) ? x.filter((y) => y !== l) : [...x, l]))} className={cx('rounded-lg border border-white/10 px-2 py-1 text-[12px]', locs.includes(l) ? 'is-active' : 'bg-black/30')}>
                {l}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-[12.5px] text-mist">
            Writer
            <Segmented
              className="flex-1"
              value={writer}
              onChange={setWriter}
              options={[
                { value: 'offline', label: 'Offline (deterministic)' },
                { value: 'claude', label: 'Claude (server)' },
              ]}
            />
          </div>
          {writer === 'claude' && !llm && <Unavailable>Claude writing needs the render server running with Anthropic credentials (ANTHROPIC_API_KEY or `ant auth login`).</Unavailable>}
          <button data-testid="movie-generate" disabled={busy || cast.length === 0 || (writer === 'claude' && !llm)} onClick={create} className="btn-neon flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-40">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} Generate story, screenplay & shot list
          </button>
        </div>
      </div>
    </GlassPanel>
  );
}

function ProjectHeader({ p }: { p: MovieProject }) {
  const est = estimateStorage(p);
  const shots = p.scenes.reduce((a, s) => a + s.shots.length, 0);
  return (
    <div className="glass flex flex-wrap items-center gap-3 p-3 text-[13px]" data-testid="project-header">
      <div className="min-w-0 flex-1">
        <div className="font-display text-lg font-semibold">{p.title}</div>
        <div className="text-mist">
          {p.story.genre} · {p.scenes.length} scenes · {shots} shots · {fmtDur(movieDuration(p))} · {p.settings.width}×{p.settings.height} @ {p.settings.fps} fps · writer: {p.generator.kind}
        </div>
      </div>
      <div className="text-right text-[12px] text-mist">
        {est.frames.toLocaleString()} frames · final ≈ {(est.finalBytes / 1e6).toFixed(0)} MB
      </div>
      <button className="btn-ghost flex items-center gap-1 rounded-lg px-2 py-1" onClick={() => downloadBlob(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), `${p.id}.movie.json`)}>
        <Download className="h-4 w-4" /> Project JSON
      </button>
    </div>
  );
}

function StoryTab({ p }: { p: MovieProject }) {
  return (
    <GlassPanel title="Story" icon={BookOpen}>
      <p className="mb-3 text-[14px] italic text-white/90">{p.story.logline}</p>
      {p.story.acts.map((a) => (
        <div key={a.name} className="mb-2">
          <div className="font-semibold text-gold-soft">{a.name}</div>
          <p className="text-[13px] text-mist">{a.summary}</p>
        </div>
      ))}
      <div className="mt-3 flex items-center gap-2 text-[12.5px] text-mist">
        <Music className="h-4 w-4 text-gold" /> Score: {p.music.bpm} BPM, {p.music.key} {p.music.mode}, {p.music.cues.length} cue(s)
      </div>
    </GlassPanel>
  );
}

function ScreenplayTab({ p }: { p: MovieProject }) {
  const text = useMemo(() => toFountain(p), [p]);
  return (
    <GlassPanel
      title="Screenplay (Fountain)"
      icon={Clapperboard}
      right={
        <div className="flex gap-2">
          <button className="btn-ghost rounded-lg px-2 py-1 text-[12px]" onClick={() => downloadBlob(new Blob([text], { type: 'text/plain' }), `${p.id}.fountain`)}>
            .fountain
          </button>
          <button className="btn-ghost rounded-lg px-2 py-1 text-[12px]" onClick={() => downloadBlob(new Blob([toSRT(p)], { type: 'text/plain' }), `${p.id}.srt`)}>
            .srt
          </button>
        </div>
      }
    >
      <pre className="scroll-thin max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-xl bg-black/40 p-3 font-mono text-[12px] leading-relaxed text-white/90" data-testid="screenplay">
        {text}
      </pre>
    </GlassPanel>
  );
}

function CharactersTab({ p }: { p: MovieProject }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {p.characters.map((c) => (
        <GlassPanel key={c.id} title={`${c.name} — ${c.role}`} icon={Users}>
          <div className="flex gap-3">
            <AvatarThumb spec={c.spec} size={84} />
            <dl className="grid flex-1 grid-cols-2 gap-x-2 text-[12.5px]">
              <dt className="text-mist">Identity</dt>
              <dd className="font-mono">{c.fingerprint}</dd>
              <dt className="text-mist">Height</dt>
              <dd>{c.spec.height.toFixed(2)} m</dd>
              <dt className="text-mist">Personality</dt>
              <dd>{c.personality}</dd>
              <dt className="text-mist">Voice</dt>
              <dd>
                {c.voice.voiceId} · rate {c.voice.rate.toFixed(2)} · pitch {c.voice.pitch >= 0 ? '+' : ''}
                {c.voice.pitch}
              </dd>
              <dt className="text-mist">Movement</dt>
              <dd>energy {c.movement.energy.toFixed(2)}</dd>
            </dl>
          </div>
          <div className="mt-2 text-[12px] text-mist">Wardrobe per scene: {Object.entries(c.wardrobe).map(([s, w]) => `${s}: ${w.kind}`).join(' · ')}</div>
        </GlassPanel>
      ))}
    </div>
  );
}

function LocationsTab({ p }: { p: MovieProject }) {
  return (
    <GlassPanel title="Location bible" icon={MapPin}>
      <ul className="space-y-1.5 text-[13px]">
        {p.locations.map((l) => (
          <li key={l.id} className="glass-soft flex flex-wrap gap-2 px-3 py-2">
            <b>{l.name}</b>
            <span className="text-mist">{l.kind}</span>
            <span className="font-mono text-[11px] text-gold-soft">seed {l.seed}</span>
            <span className="text-mist">· used in {p.scenes.filter((s) => s.locationId === l.id).length} scene(s)</span>
          </li>
        ))}
      </ul>
    </GlassPanel>
  );
}

function ShotsTab({ p }: { p: MovieProject }) {
  const tl = useMemo(() => computeTimeline(p), [p]);
  const name = (id: string) => p.characters.find((c) => c.id === id)?.name ?? id;
  return (
    <div className="space-y-3" data-testid="shot-list">
      {p.scenes.slice(0, 60).map((s) => (
        <GlassPanel key={s.id} title={`${s.number}. ${s.heading}`} icon={Film} right={<span className="rounded px-2 py-0.5 text-[11px] text-black" style={{ background: MOOD_COLORS[s.mood] }}>{s.mood}</span>}>
          <p className="mb-2 text-[12.5px] text-mist">
            {s.synopsis} · {s.weather}
          </p>
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[640px] text-[12px]">
              <thead className="text-left text-mist">
                <tr>
                  <th className="py-1">Shot</th>
                  <th>Type</th>
                  <th>Camera</th>
                  <th>Lens</th>
                  <th>DOF</th>
                  <th>Timeline</th>
                  <th>Blocking</th>
                  <th>Dialogue</th>
                </tr>
              </thead>
              <tbody>
                {s.shots.map((sh) => {
                  const e = tl.find((x) => x.shotId === sh.id)!;
                  return (
                    <tr key={sh.id} className="border-t border-white/5 align-top">
                      <td className="py-1 font-mono">{sh.id.split('_').pop()}</td>
                      <td>{sh.type}</td>
                      <td>{sh.camera.move}</td>
                      <td>{sh.camera.lensMm}mm</td>
                      <td>{sh.camera.dof ? `f/${sh.camera.aperture}` : '—'}</td>
                      <td className="tabular-nums">
                        {e.start.toFixed(1)}–{e.end.toFixed(1)}s
                      </td>
                      <td>{sh.actors.map((a) => `${name(a.characterId)}: ${a.motion}`).join(', ')}</td>
                      <td className="max-w-[260px]">{sh.dialogue.map((d) => `${name(d.characterId)}: “${d.text}”`).join(' ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </GlassPanel>
      ))}
      {p.scenes.length > 60 && <p className="text-[12px] text-mist">Showing the first 60 of {p.scenes.length} scenes (full list in the project JSON / CLI `plan`).</p>}
    </div>
  );
}

function StoryboardTab({ p }: { p: MovieProject }) {
  const [stills, setStills] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const cancel = useRef(false);
  const shots = useMemo(() => p.scenes.flatMap((s) => s.shots).slice(0, 48), [p]);
  const run = async () => {
    setBusy(true);
    cancel.current = false;
    try {
      const { ShotRenderer } = await import('../cinema/render/ShotRenderer');
      const canvas = document.createElement('canvas');
      const r = new ShotRenderer(canvas);
      for (const sh of shots) {
        if (cancel.current) break;
        r.load(p, sh.id, { width: 216, height: 432, quality: 'proxy', motionBlurSamples: 1, preroll: 0.4 });
        const url = r.still(0.45);
        setStills((x) => ({ ...x, [sh.id]: url }));
        await new Promise((res) => setTimeout(res, 0));
      }
      r.dispose();
    } catch (e) {
      toast(`Storyboard failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <GlassPanel
      title="Storyboard (real 3D renders)"
      icon={ImageIcon}
      right={
        <button data-testid="storyboard-render" onClick={busy ? () => (cancel.current = true) : run} className="btn-neon rounded-lg px-3 py-1 text-[12.5px] font-semibold">
          {busy ? 'Stop' : 'Render storyboard'}
        </button>
      }
    >
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-testid="storyboard-grid">
        {shots.map((sh) => (
          <figure key={sh.id} className="overflow-hidden rounded-lg border border-white/10 bg-black/30">
            {stills[sh.id] ? <img src={stills[sh.id]} alt={`${sh.id} ${sh.type}`} className="aspect-[1/2] w-full object-cover" /> : <div className={cx('aspect-[1/2] w-full', busy && 'shimmer')} />}
            <figcaption className="px-1 py-0.5 text-[10.5px] text-mist">
              {sh.id.split('_').slice(-2).join(' ')} · {sh.type}
            </figcaption>
          </figure>
        ))}
      </div>
      {p.scenes.flatMap((s) => s.shots).length > 48 && <p className="mt-2 text-[12px] text-mist">In-app storyboard covers the first 48 shots; `npm run studio -- storyboard &lt;id&gt;` renders every shot.</p>}
    </GlassPanel>
  );
}

interface ServerState {
  state: { stage: string; shots: Record<string, { status: string; framesDone: number; frames: number; error?: string }>; log: string[] };
  job: { step: string; status: string; error?: string } | null;
  paused: boolean;
}

function useProjectOnServer(p: MovieProject, server: ReturnType<typeof useServer>) {
  const [remoteId, setRemoteId] = useState<string | null>(null);
  const [st, setSt] = useState<ServerState | null>(null);
  const upload = useCallback(async () => {
    const r = await fetch(`${server.url}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: p }) });
    if (!r.ok) throw new Error((await r.json()).error);
    const saved = (await r.json()) as MovieProject;
    setRemoteId(saved.id);
    return saved.id;
  }, [p, server.url]);
  useEffect(() => {
    if (!remoteId || !server.health) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch(`${server.url}/api/projects/${remoteId}`);
        if (r.ok) setSt(await r.json());
      } catch {
        /* offline */
      }
    }, 1500);
    return () => clearInterval(t);
  }, [remoteId, server.health, server.url]);
  const step = async (name: string, opts: Record<string, unknown> = {}) => {
    const id = remoteId ?? (await upload());
    const r = await fetch(`${server.url}/api/projects/${id}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts) });
    if (!r.ok) toast((await r.json()).error ?? 'Request failed', 'error');
  };
  return { remoteId, st, step };
}

function RenderTab({ p, server }: { p: MovieProject; server: ReturnType<typeof useServer> }) {
  const [quality, setQuality] = useState<'proxy' | 'final'>('proxy');
  const [height, setHeight] = useState<'2160' | '2880' | '4320'>('2160');
  const [codec, setCodec] = useState<'h264' | 'h265'>('h264');
  const { remoteId, st, step } = useProjectOnServer(p, server);
  if (!server.health)
    return (
      <GlassPanel title="Render farm" icon={Server}>
        <Unavailable>
          Rendering, voice, audio, editing and export run in the local render server (headless Chromium + FFmpeg). Start it with <code>npm run studio:serve</code>, then press Check. The story, screenplay, bibles, shot list and storyboard above work without it.
        </Unavailable>
      </GlassPanel>
    );
  const shots = Object.entries(st?.state.shots ?? {});
  const done = shots.filter(([, s]) => s.status === 'encoded').length;
  const opts = { quality, height: quality === 'final' ? Number(height) : undefined, codec };
  return (
    <GlassPanel title="Render farm" icon={Server} testId="render-panel">
      <div className="mb-2 grid gap-2 md:grid-cols-3">
        <Segmented value={quality} onChange={setQuality} options={[{ value: 'proxy', label: 'Proxy 540×1080' }, { value: 'final', label: 'Final' }]} />
        <Segmented value={height} onChange={setHeight} options={[{ value: '2160', label: '1080×2160' }, { value: '2880', label: '1440×2880' }, { value: '4320', label: '2160×4320' }]} />
        <Segmented value={codec} onChange={setCodec} options={[{ value: 'h264', label: 'H.264' }, { value: 'h265', label: 'H.265' }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-neon flex items-center gap-1 rounded-xl px-3 py-2 text-[13px] font-semibold" onClick={() => step('produce', opts)}>
          <Play className="h-4 w-4" /> Produce movie
        </button>
        {['voice', 'render', 'audio', 'assemble', 'otio', 'qa'].map((s) => (
          <button key={s} className="btn-ghost rounded-xl px-3 py-2 text-[13px] capitalize" onClick={() => step(s, opts)}>
            {s}
          </button>
        ))}
        <button className="btn-ghost flex items-center gap-1 rounded-xl px-3 py-2 text-[13px]" onClick={() => step('pause')}>
          <Pause className="h-4 w-4" /> Pause
        </button>
        <button className="btn-ghost rounded-xl px-3 py-2 text-[13px]" onClick={() => step('resume')}>
          Resume
        </button>
      </div>
      {st && (
        <div className="mt-3 space-y-2 text-[12.5px]">
          <div>
            <b>{st.job ? `${st.job.step}: ${st.job.status}` : 'idle'}</b> · {st.state.stage} {st.paused && '· PAUSED'} {st.job?.error && <span className="text-neon-soft">· {st.job.error}</span>}
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-gradient-to-r from-neon to-gold" style={{ width: `${shots.length ? (done / shots.length) * 100 : 0}%` }} />
          </div>
          <div className="text-mist">
            {done}/{shots.length} shots encoded
          </div>
          <pre className="scroll-thin max-h-48 overflow-auto rounded-lg bg-black/40 p-2 text-[11px]">{st.state.log.slice(-30).join('\n')}</pre>
          {remoteId && <OutputLinks server={server.url} id={remoteId} />}
        </div>
      )}
    </GlassPanel>
  );
}

function OutputLinks({ server, id }: { server: string; id: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {['output/qa-report.md', 'edit/timeline.otio', 'edit/timeline.kdenlive', 'screenplay.fountain', 'output/subtitles.srt'].map((f) => (
        <a key={f} href={`${server}/files/${id}/${f}`} target="_blank" rel="noreferrer" className="btn-ghost rounded-lg px-2 py-1 text-[12px]">
          {f.split('/').pop()}
        </a>
      ))}
    </div>
  );
}

function QATab({ p, server }: { p: MovieProject; server: ReturnType<typeof useServer> }) {
  const [report, setReport] = useState<{ verdict: string; checks: { id: string; title: string; severity: string; detail: string }[] } | null>(null);
  const id = p.id;
  const load = async () => {
    try {
      const r = await fetch(`${server.url}/files/${id}/output/qa-report.json`);
      setReport(r.ok ? await r.json() : null);
      if (!r.ok) toast('No QA report yet — run Produce or QA on the render server', 'error');
    } catch {
      toast('Render server unreachable', 'error');
    }
  };
  if (!server.health)
    return (
      <GlassPanel title="Final QA" icon={ShieldCheck}>
        <Unavailable>QA analyses the encoded movie (ffprobe/ffmpeg, EBU R128 loudness, whisper.cpp) and needs the render server.</Unavailable>
      </GlassPanel>
    );
  return (
    <GlassPanel title="Final QA" icon={ShieldCheck} right={<button className="btn-ghost rounded-lg px-2 py-1 text-[12px]" onClick={load}>Load report</button>}>
      {report ? (
        <>
          <div className="mb-2 font-semibold">{report.verdict}</div>
          <ul className="space-y-1 text-[12.5px]">
            {report.checks.map((c) => (
              <li key={c.id} className="glass-soft px-2 py-1.5">
                <span className={cx('mr-2 font-bold', c.severity === 'pass' ? 'text-emerald-400' : c.severity === 'fail' ? 'text-neon' : 'text-gold')}>{c.severity.toUpperCase()}</span>
                {c.title} — <span className="text-mist">{c.detail}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-[13px] text-mist">Load the report after a production run.</p>
      )}
    </GlassPanel>
  );
}
