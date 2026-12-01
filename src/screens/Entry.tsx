import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlayCircle, Cloud, Atom, Shirt, Camera, Clapperboard, ShieldCheck } from 'lucide-react';
import { Logo } from '../components/Chrome';
import { Viewport } from '../components/Viewport';
import { ensureEngine } from '../lib/engineHost';
import { useSim, useTelemetry } from '../state/store';
import { cloudConfigured, signInWithEmail } from '../lib/supabase';
import { toast } from '../components/Toast';

export function Splash() {
  const nav = useNavigate();
  const onboarded = useSim((s) => s.prefs.onboarded);
  const ready = useTelemetry((s) => s.ready);
  const error = useTelemetry((s) => s.engineError);
  const [minDone, setMinDone] = useState(false);
  useEffect(() => {
    ensureEngine();
    const t = setTimeout(() => setMinDone(true), 1300);
    const hard = setTimeout(() => nav(onboarded ? '/dashboard' : '/welcome', { replace: true }), 6000);
    return () => {
      clearTimeout(t);
      clearTimeout(hard);
    };
  }, [nav, onboarded]);
  useEffect(() => {
    if (minDone && (ready || error)) nav(onboarded ? '/dashboard' : '/welcome', { replace: true });
  }, [minDone, ready, error, nav, onboarded]);
  return (
    <div className="grid h-full place-items-center" data-testid="screen-splash">
      <div className="flex flex-col items-center gap-5">
        <div className="scale-150">
          <Logo />
        </div>
        <div className="text-center">
          <h1 className="font-display text-2xl font-bold">Motion Physics Simulator Pro</h1>
          <p className="text-sm text-mist">Initialising 3D engine, rigid bodies and cloth solver…</p>
        </div>
        <div className="h-1.5 w-56 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Loading">
          <div className={`h-full rounded-full bg-gradient-to-r from-neon to-gold transition-all duration-700 ${ready ? 'w-full' : minDone ? 'w-3/4' : 'w-1/3'}`} />
        </div>
      </div>
    </div>
  );
}

export function Welcome() {
  const nav = useNavigate();
  const setPrefs = useSim((s) => s.setPrefs);
  const [email, setEmail] = useState('');
  const start = () => {
    setPrefs({ onboarded: true });
    nav('/studio');
  };
  const features = [
    { icon: Atom, t: '10 live physics controls', d: 'Gravity, inertia, elasticity, damping and more — applied in real time.' },
    { icon: Shirt, t: 'Cloth simulation', d: 'Saree, lehenga, dress and sportswear with folds, wind and collisions.' },
    { icon: Camera, t: 'Cinematic camera', d: 'Preset views, 360° orbit, dolly, crane, tracking and handheld moves.' },
    { icon: Clapperboard, t: 'Timeline & export', d: 'Scrub, keyframe poses, record video and export GLB.' },
  ];
  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-4 overflow-y-auto px-4 pb-6 pt-[calc(var(--safe-top)+16px)] lg:flex-row lg:items-center" data-testid="screen-welcome">
      <div className="lg:w-[420px]">
        <Viewport className="h-[48dvh] min-h-[320px] lg:h-[72dvh]" toolbar={false} strip={false} />
      </div>
      <div className="flex-1 space-y-4">
        <Logo />
        <h1 className="font-display text-3xl font-bold leading-tight md:text-4xl">
          Real-time 3D motion & <span className="text-gold-grad">clothing physics</span>
        </h1>
        <p className="text-mist">Explore 12 motion modes on parametric adult avatars in full-coverage fashion and athletic wear. Everything runs on your device — no account needed.</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {features.map((f) => (
            <li key={f.t} className="glass flex gap-3 p-3">
              <f.icon className="h-6 w-6 shrink-0 text-neon-soft" />
              <div>
                <div className="text-sm font-semibold">{f.t}</div>
                <div className="text-[12.5px] text-mist">{f.d}</div>
              </div>
            </li>
          ))}
        </ul>
        <button data-testid="start-demo" onClick={start} className="btn-neon flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-base font-semibold">
          <PlayCircle className="h-5 w-5" /> Start demo — no sign-up
        </button>
        <div className="glass p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Cloud className="h-4 w-4 text-gold" /> Cloud sync (optional)
          </div>
          {cloudConfigured ? (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await signInWithEmail(email);
                  toast('Check your email for the sign-in link');
                } catch (err) {
                  toast((err as Error).message, 'error');
                }
              }}
            >
              <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm" />
              <button className="btn-ghost rounded-xl px-3 text-sm">Send link</button>
            </form>
          ) : (
            <p className="flex items-start gap-2 text-[12.5px] text-mist">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
              Not configured in this build — projects are saved on this device. See DEPLOYMENT.md to enable Supabase sync.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
