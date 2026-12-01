import { useEffect, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Expand, Minus, Plus, RotateCcw, Rotate3d, AlertTriangle, Loader2 } from 'lucide-react';
import { attachViewport, downloadBlob, getEngine, toggleFullscreen } from '../lib/engineHost';
import { useSim, useTelemetry } from '../state/store';
import { CAMERA_VIEWS, type CameraView } from '../engine/types';
import { IconButton, cx } from './ui';
import { toast } from './Toast';

const VIEW_LABEL: Record<CameraView, string> = { front: 'Front', side: 'Side', rear: 'Rear', closeup: 'Close-up', wide: 'Wide', low: 'Low' };

export function Viewport({ className, toolbar = true, strip = true, overlay = true }: { className?: string; toolbar?: boolean; strip?: boolean; overlay?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const ready = useTelemetry((s) => s.ready);
  const error = useTelemetry((s) => s.engineError);

  useEffect(() => {
    if (!host.current) return;
    return attachViewport(host.current);
  }, []);

  return (
    <div ref={wrap} className={cx('relative overflow-hidden rounded-2xl border border-white/10 bg-black', className)} data-testid="viewport">
      <div ref={host} className="absolute inset-0" />
      {!ready && !error && (
        <div className="absolute inset-0 grid place-items-center bg-ink/80" role="status" aria-live="polite">
          <div className="flex flex-col items-center gap-3 text-mist">
            <Loader2 className="h-8 w-8 animate-spin text-neon" aria-hidden />
            <span className="text-sm">Loading 3D engine & physics…</span>
          </div>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 grid place-items-center bg-ink/90 p-6 text-center" role="alert">
          <div className="max-w-xs">
            <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-gold" aria-hidden />
            <p className="font-display text-lg font-semibold">3D preview unavailable</p>
            <p className="mt-1 text-sm text-mist">{error}</p>
          </div>
        </div>
      )}
      {overlay && ready && <LiveOverlay />}
      {toolbar && ready && <Toolbar wrap={wrap} />}
      {strip && ready && <CameraStrip />}
    </div>
  );
}

function LiveOverlay() {
  const fps = useTelemetry((s) => s.t?.fps ?? 0);
  const playing = useTelemetry((s) => s.t?.playing ?? false);
  const res = useTelemetry((s) => s.t?.resolution ?? [0, 0]);
  const rapier = useTelemetry((s) => s.t?.rapier ?? 'loading');
  const showFps = useSim((s) => s.prefs.showFps);
  return (
    <>
      <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-neon/60 bg-black/55 px-2 py-0.5 text-[12px] font-bold tracking-wider" data-testid="live-badge">
          <span className={cx('h-2 w-2 rounded-full', playing ? 'live-dot bg-neon' : 'bg-white/40')} />
          {playing ? 'LIVE' : 'PAUSED'}
        </span>
        {showFps && (
          <span className="rounded-md bg-black/55 px-2 py-0.5 text-[12px] font-semibold text-white/90" data-testid="fps-readout">
            {fps} FPS
          </span>
        )}
      </div>
      <div className="pointer-events-none absolute right-3 top-3 text-right">
        <span className="inline-block rounded-md border border-gold/60 bg-black/55 px-2 py-0.5 text-center leading-tight" title="Drawing buffer size and tone mapping">
          <span className="block font-display text-[15px] font-bold text-gold-grad">{res[1] >= 2000 ? '4K' : `${res[1]}p`}</span>
          <span className="block text-[9px] font-semibold tracking-wider text-gold-soft">ACES</span>
        </span>
        {rapier === 'unavailable' && <span className="mt-1 block rounded bg-black/60 px-1.5 text-[10px] text-gold-soft">Rigid bodies offline</span>}
      </div>
    </>
  );
}

function Toolbar({ wrap }: { wrap: React.RefObject<HTMLDivElement | null> }) {
  const orbit = useSim((s) => s.camera.orbit);
  const setCamera = useSim((s) => s.setCamera);
  return (
    <div className="absolute right-3 top-20 flex flex-col gap-2">
      <IconButton icon={Expand} label="Full screen" testId="tb-fullscreen" onClick={() => toggleFullscreen(wrap.current)} />
      <IconButton icon={Rotate3d} label="360° orbit" testId="tb-orbit" active={orbit} onClick={() => setCamera({ orbit: !orbit })} />
      <IconButton icon={Plus} label="Zoom in" testId="tb-zoom-in" onClick={() => getEngine()?.zoom(0.85)} />
      <IconButton icon={Minus} label="Zoom out" testId="tb-zoom-out" onClick={() => getEngine()?.zoom(1.18)} />
      <IconButton icon={RotateCcw} label="Reset camera" testId="tb-reset-camera" onClick={() => getEngine()?.resetCamera()} />
      <IconButton
        icon={Camera}
        label="Snapshot (PNG)"
        testId="tb-snapshot"
        onClick={async () => {
          const e = getEngine();
          if (!e) return;
          try {
            downloadBlob(await e.snapshot(), `aiec-snapshot-${Date.now()}.png`);
            toast('Snapshot saved');
          } catch (err) {
            toast(`Snapshot failed: ${(err as Error).message}`, 'error');
          }
        }}
      />
    </div>
  );
}

export function CameraStrip({ className }: { className?: string }) {
  const thumbs = useTelemetry((s) => s.thumbs);
  const view = useSim((s) => s.camera.view);
  const orbit = useSim((s) => s.camera.orbit);
  const setCamera = useSim((s) => s.setCamera);
  const scroller = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);
  const items: (CameraView | 'orbit')[] = ['front', 'side', 'rear', 'orbit', 'closeup', 'wide', 'low'];
  void CAMERA_VIEWS;
  return (
    <div className={cx('absolute inset-x-2 bottom-2 flex items-center gap-1', className)}>
      <button aria-label="Scroll views left" className="grid h-8 w-6 place-items-center text-white/80" onClick={() => scroller.current?.scrollBy({ left: -120, behavior: 'smooth' })}>
        <ChevronLeft className="h-5 w-5" />
      </button>
      <div ref={scroller} className="no-scrollbar flex flex-1 gap-1.5 overflow-x-auto rounded-xl bg-black/45 p-1.5 backdrop-blur" onScroll={() => force((x) => x + 1)}>
        {items.map((v) => {
          const active = v === 'orbit' ? orbit : !orbit && view === v;
          return (
            <button
              key={v}
              type="button"
              data-testid={`view-${v}`}
              onClick={() => (v === 'orbit' ? setCamera({ orbit: !orbit }) : setCamera({ view: v, orbit: false }))}
              className={cx('flex w-[58px] shrink-0 flex-col items-center gap-0.5 rounded-lg border p-0.5 text-[10.5px]', active ? 'border-neon shadow-[var(--shadow-neon)]' : 'border-white/10')}
            >
              {v === 'orbit' ? (
                <span className="grid h-[72px] w-full place-items-center rounded-md bg-white/5">
                  <Rotate3d className="h-7 w-7 text-white" aria-hidden />
                </span>
              ) : thumbs[v] ? (
                <img src={thumbs[v]} alt="" className="h-[72px] w-full rounded-md object-cover" />
              ) : (
                <span className="shimmer h-[72px] w-full rounded-md" />
              )}
              <span className="text-white/90">{v === 'orbit' ? '360°' : VIEW_LABEL[v]}</span>
            </button>
          );
        })}
      </div>
      <button aria-label="Scroll views right" className="grid h-8 w-6 place-items-center text-white/80" onClick={() => scroller.current?.scrollBy({ left: 120, behavior: 'smooth' })}>
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}
