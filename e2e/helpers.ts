import { expect, type Page } from '@playwright/test';

export async function openStudio(page: Page, extraState: Record<string, unknown> = {}) {
  await page.addInitScript((extra) => {
    localStorage.setItem('aiec-sim-v1', JSON.stringify({ state: { prefs: { onboarded: true, haptics: false, showFps: true }, quality: 'low', ...extra }, version: 1 }));
  }, extraState);
  await page.goto('/#/studio');
  await expect(page.getByTestId('screen-studio')).toBeVisible();
  await page.waitForFunction(() => !!(window as any).__AIEC__?.engine()?.actor, null, { timeout: 60_000 });
}

export const engineEval = <T>(page: Page, fn: string) => page.evaluate(`(() => { const A = window.__AIEC__; const e = A.engine(); const s = A.state(); const t = A.telemetry(); return (${fn}); })()`) as Promise<T>;

/** Fraction of non-background pixels in the canvas (renders something?) */
export async function canvasCoverage(page: Page) {
  const buf = await page.getByTestId('sim-canvas').screenshot();
  return buf.length;
}
