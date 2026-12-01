import { test, expect } from '@playwright/test';
import { openStudio, engineEval } from './helpers';

test('splash → welcome → demo studio without registration', async ({ page }) => {
  await page.goto('/#/');
  await expect(page.getByTestId('screen-splash')).toBeVisible();
  await expect(page.getByTestId('screen-welcome')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('start-demo').click();
  await expect(page.getByTestId('screen-studio')).toBeVisible();
  await expect(page.getByTestId('sim-canvas')).toBeVisible();
  await expect(page.getByTestId('live-badge')).toContainText('LIVE');
});

test('the 3D scene renders a character (non-empty frame)', async ({ page }) => {
  await openStudio(page);
  await page.waitForTimeout(1500);
  const stats = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="sim-canvas"]') as HTMLCanvasElement;
    const tmp = document.createElement('canvas');
    tmp.width = 64;
    tmp.height = 128;
    const ctx = tmp.getContext('2d')!;
    (window as any).__AIEC__.engine().render();
    ctx.drawImage(c, 0, 0, 64, 128);
    const d = ctx.getImageData(0, 0, 64, 128).data;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) bright++;
    return bright / (64 * 128);
  });
  expect(stats).toBeGreaterThan(0.02);
  const tris = await engineEval<number>(page, 'e.telemetry().triangles');
  expect(tris).toBeGreaterThan(5000);
});

test('every physics slider updates the running engine', async ({ page }) => {
  await openStudio(page);
  const tab = page.getByTestId('rtab-physics');
  if (await tab.isVisible()) await tab.click();
  else await page.getByTestId('mobile-tabs').getByText('Physics').click();
  const keys = ['gravity', 'motionSpeed', 'acceleration', 'elasticity', 'damping', 'inertia', 'clothFlexibility', 'fabricWeight', 'collisionSensitivity', 'motionSmoothing'];
  for (const k of keys) {
    const slider = page.getByTestId(`phys-${k}`).first();
    await slider.scrollIntoViewIfNeeded();
    const before = await engineEval<number>(page, `e.settings.physics.${k}`);
    const [min, max, step] = await slider.evaluate((el: HTMLInputElement) => [Number(el.min), Number(el.max), Number(el.step)]);
    const raw = before > min + 0.6 * (max - min) ? min + 0.2 * (max - min) : min + 0.8 * (max - min);
    const target = Number((Math.round((raw - min) / step) * step + min).toFixed(4));
    await slider.fill(String(target));
    await expect.poll(() => engineEval<number>(page, `e.settings.physics.${k}`), { message: k }).toBeCloseTo(target, 1);
    // the visible value box reflects the change too
    expect(await engineEval<number>(page, `s.physics.${k}`)).not.toBe(before);
  }
  // simulation still healthy after all changes
  const nan = await engineEval<boolean>(page, 'e.actor.garment.parts.some(p => p.sys.hasNaN())');
  expect(nan).toBe(false);
});

test('switching motion modes updates the character clip and props', async ({ page }) => {
  await openStudio(page);
  const tabs = page.getByTestId('mobile-tabs');
  if (await tabs.isVisible()) await tabs.getByText('Motion').click();
  const modes = ['idle', 'breathing', 'walking', 'running', 'jumping', 'dancing', 'stairs', 'bending', 'leaning', 'sitting', 'sleeping', 'custom'];
  for (const m of modes) {
    await page.getByTestId(`mode-${m}`).first().click();
    await expect.poll(() => engineEval<string>(page, 'e.actor.mode')).toBe(m);
    await page.waitForTimeout(250);
    const prop = await engineEval<string>(page, 'e.stage.prop');
    const expected = m === 'stairs' ? 'stairs' : m === 'sitting' ? 'chair' : m === 'sleeping' ? 'bed' : 'none';
    expect(prop, m).toBe(expected);
  }
  // walking moves the virtual floor
  await page.getByTestId('mode-walking').first().click();
  const d0 = await engineEval<number>(page, 'e.actor.distance');
  await page.waitForTimeout(1500);
  const d1 = await engineEval<number>(page, 'e.actor.distance');
  expect(d1).toBeGreaterThan(d0 + 0.2);
});

test('playback controls: pause, resume, restart, speeds, loop, scrub', async ({ page }) => {
  await openStudio(page, { playback: { mode: 'dancing', playing: true, loop: true, rate: 1 } });
  const time = () => engineEval<number>(page, 'e.actor.time');
  await page.getByTestId('tr-play').click(); // pause
  await expect(page.getByTestId('live-badge')).toContainText('PAUSED');
  const t0 = await time();
  await page.waitForTimeout(700);
  expect(Math.abs((await time()) - t0)).toBeLessThan(1e-6);
  await page.getByTestId('tr-play').click(); // resume
  await page.waitForTimeout(700);
  expect(await time()).not.toBeCloseTo(t0, 3);
  await page.getByTestId('tr-restart').click();
  expect(await time()).toBeLessThan(0.5);
  for (const r of [0.25, 0.5, 2, 1]) {
    await page.getByTestId(`rate-${r}`).click();
    expect(await engineEval<number>(page, 'e.settings.playback.rate')).toBe(r);
  }
  const tabs = page.getByTestId('mobile-tabs');
  if (await tabs.isVisible()) await tabs.getByText('Timeline').click();
  await page.getByTestId('kf-loop').click();
  expect(await engineEval<boolean>(page, 'e.settings.playback.loop')).toBe(false);
  await page.getByTestId('kf-loop').click();
  await page.getByTestId('tr-play').click(); // pause for deterministic scrub
  const scrub = page.getByTestId('scrubber');
  await scrub.scrollIntoViewIfNeeded();
  await scrub.fill('2');
  await expect.poll(time).toBeGreaterThan(1.9);
  await page.getByTestId('tr-forward').click();
  await expect.poll(time).toBeGreaterThan(2.4);
});

test('camera views, orbit and zoom controls work', async ({ page }) => {
  await openStudio(page);
  for (const v of ['side', 'rear', 'closeup', 'wide', 'low', 'front']) {
    await page.getByTestId(`view-${v}`).click();
    expect(await engineEval<string>(page, 'e.cameraRig.params.view')).toBe(v);
  }
  await page.getByTestId('tb-orbit').click();
  expect(await engineEval<boolean>(page, 'e.cameraRig.params.orbit')).toBe(true);
  await page.getByTestId('tb-orbit').click();
  const before = await engineEval<number>(page, 'e.cameraRig.camera.position.length()');
  await page.getByTestId('tb-zoom-in').click();
  await page.getByTestId('tb-zoom-in').click();
  await page.waitForTimeout(1200);
  const after = await engineEval<number>(page, 'e.cameraRig.camera.position.length()');
  expect(after).toBeLessThan(before);
});

test('clothing presets rebuild the simulated garment', async ({ page }) => {
  await openStudio(page);
  const tab = page.getByTestId('rtab-clothing');
  if (await tab.isVisible()) await tab.click();
  else await page.getByTestId('mobile-tabs').getByText('Cloth').click();
  for (const g of ['dress', 'sportswear', 'lehenga', 'saree']) {
    await page.getByTestId(`garment-${g}`).first().click();
    await expect.poll(() => engineEval<string>(page, 'e.actor.garment.kind')).toBe(g);
  }
  await page.getByTestId('cloth-movement').first().click();
  expect(await engineEval<boolean>(page, 'e.settings.clothing.movement')).toBe(false);
});
