import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import JSZip from 'jszip';
import { expect, goToGlossary, mockElevenLabs, ok, openApp, reloadApp, run, test } from './helpers';

// The speaker's name in each turn is a drop-down of the transcript's speakers (DECISIONS D69). A speaker's circle under
// Speakers goes to their first turn (D71). Speakers given the same name can be merged (D72).

const turn = (page: Page, i: number) => page.locator('li.turn').nth(i);
const speakerName = (page: Page, i: number) => turn(page, i).locator('.speaker');
const nameButton = (page: Page, i: number, name: string) =>
  turn(page, i).getByRole('button', { name, exact: true });
const speakerList = (page: Page, time: string) =>
  page.getByRole('combobox', { name: `Speaker at ${time}` });

async function transcribe(page: Page, fixture = 'two-speakers-short', turns = 5) {
  await mockElevenLabs(page, () => ok(0, fixture));
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(page.locator('li.turn')).toHaveCount(turns);
}

test('a click on the name opens the speakers, and the one chosen is saved and exported', async ({
  page,
}, testInfo) => {
  await transcribe(page);
  await page.getByRole('textbox', { name: 'Name for Speaker 2' }).fill('Dr. Schmidt');

  await nameButton(page, 0, 'Speaker 1').click();
  await expect(page.getByRole('option')).toHaveText(['Speaker 1', 'Dr. Schmidt']);
  await page.getByRole('option', { name: 'Dr. Schmidt' }).click();
  await expect(speakerList(page, '00:00:00')).toBeFocused();

  // Only that turn changes, and the Speakers panel counts it.
  await expect(page.locator('li.turn .speaker')).toHaveText([
    'Dr. Schmidt',
    'Dr. Schmidt',
    'Speaker 1',
    'Dr. Schmidt',
    'Speaker 1',
  ]);
  await expect(page.locator('.speaker-panel .count')).toHaveText(['2 turns', '3 turns']);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .docx' }).click();
  const path = testInfo.outputPath('transcript.docx');
  await (await downloading).saveAs(path);
  const xml = await (
    await JSZip.loadAsync(readFileSync(path))
  )
    .file('word/document.xml')!
    .async('string');
  expect(xml.match(/Dr\. Schmidt: /g)).toHaveLength(3);

  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(speakerName(page, 0)).toHaveText('Dr. Schmidt');
});

test('the keyboard opens the list, chooses, and Escape leaves the speaker as it was', async ({
  page,
}) => {
  await transcribe(page);
  await nameButton(page, 1, 'Speaker 2').focus();
  await page.keyboard.press('Enter');
  const list = speakerList(page, '00:00:03');
  await expect(page.getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(list).toBeFocused();
  await expect(speakerName(page, 1)).toHaveText('Speaker 2');

  // The list is still there after Escape, so it opens again from the same place.
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(speakerName(page, 1)).toHaveText('Speaker 1');
  await expect(list).toBeFocused();
});

test('opening the list moves nothing, and works while editing text', async ({ page }) => {
  await transcribe(page, 'three-speakers-en', 8);
  const places = () =>
    page
      .locator('li.turn .speaker, li.turn .text')
      .evaluateAll((els) =>
        els.map((el) => [el.getBoundingClientRect().x, el.getBoundingClientRect().y]),
      );
  await page.getByRole('button', { name: 'Edit text' }).click();
  const before = await places();
  await nameButton(page, 0, 'Speaker 1').click();
  await expect(page.getByRole('option')).toHaveCount(3);
  expect(await places()).toEqual(before);
  await page.getByRole('option', { name: 'Speaker 3' }).click();
  await expect(speakerName(page, 0)).toHaveText('Speaker 3');
  await expect(page.getByRole('textbox', { name: 'Speaker 3, 00:00:00' })).toBeVisible();
});

/** Where each line of the name in turn `i` is, and each line of the open list's current option. */
async function textPlaces(page: Page, i: number) {
  return turn(page, i).evaluate((li) => {
    const lines = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].map((r) => [r.x, r.y, r.width].map(Math.round));
    };
    return {
      name: lines(li.querySelector('.speaker')!),
      option: lines(li.querySelector('option:checked')!),
    };
  });
}

