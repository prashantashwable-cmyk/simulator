import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Image, Video, Box, FileJson, Film, Square, Settings as SettingsIcon, User, Trash2, Info, HardDrive } from 'lucide-react';
import { GlassPanel, Segmented, Toggle, Unavailable } from '../components/ui';
import { Viewport } from '../components/Viewport';
import { Engine } from '../engine/Engine';
import { downloadBlob, getEngine } from '../lib/engineHost';
import { useSim, useTelemetry } from '../state/store';
import { snapshotState } from '../lib/projects';
import { toast } from '../components/Toast';
import { cloudConfigured, currentUser, signOut } from '../lib/supabase';
import { EffectsPanel } from '../components/Panels';

export function ExportScreen() {
  const [duration, setDuration] = useState<'5' | '10' | '20' | '30'>('10');
  const [recording, setRecording] = useState(false);
  const [left, setLeft] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  const mime = typeof window !== 'undefined' ? Engine.pickRecorderMime() : null;
  const res = useTelemetry((s) => s.t?.resolution ?? [0, 0]);

  useEffect(() => () => window.clearInterval(timer.current), []);

  const stop = async () => {
    window.clearInterval(timer.current);
    const e = getEngine();
    if (!e || !e.isRecording) return;
    const blob = await e.stopRecording();
    setRecording(false);
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    downloadBlob(blob, `aiec-motion-${Date.now()}.${ext}`);
    toast(`Video saved (${(blob.size / 1e6).toFixed(1)} MB, ${ext.toUpperCase()})`);
  };

  const start = () => {
    const e = getEngine();
    if (!e) return;
    try {
      e.startRecording(30);
      setRecording(true);
      const total = Number(duration);
      setLeft(total);
      const t0 = performance.now();
      timer.current = window.setInterval(() => {
        const remain = total - (performance.now() - t0) / 1000;
        setLeft(Math.max(0, Math.ceil(remain)));
        if (remain <= 0) stop();
      }, 200);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  return (
    <div className="mx-auto grid max-w-[1200px] gap-3 px-2 py-3 md:px-4 lg:grid-cols-[380px_1fr]" data-testid="screen-export">
      <div className="space-y-3">
        <h1 className="px-1 font-display text-2xl font-bold">Export Settings</h1>
        <Viewport className="h-[50dvh] min-h-[320px]" strip={false} />
      </div>
      <div className="space-y-3 lg:pt-10">
        <GlassPanel title="Snapshot" icon={Image}>
          <p className="mb-2 text-[13px] text-mist">PNG of the live viewport at its drawing-buffer size ({res[0]}×{res[1]}).</p>
          <button
            data-testid="export-png"
            className="btn-neon rounded-xl px-4 py-2 text-sm font-semibold"
            onClick={async () => {
              const e = getEngine();
              if (!e) return;
              downloadBlob(await e.snapshot(), `aiec-snapshot-${Date.now()}.png`);
              toast('Snapshot saved');
            }}
          >
            Save PNG
          </button>
        </GlassPanel>
        <GlassPanel title="Record video" icon={Video}>
          {mime ? (
            <>
              <p className="mb-2 text-[13px] text-mist">
                Records the live viewport at 30 FPS as <b className="text-white">{mime.includes('mp4') ? 'MP4 (H.264)' : 'WebM'}</b> — the format depends on your browser.
              </p>
              <div className="mb-2 flex items-center gap-2 text-[12.5px] text-mist">
                Length
                <Segmented
                  className="flex-1"
                  value={duration}
                  onChange={setDuration}
                  options={[
                    { value: '5', label: '5 s' },
                    { value: '10', label: '10 s' },
                    { value: '20', label: '20 s' },
                    { value: '30', label: '30 s' },
                  ]}
                />
              </div>
              {recording ? (
                <button data-testid="export-stop" onClick={stop} className="btn-ghost flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold">
                  <Square className="h-4 w-4 fill-neon text-neon" /> Stop ({left}s)
                </button>
              ) : (
                <button data-testid="export-record" onClick={start} className="btn-neon rounded-xl px-4 py-2 text-sm font-semibold">
                  Start recording
                </button>
              )}
            </>
          ) : (
            <Unavailable>This browser does not support MediaRecorder canvas capture. Use the Cinematic Studio render pipeline for MP4 output.</Unavailable>
          )}
        </GlassPanel>
        <GlassPanel title="3D model (GLB)" icon={Box}>
          <p className="mb-2 text-[13px] text-mist">Exports the rigged avatar with the current motion as a glTF animation clip. Simulated cloth is exported in its current shape (cloth dynamics are not baked).</p>
          <button
            data-testid="export-glb"
            className="btn-neon rounded-xl px-4 py-2 text-sm font-semibold"
            onClick={async () => {
              try {
                const blob = await getEngine()!.exportGLB();
                downloadBlob(blob, `aiec-avatar-${Date.now()}.glb`);
                toast(`GLB exported (${(blob.size / 1e6).toFixed(1)} MB)`);
              } catch (err) {
                toast(`GLB export failed: ${(err as Error).message}`, 'error');
              }
            }}
          >
            Export GLB
          </button>
        </GlassPanel>
        <GlassPanel title="Project file" icon={FileJson}>
          <button
            data-testid="export-json"
            className="btn-ghost rounded-xl px-4 py-2 text-sm"
            onClick={() => downloadBlob(new Blob([JSON.stringify({ name: 'AIEC scene', createdAt: Date.now(), updatedAt: Date.now(), thumbnail: '', state: snapshotState(useSim.getState()) }, null, 2)], { type: 'application/json' }), `aiec-scene-${Date.now()}.aiec.json`)}
          >
            Download scene JSON
          </button>
        </GlassPanel>
        <GlassPanel title="Cinematic 1080×2160 MP4" icon={Film}>
          <p className="mb-2 text-[13px] text-mist">Deterministic 24 FPS H.264/H.265 renders with 48 kHz audio are produced by the AIEC Cinematic Studio pipeline (Node + headless Chromium + FFmpeg).</p>
          <Link to="/cinema" className="btn-ghost inline-block rounded-xl px-4 py-2 text-sm">
            Open Cinematic Studio
          </Link>
        </GlassPanel>
      </div>
    </div>
  );
}

export function SettingsScreen() {
  const prefs = useSim((s) => s.prefs);
  const setPrefs = useSim((s) => s.setPrefs);
  const resetAll = useSim((s) => s.resetAll);
  const t = useTelemetry((s) => s.t);
  const [user, setUser] = useState<string | null>(null);
  useEffect(() => {
    currentUser().then((u) => setUser(u?.email ?? null));
  }, []);
  return (
    <div className="mx-auto max-w-3xl space-y-3 px-3 py-3" data-testid="screen-settings">
      <h1 className="font-display text-2xl font-bold">User Settings</h1>
      <GlassPanel title="Profile" icon={User}>
        <label className="flex items-center gap-2 text-[13px] text-mist">
          Display name
          <input data-testid="display-name" value={prefs.displayName} onChange={(e) => setPrefs({ displayName: e.target.value })} className="flex-1 rounded-lg border border-white/15 bg-black/40 px-2 py-1.5 text-white" placeholder="Optional" />
        </label>
        <p className="mt-2 text-[12px] text-mist">
          {cloudConfigured ? (user ? `Signed in as ${user}.` : 'Demo mode — not signed in.') : 'Demo mode — cloud accounts are not configured in this build.'}
          {user && (
            <button className="ml-2 text-neon-soft underline" onClick={() => signOut().then(() => setUser(null))}>
              Sign out
            </button>
          )}
        </p>
      </GlassPanel>
      <GlassPanel title="Preferences" icon={SettingsIcon}>
        <Toggle label="Show FPS counter" checked={prefs.showFps} onChange={(v) => setPrefs({ showFps: v })} testId="pref-fps" />
        <Toggle label="Haptic feedback" checked={prefs.haptics} onChange={(v) => setPrefs({ haptics: v })} testId="pref-haptics" />
        <Toggle label="Reduce UI motion" checked={prefs.reduceMotion} onChange={(v) => setPrefs({ reduceMotion: v })} testId="pref-reduce" />
        <div className="mt-1 flex items-center gap-2 text-[13px] text-mist">
          Units
          <Segmented className="flex-1" value={prefs.units} onChange={(v) => setPrefs({ units: v })} options={[{ value: 'metric', label: 'Metric' }, { value: 'imperial', label: 'Imperial' }]} />
        </div>
      </GlassPanel>
      <EffectsPanel />
      <GlassPanel title="Storage & reset" icon={HardDrive}>
        <div className="flex flex-wrap gap-2">
          <button
            data-testid="reset-all"
            className="btn-ghost flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm"
            onClick={() => {
              if (confirm('Reset all simulation settings to defaults? Saved projects are kept.')) {
                resetAll();
                toast('Settings reset');
              }
            }}
          >
            <Trash2 className="h-4 w-4" /> Reset all settings
          </button>
          <button
            className="btn-ghost rounded-xl px-3 py-2 text-sm"
            onClick={() => {
              setPrefs({ onboarded: false });
              toast('Welcome screen will show next launch');
            }}
          >
            Show welcome again
          </button>
        </div>
      </GlassPanel>
      <GlassPanel title="About" icon={Info}>
        <dl className="grid grid-cols-2 gap-1 text-[12.5px]">
          <dt className="text-mist">Version</dt>
          <dd>2.0.0 (MVP build)</dd>
          <dt className="text-mist">Renderer</dt>
          <dd>Three.js WebGL · {t?.resolution.join('×')}</dd>
          <dt className="text-mist">Rigid bodies</dt>
          <dd>Rapier 0.21 ({t?.rapier ?? '…'})</dd>
          <dt className="text-mist">Cloth / hair</dt>
          <dd>AIEC PBD solver · {t?.particles ?? 0} particles</dd>
          <dt className="text-mist">Draw calls</dt>
          <dd>{t?.drawCalls ?? 0}</dd>
        </dl>
      </GlassPanel>
    </div>
  );
}
