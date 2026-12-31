import type { Locator, Page } from '@playwright/test';
import { PROJECT_FILE } from '../../src/domain/sessionFiles';
import { formatTimestamp } from '../../src/domain/transcript';
import { makeCorpus } from '../../src/testing/corpus';
import {
  makeProjectFile,
  projectFiles,
  projectFileText,
  transcriptFileText,
  transcriptPath,
} from '../../src/testing/projectSeed';
import { DEFAULT_CLAUDE, STRONG_CLAUDE } from '../../src/testing/modelRoles';
import {
  clickInHeader,
  enterProject,
  expect,
  modeButton,
  openHome,
  openSearch,
  test,
  useProjectFolder,
} from './helpers';

// Project mode against the fake project folder (Phase 14): create and open, reconnect, the rescans (on focus and
// every two minutes, D43), the brief, the model, the summaries list and the search in the chat pane (D30).

const ROOT = 'Hearing at home';
const { docs, planted } = makeCorpus({ hours: 16, seed: 14 });

/** Reloads and goes back into Project mode. */
async function reloadProject(page: Page) {
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeAttached();
  await enterProject(page);
}

/** Opens the seeded project through Open project. */
async function openSeeded(page: Page) {
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();
}

const sessionItems = (page: Page) => page.locator('li.session');

test("New project creates the project file and opens the Brief; a folder that isn't a project is refused", async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: {}, Downloads: { 'notes.txt': 'x' } });
  await openHome(page);
  await enterProject(page);
  await expect(page.getByText('A project can be a local or shared folder.')).toBeVisible();

  await page.getByRole('button', { name: 'New project…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Brief' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Project Name')).toHaveValue(ROOT);
  await expect(dialog.getByLabel('Project Name')).toBeFocused();
  expect(JSON.parse(folder.files(ROOT)[PROJECT_FILE]!)).toMatchObject({
    kind: 'describe.project',
    name: ROOT,
  });

  // The name's outline shows only while it's edited or empty.
  const projectName = dialog.getByLabel('Project Name');
  await expect(projectName).toHaveCSS('font-weight', '600');
  await expect(dialog.locator('label', { hasText: 'Project Name' })).toHaveCSS(
    'font-weight',
    '400',
  );
  await projectName.fill('');
  await dialog.getByRole('tab', { name: 'Context' }).click();
  await expect(projectName).toHaveCSS('border-top-color', 'rgb(110, 119, 129)');
  await projectName.fill('Hearing at home 2026');
  await expect(projectName).toHaveCSS('border-top-color', 'rgb(11, 92, 173)');
  await dialog.getByRole('tab', { name: 'Research questions' }).click();
  await expect(projectName).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await dialog
    .getByRole('textbox', { name: 'Key research questions' })
    .fill('How do people charge?\n\nWho helps them?  ');
  await dialog.getByRole('tab', { name: 'Respondent details' }).click();
  await dialog.getByRole('textbox', { name: 'Respondent details' }).fill('Age\nCountry');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  expect(JSON.parse(folder.files(ROOT)[PROJECT_FILE]!)).toMatchObject({
    name: 'Hearing at home 2026',
    brief: {
      researchQuestions: ['How do people charge?', 'Who helps them?'],
      metadataFields: ['Age', 'Country'],
    },
  });
  await expect(page.getByRole('heading', { name: 'Summaries 0' })).toBeVisible();
  await expect(page.getByText('No sessions yet.')).toBeVisible();

  // Change → Open project on a folder that isn't a project: refused, and Cancel goes back.
  await page.getByRole('button', { name: 'Change' }).click();
  await folder.pickNext('Downloads');
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    "This folder isn't a DeScribe project. Choose the project folder, or use New project.",
  );
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Change' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Summaries 0' })).toBeVisible();
  expect(folder.files('Downloads')).toEqual({ 'notes.txt': 'x' });

  // New project on the same folder opens it, without the Brief.
  await page.getByRole('button', { name: 'Change' }).click();
  await folder.pickNext(ROOT);
  await page.getByRole('button', { name: 'New project…' }).click();
  await expect(page.getByRole('heading', { name: 'Summaries 0' })).toBeVisible();
  await expect(dialog).toBeHidden();

  // After a reload, Home shows the project's name, and Project opens it again.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Analyse Hearing at home 2026' })).toBeVisible();
  await enterProject(page);
  await expect(page.getByRole('heading', { name: 'Summaries 0' })).toBeVisible();
});

