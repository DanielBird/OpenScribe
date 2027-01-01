import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import JSZip from 'jszip';
import { projectFiles, transcriptPath } from '../../src/testing/projectSeed';
import {
  enterProject,
  expect,
  fixture,
  goToGlossary,
  mockElevenLabs,
  ok,
  openApp,
  openHome,
  reloadApp,
  run,
  test,
  useProjectFolder,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// Delete turns on Output (DECISIONS D77): tick them, confirm, and they are gone for good.

const turns = (page: Page) => page.locator('li.turn');
const texts = (page: Page) => page.locator('li.turn .text').allTextContents();
const bin = (page: Page) => page.getByRole('button', { name: 'Delete turns…' });
const box = (page: Page, i: number) => turns(page).nth(i).getByRole('checkbox');
const deleteButton = (page: Page, n: number) =>
  page.getByRole('button', { name: `Delete ${n} ${n === 1 ? 'turn' : 'turns'}`, exact: true });
const dialog = (page: Page, n: number) =>
  page.getByRole('dialog', { name: `Delete ${n} ${n === 1 ? 'turn' : 'turns'}?` });

async function transcribe(page: Page, fixture = 'three-speakers-en', count = 8) {
  await mockElevenLabs(page, () => ok(0, fixture));
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(turns(page)).toHaveCount(count);
}

test('a range is ticked with Shift, deleted, and stays gone after a reload and in the Word file', async ({
  page,
}, testInfo) => {
  await transcribe(page);
  const before = await texts(page);
  await bin(page).click();
  await box(page, 1).click();
  // Anywhere in the cell above the name, not only on the box.
  const cell = (await turns(page).nth(3).locator('.select-cell').boundingBox())!;
  await page.mouse.move(cell.x + 10, cell.y + cell.height / 2);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up('Shift');
  for (const [i, on] of [false, true, true, true, false].entries()) {
    await expect(box(page, i)).toBeChecked({ checked: on });
  }
  await expect(box(page, 3)).toBeFocused();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');

  await deleteButton(page, 3).click();
  await expect(dialog(page, 3).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog(page, 3).getByRole('button', { name: 'Delete' }).click();
  const after = before.filter((_, i) => i < 1 || i > 3);
  expect(await texts(page)).toEqual(after);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);
  await expect(bin(page)).toBeFocused();

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .docx' }).click();
  const path = testInfo.outputPath('transcript.docx');
  await (await downloading).saveAs(path);
  const zip = await JSZip.loadAsync(readFileSync(path));
  const xml = await zip.file('word/document.xml')!.async('string');
  expect(xml.match(/\d\d:\d\d:\d\d/g)!.length).toBeGreaterThanOrEqual(after.length);
  for (const gone of before.slice(1, 4)) expect(xml).not.toContain(gone);

  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(turns(page)).toHaveCount(after.length);
  expect(await texts(page)).toEqual(after);
});

/** A conversation, one turn for each text, between two speakers in turn. */
function conversation(said: string[]): string {
  const words = said.flatMap((text, turn) =>
    text.split(' ').flatMap((word, i) => {
      const start = turn * 5 + i * 0.4;
      const speaker_id = `speaker_${turn % 2}`;
      return [
        { text: word, start, end: start + 0.3, type: 'word', speaker_id, logprob: 0 },
        {
          text: ' ',
          start: start + 0.3,
          end: start + 0.4,
          type: 'spacing',
          speaker_id,
          logprob: 0,
        },
      ];
    }),
  );
  const whole = JSON.parse(fixture('two-speakers-short')) as Record<string, unknown>;
  const text = words.map((w) => w.text).join('');
  return JSON.stringify({ ...whole, language_code: 'eng', text, words });
}

test('Select Fillers ticks the turns that only say "Yeah." or the like, and deletes nothing itself', async ({
  page,
}) => {
  const said = [
    'We moved here in spring.',
    'Mm-hmm.',
    'It was a long winter.',
    'Yeah, okay.',
    'Did you like it?',
    'Yes, very much.',
    'Okay.',
  ];
  await mockElevenLabs(page, async () => ({ status: 200, body: conversation(said) }));
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(turns(page)).toHaveCount(said.length);

  await bin(page).click();
  const selectFillers = page.getByRole('button', { name: 'Select Fillers' });
  await selectFillers.click();
  for (const [i, on] of [false, true, false, true, false, false, true].entries()) {
    await expect(box(page, i)).toBeChecked({ checked: on });
  }
  await expect(turns(page)).toHaveCount(said.length);
  // Just left of Cancel.
  const left = (await selectFillers.boundingBox())!;
  const right = (await page.getByRole('button', { name: 'Cancel' }).boundingBox())!;
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);

  // One that should stay is unticked first.
  await box(page, 3).click();
  await deleteButton(page, 2).click();
  await dialog(page, 2).getByRole('button', { name: 'Delete' }).click();
  await expect(turns(page)).toHaveCount(5);
  expect((await texts(page)).map((t) => t.trim())).toEqual(
    said.filter((_, i) => i !== 1 && i !== 6),
  );
});

