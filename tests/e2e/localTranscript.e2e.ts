import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { projectFiles } from '../../src/testing/projectSeed';
import {
  enterProject,
  expect,
  goToGlossary,
  mockAnthropic,
  mockElevenLabs,
  ok,
  openApp,
  openHome,
  reloadApp,
  run,
  setSavedEngine,
  test,
  useProjectFolder,
} from './helpers';
import { germanSession } from './sessionDocs';

// A transcript made on the computer (provider 'local', DECISIONS.md D52) opens in the HTML file: on Output, in the
// export and in a project folder. The web build never transcribes locally, so these transcripts are seeded.

const LOCAL = { provider: 'local', model: 'nvidia-parakeet-nemotron-1' } as const;

test('a transcript made on this computer opens on Output and exports with its engine', async ({
  page,
}, testInfo) => {
  await mockElevenLabs(page, () => ok(0, 'three-speakers-en'));
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
  await expect.poll(() => setSavedEngine(page, LOCAL)).toBe(true);

  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Output' })).toBeFocused();
  await expect(page.locator('li.turn').first()).toContainText(
    'Thanks for joining the review today.',
  );
  // The header names the engine (Phase 36): only an engine other than ElevenLabs is named.
  await expect(page.locator('.transcript-header')).toContainText(
    'On this computer (NVIDIA Parakeet, Nemotron Diarization)',
  );

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .docx' }).click();
  const path = testInfo.outputPath((await downloading).suggestedFilename());
  await (await downloading).saveAs(path);
  const xml = await (
    await JSZip.loadAsync(readFileSync(path))
  )
    .file('word/document.xml')!
    .async('string');
  expect(xml).toContain('On this computer (NVIDIA Parakeet, Nemotron Diarization)');
  expect(xml).toContain('Thanks for joining the review today.');
});

test('a transcript made on this computer is translated with its terms, and claims none was sent', async ({
  page,
}) => {
  await mockElevenLabs(page, () => ok());
  const calls = await mockAnthropic(page);
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
  await expect.poll(() => setSavedEngine(page, LOCAL, ['Oticon', 'Demant'])).toBe(true);
  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.transcript-header')).toContainText('On this computer');
  await expect(page.locator('.transcript-header')).not.toContainText('glossary');

  await page.getByRole('button', { name: 'Translate to English' }).click();
  const dialog = page.getByRole('dialog', { name: 'Translate to English' });
  await dialog.getByRole('radio', { name: 'Claude', exact: true }).check();
  await dialog.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await dialog.getByRole('button', { name: 'Translate', exact: true }).click();
  await expect(page.locator('li.turn .text').first()).toHaveText('English t1.');
  expect(calls.map((call) => call.input.glossary)).toEqual([['Oticon', 'Demant']]);
});

test('a project session made on this computer is read, not reported as unreadable', async ({
  page,
}) => {
  const doc = germanSession(7);
  const local = { ...doc, request: { ...doc.request, ...LOCAL } };
  await useProjectFolder(page, { 'Hearing at home': projectFiles([local]) });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();

  await expect(page.locator('li.session')).toHaveCount(1);
  await expect(page.locator('li.session')).toContainText('P07 Hamburg home visit');
  await expect(page.getByText("couldn't be read")).toHaveCount(0);
});
