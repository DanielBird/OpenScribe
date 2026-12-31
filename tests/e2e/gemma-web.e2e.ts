import { projectFiles } from '../../src/testing/projectSeed';
import {
  enterProject,
  expect,
  goToGlossary,
  mockElevenLabs,
  ok,
  openApp,
  openHome,
  openSettings,
  run,
  test,
  useProjectFolder,
} from './helpers';

// Phase 40: Gemma runs only in the desktop app. The HTML file offers it nowhere: no Settings band, no This computer in
// the Translate dialog, and no entry in the project model list.

test('Settings has no Gemma band, and About says nothing of it', async ({ page }) => {
  await openHome(page);
  await openSettings(page);
  await expect(
    page.getByRole('heading', { level: 2, name: 'Analyse on this computer' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download Gemma' })).toHaveCount(0);
  await expect(page.getByText('Gemma')).toHaveCount(0);
});

test('the Translate dialog has no Gemma', async ({ page }) => {
  await mockElevenLabs(page, () => ok());
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await page.getByRole('button', { name: 'Translate to English' }).click();
  const dialog = page.getByRole('dialog', { name: 'Translate to English' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(3);
  await expect(dialog.getByRole('radio', { name: 'This computer' })).toHaveCount(0);
  await expect(dialog).not.toContainText('Gemma');
});

test('the project model list has no Gemma', async ({ page }) => {
  await useProjectFolder(page, { 'Hearing at home': projectFiles([]) });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();
  const options = page.getByRole('combobox', { name: 'Model' }).locator('option');
  await expect(options).toHaveText([
    'Sonnet 5.5',
    'Opus 5.5',
    'Gemini 4 Hydrogen',
    'Gemini 4 Carbon',
    'Sonnet 5.5 in Foundry',
    'Opus 5.5 in Foundry',
  ]);
});
