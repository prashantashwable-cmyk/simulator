import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { SkipBack, Rewind, Play, Pause, FastForward, RotateCw, Plus, Scissors, Trash2, Infinity as InfinityIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { getEngine } from '../lib/engineHost';
import { useSim, useTelemetry } from '../state/store';
import { IconButton, cx } from './ui';
import { toast } from './Toast';

const fmt = (t: number) => {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
};

export function Transport() {
  const playing = useSim((s) => s.playback.playing);
  const rate = useSim((s) => s.playback.rate);
  const setPlayback = useSim((s) => s.setPlayback);
  const finished = useTelemetry((s) => s.t?.finished ?? false);
  const step = (d: number) => {
    const e = getEngine();
    const t = useTelemetry.getState().t;
    if (!e || !t) return;
    e.seek(Math.max(0, Math.min(t.duration - 0.01, t.time + d)));
  };
  const isPlaying = playing && !finished;
  return (
    <div className="flex flex-wrap items-center justify-center gap-2" data-testid="transport">
      <IconButton icon={SkipBack} label="Restart" testId="tr-restart" onClick={() => getEngine()?.restart()} />
      <IconButton icon={Rewind} label="Step back 0.5 s" testId="tr-back" onClick={() => step(-0.5)} />
      <button
        type="button"
        aria-label={isPlaying ? 'Pause' : finished ? 'Replay' : 'Play'}
        data-testid="tr-play"
        onClick={() => {
          if (finished) {
            getEngine()?.restart();
            setPlayback({ playing: true });
          } else setPlayback({ playing: !playing });
        }}
        className="btn-neon grid h-14 w-14 place-items-center rounded-full"
      >
        {isPlaying ? <Pause className="h-7 w-7" fill="currentColor" /> : <Play className="ml-0.5 h-7 w-7" fill="currentColor" />}
      </button>
      <IconButton icon={FastForward} label="Step forward 0.5 s" testId="tr-forward" onClick={() => step(0.5)} />
      <IconButton
        icon={RotateCw}
        label="Replay from start"
        testId="tr-replay"
        onClick={() => {
          getEngine()?.restart();
          setPlayback({ playing: true });
        }}
      />
      <div className="ml-1 flex gap-1 rounded-xl bg-black/35 p-1" role="group" aria-label="Playback speed">
        {[0.25, 0.5, 1, 2].map((r) => (
          <button
            key={r}
            type="button"
            data-testid={`rate-${r}`}
            aria-pressed={rate === r}
            onClick={() => setPlayback({ rate: r })}
            className={cx('rounded-lg border border-white/5 px-2 py-1 text-[12.5px] font-semibold', rate === r ? 'is-active' : 'text-mist hover:bg-white/5')}
            title={r === 0.25 ? 'Slow motion' : r === 1 ? 'Normal speed' : r === 2 ? 'Fast motion' : 'Half speed'}
          >
            {r === 0.25 ? 'Slow' : `${r.toFixed(1)}×`}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TimelineBar({ showActions = true }: { showActions?: boolean }) {
  const time = useTelemetry((s) => s.t?.time ?? 0);
  const duration = useTelemetry((s) => s.t?.duration ?? 1);
  const film = useTelemetry((s) => s.film);
  const mode = useSim((s) => s.playback.mode);
  const loop = useSim((s) => s.playback.loop);
  const setPlayback = useSim((s) => s.setPlayback);
  const custom = useSim((s) => s.custom);
  const selectedKey = useSim((s) => s.selectedKey);
  const selectKey = useSim((s) => s.selectKey);
  const capture = useSim((s) => s.captureKeyframe);
  const del = useSim((s) => s.deleteKeyframe);
  const setMode = useSim((s) => s.setMode);
  const nav = useNavigate();
  const wasPlaying = useRef(false);
  const strip = useRef<HTMLDivElement>(null);
  const pct = Math.min(100, (time / Math.max(0.001, duration)) * 100);

  return (
    <div className="glass p-3" data-testid="timeline">
      <div className="flex items-center gap-3">
        <span className="w-[68px] text-[12px] tabular-nums text-white/90" data-testid="time-current">
          {fmt(time)}
        </span>
        <div className="relative flex-1">
          <input
            aria-label="Timeline scrubber"
            data-testid="scrubber"
            type="range"
            className="slider"
            min={0}
            max={duration}
            step={0.01}
            value={Math.min(time, duration)}
            style={{ ['--fill' as string]: `${pct}%` }}
            onPointerDown={() => {
              wasPlaying.current = useSim.getState().playback.playing;
              setPlayback({ playing: false });
            }}
            onPointerUp={() => wasPlaying.current && setPlayback({ playing: true })}
            onKeyUp={() => wasPlaying.current && setPlayback({ playing: true })}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              getEngine()?.seek(v);
              // Show the new time right away. The slider is controlled by telemetry (10 Hz);
              // without this React restores the stale time and the trailing native `change`
              // event seeks straight back to it.
              useTelemetry.setState((s) => (s.t ? { t: { ...s.t, time: v } } : s));
            }}
          />
          {mode === 'custom' &&
            custom.keys.map((k, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Keyframe at ${k.time.toFixed(2)} s`}
                onClick={() => {
                  selectKey(i);
                  getEngine()?.seek(k.time);
                }}
                className={cx('absolute top-[calc(50%+8px)] h-2.5 w-2.5 -translate-x-1/2 rotate-45 border', i === selectedKey ? 'border-white bg-neon' : 'border-gold bg-gold/70')}
                style={{ left: `${(k.time / Math.max(0.001, duration)) * 100}%` }}
              />
            ))}
        </div>
        <span className="w-[68px] text-right text-[12px] tabular-nums text-mist" data-testid="time-duration">
          {fmt(duration)}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-1">
        <button aria-label="Scroll filmstrip left" className="text-white/70" onClick={() => strip.current?.scrollBy({ left: -160, behavior: 'smooth' })}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div ref={strip} className="no-scrollbar relative flex flex-1 gap-1 overflow-x-auto rounded-xl bg-black/35 p-1" data-testid="filmstrip">
          {film.length === 0 && Array.from({ length: 10 }).map((_, i) => <span key={i} className="shimmer h-[64px] w-[44px] shrink-0 rounded-md" />)}
          {film.map((f, i) => {
            const next = film[i + 1]?.time ?? duration;
            const active = time >= f.time && time < next;
            return (
              <button
                key={i}
                type="button"
                aria-label={`Seek to ${f.time.toFixed(2)} s`}
                onClick={() => getEngine()?.seek(f.time)}
                className={cx('relative shrink-0 overflow-hidden rounded-md border-2', active ? 'border-neon shadow-[var(--shadow-neon)]' : 'border-transparent')}
              >
                <img src={f.url} alt="" className="h-[64px] w-[44px] object-cover" />
              </button>
            );
          })}
        </div>
        <button aria-label="Scroll filmstrip right" className="text-white/70" onClick={() => strip.current?.scrollBy({ left: 160, behavior: 'smooth' })}>
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      {showActions && (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            data-testid="kf-add"
            className="btn-ghost flex items-center justify-center gap-1.5 rounded-xl py-2 text-[12.5px] font-medium"
            title="Capture the current pose as a keyframe of the Custom animation"
            onClick={() => {
              const e = getEngine();
              const pose = e?.capturePose();
              if (!e || !pose) return;
              const fromCustom = useSim.getState().playback.mode === 'custom';
              const t = useTelemetry.getState().t?.time ?? 0;
              capture(t, pose);
              const n = useSim.getState().custom.keys.length;
              toast(fromCustom ? `Keyframe captured at ${t.toFixed(2)} s` : `Pose ${n} captured into “Captured poses”`);
            }}
          >
            <Plus className="h-4 w-4" /> Add Keyframe
          </button>
          <button type="button" data-testid="kf-editor" className="btn-ghost flex items-center justify-center gap-1.5 rounded-xl py-2 text-[12.5px] font-medium" onClick={() => nav('/timeline')}>
            <Scissors className="h-4 w-4" /> Keyframe Editor
          </button>
          <button
            type="button"
            data-testid="kf-delete"
            disabled={mode !== 'custom' || custom.keys.length <= 2}
            title={mode !== 'custom' ? 'Switch to the Custom motion to delete keyframes' : custom.keys.length <= 2 ? 'An animation needs at least two keyframes' : 'Delete the selected keyframe'}
            className="btn-ghost flex items-center justify-center gap-1.5 rounded-xl py-2 text-[12.5px] font-medium disabled:opacity-40"
            onClick={() => {
              del(selectedKey);
              toast('Keyframe deleted');
            }}
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
          <button
            type="button"
            data-testid="kf-loop"
            aria-pressed={loop}
            className={cx('flex items-center justify-center gap-1.5 rounded-xl border border-white/10 py-2 text-[12.5px] font-semibold', loop ? 'is-active' : 'btn-ghost')}
            onClick={() => setPlayback({ loop: !loop })}
          >
            <InfinityIcon className="h-4 w-4" /> Loop
          </button>
        </div>
      )}
      {showActions && mode !== 'custom' && (
        <p className="mt-1.5 text-[11px] text-mist">
          Add Keyframe captures the current pose into the <button className="text-neon-soft underline" onClick={() => setMode('custom')}>Custom</button> animation.
        </p>
      )}
    </div>
  );
}