test('a folder the browser refuses gets its own message, without Reconnect', async ({ page }) => {
  const folder = await useProjectFolder(page, { [ROOT]: {} }, { pick: 'refuse' });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'New project…' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    "The browser didn't let DeScribe use this folder. Try again and allow access. If it keeps failing, ask IT " +
      'whether folder access is blocked.',
  );
  await expect(page.getByRole('button', { name: /^Reconnect/ })).toHaveCount(0);
  expect(folder.files(ROOT)).toEqual({});

  // Allowed this time: the project is created.
  await folder.pickNext(ROOT);
  await page.getByRole('button', { name: 'New project…' }).click();
  await expect(page.getByRole('dialog', { name: 'Brief' })).toBeVisible();
  expect(folder.files(ROOT)[PROJECT_FILE]).toBeDefined();
});

test('lists the sessions, and asks for one Reconnect click after the browser session ends', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  await expect(page.getByRole('heading', { name: `Summaries ${docs.length}` })).toBeVisible();
  await expect(sessionItems(page)).toHaveCount(docs.length);
  const newest = [...docs].sort((a, b) => b.source.lastModified - a.source.lastModified)[0]!;
  await expect(sessionItems(page).first().locator('.name')).toHaveText(newest.source.fileName);
  await expect(sessionItems(page).first().locator('.meta')).toHaveText(
    /^(EN|DE|FR) · \d\d:\d\d:\d\d · \d+ \w+ 2026$/,
  );

  await folder.setPermission('prompt');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Analyse Hearing at home 2026' })).toBeVisible();
  await enterProject(page);
  const reconnect = page.getByRole('button', { name: 'Reconnect “Hearing at home 2026”' });
  await expect(reconnect).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open another project…' })).toBeVisible();
  await reconnect.click();
  await expect(sessionItems(page)).toHaveCount(docs.length);
});

test('the Reconnect screen also offers New project, which refusing a folder points to', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, {
    [ROOT]: projectFiles(docs.slice(0, 1)),
    'New study': {},
  });
  await openSeeded(page);
  await folder.setPermission('prompt');
  await reloadProject(page);
  await expect(
    page.getByRole('button', { name: 'Reconnect “Hearing at home 2026”' }),
  ).toBeVisible();

  await folder.pickNext('New study');
  await page.getByRole('button', { name: 'Open another project…' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    "This folder isn't a DeScribe project. Choose the project folder, or use New project.",
  );

  await folder.pickNext('New study');
  await page.getByRole('button', { name: 'New project…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Brief' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Project Name')).toHaveValue('New study');
  expect(JSON.parse(folder.files('New study')[PROJECT_FILE]!)).toMatchObject({
    kind: 'describe.project',
    name: 'New study',
  });
});

test("picks up a colleague's new session when the window gets focus", async ({ page }) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles(docs.slice(1)) });
  await openSeeded(page);
  await expect(sessionItems(page)).toHaveCount(docs.length - 1);

  await folder.put(ROOT, transcriptPath(docs[0]!), transcriptFileText(docs[0]!));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(sessionItems(page)).toHaveCount(docs.length);
  await expect(page.getByText(docs[0]!.source.fileName, { exact: true })).toBeVisible();
});

test("picks up a colleague's new session within two minutes, with the window kept in front", async ({
  page,
}) => {
  // The rescan's interval starts with the app, so the clock is faked before the app opens. Time still runs.
  await page.clock.install();
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles(docs.slice(1)) });
  await openSeeded(page);
  await expect(sessionItems(page)).toHaveCount(docs.length - 1);

  await folder.put(ROOT, transcriptPath(docs[0]!), transcriptFileText(docs[0]!));
  await page.clock.fastForward('02:00');
  await expect(sessionItems(page)).toHaveCount(docs.length);
});

