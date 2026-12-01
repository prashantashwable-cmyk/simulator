import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Box, Clapperboard, Users, Footprints, Atom, Shirt, Camera, Layers, FolderOpen, Download, Settings, Film } from 'lucide-react';
import { Viewport } from '../components/Viewport';
import { ShortcutTiles } from '../components/Chrome';
import { MODE_ICONS } from '../components/Panels';
import { MOTION_LABELS, MOTION_MODES } from '../engine/types';
import { getCharacter } from '../engine/avatar/characters';
import { useSim } from '../state/store';
import { QUICK_PRESETS } from '../state/presets';
import { listProjects, type SavedProject } from '../lib/projects';
import { cx } from '../components/ui';

export function Dashboard() {
  const nav = useNavigate();
  const characterId = useSim((s) => s.characterId);
  const mode = useSim((s) => s.playback.mode);
  const setMode = useSim((s) => s.setMode);
  const applyPreset = useSim((s) => s.applyPreset);
  const name = useSim((s) => s.prefs.displayName);
  const [recent, setRecent] = useState<SavedProject[]>([]);
  useEffect(() => {
    listProjects().then((l) => setRecent(l.slice(0, 4)));
  }, []);
  const ch = getCharacter(characterId);
  return (
    <div className="mx-auto w-full max-w-[1300px] space-y-3 px-2 py-3 md:px-4" data-testid="screen-dashboard">
      <div className="px-1">
        <p className="text-[13px] text-mist">Welcome{name ? `, ${name}` : ''} · Demo mode</p>
        <h1 className="font-display text-2xl font-bold">Dashboard</h1>
      </div>
      <div className="grid gap-3 lg:grid-cols-[380px_1fr]">
        <div className="glass overflow-hidden p-2">
          <Viewport className="h-[44dvh] min-h-[300px]" toolbar={false} strip={false} />
          <div className="flex items-center justify-between px-1 pt-2">
            <div>
              <div className="font-display font-semibold">{ch.name}</div>
              <div className="text-[12px] text-mist">{MOTION_LABELS[mode]} · live</div>
            </div>
            <button data-testid="open-studio" onClick={() => nav('/studio')} className="btn-neon flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold">
              <Box className="h-4 w-4" /> Open Studio
            </button>
          </div>
        </div>
        <div className="space-y-3">
          <section className="glass p-3">
            <h2 className="mb-2 font-display font-semibold">Quick motions</h2>
            <div className="no-scrollbar flex gap-2 overflow-x-auto">
              {MOTION_MODES.map((m) => {
                const Icon = MODE_ICONS[m];
                return (
                  <button key={m} onClick={() => setMode(m)} className={cx('flex shrink-0 items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-[13px]', m === mode ? 'is-active' : 'bg-white/[0.04]')}>
                    <Icon className="h-4 w-4" /> {MOTION_LABELS[m]}
                  </button>
                );
              })}
            </div>
          </section>
          <section className="glass p-3">
            <h2 className="mb-2 font-display font-semibold">Quick presets</h2>
            <div className="no-scrollbar flex gap-2 overflow-x-auto">
              {QUICK_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
                <button key={p.id} onClick={() => applyPreset(p.id)} className="shrink-0 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[13px] hover:bg-white/[0.08]">
                  {p.label}
                </button>
              ))}
            </div>
          </section>
          <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { to: '/characters', icon: Users, label: 'Characters' },
              { to: '/motions', icon: Footprints, label: 'Motions' },
              { to: '/physics', icon: Atom, label: 'Physics' },
              { to: '/clothing', icon: Shirt, label: 'Clothing' },
              { to: '/camera', icon: Camera, label: 'Camera' },
              { to: '/timeline', icon: Clapperboard, label: 'Timeline' },
              { to: '/presets', icon: Layers, label: 'Presets' },
              { to: '/cinema', icon: Film, label: 'Cinematic Studio' },
            ].map((x) => (
              <Link key={x.to} to={x.to} className="glass flex items-center gap-2 p-3 text-[13.5px] font-medium hover:shadow-[var(--shadow-neon)]">
                <x.icon className="h-5 w-5 text-gold" /> {x.label}
                <ArrowRight className="ml-auto h-4 w-4 text-mist" />
              </Link>
            ))}
          </section>
          <section className="glass p-3">
            <div className="mb-2 flex items-center">
              <h2 className="font-display font-semibold">Recent projects</h2>
              <Link to="/projects" className="ml-auto text-[12.5px] text-neon-soft">
                See all
              </Link>
            </div>
            {recent.length === 0 ? (
              <p className="text-[13px] text-mist">No saved projects yet. Save one from the Projects screen.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {recent.map((p) => (
                  <Link key={p.id} to="/projects" className="overflow-hidden rounded-xl border border-white/10">
                    {p.thumbnail ? <img src={p.thumbnail} alt="" className="h-24 w-full object-cover" /> : <div className="h-24 bg-white/5" />}
                    <div className="truncate px-2 py-1 text-[12px]">{p.name}</div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
      <ShortcutTiles />
    </div>
  );
}

export function More() {
  const items = [
    { to: '/timeline', icon: Clapperboard, label: 'Animation Timeline', d: 'Scrub and keyframe' },
    { to: '/clothing', icon: Shirt, label: 'Clothing Settings', d: 'Garments and fabric' },
    { to: '/camera', icon: Camera, label: 'Camera Settings', d: 'Views, moves, lens' },
    { to: '/presets', icon: Layers, label: 'Preset Library', d: 'Quick looks' },
    { to: '/projects', icon: FolderOpen, label: 'Saved Projects', d: 'On-device storage' },
    { to: '/export', icon: Download, label: 'Export Settings', d: 'Snapshot, video, GLB' },
    { to: '/cinema', icon: Film, label: 'Cinematic Studio', d: 'Long-form vertical movies' },
    { to: '/settings', icon: Settings, label: 'User Settings', d: 'Preferences & reset' },
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-2 px-3 py-3" data-testid="screen-more">
      <h1 className="font-display text-2xl font-bold">More</h1>
      {items.map((i) => (
        <Link key={i.to} to={i.to} className="glass flex items-center gap-3 p-3">
          <i.icon className="h-6 w-6 text-gold" />
          <div>
            <div className="font-medium">{i.label}</div>
            <div className="text-[12px] text-mist">{i.d}</div>
          </div>
          <ArrowRight className="ml-auto h-4 w-4 text-mist" />
        </Link>
      ))}
    </div>
  );
}
