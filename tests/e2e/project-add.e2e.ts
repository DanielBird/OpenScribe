import type { Page } from '@playwright/test';
import { PROJECT_FILE } from '../../src/domain/sessionFiles';
import type { SessionSummaryFile } from '../../src/domain/summary';
import type { TranscriptDoc } from '../../src/domain/transcript';
import {
  projectFiles,
  summaryFileText,
  summaryPath,
  transcriptFileText,
  transcriptPath,
} from '../../src/testing/projectSeed';
import { DEFAULT_CLAUDE, DEFAULT_GEMINI, STRONG_GEMINI } from '../../src/testing/modelRoles';
import {
  clickInHeader,
  enterProject,
  expect,
  goToGlossary,
  INTERPRETED,
  interpretedAnswer,
  isSummaryCall,
  mockAnthropic,
  mockElevenLabs,
  mockGemini,
  ok,
  openApp,
  openHome,
  openSettings,
  projectAnswer,
  run,
  test,
  useProjectFolder,
  type LlmAnswer,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// Phase 15: Add to project on Output (save → translate → summarise), saving back to the folder with the change check,
// and the summaries in Analyse mode. ElevenLabs and Claude are mocked; Claude answers translations and summaries.

const ROOT = 'Hearing at home';

const sessionsDir = (files: Record<string, string>, suffix: string) =>
  Object.keys(files).filter((p) => p.startsWith('sessions/') && p.endsWith(suffix));

/** Transcribes the test recording (German) and shows it on Output. */
async function transcribe(page: Page) {
  await mockElevenLabs(page, () => ok());
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
}

/** Opens the folder's project in Analyse mode, through Open project. */
async function openProject(page: Page) {
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();
}

const sessions = (page: Page) => page.getByRole('listbox').getByRole('option');

test('Add to project on a new transcript: saved, translated, summarised, and its quotes copy', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await useProjectFolder(page, { [ROOT]: {} });
  const calls = await mockAnthropic(page, projectAnswer);
  await transcribe(page);

  await page.getByRole('button', { name: 'Add to project…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add to project' });
  await dialog.getByRole('button', { name: 'New project…' }).click();
  // A new project opens its Brief over the dialog.
  const brief = page.getByRole('dialog', { name: 'Brief' });
  await expect(brief).toBeVisible();
  await brief.getByRole('tab', { name: 'Research questions' }).click();
  await brief
    .getByRole('textbox', { name: 'Key research questions' })
    .fill('How do people charge?');
  await brief.getByRole('button', { name: 'Save' }).click();
  // The dialog below is titled for the project already; its key field is usable once the Brief has closed.
  await expect(brief).toBeHidden();
  const ready = page.getByRole('dialog', { name: `Add to ${ROOT}` });
  await expect(ready).toBeVisible();
  // Without a saved key, Summarise starts unticked (D62).
  await ready.getByRole('checkbox', { name: 'Translate and summarise' }).check();
  await expect(ready).toContainText('The transcript text is sent to Anthropic.');
  await ready.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await ready.getByRole('button', { name: 'Add', exact: true }).click();

  await expect(page.getByText(`In ${ROOT}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to project…' })).toHaveCount(0);
  await expect(page.locator('.status-line')).toHaveCount(0);
  // The translation is shown on Output too.
  await expect(page.locator('li.turn').first()).toContainText('English t1.');

  const files = folder.files(ROOT);
  const [transcriptName] = sessionsDir(files, '.transcript.json');
  const [summaryName] = sessionsDir(files, '.summary.json');
  const saved = JSON.parse(files[transcriptName!]!) as { doc: TranscriptDoc };
  expect(saved.doc.translations.en?.texts.t1).toBe('English t1.');
  const summary = JSON.parse(files[summaryName!]!) as SessionSummaryFile;
  expect(summary).toMatchObject({
    kind: 'describe.summary',
    model: DEFAULT_CLAUDE.id,
    droppedQuotes: 0,
  });
  expect(calls.map((c) => (isSummaryCall(c) ? 'summary' : 'translation'))).toEqual([
    'translation',
    'summary',
  ]);
  // The transcript file was written before Claude was asked anything.
  expect(calls[0]!.body.stream).toBe(true);

  await clickInHeader(page, 'Home');
  await enterProject(page);
  await expect(sessions(page)).toHaveCount(1);
  await expect(sessions(page).first()).toContainText(summary.summary.title);
  await expect(sessions(page).first()).toContainText('Summarised');
  await sessions(page).first().click();
  await expect(page.getByRole('heading', { level: 2, name: summary.summary.title })).toBeFocused();
  const firstQuote = page.locator('.quote-card').first();
  // Copy and Open show only on the card pointed at.
  await page.mouse.move(0, 0);
  await expect(firstQuote.locator('.actions')).toHaveCSS('opacity', '0');
  await firstQuote.hover();
  await expect(firstQuote.locator('.actions')).toHaveCSS('opacity', '1');
  await firstQuote.getByRole('button', { name: /^Copy/ }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(
    /^"English t\d\.?" — Speaker \d, 00:00:\d\d, .+ \(translated from German\)$/,
  );

  // Open: back on Output, at the quote's turn, in English.
  const words = (await firstQuote.locator('blockquote').innerText()).replace(/[“”]/g, '');
  await firstQuote.getByRole('button', { name: /^Open in transcript/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Output' })).toBeAttached();
  const turn = page.locator('li.turn.is-revealed');
  await expect(turn).toBeFocused();
  await expect(turn).toBeInViewport();
  await expect(turn.locator('.text')).toHaveText(words);
});

test('an interview in English and German, with German chosen, is translated before its summary (D68)', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  const calls = await mockAnthropic(page, interpretedAnswer);
  // ElevenLabs reports English, although German was asked for.
  const requests = await mockElevenLabs(page, () => ok(0, 'interpreter-mixed'));
  await openApp(page);
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Language').selectOption({ label: 'German' });
  await goToGlossary(page);
  await run(page);
  expect(requests[0]!.body).toMatch(/name="language_code"\r\n\r\ndeu\r\n/);

  // The header shows the choice, and Translate is offered.
  await expect(page.locator('.transcript-header')).toContainText('German');
  await expect(page.locator('.transcript-header')).not.toContainText('English');
  await expect(page.getByRole('button', { name: 'Translate to English' })).toBeVisible();

  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'Open project…' })
    .click();
  const ready = page.getByRole('dialog', { name: `Add to ${ROOT}` });
  await ready.getByRole('checkbox', { name: 'Translate and summarise' }).check();
  await ready.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await ready.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open summary' })).toBeVisible();

  // Translated first, and the summary is made from the English of every turn.
  expect(calls.map((c) => (isSummaryCall(c) ? 'summary' : 'translation'))).toEqual([
    'translation',
    'summary',
  ]);
  for (const [german, english] of Object.entries(INTERPRETED)) {
    expect(calls[0]!.text).toContain(german);
    expect(calls[1]!.text).toContain(english);
    expect(calls[1]!.text).not.toContain(german);
  }
  expect(calls[1]!.text).toContain('For three years, but only at home.');

  const files = folder.files(ROOT);
  const [name] = sessionsDir(files, '.transcript.json');
  const { doc } = JSON.parse(files[name!]!) as { doc: TranscriptDoc };
  expect(doc.result.languageCode).toBe('de');
  expect(Object.keys(doc.translations.en!.texts)).toHaveLength(doc.turns.length);
});

test('Summarise in Analyse mode translates a German session in its file, then summarises it', async ({
  page,
}) => {
  const doc = germanSession(7);
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([doc]) });
  await mockAnthropic(page, projectAnswer);
  await openProject(page);
  await expect(sessions(page).first()).toContainText('No summary');

  await sessions(page).first().click();
  await page.getByRole('button', { name: 'Summarise', exact: true }).click();
  const keyDialog = page.getByRole('dialog', { name: 'Summarise' });
  await keyDialog.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await keyDialog.getByRole('button', { name: 'Summarise' }).click();

  await expect(page.locator('.themes .quote-card').first()).toBeVisible();
  await expect(sessions(page).first()).toContainText('Summarised');
  await expect(page.getByText('German, translated')).toBeVisible();
  const saved = JSON.parse(folder.files(ROOT)[transcriptPath(doc)]!) as { doc: TranscriptDoc };
  expect(saved.doc.translations.en?.provider).toBe('claude');
  expect(folder.files(ROOT)[summaryPath(doc)]).toBeDefined();
});

test('after Add to project, Open summary shows the new summary in Analyse mode, where the chat is', async ({
  page,
}) => {
  await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  await mockAnthropic(page, projectAnswer);
  await transcribe(page);
  await expect(page.getByRole('button', { name: 'Open summary' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'Open project…' })
    .click();
  const ready = page.getByRole('dialog', { name: /^Add to Hearing at home/ });
  await ready.getByRole('checkbox').check();
  await ready.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await ready.getByRole('button', { name: 'Add', exact: true }).click();

  // Focus moves to it once the work is done, as it takes Add to project's place.
  const open = page.getByRole('button', { name: 'Open summary' });
  await expect(open).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.locator('.themes .quote-card').first()).toBeVisible();
  await expect(sessions(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: 'Question' })).toBeHidden();
  await page.getByRole('heading', { name: 'tone-5s.wav – session' }).press('Escape');
  await expect(page.getByRole('textbox', { name: 'Question' })).toBeVisible();
});

test('without a key, Add to project only saves; Summarise on Output then asks for the key (D62)', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  const calls = await mockAnthropic(page, projectAnswer);
  await transcribe(page);
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'Open project…' })
    .click();
  const ready = page.getByRole('dialog', { name: /^Add to Hearing at home/ });
  await expect(ready.getByRole('checkbox', { name: 'Translate and summarise' })).not.toBeChecked();
  await expect(ready.getByLabel('Claude (Anthropic) API key')).toHaveCount(0);
  await expect(ready.getByLabel('Model')).toHaveCount(0);
  await ready.getByRole('button', { name: 'Add', exact: true }).click();

  // Focus moves to Summarise once the save is done, as it takes Add to project's place.
  const summarise = page.getByRole('button', { name: 'Summarise', exact: true });
  await expect(summarise).toBeFocused();
  await expect(page.getByText(/^In Hearing at home/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open summary' })).toHaveCount(0);
  expect(sessionsDir(folder.files(ROOT), '.transcript.json')).toHaveLength(1);
  expect(sessionsDir(folder.files(ROOT), '.summary.json')).toEqual([]);
  expect(calls).toHaveLength(0);

  await summarise.click();
  const keyDialog = page.getByRole('dialog', { name: 'Summarise' });
  await expect(keyDialog).toContainText(
    'The transcript text is sent to Anthropic to translate and summarise.',
  );
  await keyDialog.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await keyDialog.getByRole('button', { name: 'Summarise' }).click();

  await expect(page.getByRole('button', { name: 'Open summary' })).toBeFocused();
  expect(sessionsDir(folder.files(ROOT), '.summary.json')).toHaveLength(1);
  expect(calls.map((c) => (isSummaryCall(c) ? 'summary' : 'translation'))).toEqual([
    'translation',
    'summary',
  ]);
});

test('a session whose files are deleted from the folder can be added to the project again', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  await mockAnthropic(page, projectAnswer);
  await transcribe(page);
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'Open project…' })
    .click();
  const ready = page.getByRole('dialog', { name: /^Add to Hearing at home/ });
  await ready.getByRole('checkbox').check();
  await ready.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await ready.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.status-line')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add to project…' })).toHaveCount(0);

  // Someone deletes the session's files in File Explorer, then comes back to the window.
  for (const name of [
    ...sessionsDir(folder.files(ROOT), '.transcript.json'),
    ...sessionsDir(folder.files(ROOT), '.summary.json'),
  ]) {
    await folder.remove(ROOT, name);
  }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Add to project…' })).toBeVisible();
  await expect(page.getByText(/^In /)).toHaveCount(0);

  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: /^Add to Hearing at home/ })
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Add to project…' })).toHaveCount(0);
  await expect(page.locator('.status-line')).toHaveCount(0);
  expect(sessionsDir(folder.files(ROOT), '.transcript.json')).toHaveLength(1);
  expect(sessionsDir(folder.files(ROOT), '.summary.json')).toHaveLength(1);
});

test('Add to project can switch to a Gemini model in its dialog, which asks for the Gemini key', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  const claude = await mockAnthropic(page, projectAnswer);
  const gemini = await mockGemini(page, projectAnswer);
  await transcribe(page);

  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'Open project…' })
    .click();
  const ready = page.getByRole('dialog', { name: /^Add to Hearing at home/ });
  await ready.getByRole('checkbox').check();
  await expect(ready.getByLabel('Model')).toHaveValue(DEFAULT_CLAUDE.id);
  await ready.getByLabel('Model').selectOption({ label: DEFAULT_GEMINI.label });
  await expect(ready).toContainText('The transcript text is sent to Google.');
  await ready.getByLabel('Gemini (Google) API key').fill('test-key-gemini');
  await ready.getByRole('button', { name: 'Add', exact: true }).click();

  await expect(page.getByText(/^In /)).toBeVisible();
  await expect(page.locator('.status-line')).toHaveCount(0);
  expect(claude).toHaveLength(0);
  expect(gemini).toHaveLength(2);
  const files = folder.files(ROOT);
  const [summaryName] = sessionsDir(files, '.summary.json');
  const summary = JSON.parse(files[summaryName!]!) as SessionSummaryFile;
  expect(summary).toMatchObject({ provider: 'gemini', model: DEFAULT_GEMINI.id });

  // The same setting as the Analyse header.
  await clickInHeader(page, 'Home');
  await enterProject(page);
  await expect(page.getByRole('combobox', { name: 'Model' })).toHaveValue(DEFAULT_GEMINI.id);
});

test('with a Gemini model, a German session is translated and summarised by Gemini, and its quotes copy', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const doc = germanSession(7);
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([doc]) });
  const claude = await mockAnthropic(page, projectAnswer);
  const gemini = await mockGemini(page, projectAnswer);
  await openProject(page);
  await page.getByLabel('Model').selectOption({ label: STRONG_GEMINI.label });

  await sessions(page).first().click();
  await page.getByRole('button', { name: 'Summarise', exact: true }).click();
  const keyDialog = page.getByRole('dialog', { name: 'Summarise' });
  await expect(keyDialog).toContainText(
    'The transcript text is sent to Google to translate and summarise.',
  );
  await keyDialog.getByLabel('Gemini (Google) API key').fill('test-key-gemini');
  await keyDialog.getByRole('button', { name: 'Summarise' }).click();

  await expect(page.locator('.themes .quote-card').first()).toBeVisible();
  expect(claude).toHaveLength(0);
  expect(gemini.map((c) => (isSummaryCall(c) ? 'summary' : 'translation'))).toEqual([
    'translation',
    'summary',
  ]);
  expect(gemini.every((c) => c.key === 'test-key-gemini')).toBe(true);
  expect(gemini[0]!.url).toContain(`/models/${STRONG_GEMINI.id}:streamGenerateContent?alt=sse`);
  const saved = JSON.parse(folder.files(ROOT)[transcriptPath(doc)]!) as { doc: TranscriptDoc };
  expect(saved.doc.translations.en).toMatchObject({ provider: 'gemini', model: STRONG_GEMINI.id });
  const summary = JSON.parse(folder.files(ROOT)[summaryPath(doc)]!) as SessionSummaryFile;
  expect(summary).toMatchObject({ provider: 'gemini', model: STRONG_GEMINI.id, droppedQuotes: 0 });
  await expect(
    page.locator('details', { hasText: `Made with ${STRONG_GEMINI.label}` }),
  ).toHaveCount(1);

  await page.locator('.quote-card').first().getByRole('button', { name: /^Copy/ }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(
    /^"English t\d+\.?" — Speaker \d, \d\d:\d\d:\d\d, .+ \(translated from German\)$/,
  );
});

test('an edit on Output reaches the file, the summary goes out of date, and Regenerate renews it', async ({
  page,
}) => {
  const doc = translated(germanSession(7));
  const folder = await useProjectFolder(page, {
    [ROOT]: { ...projectFiles([doc]), [summaryPath(doc)]: summaryFileText(doc) },
  });
  const calls = await mockAnthropic(page, projectAnswer);
  await openProject(page);
  await expect(sessions(page).first()).toContainText('Summarised');
  await sessions(page).first().click();
  await page.getByRole('button', { name: 'Open transcript' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Output' })).toBeFocused();
  await expect(page.getByText(`In Hearing at home 2026`)).toBeVisible();

  await page.getByLabel('Name for Speaker 1').fill('Interviewer');
  await expect
    .poll(
      () =>
        (JSON.parse(folder.files(ROOT)[transcriptPath(doc)]!) as { doc: TranscriptDoc }).doc
          .speakers[0]!.label,
    )
    .toBe('Interviewer');

  await clickInHeader(page, 'Home');
  await enterProject(page);
  await expect(sessions(page).first()).toContainText('Summary out of date');
  await sessions(page).first().click();
  await expect(
    page.getByText('Out of date: the transcript or the brief has changed.'),
  ).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('describe.v1.key.claude', 'test-key'));
  await page.getByRole('button', { name: 'Regenerate' }).first().click();
  const keyDialog = page.getByRole('dialog', { name: 'Summarise' });
  if (await keyDialog.isVisible()) {
    await keyDialog.getByLabel('Claude (Anthropic) API key').fill('test-key');
    await keyDialog.getByRole('button', { name: 'Summarise' }).click();
  }
  await expect(sessions(page).first()).toContainText('Summarised');
  expect(calls.filter(isSummaryCall)).toHaveLength(1);
  expect(calls.find(isSummaryCall)!.text).toContain('Interviewer (speaker_0)');
});

test('Dismiss hides the out-of-date notice, also after a reload, until the next edit', async ({
  page,
}) => {
  const doc = translated(germanSession(7));
  const folder = await useProjectFolder(page, {
    [ROOT]: {
      ...projectFiles([doc]),
      [summaryPath(doc)]: summaryFileText(doc, { transcriptHash: 'older text' }),
    },
  });
  const notice = page.getByText('Out of date: the transcript or the brief has changed.');
  await openProject(page);
  await sessions(page).first().click();
  await expect(notice).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: /^Summary of P07/ })).toBeFocused();
  // The summary is still out of date.
  await expect(sessions(page).first()).toContainText('Summary out of date');

  // Loads the page again; the project reopens by itself.
  await openHome(page);
  await enterProject(page);
  await sessions(page).first().click();
  await expect(page.getByRole('button', { name: 'Open transcript' })).toBeVisible();
  await expect(notice).toHaveCount(0);

  await page.getByRole('button', { name: 'Open transcript' }).click();
  await page.getByLabel('Name for Speaker 1').fill('Interviewer');
  await expect
    .poll(
      () =>
        (JSON.parse(folder.files(ROOT)[transcriptPath(doc)]!) as { doc: TranscriptDoc }).doc
          .speakers[0]!.label,
    )
    .toBe('Interviewer');
  await clickInHeader(page, 'Home');
  await enterProject(page);
  await sessions(page).first().click();
  await expect(notice).toBeVisible();
});

test("a file changed behind DeScribe's back stops the saves until Keep mine", async ({ page }) => {
  const doc = translated(germanSession(7));
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([doc]) });
  await openProject(page);
  await sessions(page).first().click();
  await page.getByRole('button', { name: 'Open transcript' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Output' })).toBeFocused();

  const theirs = {
    ...doc,
    speakers: doc.speakers.map((s, i) => (i === 0 ? { ...s, label: 'Theirs' } : s)),
  };
  await folder.put(
    ROOT,
    transcriptPath(doc),
    transcriptFileText(theirs, '2026-10-19T10:00:00.000Z'),
  );
  await page.getByLabel('Name for Speaker 1').fill('Mine');
  await expect(page.getByText("The project's copy of this transcript has changed.")).toBeVisible();
  const label = () =>
    (JSON.parse(folder.files(ROOT)[transcriptPath(doc)]!) as { doc: TranscriptDoc }).doc
      .speakers[0]!.label;
  expect(label()).toBe('Theirs');

  await page.getByRole('button', { name: 'Keep mine' }).click();
  await expect(page.getByText("The project's copy of this transcript has changed.")).toHaveCount(0);
  await expect.poll(label).toBe('Mine');
});

test('Summarise all asks first, runs one session at a time, and moves on past a failure', async ({
  page,
  consoleErrors,
}) => {
  const docs = [1, 2, 3].map((n) => translated(germanSession(n)));
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  const answer: LlmAnswer = (call, n) => {
    if (isSummaryCall(call) && call.text.includes('P02 Hamburg')) {
      return { not: 'a summary' };
    }
    return projectAnswer(call, n);
  };
  await mockAnthropic(page, answer);
  await openProject(page);
  await page.evaluate(() => localStorage.setItem('describe.v1.key.claude', 'test-key'));

  await page.getByRole('button', { name: 'Summarise all (3)' }).click();
  const confirm = page.getByRole('dialog', { name: 'Summarise all' });
  await expect(confirm).toContainText('Summarise 3 sessions, about');
  if (await confirm.getByLabel('Claude (Anthropic) API key').isVisible()) {
    await confirm.getByLabel('Claude (Anthropic) API key').fill('test-key');
  }
  await confirm.getByRole('button', { name: 'Summarise' }).click();

  await expect(page.getByRole('button', { name: 'Summarise all (1)' })).toBeVisible();
  // The one still without a summary comes first (D96).
  await expect(sessions(page)).toHaveText([
    /P02.*Summary failed/,
    /P03.*Summarised/,
    /P01.*Summarised/,
  ]);
  consoleErrors.length = 0;
});

test('after a reload the link stays: a change asks for Reconnect, then saves without a conflict', async ({
  page,
}) => {
  const doc = translated(germanSession(7));
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([doc]) });
  await openProject(page);
  await sessions(page).first().click();
  await page.getByRole('button', { name: 'Open transcript' }).click();
  await expect(page.getByText('In Hearing at home 2026')).toBeVisible();

  // A new browser session: access to the folder has to be asked for again (file://).
  await folder.setPermission('prompt');
  await page.reload();
  await openHome(page);
  await page.getByRole('button', { name: 'Transcribe' }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('In Hearing at home 2026')).toBeVisible();

  await page.getByLabel('Name for Speaker 1').fill('Interviewer');
  await expect(
    page.getByText('DeScribe no longer has access to “Hearing at home 2026”.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByText('DeScribe no longer has access')).toHaveCount(0);
  await expect(page.getByText("The project's copy of this transcript has changed.")).toHaveCount(0);
  await expect
    .poll(
      () =>
        (JSON.parse(folder.files(ROOT)[transcriptPath(doc)]!) as { doc: TranscriptDoc }).doc
          .speakers[0]!.label,
    )
    .toBe('Interviewer');
});

test("before Reconnect, Clear saved data and Run warn that the change isn't in the project", async ({
  page,
}) => {
  const doc = translated(germanSession(7));
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([doc]) });
  await openProject(page);
  await sessions(page).first().click();
  await page.getByRole('button', { name: 'Open transcript' }).click();
  await expect(page.getByText('In Hearing at home 2026')).toBeVisible();

  await folder.setPermission('prompt');
  await page.reload();
  await openHome(page);
  await page.getByRole('button', { name: 'Transcribe' }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByLabel('Name for Speaker 1').fill('Interviewer');
  await expect(
    page.getByText('DeScribe no longer has access to “Hearing at home 2026”.'),
  ).toBeVisible();
  const warning = "latest changes aren't saved in its project.";

  await openSettings(page);
  await page.getByRole('button', { name: 'Clear saved data…' }).click();
  const clear = page.getByRole('dialog', { name: 'Clear saved data?' });
  await expect(clear).toContainText(warning);
  await clear.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Back' }).click();

  await clickInHeader(page, 'Setup');
  await goToGlossary(page);
  await page.getByRole('button', { name: 'Run' }).click();
  const confirm = page.getByRole('dialog', { name: 'Start a new transcription?' });
  await expect(confirm).toContainText(`Its ${warning}`);
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();

  await clickInHeader(page, 'Output');
  await expect(page.getByLabel('Name for Speaker 1')).toHaveValue('Interviewer');
  await expect(page.getByText('DeScribe no longer has access')).toBeVisible();
});

// Phase 31 (D49): choosing the project in Add to project, and the recent projects under Change.

const FIRST_NAME = 'Hearing at home 2026';
const OTHER = 'Field study';
const OTHER_PROJECT = { id: '99999999-0000-4000-8000-000000000000', name: 'Field study Lyon' };

const addDialog = (page: Page) => page.getByRole('dialog', { name: 'Add to project' });
const projectSelect = (page: Page) => addDialog(page).getByLabel('Project', { exact: true });
const confirmAdd = (page: Page) =>
  addDialog(page).getByRole('button', { name: 'Add', exact: true });

/** Transcribes, then opens both folders from the dialog, which stays open on `Field study Lyon`, the second opened. */
async function twoProjects(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem('describe.v1.key.claude', JSON.stringify('test-key')),
  );
  const folder = await useProjectFolder(
    page,
    { [ROOT]: projectFiles([]), [OTHER]: projectFiles([], OTHER_PROJECT) },
    { pick: ROOT },
  );
  await mockAnthropic(page, projectAnswer);
  await transcribe(page);
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await addDialog(page).getByRole('button', { name: 'Open project…' }).click();
  const first = page.getByRole('dialog', { name: `Add to ${FIRST_NAME}` });
  await expect(first).toBeVisible();
  await folder.pickNext(OTHER);
  await first.getByRole('button', { name: 'Open another project…' }).click();
  await expect(projectSelect(page)).toBeVisible();
  return folder;
}

test('Add to project sends the transcript to the project chosen in the dropdown', async ({
  page,
}) => {
  const folder = await twoProjects(page);
  await expect(projectSelect(page).getByRole('option')).toHaveText([
    OTHER_PROJECT.name,
    FIRST_NAME,
  ]);
  await expect(projectSelect(page)).toHaveValue(OTHER_PROJECT.id);

  await projectSelect(page).selectOption({ label: FIRST_NAME });
  await confirmAdd(page).click();

  await expect(page.getByText(`In ${FIRST_NAME}`)).toBeVisible();
  await expect(page.locator('.status-line')).toHaveCount(0);
  expect(sessionsDir(folder.files(ROOT), '.transcript.json')).toHaveLength(1);
  expect(sessionsDir(folder.files(ROOT), '.summary.json')).toHaveLength(1);
  expect(sessionsDir(folder.files(OTHER), '.json')).toEqual([]);

  // It's the project open in Analyse now, so Open summary finds it there.
  await page.getByRole('button', { name: 'Open summary' }).click();
  await expect(page.locator('.themes .quote-card').first()).toBeVisible();
  await expect(sessions(page)).toHaveCount(1);
});

test('after a reload, Add asks for access to the chosen project; Cancel leaves the open one', async ({
  page,
}) => {
  const folder = await twoProjects(page);
  await addDialog(page).getByRole('button', { name: 'Cancel' }).click();

  // A new browser session: access has to be asked for again (file://).
  await folder.setPermission('prompt');
  await page.reload();
  await openHome(page);
  await page.getByRole('button', { name: 'Transcribe' }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('button', { name: 'Add to project…' }).click();

  await expect(
    addDialog(page).getByRole('button', { name: `Reconnect “${OTHER_PROJECT.name}”` }),
  ).toBeVisible();
  await expect(confirmAdd(page)).toBeDisabled();

  // Choosing asks for nothing, and Cancel undoes it.
  await projectSelect(page).selectOption({ label: FIRST_NAME });
  await expect(addDialog(page).getByRole('button', { name: /^Reconnect/ })).toHaveCount(0);
  await expect(confirmAdd(page)).toBeEnabled();
  await addDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await expect(projectSelect(page)).toHaveValue(OTHER_PROJECT.id);

  // Add asks for access, opens the project, and goes on to add to it.
  await projectSelect(page).selectOption({ label: FIRST_NAME });
  await confirmAdd(page).click();
  await expect(page.getByText(`In ${FIRST_NAME}`)).toBeVisible();
  await expect(page.locator('.status-line')).toHaveCount(0);
  expect(sessionsDir(folder.files(ROOT), '.transcript.json')).toHaveLength(1);
  expect(sessionsDir(folder.files(OTHER), '.json')).toEqual([]);
});

test('a recent project whose folder is gone leaves the list, and the open project stays', async ({
  page,
}) => {
  const folder = await twoProjects(page);
  await folder.remove(ROOT, PROJECT_FILE);

  await projectSelect(page).selectOption({ label: FIRST_NAME });
  await confirmAdd(page).click();

  await expect(page.getByRole('alert')).toContainText(`can't find “${FIRST_NAME}”`);
  const left = page.getByRole('dialog', { name: `Add to ${OTHER_PROJECT.name}` });
  await expect(left).toBeVisible();
  await expect(left.getByLabel('Project', { exact: true })).toHaveCount(0);
  await expect(page.locator('.status-line')).toHaveCount(0);
});

test('Change in Analyse lists the recent projects, and one click switches', async ({ page }) => {
  const folder = await useProjectFolder(
    page,
    {
      [ROOT]: projectFiles([germanSession(1)]),
      [OTHER]: projectFiles([germanSession(2)], OTHER_PROJECT),
    },
    { pick: ROOT },
  );
  await openProject(page);
  await expect(sessions(page).first()).toContainText('P01 Hamburg');

  // With one project known, Change has nothing to list.
  await page.getByRole('button', { name: 'Change' }).click();
  const recent = page.getByRole('group', { name: 'Recent projects' });
  await expect(recent).toHaveCount(0);
  await folder.pickNext(OTHER);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(sessions(page).first()).toContainText('P02 Hamburg');

  await page.getByRole('button', { name: 'Change' }).click();
  await expect(recent.getByRole('button')).toHaveText([FIRST_NAME]);
  await recent.getByRole('button', { name: FIRST_NAME }).click();
  await expect(recent).toHaveCount(0);
  await expect(sessions(page).first()).toContainText('P01 Hamburg');
  await expect(sessions(page)).toHaveCount(1);
});
