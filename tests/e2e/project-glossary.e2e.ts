import type { Page } from '@playwright/test';
import { addTerms, GLOSSARY_FILE, type GlossaryFile } from '../../src/domain/projectGlossary';
import { glossaryFileText, glossaryTexts, projectFiles } from '../../src/testing/projectSeed';
import {
  clickInHeader,
  enterKey,
  expect,
  goToGlossary,
  mockElevenLabs,
  ok,
  openApp,
  projectField,
  run,
  test,
  TONE_WAV,
  useProjectFolder,
  type FolderFiles,
} from './helpers';

// Phase 51 (D97): a project is chosen on Setup, and its glossary, a file in its folder, is used and changed by everyone.

const ROOT = 'Hearing at home';
const NAME = 'Hearing at home 2026';
const COPY = 'describe-glossary-LAPTOP.json';

const withGlossary = (terms: string[], more: FolderFiles = {}): FolderFiles => ({
  ...projectFiles([]),
  [GLOSSARY_FILE]: glossaryFileText(terms),
  ...more,
});
const termTexts = (page: Page) => page.locator('li.chip .chip-term');
const runButton = (page: Page) => page.getByRole('button', { name: 'Run' });
const sentTerms = (body = '') =>
  [...body.matchAll(/name="keyterms"\r\n\r\n(.*)\r\n/g)].map((match) => match[1]);

async function add(page: Page, terms: string) {
  await page.getByLabel('Add terms').fill(terms);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}

/** Chooses the project from its folder on Setup, and goes on to its glossary. */
async function openGlossary(page: Page) {
  await openApp(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(projectField(page).getByRole('option', { selected: true })).toHaveText(NAME);
  await goToGlossary(page);
  await expect(page.getByText(`Shared with everyone in “${NAME}”.`)).toBeVisible();
}

const rescan = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test("the project's terms are sent, and a new one is saved in its folder", async ({ page }) => {
  const folder = await useProjectFolder(page, { [ROOT]: withGlossary(['Oticon']) });
  const requests = await mockElevenLabs(page, () => ok());
  await openGlossary(page);
  await expect(termTexts(page)).toHaveText(['Oticon']);
  await add(page, 'Demant, oticon');
  await expect
    .poll(() => glossaryTexts(folder.files(ROOT)[GLOSSARY_FILE]))
    .toEqual(['Oticon', 'Demant']);

  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
  expect(sentTerms(requests[0]?.body)).toEqual(['Oticon', 'Demant']);

  // Add to project offers the same one.
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await expect(page.getByRole('dialog', { name: `Add to ${NAME}` })).toBeVisible();
});

test("a colleague's term arrives while another is being edited, and both are kept", async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: withGlossary(['Oticn', 'Philips']) });
  await openGlossary(page);
  await page.getByRole('button', { name: 'Edit term Oticn' }).click();
  const box = page.getByRole('textbox', { name: 'Edit term' });
  await box.fill('Oticon');

  const now = JSON.parse(folder.files(ROOT)[GLOSSARY_FILE]!) as GlossaryFile;
  const theirs = addTerms(now.terms, ['Widex'], Date.now()).entries;
  await folder.put(ROOT, GLOSSARY_FILE, glossaryFileText(theirs));
  await rescan(page);
  await expect(page.getByRole('button', { name: 'Edit term Widex' })).toBeVisible();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('Oticon');
  await box.press('Enter');
  await expect(termTexts(page)).toHaveText(['Oticon', 'Philips', 'Widex']);
  await expect
    .poll(() => glossaryTexts(folder.files(ROOT)[GLOSSARY_FILE]))
    .toEqual(['Oticon', 'Philips', 'Widex']);
});

