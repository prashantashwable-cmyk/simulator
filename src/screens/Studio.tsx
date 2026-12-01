import { useState } from 'react';
import { Atom, Shirt, Camera, Sparkles, Footprints, Star, Clapperboard } from 'lucide-react';
import { Viewport } from '../components/Viewport';
import { CharacterCard, ModeList, PresetList, PhysicsPanel, ClothingPanel, WindPanel, SecondaryPanel, CameraPanel, EffectsPanel } from '../components/Panels';
import { Transport, TimelineBar } from '../components/Timeline';
import { ShortcutTiles } from '../components/Chrome';
import { Segmented } from '../components/ui';
import { useIsDesktop } from '../hooks/useMediaQuery';

type RightTab = 'physics' | 'clothing' | 'camera' | 'effects';
type MobileTab = 'motion' | 'presets' | 'physics' | 'clothing' | 'camera' | 'effects' | 'timeline';

function RightColumn({ tab }: { tab: RightTab }) {
  if (tab === 'physics')
    return (
      <>
        <PhysicsPanel />
        <ClothingPanel />
        <WindPanel />
        <SecondaryPanel />
      </>
    );
  if (tab === 'clothing')
    return (
      <>
        <ClothingPanel full />
        <SecondaryPanel />
      </>
    );
  if (tab === 'camera') return <CameraPanel />;
  return <EffectsPanel />;
}

const RIGHT_TABS = [
  { value: 'physics' as const, label: 'Physics', icon: Atom },
  { value: 'clothing' as const, label: 'Clothing', icon: Shirt },
  { value: 'camera' as const, label: 'Camera', icon: Camera },
  { value: 'effects' as const, label: 'Effects', icon: Sparkles },
];

export default function Studio({ initialTab }: { initialTab?: MobileTab }) {
  const [right, setRight] = useState<RightTab>(initialTab && ['physics', 'clothing', 'camera', 'effects'].includes(initialTab) ? (initialTab as RightTab) : 'physics');
  const [mobile, setMobile] = useState<MobileTab>(initialTab ?? 'motion');
  const desktop = useIsDesktop();
  return (
    <div className="mx-auto w-full max-w-[1500px] px-2 py-2 md:px-4" data-testid="screen-studio">
      {/* Desktop / tablet landscape: three columns like the reference layout */}
      {desktop ? (
      <div className="grid gap-3 grid-cols-[270px_minmax(0,1fr)_340px]">
        <aside className="scroll-thin flex max-h-[calc(100dvh-170px)] flex-col gap-3 overflow-y-auto pr-1">
          <CharacterCard compact />
          <ModeList />
          <PresetList />
        </aside>
        <main className="flex min-w-0 flex-col gap-3">
          <Viewport className="h-[min(62dvh,860px)] min-h-[420px]" />
          <Transport />
          <TimelineBar />
          <ShortcutTiles />
        </main>
        <aside className="scroll-thin flex max-h-[calc(100dvh-170px)] flex-col gap-3 overflow-y-auto pr-1">
          <div className="glass grid grid-cols-4 gap-1.5 p-1.5" role="tablist" aria-label="Panels">
            {RIGHT_TABS.map((t) => (
              <button
                key={t.value}
                role="tab"
                aria-selected={right === t.value}
                data-testid={`rtab-${t.value}`}
                onClick={() => setRight(t.value)}
                className={`flex flex-col items-center gap-1 rounded-xl border border-white/5 py-2 text-[12px] font-medium ${right === t.value ? 'is-active' : 'text-mist hover:bg-white/5'}`}
              >
                <t.icon className="h-5 w-5" strokeWidth={1.7} />
                {t.label}
              </button>
            ))}
          </div>
          <RightColumn tab={right} />
        </aside>
      </div>
      ) : (
      /* Phone / portrait: viewport on top, tabbed controls below */
      <div className="flex flex-col gap-2.5">
        <Viewport className="h-[56dvh] min-h-[360px]" />
        <Transport />
        <Segmented
          className="no-scrollbar overflow-x-auto"
          value={mobile}
          onChange={setMobile}
          testId="mobile-tabs"
          options={[
            { value: 'motion', label: 'Motion', icon: Footprints },
            { value: 'presets', label: 'Presets', icon: Star },
            { value: 'physics', label: 'Physics', icon: Atom },
            { value: 'clothing', label: 'Cloth', icon: Shirt },
            { value: 'camera', label: 'Camera', icon: Camera },
            { value: 'effects', label: 'FX', icon: Sparkles },
            { value: 'timeline', label: 'Timeline', icon: Clapperboard },
          ]}
        />
        {mobile === 'motion' && <ModeList grid />}
        {mobile === 'presets' && <PresetList grid />}
        {mobile === 'physics' && (
          <>
            <PhysicsPanel />
            <WindPanel />
            <SecondaryPanel />
          </>
        )}
        {mobile === 'clothing' && (
          <>
            <ClothingPanel full />
            <CharacterCard compact />
          </>
        )}
        {mobile === 'camera' && <CameraPanel />}
        {mobile === 'effects' && <EffectsPanel />}
        {mobile === 'timeline' && <TimelineBar />}
        <ShortcutTiles />
      </div>
      )}
    </div>
  );
}
