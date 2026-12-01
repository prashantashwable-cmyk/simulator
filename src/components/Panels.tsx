import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User,
  PersonStanding,
  HeartPulse,
  Footprints,
  Zap,
  ArrowUpFromLine,
  Music,
  TrendingUp,
  ArrowDownToLine,
  MoveDiagonal,
  Armchair,
  BedDouble,
  PenTool,
  Star,
  Check,
  Plus,
  Atom,
  RotateCcw,
  Save,
  Shirt,
  Wind,
  Waves,
  Layers,
  ShieldCheck,
  Sparkles,
  Camera,
  Sun,
  Gem,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Scissors,
  type LucideIcon,
} from 'lucide-react';
import { CHARACTERS } from '../engine/avatar/characters';
import { MOTION_LABELS, MOTION_MODES, PHYSICS_SLIDERS, WIND_SLIDERS, BODY_TYPES, CAMERA_MOVES, type MotionMode, type BodyType } from '../engine/types';
import { ENVIRONMENTS, ENVIRONMENT_LABELS, type EnvironmentKind } from '../engine/environment/Stage';
import type { GarmentKind } from '../engine/cloth/garments';
import { focalToVFov } from '../engine/camera/CameraRig';
import { useSim, resolveCharacter } from '../state/store';
import { QUICK_PRESETS } from '../state/presets';
import { GlassPanel, Segmented, Slider, Toggle, cx } from './ui';
import { AvatarThumb } from './AvatarThumb';
import { toast } from './Toast';

export const MODE_ICONS: Record<MotionMode, LucideIcon> = {
  idle: PersonStanding,
  breathing: HeartPulse,
  walking: Footprints,
  running: Zap,
  jumping: ArrowUpFromLine,
  dancing: Music,
  stairs: TrendingUp,
  bending: ArrowDownToLine,
  leaning: MoveDiagonal,
  sitting: Armchair,
  sleeping: BedDouble,
  custom: PenTool,
};

export const MODE_DESCRIPTIONS: Record<MotionMode, string> = {
  idle: 'Relaxed stance with weight shifts, blinks and breathing.',
  breathing: 'Deep diaphragmatic breathing — chest volume animation.',
  walking: 'IK-planted walk on a moving floor; cloth feels the airflow.',
  running: 'Jogging gait with a ballistic flight phase driven by gravity.',
  jumping: 'Crouch, take-off and landing — airtime follows the gravity slider.',
  dancing: '120 BPM step-touch with arm waves and a V-arms finale.',
  stairs: 'Foot-over-foot climbing on an infinite staircase.',
  bending: 'Hip hinge to reach the floor with planted feet.',
  leaning: 'Side-bend stretches to the left and right.',
  sitting: 'Sit down on a chair, rest, and stand back up.',
  sleeping: 'Lying on a bed with slow sleep breathing.',
  custom: 'Your keyframed animation (capture poses or edit keys).',
};

