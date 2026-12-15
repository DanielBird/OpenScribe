import { projectFiles, summaryFileText, summaryPath } from '../../src/testing/projectSeed';
import {
  enterProject,
  expect,
  goToGlossary,
  mockElevenLabs,
  ok,
  openApp,
  openHome,
  openSettings,
  reloadApp,
  run,
  setSavedEngine,
  test,
  useProjectFolder,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// Phase 42: Microsoft Foundry is only in the desktop app. The HTML file offers it nowhere, not even for a choice saved in
// this browser's storage. It opens what the desktop app made with it.

test('Settings has no Microsoft Foundry band, and About says nothing of it', async ({ page }) => {
  await openHome(page);
  await openSettings(page);
  await expect(page.getByRole('heading', { level: 2, name: 'API keys' })).toBeVisible();
  await expect(page.getByText(/Foundry|Microsoft/)).toHaveCount(0);
});

test('the Translate dialog offers Claude and Gemini only', async ({ page }) => {
  await page.addInitScript(() => {
    const foundry = { resource: 'contoso', deployments: { 'claude-sonnet-5-5': '' } };
    localStorage.setItem(
      'describe.v1.prefs',
      JSON.stringify({ translationProvider: 'foundry', foundry }),
    );
    sessionStorage.setItem('describe.v1.key.foundry', '"test-key"');
  });
  await mockElevenLabs(page, () => ok());
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await page.getByRole('button', { name: 'Translate to English' }).click();
  const dialog = page.getByRole('dialog', { name: 'Translate to English' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await expect(dialog.getByRole('radio', { name: 'Claude' })).toBeChecked();
  await expect(dialog).not.toContainText('Foundry');
});

test('the project model list has no Foundry models, not even a saved one', async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = { projectModel: 'foundry:claude-opus-5-5' };
    localStorage.setItem('describe.v1.prefs', JSON.stringify(prefs));
  });
  await useProjectFolder(page, { 'Hearing at home': projectFiles([]) });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Sessions/ })).toBeVisible();
  const model = page.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveValue('claude-sonnet-5-5');
  const options = model.locator('option');
  await expect(options).toHaveText([
    'Sonnet 5.5',
    'Opus 5.5',
    'Gemini 4 Hydrogen',
    'Gemini 4 Carbon',
  ]);
});

test('Setup offers no engine, and asks for the ElevenLabs key', async ({ page }) => {
  await page.addInitScript(() => {
    const foundry = { resource: 'contoso', deployments: { 'claude-sonnet-5-5': '' } };
    localStorage.setItem(
      'describe.v1.prefs',
      JSON.stringify({ transcriptionEngine: 'foundry', foundry }),
    );
    sessionStorage.setItem('describe.v1.key.foundry', '"test-key"');
  });
  await openApp(page);
  await expect(page.getByRole('heading', { level: 2, name: 'API key' })).toBeVisible();
  await expect(page.getByText('Add your ElevenLabs API key in Settings.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Transcribe with' })).toHaveCount(0);
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText(/Foundry|Microsoft/)).toHaveCount(0);
});

test('a transcript made with Microsoft Foundry opens on Output and names it', async ({ page }) => {
  await mockElevenLabs(page, () => ok());
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
  const engine = { provider: 'foundry', model: 'MAI-Transcribe-2.5' };
  await expect.poll(() => setSavedEngine(page, engine)).toBe(true);

  await reloadApp(page);
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Output' })).toBeFocused();
  await expect(page.locator('li.turn').first()).toBeVisible();
  await expect(page.locator('.transcript-header')).toContainText(
    'Microsoft Foundry MAI-Transcribe-2.5',
  );
});

test('a session summary made with Claude in Foundry opens and names its model', async ({
  page,
}) => {
  const doc = translated(germanSession(7));
  await useProjectFolder(page, {
    'Hearing at home': {
      ...projectFiles([doc]),
      [summaryPath(doc)]: summaryFileText(doc, { provider: 'foundry' }),
    },
  });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await page.getByRole('listbox').getByRole('option').filter({ hasText: 'P07' }).click();
  await page.locator('summary', { hasText: 'Details' }).click();
  await expect(page.getByText(/^Made with Sonnet 5\.5/)).toBeVisible();
});
