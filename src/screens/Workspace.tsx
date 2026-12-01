import type { ReactNode } from 'react';
import { Viewport } from '../components/Viewport';
import { CharacterCard, ModeList, PhysicsPanel, ClothingPanel, WindPanel, SecondaryPanel, CameraPanel, EffectsPanel } from '../components/Panels';
import { Transport, TimelineBar } from '../components/Timeline';
import { KeyframeEditor } from '../components/KeyframeEditor';
import { AvatarThumb } from '../components/AvatarThumb';
import { CHARACTERS } from '../engine/avatar/characters';
import { useSim } from '../state/store';
import { GlassPanel, cx } from '../components/ui';
import { Users } from 'lucide-react';
import { useIsDesktop } from '../hooks/useMediaQuery';

/** Two-pane layout: live preview + controls (stacked on phones). */
export function WorkspaceLayout({ title, subtitle, children, testId }: { title: string; subtitle?: string; children: ReactNode; testId: string }) {
  const desktop = useIsDesktop();
  return (
    <div className="mx-auto w-full max-w-[1300px] px-2 py-2 md:px-4" data-testid={testId}>
      <div className="mb-2 px-1">
        <h1 className="font-display text-xl font-bold md:text-2xl">{title}</h1>
        {subtitle && <p className="text-[13px] text-mist">{subtitle}</p>}
      </div>
      {desktop ? (
        <div className="grid grid-cols-[minmax(0,420px)_1fr] gap-4">
          <div className="sticky top-2 flex h-fit flex-col gap-3">
            <Viewport className="h-[70dvh] min-h-[420px]" />
            <Transport />
          </div>
          <div className="flex min-w-0 flex-col gap-3">{children}</div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <Viewport className="h-[46dvh] min-h-[320px]" strip={false} />
          <Transport />
          {children}
        </div>
      )}
    </div>
  );
}

export function Characters() {
  const id = useSim((s) => s.characterId);
  const set = useSim((s) => s.setCharacter);
  return (
    <WorkspaceLayout title="Character Selection" subtitle="Parametric adult avatars — identical every time they load (character consistency)." testId="screen-characters">
      <GlassPanel title="Avatars" icon={Users}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {CHARACTERS.map((c) => (
            <button
              key={c.id}
              data-testid={`charcard-${c.id}`}
              onClick={() => set(c.id)}
              aria-pressed={c.id === id}
              className={cx('flex items-center gap-2 rounded-xl border-2 bg-black/25 p-2 text-left', c.id === id ? 'border-neon shadow-[var(--shadow-neon)]' : 'border-white/10 hover:border-white/30')}
            >
              <AvatarThumb spec={c} size={56} />
              <div className="min-w-0">
                <div className="font-display font-semibold">{c.name}</div>
                <div className="truncate text-[11.5px] text-mist">{c.tagline}</div>
                <div className="text-[11px] text-gold-soft">{c.height.toFixed(2)} m · {c.hairStyle}</div>
              </div>
            </button>
          ))}
        </div>
      </GlassPanel>
      <CharacterCard />
      <ClothingPanel full />
    </WorkspaceLayout>
  );
}

export function Motions() {
  return (
    <WorkspaceLayout title="Motion Selection" subtitle="Switching modes crossfades the character using the Motion smoothing value." testId="screen-motions">
      <ModeList grid />
      <TimelineBar showActions={false} />
    </WorkspaceLayout>
  );
}

export function PhysicsScreen() {
  return (
    <WorkspaceLayout title="Physics Settings" subtitle="Every slider updates the running simulation immediately and persists during playback." testId="screen-physics">
      <PhysicsPanel />
      <WindPanel />
      <SecondaryPanel />
    </WorkspaceLayout>
  );
}

export function ClothingScreen() {
  return (
    <WorkspaceLayout title="Clothing Settings" subtitle="Simulated drape, folds, wind and collisions for full-coverage garments." testId="screen-clothing">
      <ClothingPanel full />
      <SecondaryPanel />
    </WorkspaceLayout>
  );
}

export function CameraScreen() {
  return (
    <WorkspaceLayout title="Camera Settings" subtitle="Preset views, automated moves, lens and shake." testId="screen-camera">
      <CameraPanel />
      <EffectsPanel />
    </WorkspaceLayout>
  );
}

export function TimelineScreen() {
  return (
    <WorkspaceLayout title="Animation Timeline" subtitle="Scrub, capture poses and edit keyframes of the Custom animation." testId="screen-timeline">
      <TimelineBar />
      <KeyframeEditor />
    </WorkspaceLayout>
  );
}
