import { test, expect } from '@playwright/test';
import { openStudio, engineEval } from './helpers';

const SCREENS: [string, string][] = [
  ['/dashboard', 'screen-dashboard'],
  ['/characters', 'screen-characters'],
  ['/studio', 'screen-studio'],
  ['/motions', 'screen-motions'],
  ['/physics', 'screen-physics'],
  ['/clothing', 'screen-clothing'],
  ['/camera', 'screen-camera'],
  ['/timeline', 'screen-timeline'],
  ['/presets', 'screen-presets'],
  ['/projects', 'screen-projects'],
  ['/export', 'screen-export'],
  ['/settings', 'screen-settings'],
  ['/more', 'screen-more'],
  ['/cinema', 'screen-cinema'],
];

test('all screens render and keep the same engine instance', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openStudio(page);
  await page.evaluate(() => ((window as any).__engineRef = (window as any).__AIEC__.engine()));
  for (const [path, id] of SCREENS) {
    await page.goto(`/#${path}`);
    await expect(page.getByTestId(id)).toBeVisible();
  }
  expect(await page.evaluate(() => (window as any).__engineRef === (window as any).__AIEC__.engine())).toBe(true);
  expect(errors).toEqual([]);
});

test('character selection swaps the avatar', async ({ page }) => {
  await openStudio(page);
  await page.goto('/#/characters');
  await page.getByTestId('charcard-kiran').click();
  await expect.poll(() => engineEval<string>(page, 'e.actor.spec.id')).toBe('kiran');
  await expect.poll(() => engineEval<string>(page, 'e.actor.garment.kind')).toBe('sportswear');
});

test('quick presets apply physics + motion', async ({ page }) => {
  await openStudio(page);
  await page.goto('/#/presets');
  await page.getByTestId('preset-running').first().click();
  await expect.poll(() => engineEval<string>(page, 'e.actor.mode')).toBe('running');
  await page.getByTestId('preset-slowMotion').first().click();
  expect(await engineEval<number>(page, 'e.settings.playback.rate')).toBe(0.25);
});

test('projects: save, list, open and delete (offline storage)', async ({ page }) => {
  await openStudio(page);
  await page.goto('/#/projects');
  await page.getByTestId('project-name').fill('E2E project');
  await page.getByTestId('project-save').click();
  await expect(page.getByTestId('project-list')).toContainText('E2E project');
  await page.getByTestId('project-open').first().click();
  await expect(page.getByTestId('screen-studio')).toBeVisible();
  await page.goto('/#/projects');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('project-delete').first().click();
  await expect(page.getByTestId('projects-empty')).toBeVisible();
});

test('exports: PNG snapshot and GLB model download', async ({ page }) => {
  await openStudio(page);
  await page.goto('/#/export');
  const [png] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-png').click()]);
  expect(png.suggestedFilename()).toMatch(/\.png$/);
  const [glb] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-glb').click()]);
  expect(glb.suggestedFilename()).toMatch(/\.glb$/);
  const path = await glb.path();
  const fs = await import('node:fs');
  const head = fs.readFileSync(path!).subarray(0, 4).toString('ascii');
  expect(head).toBe('glTF');
});

test('keyframe capture builds a custom animation', async ({ page }) => {
  await openStudio(page, { playback: { mode: 'dancing', playing: true, loop: true, rate: 1 } });
  const tabs = page.getByTestId('mobile-tabs');
  if (await tabs.isVisible()) await tabs.getByText('Timeline').click();
  await page.getByTestId('kf-add').click();
  await page.waitForTimeout(400);
  await page.getByTestId('kf-add').click();
  const n = await engineEval<number>(page, 's.custom.keys.length');
  expect(n).toBe(2);
  await page.goto('/#/timeline');
  await page.getByTestId('kf-switch-custom').click();
  await expect.poll(() => engineEval<string>(page, 'e.actor.mode')).toBe('custom');
  expect(await engineEval<number>(page, 'e.actor.duration')).toBeGreaterThanOrEqual(1);
});

test('cinematic studio: plan a movie and render a real storyboard in the browser', async ({ page }) => {
  await openStudio(page);
  await page.goto('/#/cinema');
  await page.getByTestId('movie-duration').fill('1');
  await page.getByTestId('movie-generate').click();
  await expect(page.getByTestId('project-header')).toContainText('scenes');
  await page.getByTestId('cinema-tabs').getByText('Screenplay').click();
  await expect(page.getByTestId('screenplay')).toContainText('FADE IN:');
  await page.getByTestId('cinema-tabs').getByText('Shots').click();
  await expect(page.getByTestId('shot-list')).toContainText('establishing');
  await page.getByTestId('cinema-tabs').getByText('Storyboard').click();
  await page.getByTestId('storyboard-render').click();
  await expect.poll(() => page.locator('[data-testid="storyboard-grid"] img').count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  await page.getByTestId('storyboard-render').click();
});
