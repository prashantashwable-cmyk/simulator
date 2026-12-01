import { NavLink, useNavigate } from 'react-router-dom';
import { Box, Clapperboard, FolderOpen, Home, Atom, LayoutGrid, Users, Footprints, Layers, Download, PlayCircle, Settings, Building2 } from 'lucide-react';
import { useTelemetry } from '../state/store';
import { cx } from './ui';
import { useSim } from '../state/store';

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative grid h-9 w-9 place-items-center rounded-lg border border-gold/50 bg-black/40">
        <Building2 className="h-5 w-5 text-gold" strokeWidth={1.8} aria-hidden />
      </div>
      <div className="leading-none">
        <div className="font-display text-2xl font-bold tracking-wide text-gold-grad">
          AIEC<sup className="ml-0.5 text-[9px] text-gold-soft">®</sup>
        </div>
        {!compact && <div className="mt-0.5 text-[8.5px] font-medium uppercase tracking-[0.12em] text-mist">All India Elevators Company</div>}
      </div>
    </div>
  );
}

function LaurelBadge() {
  return (
    <div className="hidden items-center gap-1 lg:flex" title="Real-time Three.js rendering with Rapier rigid bodies and a PBD cloth solver">
      <svg viewBox="0 0 24 48" className="h-11 w-5 text-gold" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <ellipse key={i} cx={14 - i * 0.8} cy={8 + i * 8} rx="3" ry="6" transform={`rotate(-35 ${14 - i * 0.8} ${8 + i * 8})`} fill="currentColor" opacity={0.9 - i * 0.1} />
        ))}
      </svg>
      <div className="text-center leading-tight">
        <div className="font-display text-xl font-bold text-gold-grad">3D</div>
        <div className="text-[9px] font-semibold uppercase tracking-wider text-gold-soft">Real-time</div>
        <div className="text-[9px] font-semibold uppercase tracking-wider text-gold-soft">Physics</div>
      </div>
      <svg viewBox="0 0 24 48" className="h-11 w-5 -scale-x-100 text-gold" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <ellipse key={i} cx={14 - i * 0.8} cy={8 + i * 8} rx="3" ry="6" transform={`rotate(-35 ${14 - i * 0.8} ${8 + i * 8})`} fill="currentColor" opacity={0.9 - i * 0.1} />
        ))}
      </svg>
    </div>
  );
}

/** Live performance badge — values are measured, never hard-coded. */
export function PerfBadge() {
  const fps = useTelemetry((s) => s.t?.fps ?? 0);
  const res = useTelemetry((s) => s.t?.resolution[1] ?? 0);
  const q = useTelemetry((s) => s.t?.quality ?? 'high');
  return (
    <div className="rounded-xl border border-gold/50 bg-black/40 px-2.5 py-1 text-center leading-tight" data-testid="perf-badge" title="Measured frames per second and drawing-buffer height">
      <div className="font-display text-lg font-bold text-gold-grad">{fps || '—'}</div>
      <div className="text-[9px] font-semibold uppercase tracking-wider text-gold-soft">FPS</div>
      <div className="text-[10px] font-semibold text-white/80">
        {res ? `${res}p` : '—'} · {q}
      </div>
    </div>
  );
}

export function Header() {
  return (
    <header className="relative z-10 flex items-center gap-3 border-b border-white/5 bg-black/30 px-3 pb-2 pt-[calc(var(--safe-top)+8px)] backdrop-blur md:px-5">
      <div className="hidden sm:block">
        <Logo />
      </div>
      <div className="sm:hidden">
        <Logo compact />
      </div>
      <div className="min-w-0 flex-1 text-center">
        <h1 className="font-display text-[15px] font-bold leading-tight sm:text-2xl md:text-[28px]">
          <span className="sm:hidden">Motion Physics Pro</span>
          <span className="hidden sm:inline">AIEC Motion Physics Simulator Pro</span>{' '}
          <span className="ml-1 rounded-md bg-gold px-1.5 py-0.5 align-middle text-[11px] font-bold text-black md:text-sm">v2.0</span>
        </h1>
        <p className="hidden truncate text-[12px] text-mist sm:block md:text-sm">Advanced 3D Human Motion • Clothing • Cloth Physics</p>
      </div>
      <LaurelBadge />
      <PerfBadge />
    </header>
  );
}

const NAV = [
  { to: '/dashboard', label: 'Home', icon: Home },
  { to: '/characters', label: 'Characters', icon: Users },
  { to: '/studio', label: 'Studio', icon: Box },
  { to: '/motions', label: 'Motions', icon: Footprints },
  { to: '/physics', label: 'Physics', icon: Atom },
  { to: '/projects', label: 'Projects', icon: FolderOpen },
  { to: '/more', label: 'More', icon: LayoutGrid },
];

export function BottomNav() {
  return (
    <nav aria-label="Primary" className="relative z-10 border-t border-white/5 bg-black/55 px-1 pb-[calc(var(--safe-bottom)+4px)] pt-1 backdrop-blur-xl">
      <ul className="mx-auto flex max-w-5xl items-stretch justify-between gap-1">
        {NAV.map((n) => (
          <li key={n.to} className="flex-1">
            <NavLink
              to={n.to}
              data-testid={`nav-${n.label.toLowerCase()}`}
              className={({ isActive }) =>
                cx('flex flex-col items-center gap-0.5 rounded-xl border border-transparent px-1 py-1.5 text-[10.5px] font-medium transition', isActive ? 'is-active text-white' : 'text-mist hover:text-white')
              }
            >
              <n.icon className="h-5 w-5" strokeWidth={1.8} aria-hidden />
              {n.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function ShortcutTiles() {
  const nav = useNavigate();
  const applyPreset = useSim((s) => s.applyPreset);
  const tiles = [
    { label: 'Animation Timeline', icon: Clapperboard, to: '/timeline' },
    { label: 'Preset Library', icon: Layers, to: '/presets' },
    { label: 'Saved Projects', icon: FolderOpen, to: '/projects' },
    { label: 'Export (Video / 3D)', icon: Download, to: '/export' },
    { label: 'Demo Mode', icon: PlayCircle, to: '/studio', action: () => applyPreset('dance') },
    { label: 'Settings', icon: Settings, to: '/settings' },
  ];
  return (
    <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
      {tiles.map((t) => (
        <button
          key={t.label}
          type="button"
          data-testid={`tile-${t.label.split(' ')[0].toLowerCase()}`}
          onClick={() => {
            t.action?.();
            nav(t.to);
          }}
          className="glass flex flex-col items-center justify-center gap-1.5 px-2 py-3 text-center text-[12.5px] font-medium leading-tight text-white transition hover:shadow-[var(--shadow-neon)]"
        >
          <t.icon className="h-6 w-6 text-neon-soft" strokeWidth={1.7} aria-hidden />
          {t.label}
        </button>
      ))}
    </div>
  );
}
