import { Engine } from '../engine/Engine';
import { CAMERA_VIEWS } from '../engine/types';
import { selectEngineSettings, useSim, useTelemetry } from '../state/store';

/**
 * Owns the single Engine instance and its canvas for the lifetime of the app.
 * Screens "borrow" the canvas through <Viewport/> so the simulation keeps its
 * state when navigating (no reloads, no lost cloth state).
 */

let engine: Engine | null = null;
let canvas: HTMLCanvasElement | null = null;
let initPromise: Promise<Engine | null> | null = null;
let attachedTo: HTMLElement | null = null;
let thumbTimer: number | undefined;
let filmTimer: number | undefined;

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function getEngine() {
  return engine;
}

export function ensureEngine(): Promise<Engine | null> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!webglAvailable()) {
      useTelemetry.setState({ engineError: 'WebGL is not available on this device or browser. The 3D studio needs WebGL 2 (or WebGL 1) with hardware acceleration enabled.' });
      return null;
    }
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'block h-full w-full touch-none outline-none';
      canvas.setAttribute('data-testid', 'sim-canvas');
      canvas.tabIndex = 0;
      engine = new Engine(canvas, { interactive: true });
      engine.onTelemetry((t) => useTelemetry.setState({ t }));
      engine.cameraRig.onUserControl = () => undefined;
      await engine.init(selectEngineSettings(useSim.getState()));
      useSim.subscribe((s) => engine?.update(selectEngineSettings(s)));
      // regenerate the timeline filmstrip when the motion changes
      let lastKey = '';
      useSim.subscribe((s) => {
        const key = `${s.playback.mode}|${s.characterId}|${s.bodyType}|${JSON.stringify(s.custom)}|${s.physics.gravity}`;
        if (key !== lastKey) {
          lastKey = key;
          scheduleFilmstrip();
        }
      });
      scheduleFilmstrip();
      useTelemetry.setState({ ready: true });
      // read-only debug handle used by the e2e suite and for support diagnostics
      (window as unknown as { __AIEC__: unknown }).__AIEC__ = {
        engine: () => engine,
        state: () => useSim.getState(),
        telemetry: () => useTelemetry.getState().t,
      };
      return engine;
    } catch (e) {
      console.error(e);
      useTelemetry.setState({ engineError: e instanceof Error ? e.message : String(e) });
      return null;
    }
  })();
  return initPromise;
}

function scheduleFilmstrip() {
  window.clearTimeout(filmTimer);
  filmTimer = window.setTimeout(() => {
    if (!engine) return;
    try {
      useTelemetry.setState({ film: engine.filmstrip(12) });
    } catch (e) {
      console.warn('filmstrip failed', e);
    }
  }, 400);
}

export function refreshThumbnails() {
  if (!engine || !attachedTo) return;
  try {
    useTelemetry.setState({ thumbs: engine.viewThumbnails([...CAMERA_VIEWS]) });
  } catch (e) {
    console.warn('thumbnails failed', e);
  }
}

/** Mount the shared canvas inside `el`; returns a detach function. */
export function attachViewport(el: HTMLElement): () => void {
  let disposed = false;
  let ro: ResizeObserver | null = null;
  ensureEngine().then((eng) => {
    if (disposed || !eng || !canvas) return;
    el.appendChild(canvas);
    attachedTo = el;
    const fit = () => {
      const r = el.getBoundingClientRect();
      eng.resize(r.width, r.height);
    };
    fit();
    ro = new ResizeObserver(fit);
    ro.observe(el);
    window.clearInterval(thumbTimer);
    refreshThumbnails();
    thumbTimer = window.setInterval(refreshThumbnails, 3000);
  });
  return () => {
    disposed = true;
    ro?.disconnect();
    if (canvas && canvas.parentElement === el) el.removeChild(canvas);
    if (attachedTo === el) {
      attachedTo = null;
      window.clearInterval(thumbTimer);
    }
  };
}

export async function toggleFullscreen(el: HTMLElement | null) {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await (el ?? document.documentElement).requestFullscreen();
  } catch {
    /* fullscreen not permitted (e.g. iOS Safari for non-video) */
  }
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