for (const width of [1280, 375]) {
  test(`the list opens with the current speaker exactly on the name (${width}px wide)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 420 });
    await transcribe(page, 'three-speakers-en', 8);
    await page
      .getByRole('textbox', { name: 'Name for Speaker 2' })
      .fill('Dr. Margarethe Schmidt-Petersen, Copenhagen');

    // Speaker 2, whose name wraps, then Speaker 3: in the middle of the window, then so near its top that the list
    // is cut off there. The page stays where it is.
    for (const [i, y] of [
      [1, 200],
      [2, 200],
      [2, 70],
    ] as const) {
      const name = speakerName(page, i);
      await name.evaluate((el, to) => {
        window.scrollBy(0, el.getBoundingClientRect().top - to);
      }, y);
      const scrollY = await page.evaluate(() => window.scrollY);
      const place = (await name.boundingBox())!;

      // Once on the button, once on the select that has replaced it.
      for (let time = 0; time < 2; time++) {
        await page.mouse.click(place.x + 25, place.y + 8);
        await expect(page.locator('option:focus')).toHaveCount(1);
        const places = await textPlaces(page, i);
        expect(places.name.length).toBeGreaterThan(0);
        expect(places.option).toEqual(places.name);
        expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
        await page.keyboard.press('Escape');
        await expect(page.locator('option:focus')).toHaveCount(0);
      }
    }
  });
}

test("a speaker's circle goes to their first turn, by mouse and keyboard, again and again", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await transcribe(page, 'three-speakers-en', 8);
  const circle = page.getByRole('button', { name: 'Go to first turn of Speaker 3' });
  const names = await page.locator('li.turn .speaker').allTextContents();
  const index = names.findIndex((name) => name.trim() === 'Speaker 3');
  expect(index).toBeGreaterThan(0);
  const first = turn(page, index);
  /** The tint before the turn: 1 until it fades. */
  const tint = () => first.evaluate((el) => Number(getComputedStyle(el, '::before').opacity));

  // Nothing is under the pointer but the circle, also just outside what is drawn (24px in all).
  const box = (await circle.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y - 4);
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(page.locator('li.turn.is-revealed')).toHaveCount(1);
  expect(await tint()).toBe(1);
  await expect.poll(tint, { timeout: 5000 }).toBe(0);

  // The same one again, by keyboard: it is tinted again.
  await circle.focus();
  await page.keyboard.press('Enter');
  await expect(first).toBeFocused();
  expect(await tint()).toBeGreaterThan(0);
  await expect(first).toBeInViewport({ ratio: 1 });

  // While editing text too, and editing goes on.
  await page.getByRole('button', { name: 'Edit text' }).click();
  await circle.click();
  await expect(first).toBeFocused();
  await expect(first.getByRole('textbox')).toBeVisible();
});

// --- Merging speakers with the same name (D72) ------------------------------------------------------

const nameField = (page: Page, i: number) =>
  page.getByRole('textbox', { name: `Name for Speaker ${i}` });
const turnNames = async (page: Page) =>
  (await page.locator('li.turn .speaker').allTextContents()).map((name) => name.trim());
const turnColors = (page: Page) =>
  page
    .locator('li.turn')
    .evaluateAll((els) =>
      els.map((el) => (el as HTMLElement).style.getPropertyValue('--turn-color')),
    );

test('speakers given the same name are merged, undone, merged by keyboard, saved and exported', async ({
  page,
}, testInfo) => {
  await transcribe(page, 'three-speakers-en', 8);
  const names = await turnNames(page);
  const colors = await turnColors(page);
  const panelNames = () =>
    page
      .locator('.speaker-panel input')
      .evaluateAll((els) =>
        els.map((el) => (el as HTMLInputElement).value || (el as HTMLInputElement).placeholder),
      );
  const merge = page.getByRole('button', { name: 'Merge 2 speakers named Anna' });
  const undo = page.getByRole('button', { name: 'Undo merging Anna' });

  await nameField(page, 1).fill('Anna');
  await expect(merge).toHaveCount(0);
  await nameField(page, 2).pressSequentially('anna');
  await merge.click();

  // Speakers 1 and 2 are Anna, in her colour. Speaker 3 keeps name and colour.
  const isAnna = (name: string) => name !== 'Speaker 3';
  const annaColor = colors[names.indexOf('Speaker 1')]!;
  const mergedNames = names.map((name) => (isAnna(name) ? 'Anna' : name));
  expect(await turnNames(page)).toEqual(mergedNames);
  expect(await turnColors(page)).toEqual(
    names.map((name, i) => (isAnna(name) ? annaColor : colors[i])),
  );
  expect(await panelNames()).toEqual(['Anna', 'Speaker 3']);
  await expect(page.locator('.transcript-header')).toContainText('2 speakers');
  await expect(nameField(page, 1)).toBeFocused();
  await expect(merge).toHaveCount(0);

  await undo.click();
  expect(await panelNames()).toEqual(['Anna', 'anna', 'Speaker 3']);
  expect(await turnColors(page)).toEqual(colors);

  // From the field, Tab goes to the icon.
  await nameField(page, 2).focus();
  await page.keyboard.press('Tab');
  await expect(merge).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await panelNames()).toEqual(['Anna', 'Speaker 3']);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .docx' }).click();
  const path = testInfo.outputPath('transcript.docx');
  await (await downloading).saveAs(path);
  const zip = await JSZip.loadAsync(readFileSync(path));
  const xml = await zip.file('word/document.xml')!.async('string');
  expect(xml.match(/Anna: /g)).toHaveLength(names.filter(isAnna).length);
  expect(xml).toContain('Anna, Speaker 3');

  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('li.turn')).toHaveCount(8);
  expect(await turnNames(page)).toEqual(mergedNames);
  expect((await turnColors(page))[names.indexOf('Speaker 3')]).toBe(
    colors[names.indexOf('Speaker 3')],
  );
  await expect(undo).toHaveCount(0);
});

for (const width of [1280, 600, 375, 320]) {
  test(`the merge icon moves no field and fits the window (${width}px wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await transcribe(page, 'three-speakers-en', 8);
    const fields = () =>
      page.locator('.speaker-panel input').evaluateAll((els) =>
        els.map((el) => {
          const { x, y, width: w } = el.getBoundingClientRect();
          return [x, y, w];
        }),
      );
    const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
    const widthBefore = await pageWidth();
    await nameField(page, 1).fill('Anna');
    for (const i of [2, 3]) {
      const before = await fields();
      await nameField(page, i).fill('Anna');
      const icon = page.getByRole('button', { name: `Merge ${i} speakers named Anna` });
      await expect(icon).toBeInViewport({ ratio: 1 });
      expect(await fields()).toEqual(before);
      const box = (await icon.boundingBox())!;
      const [x, y] = before[i - 1]!;
      expect(box.x).toBeGreaterThan(x!);
      expect(Math.abs(box.y - y!)).toBeLessThan(40);
    }
    expect(await pageWidth()).toBe(widthBefore);
  });
}