test('Cancel deletes nothing, and one turn must stay', async ({ page }) => {
  await transcribe(page, 'two-speakers-short', 5);
  await bin(page).click();
  await expect(page.getByRole('button', { name: 'Delete turns', exact: true })).toBeDisabled();
  await box(page, 0).click();
  await deleteButton(page, 1).click();
  await page.keyboard.press('Escape');
  await expect(dialog(page, 1)).toBeHidden();
  await expect(box(page, 0)).toBeChecked();

  await box(page, 4).click({ modifiers: ['Shift'] });
  await expect(deleteButton(page, 5)).toBeDisabled();
  await expect(page.getByText('Keep at least one turn')).toBeVisible();

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(turns(page)).toHaveCount(5);
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);
});

test('the keyboard ticks a range and deletes it, and a speaker with no turns left goes', async ({
  page,
}) => {
  await transcribe(page, 'two-speakers-short', 5);
  await expect(page.locator('.speaker-panel .row')).toHaveCount(2);
  await bin(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  // Speaker 1 has turns 1, 3 and 5. All but the second go, so only Speaker 2 is left.
  await box(page, 0).focus();
  await page.keyboard.press('Space');
  await box(page, 4).focus();
  await page.keyboard.press('Shift+Space');
  await expect(deleteButton(page, 5)).toBeDisabled();
  await box(page, 1).focus();
  await page.keyboard.press('Space');
  await deleteButton(page, 4).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page, 4)).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');

  await expect(turns(page)).toHaveCount(1);
  await expect(turns(page).locator('.speaker')).toHaveText('Speaker 2');
  await expect(page.locator('.speaker-panel .row')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Name for Speaker 2' })).toBeVisible();
});

for (const width of [1280, 375]) {
  test(`the checkboxes move no text when they appear (${width}px wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await transcribe(page);
    // Against the list, as the row of actions may wrap differently on a narrow window.
    const places = () =>
      page.locator('ol.turn-list').evaluate((list) => {
        const top = list.getBoundingClientRect().y;
        return [...list.querySelectorAll('.speaker, .text')].map((el) => {
          const { x, y, width: w, height } = el.getBoundingClientRect();
          return [x, y - top, w, height].map((n) => Math.round(n * 10) / 10);
        });
      });
    const before = await places();
    await bin(page).click();
    await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(8);
    expect(await places()).toEqual(before);
    // Nothing is drawn over anything else, or past the window's edge.
    const first = turns(page).first();
    const check = (await box(page, 0).boundingBox())!;
    const time = (await first.locator('.timestamp').boundingBox())!;
    expect(check.x).toBeGreaterThanOrEqual(0);
    expect(check.x + check.width).toBeLessThan(time.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}

test('in a project, the file keeps nothing of a deleted turn, in German or English', async ({
  page,
}) => {
  const ROOT = 'Hearing at home';
  const doc = translated(germanSession(1));
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([doc]) });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await page.getByRole('listbox').getByRole('option').first().click();
  await page.getByRole('button', { name: 'Open transcript' }).click();
  await expect(turns(page)).toHaveCount(doc.turns.length);

  const gone = doc.turns[1]!;
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await bin(page).click();
  await box(page, 1).click();
  await deleteButton(page, 1).click();
  await expect(dialog(page, 1)).toContainText('The English is deleted too.');
  await expect(dialog(page, 1)).toContainText(/The transcript in the project .+ changes too\./);
  await dialog(page, 1).getByRole('button', { name: 'Delete' }).click();
  await expect(turns(page)).toHaveCount(doc.turns.length - 1);
  await page.getByRole('button', { name: /^Original/ }).click();
  await expect(turns(page)).toHaveCount(doc.turns.length - 1);

  const file = () => folder.files(ROOT)[transcriptPath(doc)]!;
  await expect.poll(file).not.toContain(gone.text);
  expect(file()).not.toContain(doc.translations.en!.texts[gone.id]!);
  expect(file()).toContain(doc.turns[0]!.text);
});
