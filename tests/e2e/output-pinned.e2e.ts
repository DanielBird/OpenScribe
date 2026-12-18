import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, goToGlossary, mockElevenLabs, ok, openApp, run, test, TONE_WAV } from './helpers';

// Output's title block: the recording's name and the actions stay under the top row while the transcript scrolls, and
// the details between them go.

const SHORT = 'P07 home visit.wav';
const TWO_LINES = 'P07 home visit with the audiologist and family.wav';
const LONG = `${'A very long recording name '.repeat(6)}end.wav`;

async function transcribe(page: Page, recording: string): Promise<void> {
  copyFileSync(TONE_WAV, recording);
  await mockElevenLabs(page, () => ok(0, 'thirty-two-speakers'));
  await openApp(page);
  await goToGlossary(page, recording);
  await run(page);
  await expect(page.locator('li.turn')).toHaveCount(32);
}

const scrollTo = (page: Page, y: number) => page.evaluate((top) => window.scrollTo(0, top), y);
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);
const pageHeight = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight);

async function edges(locator: Locator): Promise<{ top: number; bottom: number }> {
  const box = (await locator.boundingBox())!;
  return { top: box.y, bottom: box.y + box.height };
}

for (const [width, recording] of [
  [1280, SHORT],
  [600, SHORT],
  [600, TWO_LINES],
  [375, SHORT],
] as const) {
  const lines = recording === TWO_LINES ? 'a name of two lines' : 'the name';
  test(`${lines} and the actions are pinned, and the details go (${width}px wide)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 700 });
    await transcribe(page, testInfo.outputPath(recording));
    const name = page.getByRole('heading', { level: 2, name: recording });
    const details = page.locator('.title-block .meta');
    const actions = page.locator('.title-block > .actions');
    const block = page.locator('.title-block');

    expect(Math.round((await name.boundingBox())!.height)).toBe(recording === TWO_LINES ? 62 : 38);
    await scrollTo(page, 0);
    await expect(details).toHaveCSS('opacity', '1');
    const height = await pageHeight(page);
    const topRow = await edges(page.locator('.app-header'));
    const rest = { name: await edges(name), actions: await edges(actions) };
    expect(rest.actions.top).toBeGreaterThan(rest.name.bottom);

    // At first they move with the page, and the details fade.
    await scrollTo(page, 15);
    expect((await edges(name)).top).toBeCloseTo(rest.name.top - 15, 0);
    expect((await edges(actions)).top).toBeCloseTo(rest.actions.top - 15, 0);
    await expect
      .poll(() => details.evaluate((el) => Number(getComputedStyle(el).opacity)))
      .toBeLessThan(0.9);

    for (const y of [150, 600, 100_000]) {
      await scrollTo(page, y);
      const row = await edges(page.locator('.app-header'));
      // The top row never moves.
      expect(row).toEqual(topRow);
      const pinned = await edges(name);
      expect(pinned.top).toBeCloseTo(row.bottom, 0);
      // Beside the name, or under it on a narrow window.
      expect((await edges(actions)).top).toBeCloseTo(
        width > 640 ? pinned.top : pinned.bottom + 8,
        0,
      );
      await expect(details).toHaveCSS('opacity', '0');
    }
    // Nothing changes size on the way, so the transcript doesn't jump.
    expect(await pageHeight(page)).toBe(height);

    // The actions take focus without scrolling the page, and a turn reached by keyboard isn't under them.
    // A speaker's list opened just below them closes without moving the page.
    const speaker = page.locator('li.turn').nth(20).locator('.speaker');
    const below = (await edges(block)).bottom + 6;
    await speaker.evaluate((el, to) => {
      window.scrollBy(0, el.getBoundingClientRect().top - to);
    }, below);
    const y = await scrolled(page);
    const place = (await speaker.boundingBox())!;
    await page.mouse.click(place.x + 10, place.y + 8);
    await expect(page.locator('option:focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('option:focus')).toHaveCount(0);
    expect(await scrolled(page)).toBe(y);

    await scrollTo(page, 900);
    const edit = page.getByRole('button', { name: 'Edit text' });
    await edit.focus();
    expect(await scrolled(page)).toBe(900);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
    const boxes = page.locator('li.turn textarea');
    await boxes.nth(20).focus();
    await boxes.nth(2).focus();
    expect((await edges(boxes.nth(2))).top).toBeGreaterThanOrEqual((await edges(block)).bottom);

    await scrollTo(page, 0);
    await expect(details).toHaveCSS('opacity', '1');
    expect((await edges(name)).top).toBeCloseTo(rest.name.top, 0);
  });
}

test('a name of many lines scrolls away, and only the actions stay', async ({ page }) => {
  // A short temp folder keeps the full path under Windows' 260-character limit.
  const dir = mkdtempSync(join(tmpdir(), 'describe-'));
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await transcribe(page, join(dir, LONG));
    await scrollTo(page, 900);
    const row = await edges(page.locator('.app-header'));
    expect((await edges(page.locator('.title-block > .actions'))).top).toBeCloseTo(row.bottom, 0);
    expect((await edges(page.locator('.title-block .file-name'))).bottom).toBeLessThan(row.bottom);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('in a low window nothing is pinned under the top row', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await transcribe(page, testInfo.outputPath(SHORT));
  await scrollTo(page, 600);
  expect((await edges(page.locator('.title-block'))).bottom).toBeLessThan(0);
});
