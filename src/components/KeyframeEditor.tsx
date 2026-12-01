import { useSim } from '../state/store';
import { BONE_NAMES } from '../engine/avatar/rig';
import { getEngine } from '../lib/engineHost';
import { GlassPanel, Slider, cx } from './ui';
import { PenTool, Download, Upload } from 'lucide-react';
import { toast } from './Toast';
import type { CustomAnimation } from '../engine/types';

const GROUPS: { label: string; bones: string[] }[] = [
  { label: 'Torso', bones: ['hips', 'spine', 'chest', 'neck', 'head'] },
  { label: 'Left arm', bones: ['upperArmL', 'lowerArmL', 'handL'] },
  { label: 'Right arm', bones: ['upperArmR', 'lowerArmR', 'handR'] },
  { label: 'Left leg', bones: ['upperLegL', 'lowerLegL', 'footL'] },
  { label: 'Right leg', bones: ['upperLegR', 'lowerLegR', 'footR'] },
];

function validateCustom(x: unknown): x is CustomAnimation {
  if (!x || typeof x !== 'object') return false;
  const c = x as CustomAnimation;
  return typeof c.name === 'string' && typeof c.duration === 'number' && Array.isArray(c.keys) && c.keys.every((k) => typeof k.time === 'number' && typeof k.rotations === 'object' && Array.isArray(k.hipsOffset));
}

export function KeyframeEditor() {
  const custom = useSim((s) => s.custom);
  const sel = useSim((s) => s.selectedKey);
  const selectKey = useSim((s) => s.selectKey);
  const update = useSim((s) => s.updateKeyframe);
  const setCustom = useSim((s) => s.setCustom);
  const mode = useSim((s) => s.playback.mode);
  const setMode = useSim((s) => s.setMode);
  const key = custom.keys[Math.min(sel, custom.keys.length - 1)];
  const setRot = (bone: string, axis: number, v: number) => {
    const r = [...(key.rotations[bone] ?? [0, 0, 0])] as [number, number, number];
    r[axis] = v;
    update(sel, { rotations: { ...key.rotations, [bone]: r } });
  };
  return (
    <GlassPanel title="Keyframe Editor" icon={PenTool} testId="panel-keyframes">
      {mode !== 'custom' && (
        <button className="btn-neon mb-2 w-full rounded-xl py-2 text-[13px] font-semibold" onClick={() => setMode('custom')} data-testid="kf-switch-custom">
          Preview the Custom animation while editing
        </button>
      )}
      <div className="mb-2 flex items-center gap-2 text-[12.5px] text-mist">
        <label htmlFor="anim-name">Name</label>
        <input id="anim-name" className="flex-1 rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-white" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
      </div>
      <Slider label="Duration" value={custom.duration} min={Math.max(0.5, custom.keys[custom.keys.length - 1]?.time ?? 0.5)} max={20} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setCustom({ ...custom, duration: v })} testId="kf-duration" />
      <div className="no-scrollbar my-2 flex gap-1.5 overflow-x-auto">
        {custom.keys.map((k, i) => (
          <button
            key={i}
            data-testid={`kf-chip-${i}`}
            onClick={() => {
              selectKey(i);
              getEngine()?.seek(k.time);
            }}
            className={cx('shrink-0 rounded-lg border border-white/10 px-2.5 py-1 text-[12px] tabular-nums', i === sel ? 'is-active' : 'bg-black/30')}
          >
            #{i + 1} · {k.time.toFixed(2)}s
          </button>
        ))}
      </div>
      {key && (
        <>
          <Slider
            label="Key time"
            value={key.time}
            min={0}
            max={custom.duration}
            step={0.01}
            format={(v) => `${v.toFixed(2)} s`}
            onChange={(v) => update(sel, { time: v })}
            testId="kf-time"
          />
          {['X', 'Y', 'Z'].map((ax, i) => (
            <Slider key={ax} label={`Hips offset ${ax}`} value={key.hipsOffset[i]} min={-0.4} max={0.4} step={0.005} format={(v) => `${v.toFixed(3)} m`} onChange={(v) => update(sel, { hipsOffset: key.hipsOffset.map((x, j) => (j === i ? v : x)) as [number, number, number] })} />
          ))}
          {GROUPS.map((g) => (
            <details key={g.label} className="glass-soft mt-2 px-2 py-1" open={g.label === 'Right arm'}>
              <summary className="cursor-pointer py-1 text-[13px] font-medium">{g.label}</summary>
              {g.bones.map((b) => (
                <div key={b} className="mb-1">
                  <div className="text-[11.5px] font-semibold text-gold-soft">{b}</div>
                  {['Pitch', 'Yaw', 'Roll'].map((ax, i) => (
                    <Slider key={ax} label={ax} value={key.rotations[b]?.[i] ?? 0} min={-180} max={180} step={1} format={(v) => `${Math.round(v)}°`} onChange={(v) => setRot(b, i, v)} testId={`kf-${b}-${i}`} />
                  ))}
                </div>
              ))}
            </details>
          ))}
        </>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          className="btn-ghost flex items-center justify-center gap-1.5 rounded-xl py-2 text-[12.5px]"
          data-testid="kf-export"
          onClick={() => {
            const blob = new Blob([JSON.stringify(custom, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${custom.name.replace(/\W+/g, '-').toLowerCase() || 'animation'}.aiec-anim.json`;
            a.click();
          }}
        >
          <Download className="h-4 w-4" /> Export JSON
        </button>
        <label className="btn-ghost flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-[12.5px]">
          <Upload className="h-4 w-4" /> Import JSON
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            data-testid="kf-import"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const data = JSON.parse(await f.text());
                if (!validateCustom(data)) throw new Error('Not an AIEC animation file');
                const known = new Set<string>(BONE_NAMES);
                data.keys.forEach((k) => Object.keys(k.rotations).forEach((b) => !known.has(b) && delete k.rotations[b]));
                setCustom(data);
                setMode('custom');
                toast(`Imported “${data.name}”`);
              } catch (err) {
                toast(`Import failed: ${(err as Error).message}`, 'error');
              }
              e.target.value = '';
            }}
          />
        </label>
      </div>
    </GlassPanel>
  );
}
