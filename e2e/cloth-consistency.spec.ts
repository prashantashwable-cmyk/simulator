import { expect, test, type Browser, type TestInfo } from '@playwright/test';
import { openStudio } from './helpers';

/**
 * Screenshot + measurement test: the same dance must look the same whether it is
 * played at 0.25x (slow motion), 1x or 2x on a 30 fps device.
 *
 * The engine's own loop is stopped and frames are stepped by hand, so every run
 * reaches exactly the same simulated times. At each checkpoint the canvas is
 * attached as a screenshot and the garment particles are compared with the 1x run.
 *
 * Measured on the dancing saree (RMS particle distance to the 1x run, cm):
 *   original PBD solver   0.25x: 3.9 / 4.0 / 4.6   2x@30fps: 10.0 / 10.9 / 11.6
 *   XPBD + swept colliders 0.25x: 1.7 / 2.0 / 2.9  2x@30fps:  2.4 /  2.8 /  3.3
 */

const CHECKPOINTS = [0.4, 1.2, 2.4]; // simulated seconds; multiples of 1/15 so every run lands exactly
const RUNS = [
  { label: '0.25x@60fps', real: 1 / 60, rate: 0.25, maxRmsCm: 3.5 },
  { label: '1x@60fps', real: 1 / 60, rate: 1, maxRmsCm: 0 },
  { label: '2x@30fps', real: 1 / 30, rate: 2, maxRmsCm: 4.5 },
];

type Shot = { t: number; parts: number[][] };

async function simulate(browser: Browser, testInfo: TestInfo, run: (typeof RUNS)[number]): Promise<Shot[]> {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: 760, height: 1400 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  await openStudio(page, { quality: 'high', playback: { mode: 'dancing', playing: true, loop: true, rate: run.rate } });
  await page.evaluate(() => {
    const s = (window as any).__AIEC__.state();
    s.setEffects({ grain: 0 });
    s.setCamera({ follow: false, view: 'front' });
  });
  await page.waitForTimeout(800); // let startup filmstrip / thumbnail jobs finish
  await page.evaluate(() => {
    const A = (window as any).__AIEC__;
    const e = A.engine();
    const s = A.state();
    for (let i = 1; i < 5000; i++) {
      clearInterval(i);
      clearTimeout(i);
    }
    cancelAnimationFrame(e.raf); // we advance time ourselves
    // deterministic start: pose at t=0, freshly built garment, no leftover motion state
    e.seek(0);
    const kind = s.clothing.kind;
    s.setClothing({ kind: kind === 'saree' ? 'dress' : 'saree' });
    A.state().setClothing({ kind });
    e.simTime = 0;
    const a = e.actor;
    a.hipsPrev.set(0, 0, 0);
    a.hipsVel.set(0, 0, 0);
    a.timeScale = a.targetScale;
    a.action.timeScale = a.targetScale;
    a.lastSpeed = 0;
    a.frameAccel = 0;
    e.finishedFlag = false;
    e.resetCamera();
  });
  const shots: Shot[] = [];
  for (const t of CHECKPOINTS) {
    const parts = await page.evaluate(
      ({ real, t }) => {
        const e = (window as any).__AIEC__.engine();
        const render = e.render;
        e.render = () => undefined;
        const simStep = real * e.settings.playback.rate;
        while (e.simTime + simStep * 0.5 < t) e.frame(real);
        e.render = render;
        e.render();
        return e.actor.garment.parts.map((p: any) => Array.from(p.sys.pos as Float32Array));
      },
      { real: run.real, t },
    );
    await testInfo.attach(`${run.label} at ${t}s`, { body: await page.getByTestId('sim-canvas').screenshot(), contentType: 'image/png' });
    shots.push({ t, parts });
  }
  await context.close();
  return shots;
}

function rmsCm(a: number[][], b: number[][]) {
  let s = 0;
  let n = 0;
  for (let p = 0; p < a.length; p++)
    for (let i = 0; i < a[p].length; i += 3) {
      const dx = a[p][i] - b[p][i];
      const dy = a[p][i + 1] - b[p][i + 1];
      const dz = a[p][i + 2] - b[p][i + 2];
      s += dx * dx + dy * dy + dz * dz;
      n++;
    }
  return Math.sqrt(s / n) * 100;
}

test('cloth looks the same at 0.25x slow motion, 1x and 2x playback', async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'physics only; one browser profile is enough');
  test.setTimeout(240_000);
  const results = new Map<string, Shot[]>();
  for (const run of RUNS) results.set(run.label, await simulate(browser, testInfo, run));
  const ref = results.get('1x@60fps')!;
  for (const run of RUNS) {
    if (run.label === '1x@60fps') continue;
    const shots = results.get(run.label)!;
    const errs = shots.map((s, k) => rmsCm(s.parts, ref[k].parts));
    console.log(`${run.label}: cloth RMS vs 1x = ${errs.map((e) => e.toFixed(2)).join(' / ')} cm`);
    for (const e of errs) expect(e).toBeLessThan(run.maxRmsCm);
  }
});