test("a colleague's own version of the term being edited takes its place, and the edit goes on", async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: withGlossary(['Oticon', 'Philips']) });
  await openGlossary(page);
  await page.getByRole('button', { name: 'Edit term Oticon' }).click();
  const box = page.getByRole('textbox', { name: 'Edit term' });
  await box.fill('Oticon A');

  const now = JSON.parse(folder.files(ROOT)[GLOSSARY_FILE]!) as GlossaryFile;
  const at = '2026-10-02T09:00:00.000Z';
  const theirs = [
    { id: 'theirs', text: 'Oticon', at },
    { id: 'new', text: 'Widex', at },
  ];
  await folder.put(ROOT, GLOSSARY_FILE, glossaryFileText([...now.terms, ...theirs]));
  await rescan(page);
  await expect(page.getByRole('button', { name: 'Edit term Widex' })).toBeVisible();
  // Chromium blurs an input that is taken out of the page, and blur saves: the field must be the same one.
  await expect(box).toBeFocused();
  await page.keyboard.type('/S');
  await expect(box).toHaveValue('Oticon A/S');
  await box.press('Enter');
  await expect(termTexts(page)).toHaveText(['Philips', 'Oticon A/S', 'Widex']);
  await expect
    .poll(() => glossaryTexts(folder.files(ROOT)[GLOSSARY_FILE]))
    .toEqual(['Philips', 'Oticon A/S', 'Widex']);
});

test("OneDrive's conflict copy is merged, and stays in the folder", async ({ page }) => {
  const folder = await useProjectFolder(page, {
    [ROOT]: withGlossary(['Oticon'], { [COPY]: glossaryFileText(['Widex']) }),
  });
  await openGlossary(page);
  await expect(termTexts(page)).toHaveText(['Oticon', 'Widex']);
  await page.getByRole('button', { name: 'Delete term Oticon' }).click();
  await expect.poll(() => glossaryTexts(folder.files(ROOT)[GLOSSARY_FILE])).toEqual(['Widex']);
  expect(folder.files(ROOT)[COPY]).toBeDefined();
});

test('No project starts blank and sends no terms; the project keeps its own', async ({ page }) => {
  const folder = await useProjectFolder(page, { [ROOT]: withGlossary(['Oticon']) });
  const requests = await mockElevenLabs(page, () => ok());
  await openGlossary(page);
  await page.getByRole('button', { name: 'Back' }).click();
  await projectField(page).selectOption({ label: 'No project' });
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('A glossary is optional')).toBeVisible();
  await expect(termTexts(page)).toHaveCount(0);

  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
  expect(sentTerms(requests[0]?.body)).toEqual([]);
  expect(glossaryTexts(folder.files(ROOT)[GLOSSARY_FILE])).toEqual(['Oticon']);
});

test('in a new browser session, Next asks for access to the chosen project', async ({ page }) => {
  const folder = await useProjectFolder(page, { [ROOT]: withGlossary(['Oticon']) });
  await openGlossary(page);
  await folder.setPermission('prompt');
  await page.reload();
  await openApp(page);
  await enterKey(page);
  await page.locator('input[type="file"]').setInputFiles(TONE_WAV);
  await expect(page.getByText('00:00:05')).toBeVisible();

  // Nothing is chosen, so nothing is sent by accident.
  await expect(projectField(page)).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await projectField(page).selectOption({ label: NAME });
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(termTexts(page)).toHaveText(['Oticon']);
});

test('when access ends, Run waits until the project is open again', async ({ page }) => {
  const folder = await useProjectFolder(page, { [ROOT]: withGlossary(['Oticon']) });
  await openGlossary(page);
  await expect(runButton(page)).toBeEnabled();
  await folder.setPermission('prompt');
  await rescan(page);
  const open = page.getByRole('button', { name: `Open “${NAME}”` });
  await expect(open).toBeVisible();
  await expect(termTexts(page)).toHaveCount(0);
  await expect(runButton(page)).toBeDisabled();
  await open.click();
  await expect(termTexts(page)).toHaveText(['Oticon']);
  await expect(runButton(page)).toBeEnabled();
});

test('going straight to Glossary, without a choice, shows no list and Run waits', async ({
  page,
}) => {
  await useProjectFolder(page, { [ROOT]: withGlossary(['Oticon']) });
  await openApp(page);
  await enterKey(page);
  await clickInHeader(page, 'Glossary');
  await expect(page.getByLabel('Add terms')).toHaveCount(0);
  await expect(page.getByText('Choose a project, or No project.')).toBeVisible();
  await expect(runButton(page)).toBeDisabled();
});