test('a rescan keeps the search results, and Update results searches again', async ({ page }) => {
  // A phrase planted in one session only, so nothing matches it until that session arrives.
  const later = planted.find((p) => planted.filter((q) => q.phrase === p.phrase).length === 1)!;
  const kept = planted.find((p) => p.sessionId !== later.sessionId)!;
  const added = docs.find((d) => d.id === later.sessionId)!;
  const folder = await useProjectFolder(page, {
    [ROOT]: projectFiles(docs.filter((d) => d !== added)),
  });
  await openSeeded(page);
  const box = await openSearch(page);
  const update = page.getByRole('button', { name: 'Update results' });
  const rescan = async (savedAt?: string) => {
    await folder.put(ROOT, transcriptPath(added), transcriptFileText(added, savedAt));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };

  // Nothing matched, so there was nothing to keep: the colleague's session is found at once.
  await box.fill(`"${later.phrase}"`);
  await expect(page.getByRole('status').filter({ hasText: 'No matches' })).toBeVisible();
  await rescan();
  await expect(page.locator('li.result', { hasText: added.source.fileName })).toBeVisible();
  await expect(update).toBeHidden();

  // Results stay as they are, and Update results searches again.
  await box.fill(`"${kept.phrase}"`);
  const result = page.locator('li.result').first();
  await expect(result).toBeVisible();
  await rescan('2026-11-07T12:00:00Z');
  await expect(update).toBeVisible();
  await expect(result).toBeVisible();
  await expect(page.getByRole('button', { name: 'More' })).toBeHidden();
  await update.click();
  await expect(update).toBeHidden();
  await expect(result.locator('.result-title')).toBeFocused();
});

test('a second load reads from the cache, and the sessions survive a reload', async ({ page }) => {
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  const cached = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('describe-v1-corpus');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const count = open.result.transaction('sessions').objectStore('sessions').count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
        };
      }),
  );
  expect(cached).toBe(docs.length);
  await reloadProject(page);
  await expect(sessionItems(page)).toHaveCount(docs.length);
});

test("reports files that can't be read and conflict copies, and loads the rest", async ({
  page,
}) => {
  const [a, b] = docs;
  const copy = transcriptPath(a!).replace('.transcript.json', '.transcript-LAPTOP-123.json');
  await useProjectFolder(page, {
    [ROOT]: {
      ...projectFiles([a!, b!]),
      [copy]: transcriptFileText(a!, '2020-01-01T00:00:00.000Z'),
      'sessions/broken--12345678.transcript.json': '{ not json',
      'sessions/notes.txt': 'ignored',
    },
  });
  await openSeeded(page);
  await expect(sessionItems(page)).toHaveCount(2);
  const details = page.locator('details.problems');
  await expect(details.locator('summary')).toHaveText("1 file couldn't be read · 1 conflict copy");
  await details.locator('summary').click();
  await expect(details).toContainText(
    "broken--12345678.transcript.json: This file isn't one DeScribe can read.",
  );
  await expect(details).toContainText(`${copy.slice('sessions/'.length)}: an older copy of`);
});

