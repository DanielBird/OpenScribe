import type { Page } from '@playwright/test';
import { projectFiles, summaryFileText, summaryPath } from '../../src/testing/projectSeed';
import {
  enterProject,
  expect,
  expectTheme,
  openApp,
  openHome,
  openSettings,
  reloadApp,
  test,
  useProjectFolder,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// The theme (Phase 52): Settings' three choices, with Windows light and dark, and what leaves a dark page: a printed
// page and copied text, both as in light. Dark's contrast is checked in a11y.e2e.ts.

/** `--color-text` in each theme. */
const LIGHT_TEXT = 'rgb(31, 35, 40)';
const DARK_TEXT = 'rgb(230, 234, 239)';

const choice = (page: Page, name: 'System' | 'Light' | 'Dark') =>
  page.getByRole('group', { name: 'Appearance' }).getByRole('radio', { name });

for (const windows of ['light', 'dark'] as const) {
  const other = windows === 'light' ? 'dark' : 'light';

  test(`with Windows ${windows}: Light at first, and only System follows Windows`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: windows });
    await openHome(page);
    await expectTheme(page, 'light');
    await openSettings(page);
    await expect(choice(page, 'Light')).toBeChecked();

    await choice(page, 'Dark').check();
    await expectTheme(page, 'dark');
    await choice(page, 'Light').check();
    await expectTheme(page, 'light');

    await choice(page, 'System').check();
    await expectTheme(page, windows);
    await page.emulateMedia({ colorScheme: other });
    await expectTheme(page, other);
  });
}

test('the choice is there after a reload, and Clear saved data goes back to Light', async ({
  page,
}) => {
  await openApp(page);
  await openSettings(page);
  await choice(page, 'Dark').check();
  await page.getByRole('button', { name: 'Back' }).click();
  await reloadApp(page);
  await expectTheme(page, 'dark');

  await openSettings(page);
  await expect(choice(page, 'Dark')).toBeChecked();
  await page.getByRole('button', { name: 'Clear saved data…' }).click();
  const confirm = page.getByRole('dialog', { name: 'Clear saved data?' });
  await confirm.getByRole('button', { name: 'Clear' }).click();
  await expect(confirm).toBeHidden();
  await expect(choice(page, 'Light')).toBeChecked();
  await expectTheme(page, 'light');

  await page.getByRole('button', { name: 'Back' }).click();
  await reloadApp(page);
  await expectTheme(page, 'light');
});

test('a dark page is printed as in light', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openHome(page);
  await openSettings(page);
  for (const name of ['Dark', 'System'] as const) {
    await choice(page, name).check();
    await expectTheme(page, 'dark');
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('body')).toHaveCSS('color', LIGHT_TEXT);
    await expectTheme(page, 'light');
    await page.emulateMedia({ media: 'screen' });
    await expectTheme(page, 'dark');
  }
});

/** Presses Ctrl+C and returns what is on the clipboard. A headless browser has its own, not Windows'. */
async function copy(page: Page): Promise<{ text: string; html: string }> {
  await page.keyboard.press('Control+c');
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type: string) => (await item!.getType(type)).text();
    return { text: (await read('text/plain')).trim(), html: await read('text/html') };
  });
}

test('text copied from a dark page has the light colours, and the page stays dark', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const doc = translated(germanSession(7));
  await useProjectFolder(page, {
    'Hearing at home': { ...projectFiles([doc]), [summaryPath(doc)]: summaryFileText(doc) },
  });
  const expectStillDark = async () => {
    await expect(page.locator('html')).not.toHaveAttribute('data-copying');
    await expectTheme(page, 'dark');
  };
  await openHome(page);
  await openSettings(page);
  await choice(page, 'Dark').check();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeFocused();

  // Home's tile has a colour that fades when the theme changes: it mustn't be copied as it is at the start of the fade.
  const tile = page.getByRole('button', { name: 'Transcribe' });
  await expect(tile).toHaveCSS('transition-property', /(^|, )color\b/);
  await tile
    .getByText('Transcribe', { exact: true })
    .evaluate((el) => document.getSelection()!.selectAllChildren(el));
  const faded = await copy(page);
  expect(faded.text).toBe('Transcribe');
  expect(faded.html).toContain(`color: ${LIGHT_TEXT}`);
  expect(faded.html).not.toContain(DARK_TEXT);
  await expectStillDark();

  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await page.getByRole('listbox').getByRole('option').first().click();
  const words = 'The respondent describes their routine and what gets in the way.';
  await page.getByText(words, { exact: true }).click({ clickCount: 3 });
  const passage = await copy(page);
  expect(passage.text).toBe(words);
  expect(passage.html).toContain(`color: ${LIGHT_TEXT}`);
  expect(passage.html).toContain('background-color: rgb(255, 255, 255)');
  expect(passage.html).not.toContain(DARK_TEXT);
  await expectStillDark();

  // The summary editor writes its own, without any colour.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Summary' });
  await editor.getByText(words, { exact: true }).click({ clickCount: 3 });
  const edited = await copy(page);
  expect(edited.text).toBe(words);
  expect(edited.html).toContain('data-pm-slice');
  expect(edited.html).not.toContain('color');
  await expectStillDark();
});
