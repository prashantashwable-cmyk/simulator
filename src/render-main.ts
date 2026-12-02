import { ShotRenderer, type ShotRenderOptions } from './cinema/render/ShotRenderer';
import type { MovieProject } from './cinema/types';
import { characterFingerprint } from './engine/avatar/characters';

/**
 * Render-node entry point (render.html). Driven by the studio render farm
 * through Playwright: load(project, shotId, options) then frame(i) per frame.
 */
const canvas = document.getElementById('c') as HTMLCanvasElement;
let renderer: ShotRenderer | null = null;

const api = {
  ready: true,
  load(project: MovieProject, shotId: string, opts: ShotRenderOptions) {
    renderer ??= new ShotRenderer(canvas);
    const info = renderer.load(project, shotId, opts);
    const cast = renderer.castFingerprints().map((c) => ({ id: c.id, fingerprint: characterFingerprint(c.spec) }));
    return { ...info, cast };
  },
  frame(i: number) {
    if (!renderer) throw new Error('load() first');
    return renderer.renderFrame(i);
  },
  skip(i: number) {
    if (!renderer) throw new Error('load() first');
    renderer.skipTo(i);
    return true;
  },
  async exportGLB(project: MovieProject, shotId: string, opts: ShotRenderOptions) {
    renderer ??= new ShotRenderer(canvas);
    renderer.load(project, shotId, opts);
    const buf = new Uint8Array(await renderer.exportGLB());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  },
  still(u: number) {
    if (!renderer) throw new Error('load() first');
    return renderer.still(u);
  },
};

(window as unknown as { __AIEC_RENDER__: typeof api }).__AIEC_RENDER__ = api;