// ---------------------------------------------------------------- character
export function CharacterCard({ compact = false }: { compact?: boolean }) {
  const characterId = useSim((s) => s.characterId);
  const setCharacter = useSim((s) => s.setCharacter);
  const bodyType = useSim((s) => s.bodyType);
  const setBodyType = useSim((s) => s.setBodyType);
  const proportions = useSim((s) => s.proportions);
  const setProportion = useSim((s) => s.setProportion);
  const nav = useNavigate();
  const list = compact ? CHARACTERS.slice(0, 3) : CHARACTERS;
  return (
    <GlassPanel title="Character" icon={User} testId="panel-character" right={compact ? <button className="text-[12px] text-neon-soft" onClick={() => nav('/characters')}>All</button> : undefined}>
      <div className="mb-2 grid grid-cols-3 gap-2">
        {list.map((c) => (
          <button
            key={c.id}
            type="button"
            data-testid={`char-${c.id}`}
            aria-pressed={c.id === characterId}
            onClick={() => setCharacter(c.id)}
            className={cx('overflow-hidden rounded-xl border-2 transition', c.id === characterId ? 'border-neon shadow-[var(--shadow-neon)]' : 'border-white/10 hover:border-white/30')}
            title={`${c.name} — ${c.tagline}`}
          >
            <AvatarThumb spec={c} size={72} className="h-auto w-full" />
          </button>
        ))}
      </div>
      <div className="mb-1 flex items-center gap-2 text-[12.5px] text-mist">
        <label htmlFor="bodytype">Body type</label>
        <select
          id="bodytype"
          data-testid="body-type"
          className="ml-auto rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-[12.5px] text-white"
          value={bodyType}
          onChange={(e) => setBodyType(e.target.value as BodyType)}
        >
          {(Object.keys(BODY_TYPES) as BodyType[]).map((b) => (
            <option key={b} value={b}>
              {b[0].toUpperCase() + b.slice(1)}
            </option>
          ))}
        </select>
      </div>
      <Slider label="Shoulders" value={proportions.shoulders} min={0.85} max={1.15} step={0.01} onChange={(v) => setProportion('shoulders', v)} testId="prop-shoulders" hint="Garment-fit measurement" />
      <Slider label="Waist" value={proportions.waist} min={0.85} max={1.15} step={0.01} onChange={(v) => setProportion('waist', v)} testId="prop-waist" hint="Garment-fit measurement" />
      <Slider label="Hips" value={proportions.hips} min={0.85} max={1.15} step={0.01} onChange={(v) => setProportion('hips', v)} testId="prop-hips" hint="Garment-fit measurement" />
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- motion modes
export function ModeList({ grid = false }: { grid?: boolean }) {
  const mode = useSim((s) => s.playback.mode);
  const setMode = useSim((s) => s.setMode);
  const nav = useNavigate();
  return (
    <GlassPanel title="Motion Modes" icon={Footprints} testId="panel-motions">
      <ul className={cx(grid ? 'grid grid-cols-2 gap-2 sm:grid-cols-3' : 'flex flex-col gap-1.5')}>
        {MOTION_MODES.map((m) => {
          const Icon = MODE_ICONS[m];
          const active = m === mode;
          return (
            <li key={m}>
              <button
                type="button"
                data-testid={`mode-${m}`}
                aria-pressed={active}
                onClick={() => setMode(m)}
                className={cx(
                  'flex w-full items-center gap-2.5 rounded-xl border border-white/8 px-3 text-left transition',
                  grid ? 'flex-col items-start py-2.5' : 'py-2',
                  active ? 'is-active' : 'bg-white/[0.03] hover:bg-white/[0.07]',
                )}
              >
                <span className="flex w-full items-center gap-2.5">
                  <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden />
                  <span className="flex-1 text-[13.5px] font-medium">{MOTION_LABELS[m]}</span>
                  {m === 'custom' && (
                    <span
                      role="link"
                      tabIndex={0}
                      aria-label="Open keyframe editor"
                      onClick={(e) => {
                        e.stopPropagation();
                        nav('/timeline');
                      }}
                      className="rounded p-0.5 text-mist hover:text-white"
                    >
                      <PenTool className="h-3.5 w-3.5" />
                    </span>
                  )}
                </span>
                {grid && <span className="text-[11.5px] leading-snug text-mist">{MODE_DESCRIPTIONS[m]}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- presets
export function PresetList({ grid = false }: { grid?: boolean }) {
  const active = useSim((s) => s.activePreset);
  const apply = useSim((s) => s.applyPreset);
  const save = useSim((s) => s.saveCustomPreset);
  return (
    <GlassPanel title="Quick Presets" icon={Star} testId="panel-presets">
      <ul className={cx(grid ? 'grid grid-cols-2 gap-2 sm:grid-cols-3' : 'flex flex-col gap-1.5')}>
        {QUICK_PRESETS.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              data-testid={`preset-${p.id}`}
              aria-pressed={active === p.id}
              onClick={() => apply(p.id)}
              title={p.description}
              className={cx(
                'flex w-full items-center gap-2 rounded-xl border border-white/8 px-3 py-2 text-left text-[13.5px] transition',
                active === p.id ? 'is-active' : 'bg-white/[0.03] hover:bg-white/[0.07]',
                grid && 'flex-col items-start',
              )}
            >
              <span className="flex w-full items-center gap-2">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-gold/80 to-neon/70 text-[10px] font-bold text-black">{p.label[0]}</span>
                <span className="flex-1 font-medium">{p.label}</span>
                {active === p.id && <Check className="h-4 w-4" />}
                {p.id === 'custom' && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label="Save current values as Custom preset"
                    title="Save current values as Custom"
                    onClick={(e) => {
                      e.stopPropagation();
                      save();
                      toast('Saved as Custom preset');
                    }}
                    className="rounded p-0.5 hover:bg-white/10"
                  >
                    <Plus className="h-4 w-4" />
                  </span>
                )}
              </span>
              {grid && <span className="text-[11.5px] text-mist">{p.description}</span>}
            </button>
          </li>
        ))}
      </ul>
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- physics
const BODY_KEYS = ['gravity', 'motionSpeed', 'acceleration', 'elasticity', 'damping', 'inertia', 'clothFlexibility', 'fabricWeight', 'collisionSensitivity', 'motionSmoothing'] as const;

export function PhysicsPanel() {
  const [tab, setTab] = useState<'body' | 'cloth' | 'environment'>('body');
  const physics = useSim((s) => s.physics);
  const setPhysics = useSim((s) => s.setPhysics);
  const reset = useSim((s) => s.resetPhysics);
  const save = useSim((s) => s.saveCustomPreset);
  const clothKeys = ['elasticity', 'damping', 'clothFlexibility', 'fabricWeight', 'collisionSensitivity'];
  const keys = tab === 'body' ? BODY_KEYS : clothKeys;
  return (
    <GlassPanel title="Physics Control Panel" icon={Atom} testId="panel-physics">
      <Segmented
        className="mb-2"
        value={tab}
        onChange={setTab}
        testId="physics-tabs"
        options={[
          { value: 'body', label: 'Body' },
          { value: 'cloth', label: 'Cloth' },
          { value: 'environment', label: 'Environment' },
        ]}
      />
      {tab !== 'environment' ? (
        <div>
          {PHYSICS_SLIDERS.filter((s) => (keys as readonly string[]).includes(s.key)).map((s) => (
            <Slider
              key={s.key}
              label={s.label}
              value={physics[s.key]}
              min={s.min}
              max={s.max}
              step={s.step}
              unit={s.unit}
              hint={s.hint}
              testId={`phys-${s.key}`}
              onChange={(v) => setPhysics(s.key, v)}
              format={s.key === 'motionSpeed' ? (v) => `${v.toFixed(2)}×` : s.key === 'gravity' ? (v) => v.toFixed(2) : undefined}
            />
          ))}
          {tab === 'cloth' && <ClothToggles />}
        </div>
      ) : (
        <WindControls />
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" data-testid="physics-reset" onClick={() => reset()} className="btn-ghost flex items-center justify-center gap-1.5 rounded-xl py-2 text-[13px] font-medium">
          <RotateCcw className="h-4 w-4" /> Reset
        </button>
        <button
          type="button"
          data-testid="physics-save"
          onClick={() => {
            save();
            toast('Saved to Custom preset');
          }}
          className="btn-neon flex items-center justify-center gap-1.5 rounded-xl py-2 text-[13px] font-semibold"
        >
          <Save className="h-4 w-4" /> Save as Custom
        </button>
      </div>
      <p className="mt-2 text-[11px] text-mist">All sliders apply live while the animation plays.</p>
    </GlassPanel>
  );
}

function ClothToggles() {
  const c = useSim((s) => s.clothing);
  const set = useSim((s) => s.setClothing);
  return (
    <div className="mt-1">
      <Toggle label="Fabric Movement" icon={Waves} checked={c.movement} onChange={(v) => set({ movement: v })} testId="toggle-movement" hint="Off = garments follow the body rigidly" />
      <Toggle label="Fabric Folding" icon={Layers} checked={c.folding} onChange={(v) => set({ folding: v })} testId="toggle-folding" hint="Bending compliance and compression buckling" />
      <Toggle label="Fabric Collision" icon={ShieldCheck} checked={c.collision} onChange={(v) => set({ collision: v })} testId="toggle-collision" hint="Cloth vs body collision" />
    </div>
  );
}

// ---------------------------------------------------------------- clothing
const GARMENTS: { kind: GarmentKind; label: string }[] = [
  { kind: 'saree', label: 'Saree' },
  { kind: 'dress', label: 'Dress' },
  { kind: 'sportswear', label: 'Sportswear' },
  { kind: 'lehenga', label: 'Lehenga' },
];

function GarmentIcon({ kind, primary, accent }: { kind: GarmentKind; primary: string; accent: string }) {
  return (
    <svg viewBox="0 0 48 56" className="h-12 w-10" aria-hidden>
      {kind === 'saree' && (
        <>
          <path d="M16 8 h16 l2 12 h-20 z" fill={accent} />
          <path d="M14 20 h20 l6 32 h-32 z" fill={primary} />
          <path d="M8 52 h32 v3 h-32 z" fill={accent} />
          <path d="M32 8 l10 6 l-6 30 l-6 -2 z" fill={primary} opacity="0.85" />
        </>
      )}
      {kind === 'dress' && (
        <>
          <path d="M17 6 h14 l2 14 h-18 z" fill={primary} />
          <path d="M15 20 h18 l9 32 h-36 z" fill={primary} />
          <path d="M6 50 h36 v2 h-36 z" fill={accent} />
        </>
      )}
      {kind === 'sportswear' && (
        <>
          <path d="M12 8 h24 l6 10 l-6 3 v13 h-24 v-13 l-6 -3 z" fill={primary} />
          <path d="M12 34 h24 v2 h-24 z" fill={accent} />
          <path d="M14 36 h9 l-1 18 h-7 z M25 36 h9 l-1 18 h-7 z" fill="#1f1f2e" />
        </>
      )}
      {kind === 'lehenga' && (
        <>
          <path d="M17 6 h14 l1 10 h-16 z" fill={accent} />
          <path d="M16 18 h16 l12 34 h-40 z" fill={primary} />
          <path d="M4 48 h40 v4 h-40 z" fill={accent} />
          <path d="M10 6 q14 8 28 0 l-2 26 q-12 -6 -24 0 z" fill={accent} opacity="0.45" />
        </>
      )}
    </svg>
  );
}

export function ClothingPanel({ full = false }: { full?: boolean }) {
  const c = useSim((s) => s.clothing);
  const set = useSim((s) => s.setClothing);
  return (
    <GlassPanel title="Clothing Physics Engine" icon={Shirt} testId="panel-clothing">
      <div className="grid grid-cols-4 gap-2">
        {GARMENTS.map((g) => (
          <button
            key={g.kind}
            type="button"
            data-testid={`garment-${g.kind}`}
            aria-pressed={c.kind === g.kind}
            onClick={() => set({ kind: g.kind })}
            className={cx('flex flex-col items-center gap-1 rounded-xl border-2 bg-black/25 px-1 py-1.5 text-[11.5px] font-medium', c.kind === g.kind ? 'border-neon shadow-[var(--shadow-neon)]' : 'border-white/10 hover:border-white/30')}
          >
            <GarmentIcon kind={g.kind} primary={c.primary} accent={c.accent} />
            {g.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-mist">All garments are full-coverage. Skirts, pallu, dupatta and hems are cloth-simulated; bodices and sleeves are fitted.</p>
      <div className="mt-1">
        <Toggle label="Fabric Movement" icon={Waves} checked={c.movement} onChange={(v) => set({ movement: v })} testId="cloth-movement" />
        <Toggle label="Fabric Folding" icon={Layers} checked={c.folding} onChange={(v) => set({ folding: v })} testId="cloth-folding" />
        <Toggle label="Fabric Collision" icon={ShieldCheck} checked={c.collision} onChange={(v) => set({ collision: v })} testId="cloth-collision" />
      </div>
      {full && (
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-3 text-[12.5px] text-mist">
            <label className="flex items-center gap-2">
              Primary
              <input data-testid="cloth-primary" type="color" value={c.primary} onChange={(e) => set({ primary: e.target.value })} className="h-7 w-10 cursor-pointer rounded border border-white/20 bg-transparent" />
            </label>
            <label className="flex items-center gap-2">
              Accent
              <input data-testid="cloth-accent" type="color" value={c.accent} onChange={(e) => set({ accent: e.target.value })} className="h-7 w-10 cursor-pointer rounded border border-white/20 bg-transparent" />
            </label>
          </div>
          <div>
            <div className="mb-1 text-[12.5px] text-mist">Simulation resolution</div>
            <Segmented
              testId="cloth-resolution"
              value={String(c.resolution) as '0' | '1' | '2'}
              onChange={(v) => set({ resolution: Number(v) as 0 | 1 | 2 })}
              options={[
                { value: '0', label: 'Low' },
                { value: '1', label: 'Medium' },
                { value: '2', label: 'High' },
              ]}
            />
          </div>
          <Toggle label="Show collision proxies" icon={Scissors} checked={c.showColliders} onChange={(v) => set({ showColliders: v })} testId="cloth-colliders" />
        </div>
      )}
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- wind & environment
function WindControls() {
  const wind = useSim((s) => s.wind);
  const setWind = useSim((s) => s.setWind);
  const env = useSim((s) => s.environment);
  const setEnv = useSim((s) => s.setEnvironment);
  const dirs: { icon: LucideIcon; deg: number; label: string }[] = [
    { icon: ArrowLeft, deg: -90, label: 'From the right' },
    { icon: ArrowRight, deg: 90, label: 'From the left' },
    { icon: ArrowUp, deg: 180, label: 'From the front' },
    { icon: ArrowDown, deg: 0, label: 'From behind' },
  ];
  return (
    <div>
      <Toggle label="Wind" icon={Wind} checked={wind.enabled} onChange={(v) => setWind({ enabled: v })} testId="wind-enabled" />
      {WIND_SLIDERS.map((s) => (
        <Slider key={s.key} label={s.label} value={wind[s.key]} min={s.min} max={s.max} step={s.step} unit={s.unit} hint={s.hint} testId={`wind-${s.key}`} onChange={(v) => setWind({ [s.key]: v })} />
      ))}
      <div className="my-1 flex items-center gap-2">
        <span className="w-[7.2rem] text-[12.5px] text-mist">Direction</span>
        <div className="flex gap-1.5">
          {dirs.map((d) => (
            <button
              key={d.deg}
              type="button"
              aria-label={`Wind ${d.label}`}
              data-testid={`wind-dir-${d.deg}`}
              onClick={() => setWind({ direction: d.deg })}
              className={cx('grid h-8 w-9 place-items-center rounded-lg border border-white/10', Math.round(wind.direction) === d.deg ? 'is-active' : 'bg-black/30')}
            >
              <d.icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      </div>
      <div className="my-1.5 flex items-center gap-2 text-[12.5px] text-mist">
        <label htmlFor="env">Environment</label>
        <select
          id="env"
          data-testid="environment"
          value={env.kind}
          onChange={(e) => setEnv({ kind: e.target.value as EnvironmentKind })}
          className="ml-auto rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-[12.5px] text-white"
        >
          {ENVIRONMENTS.map((k) => (
            <option key={k} value={k}>
              {ENVIRONMENT_LABELS[k]}
            </option>
          ))}
        </select>
      </div>
      <Slider
        label={env.kind === 'rain' ? 'Rain intensity' : env.kind === 'snow' ? 'Snowfall' : 'Light intensity'}
        value={env.intensity}
        min={0}
        max={1}
        step={0.01}
        testId="env-intensity"
        onChange={(v) => setEnv({ intensity: v })}
      />
      {env.kind === 'rain' && <p className="text-[11px] text-mist">Rain makes fabric heavier (wet) and adds downward air drag.</p>}
    </div>
  );
}

export function WindPanel() {
  return (
    <GlassPanel title="Wind & Environment" icon={Wind} testId="panel-wind">
      <WindControls />
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- secondary motion
export function SecondaryPanel() {
  const s = useSim((x) => x.secondary);
  const set = useSim((x) => x.setSecondary);
  const earrings = useSim((x) => x.earrings);
  const setEarrings = useSim((x) => x.setEarrings);
  const hasHair = useSim((x) => ['ponytail', 'braid'].includes(resolveCharacter(x).hairStyle));
  return (
    <GlassPanel title="Secondary Motion (Advanced)" icon={Sparkles} testId="panel-secondary">
      <Slider label="Hair sway" value={s.hairSway} min={0} max={1} step={0.01} onChange={(v) => set({ hairSway: v })} testId="sec-hair" />
      {!hasHair && <p className="-mt-0.5 mb-1 text-[11px] text-mist">This hairstyle has no free strands — pick Aria, Maya or Zara to see hair sway.</p>}
      <Slider label="Earring sway" value={s.jewelrySway} min={0} max={1} step={0.01} onChange={(v) => set({ jewelrySway: v })} testId="sec-jewelry" />
      <Slider label="Mass" value={s.mass} min={0.2} max={2} step={0.01} onChange={(v) => set({ mass: v })} testId="sec-mass" />
      <Slider label="Softness" value={s.softness} min={0} max={1} step={0.01} onChange={(v) => set({ softness: v })} testId="sec-softness" />
      <Toggle label="Earrings (jhumka)" icon={Gem} checked={earrings} onChange={setEarrings} testId="sec-earrings" />
      <Toggle label="Body Collision" icon={ShieldCheck} checked={s.bodyCollision} onChange={(v) => set({ bodyCollision: v })} testId="sec-collision" />
      <Toggle label="Realistic Deformation" icon={Layers} checked={s.realisticDeformation} onChange={(v) => set({ realisticDeformation: v })} testId="sec-deformation" hint="More solver iterations for cloth and hair" />
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- camera
export function CameraPanel() {
  const c = useSim((s) => s.camera);
  const set = useSim((s) => s.setCamera);
  return (
    <GlassPanel title="Camera" icon={Camera} testId="panel-camera">
      <div className="mb-2 grid grid-cols-3 gap-1.5">
        {(['front', 'side', 'rear', 'closeup', 'wide', 'low'] as const).map((v) => (
          <button key={v} type="button" data-testid={`cam-${v}`} onClick={() => set({ view: v, orbit: false })} className={cx('rounded-lg border border-white/10 py-1.5 text-[12.5px]', c.view === v && !c.orbit ? 'is-active' : 'bg-black/30')}>
            {{ front: 'Front', side: 'Side', rear: 'Rear', closeup: 'Close-up', wide: 'Wide', low: 'Low angle' }[v]}
          </button>
        ))}
      </div>
      <Toggle label="360° orbit" checked={c.orbit} onChange={(v) => set({ orbit: v })} testId="cam-orbit" />
      <Slider label="Orbit speed" value={c.orbitSpeed} min={0} max={1} step={0.01} onChange={(v) => set({ orbitSpeed: v })} testId="cam-orbit-speed" />
      <div className="my-1.5">
        <div className="mb-1 text-[12.5px] text-mist">Camera movement</div>
        <div className="grid grid-cols-5 gap-1">
          {CAMERA_MOVES.map((m) => (
            <button key={m} type="button" data-testid={`cam-move-${m}`} onClick={() => set({ move: m })} className={cx('rounded-lg border border-white/10 px-1 py-1.5 text-[11.5px] capitalize', c.move === m ? 'is-active' : 'bg-black/30')}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <Slider label="Focal length" value={c.focalLength} min={14} max={135} step={1} onChange={(v) => set({ focalLength: v })} format={(v) => `${v}mm`} testId="cam-focal" hint={`Vertical FOV ${focalToVFov(c.focalLength).toFixed(1)}° on a 9:18 sensor`} />
      <Toggle label="Camera shake" checked={c.shake} onChange={(v) => set({ shake: v })} testId="cam-shake" />
      <Slider label="Shake intensity" value={c.shakeIntensity} min={0} max={1} step={0.01} onChange={(v) => set({ shakeIntensity: v })} testId="cam-shake-intensity" />
      <Toggle label="Follow character" checked={c.follow} onChange={(v) => set({ follow: v })} testId="cam-follow" />
    </GlassPanel>
  );
}

// ---------------------------------------------------------------- effects
export function EffectsPanel() {
  const fx = useSim((s) => s.effects);
  const set = useSim((s) => s.setEffects);
  const quality = useSim((s) => s.quality);
  const setQuality = useSim((s) => s.setQuality);
  return (
    <GlassPanel title="Effects" icon={Sun} testId="panel-effects">
      <Slider label="Bloom" value={fx.bloom} min={0} max={1} step={0.01} onChange={(v) => set({ bloom: v })} testId="fx-bloom" />
      <Slider label="Vignette" value={fx.vignette} min={0} max={1} step={0.01} onChange={(v) => set({ vignette: v })} testId="fx-vignette" />
      <Slider label="Film grain" value={fx.grain} min={0} max={1} step={0.01} onChange={(v) => set({ grain: v })} testId="fx-grain" />
      <Slider label="Exposure" value={fx.exposure} min={0.4} max={2} step={0.01} onChange={(v) => set({ exposure: v })} testId="fx-exposure" />
      <Toggle label="Depth of field" checked={fx.dof} onChange={(v) => set({ dof: v })} testId="fx-dof" hint="Bokeh focused on the character" />
      <div className="mt-2">
        <div className="mb-1 text-[12.5px] text-mist">Graphics quality</div>
        <Segmented
          testId="quality"
          value={quality}
          onChange={setQuality}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Med' },
            { value: 'high', label: 'High' },
          ]}
        />
        <p className="mt-1 text-[11px] text-mist">Post effects are disabled on Low quality to keep 30–60 FPS on older phones.</p>
      </div>
    </GlassPanel>
  );
}