test("never overwrites a colleague's brief: Save says so, and Reload shows theirs", async ({
  page,
}) => {
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  await openSeeded(page);
  await page.getByRole('button', { name: 'Brief' }).click();
  const dialog = page.getByRole('dialog', { name: 'Brief' });
  await dialog.getByRole('textbox', { name: 'Context' }).fill('Mine');

  const theirs = projectFileText({
    brief: { researchQuestions: ['Theirs?'], context: 'Their context', metadataFields: [] },
  });
  await folder.put(ROOT, PROJECT_FILE, theirs);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Someone else changed the brief. Reload to see their version.',
  );
  expect(folder.files(ROOT)[PROJECT_FILE]).toBe(theirs);

  await dialog.getByRole('button', { name: 'Reload' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Context' })).toHaveValue('Their context');
  await dialog.getByRole('tab', { name: 'Research questions' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Key research questions' })).toHaveValue(
    'Theirs?',
  );
  await dialog.getByRole('tab', { name: 'Context' }).click();
  await dialog.getByRole('textbox', { name: 'Context' }).fill('Both of ours');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  expect(JSON.parse(folder.files(ROOT)[PROJECT_FILE]!)).toMatchObject({
    id: makeProjectFile().id,
    brief: { researchQuestions: ['Theirs?'], context: 'Both of ours' },
  });
});

test('two versions of the brief are compared, and the one chosen is used from then on', async ({
  page,
}) => {
  const copy = 'describe-project-LAPTOP.json';
  const brief = { researchQuestions: ['Who helps?'], context: 'Theirs', metadataFields: [] };
  const mine = projectFileText({ brief: { ...brief, context: 'Mine' } });
  const folder = await useProjectFolder(page, {
    [ROOT]: { ...projectFiles([], { brief }), [copy]: mine },
  });
  await openSeeded(page);
  const notice = page.getByText('This project has two versions of its brief.');
  await expect(notice).toBeVisible();
  const compare = page.getByRole('button', { name: 'Compare…' });
  await compare.click();
  const dialog = page.getByRole('dialog', { name: 'Which brief should the project use?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog.getByRole('region', { name: 'In use now' })).toContainText('Theirs');
  await expect(dialog.getByRole('region', { name: 'From LAPTOP' })).toContainText('Mine');
  // Only what differs is shown.
  await expect(dialog).not.toContainText('Research questions');
  await page.keyboard.press('Escape');
  await expect(compare).toBeFocused();

  await compare.click();
  await dialog.getByRole('button', { name: 'Use the other one' }).click();
  await expect(dialog).toBeHidden();
  await expect(notice).toBeHidden();
  expect(JSON.parse(folder.files(ROOT)[PROJECT_FILE]!)).toMatchObject({
    brief: { ...brief, context: 'Mine' },
  });
  expect(folder.files(ROOT)[copy]).toBe(mine);

  await reloadProject(page);
  await expect(page.getByRole('button', { name: 'Brief' })).toBeVisible();
  await expect(notice).toBeHidden();
});

test('the project has a default model, and remembers another across a reload', async ({ page }) => {
  await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  await openSeeded(page);
  const model = page.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveValue(DEFAULT_CLAUDE.id);
  await model.selectOption({ label: STRONG_CLAUDE.label });
  await reloadProject(page);
  await expect(page.getByRole('combobox', { name: 'Model' })).toHaveValue(STRONG_CLAUDE.id);
});

test('search finds planted phrases in English and in the original, and Copy copies the turn with its citation', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  const box = await openSearch(page);

  const english = planted.find((p) => p.field === 'english')!;
  const original = planted.find((p) => p.field === 'original')!;
  for (const plant of [english, original]) {
    await box.fill(`"${plant.phrase}"`);
    const doc = docs.find((d) => d.id === plant.sessionId)!;
    const result = page.locator('li.result', { hasText: doc.source.fileName });
    await expect(result).toBeVisible();
    await expect(result.locator('mark').first()).toBeVisible();
  }
  // The results are in the chat pane; the summaries list stays.
  await expect(page.locator('.detail-pane li.result').first()).toBeVisible();
  await expect(page.locator('li.session')).toHaveCount(docs.length);
  await expect(
    page.getByRole('status').filter({ hasText: /hits? in \d+ sessions?/ }),
  ).toBeVisible();

  // Copy: the whole turn's English text, with its citation.
  await box.fill(`"${english.phrase}"`);
  const doc = docs.find((d) => d.id === english.sessionId)!;
  const turn = doc.turns.find((t) => t.id === english.turnId)!;
  const englishText = doc.translations.en?.texts[turn.id] ?? turn.text;
  const hit = page.locator('li.result', { hasText: doc.source.fileName }).locator('li.hit').first();
  await hit.getByRole('button', { name: /^Copy/ }).click();
  await expect(hit.getByRole('button', { name: /^Copy/ })).toHaveClass(/\bcopied\b/);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(`"${englishText}" — `);
  expect(copied).toContain(doc.source.fileName);

  // A bad query says what to change; Escape clears it.
  await box.fill('"charger');
  await expect(page.getByText('Close the quotation marks.')).toBeVisible();
  await box.press('Escape');
  await expect(box).toHaveValue('');
  await expect(page.getByText('Close the quotation marks.')).toBeHidden();

  // Chat brings the question box back; Search, the search as it was.
  await box.fill(`"${english.phrase}"`);
  const result = page.locator('li.result', { hasText: doc.source.fileName });
  await expect(result).toBeVisible();
  await modeButton(page, 'Chat').click();
  await expect(page.getByRole('textbox', { name: 'Question' })).toBeFocused();
  await expect(box).toBeHidden();
  await openSearch(page);
  await expect(box).toHaveValue(`"${english.phrase}"`);
  await expect(result).toBeVisible();
});

test("a hit's Open shows its turn on Output, in the words it was found in, and the search is there on the way back", async ({
  page,
}) => {
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  const box = await openSearch(page);

  const english = planted.find((p) => p.field === 'english')!;
  const doc = docs.find((d) => d.id === english.sessionId)!;
  await box.fill(`"${english.phrase}"`);
  const hit = page.locator('li.result', { hasText: doc.source.fileName }).locator('li.hit').first();
  // Copy and Open show only on the hit pointed at.
  await page.mouse.move(0, 0);
  await expect(hit.locator('.actions')).toHaveCSS('opacity', '0');
  await hit.hover();
  await expect(hit.locator('.actions')).toHaveCSS('opacity', '1');
  // Each says what it does on pointing at it.
  const openButton = hit.getByRole('button', { name: /^Open in transcript/ });
  await expect(openButton.locator('.icon-tip')).toHaveCSS('opacity', '0');
  await openButton.hover();
  await expect(openButton.locator('.icon-tip')).toHaveText('Open');
  await expect(openButton.locator('.icon-tip')).toHaveCSS('opacity', '1');
  await expect(hit.getByRole('button', { name: /^Copy/ }).locator('.icon-tip')).toHaveCSS(
    'opacity',
    '0',
  );
  await openButton.click();

  await expect(page.getByRole('heading', { level: 1, name: 'Output' })).toBeAttached();
  const turn = page.locator(`li.turn[data-turn-id="${english.turnId}"]`);
  await expect(turn).toBeFocused();
  await expect(turn).toBeInViewport();
  await expect(turn).toHaveClass(/\bis-revealed\b/);
  const englishText = doc.translations.en?.texts[english.turnId];
  if (englishText) await expect(turn.locator('.text')).toHaveText(englishText);

  await clickInHeader(page, 'Home');
  await enterProject(page);
  await expect(box).toHaveValue(`"${english.phrase}"`);
  await expect(page.locator('li.result', { hasText: doc.source.fileName })).toBeVisible();
});

test("a hit opens to its whole turn without moving the snippet's words, and closes when clicked again or another opens", async ({
  page,
}) => {
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  const box = await openSearch(page);

  // Two long turns in different sessions, each found by four words from its middle.
  const long = docs.flatMap((doc) =>
    doc.turns.filter((t) => t.text.split(' ').length > 120).map((turn) => ({ doc, turn })),
  );
  const first = long[0]!;
  const second = long.find((l) => l.doc.id !== first.doc.id)!;
  const phrase = ({ turn }: typeof first) =>
    `"${turn.text
      .split(' ')
      .slice(60, 64)
      .join(' ')
      .replace(/[^\p{L}\p{N} ]/gu, '')}"`;
  await box.fill(`${phrase(first)} OR ${phrase(second)}`);
  const hitFor = ({ doc, turn }: typeof first) =>
    page
      .locator('li.result', { hasText: doc.source.fileName })
      .locator('li.hit', { hasText: formatTimestamp(turn.start) });
  const [hit1, hit2] = [hitFor(first), hitFor(second)];
  const toggle1 = hit1.locator('button.hit-toggle');
  const toggle2 = hit2.locator('button.hit-toggle');
  const quote1 = hit1.locator('.snippet');
  await expect(toggle1).toHaveAttribute('aria-expanded', 'false');

  /** Where the hit's first match is within the hit, once nothing moves. */
  const matchAt = async (hit: typeof hit1) => {
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
    return hit.evaluate((li) => {
      const mark = li.querySelector('.words mark')!.getBoundingClientRect();
      const card = li.getBoundingClientRect();
      return { x: Math.round(mark.x - card.x), y: Math.round(mark.y - card.y) };
    });
  };
  const closedAt = await matchAt(hit1);

  // A click on the quote opens it below the snippet's words, which stay where they were.
  await quote1.click();
  await expect(toggle1).toHaveAttribute('aria-expanded', 'true');
  expect(await matchAt(hit1)).toEqual(closedAt);
  await expect(quote1.locator('mark').first()).toBeInViewport();
  const open = await quote1.evaluate((el) => {
    const text = (selector: string) => el.querySelector(selector)?.textContent ?? '';
    return {
      // The snippet's … stays before its words; there's nothing missing there now.
      turn: text('.before') + text('.words').slice(1) + text('.after'),
      lines: el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
      scrolls: el.scrollHeight > el.clientHeight,
    };
  });
  expect(open.turn).toBe(first.turn.text);
  expect(open.lines).toBeGreaterThan(2.95);
  expect(open.scrolls).toBe(true);
  await expect(quote1).toHaveAttribute('tabindex', '0');

  // The turn before the words is above them.
  await quote1.evaluate((el) => (el.scrollTop = 0));
  await expect(quote1.locator('.before')).toBeInViewport();

  // Another hit, from the keyboard, closes the first, whose words glide back to where they were.
  await toggle2.focus();
  await page.keyboard.press('Enter');
  await expect(toggle2).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle1).toHaveAttribute('aria-expanded', 'false');
  expect(await matchAt(hit1)).toEqual(closedAt);
  await expect(quote1.locator('.after')).toHaveCount(0);
  await hit2.locator('.time').click();
  await expect(toggle2).toHaveAttribute('aria-expanded', 'false');
});

test('an open hit that a new search finds again is as tall as its snippet', async ({ page }) => {
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  const box = await openSearch(page);
  const turn = docs.flatMap((d) => d.turns).find((t) => t.text.split(' ').length > 120)!;
  const words = turn.text.split(' ').slice(60, 64).join(' ');
  const phrase = `"${words.replace(/[^\p{L}\p{N} ]/gu, '')}"`;
  await box.fill(phrase);
  const hit = page.locator('li.hit').first();
  const height = () =>
    hit.locator('.snippet').evaluate((el) => Math.round(el.getBoundingClientRect().height));
  await expect(hit).toBeVisible();
  const closed = await height();
  await hit.locator('.snippet').click();
  await expect.poll(height).toBeGreaterThan(closed);

  // Another search with the same answer: its element is kept.
  await box.fill(`${phrase} OR zzzz`);
  await expect(hit.locator('button.hit-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(height).toBe(closed);
});

test('a session lists its first 4 hits; Show all lists the rest below them, and Show fewer stays where it is', async ({
  page,
}) => {
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openSeeded(page);
  const box = await openSearch(page);
  await box.fill('the OR die OR le');
  const result = page.locator('li.result').first();
  const hits = result.locator('li.hit');
  await expect(hits).toHaveCount(4);
  const count = Number(/\d+/.exec((await result.locator('.hit-count').textContent()) ?? '')?.[0]);
  expect(count).toBeGreaterThan(4);

  /** Where an element is, once nothing moves: in the viewport, or within the scrolled results. */
  const at = async (locator: Locator) => {
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
    return locator.evaluate((el) => {
      const y = el.getBoundingClientRect().y;
      return {
        y: Math.round(y),
        inResults: Math.round(y + el.closest('.results-area')!.scrollTop),
      };
    });
  };

  // The first 4 stay where they are in every frame as the list grows; the first new hit takes focus.
  const fourth = await at(hits.nth(3));
  const frames = await result.evaluate(async (li) => {
    const hit = li.querySelectorAll('li.hit')[3]!;
    const area = li.closest('.results-area')!;
    const ys: number[] = [];
    li.querySelector<HTMLButtonElement>('button.show-all')!.click();
    do {
      await new Promise(requestAnimationFrame);
      ys.push(Math.round(hit.getBoundingClientRect().y + area.scrollTop));
    } while (document.getAnimations().length > 0);
    return ys;
  });
  expect(frames.length).toBeGreaterThan(2);
  expect(new Set(frames)).toEqual(new Set([fourth.inResults]));
  await expect(hits).toHaveCount(count);
  await expect(hits.nth(4).getByRole('button').first()).toBeFocused();

  // Show fewer, scrolled down to: it, and what's below it, stay put.
  const fewer = result.getByRole('button', { name: /^Show fewer/ });
  await fewer.scrollIntoViewIfNeeded();
  const before = await at(fewer);
  await fewer.click();
  await expect(hits).toHaveCount(4);
  const again = result.getByRole('button', { name: /^Show all/ });
  await expect(again).toBeFocused();
  expect((await at(again)).y).toBe(before.y);
});
