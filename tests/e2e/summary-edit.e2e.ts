import type { Page } from '@playwright/test';
import type { SessionSummaryFile } from '../../src/domain/summary';
import { makeSummaryFile, projectFiles, summaryPath } from '../../src/testing/projectSeed';
import {
  enterProject,
  expect,
  openHome,
  test,
  useProjectFolder,
  type ProjectFolderHarness,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// Editing a summary by hand in Project mode (Phase 39, D60; Phase 46, D76): one document typed in where the summary is
// read, autosaved to its file with the change check, read back after a reload.

const ROOT = 'Hearing at home';
const doc = translated(germanSession(7));
const base = makeSummaryFile(doc);
const seeded: SessionSummaryFile = {
  ...base,
  summary: {
    ...base.summary,
    title: 'P07 – home visit',
    overview: 'The first paragraph.\n\nThe second paragraph.',
    researchQuestions: [
      {
        question: 'How do people fit charging into their day?',
        finding: 'Charging is part of the bedtime routine.',
        turnIds: ['t2'],
        quotes: [{ turnId: 't4', text: 'always take the charger with me' }],
      },
    ],
  },
};
const summaryFile = summaryPath(doc);

async function openSummary(page: Page, summary = seeded.summary): Promise<ProjectFolderHarness> {
  const folder = await useProjectFolder(page, {
    [ROOT]: {
      ...projectFiles([doc]),
      [summaryFile]: `${JSON.stringify({ ...seeded, summary, futureField: 'kept' }, null, 2)}\n`,
    },
  });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await page.getByRole('listbox').getByRole('option').filter({ hasText: 'P07' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'P07 – home visit' })).toBeVisible();
  return folder;
}

const saved = (folder: ProjectFolderHarness) =>
  JSON.parse(folder.files(ROOT)[summaryFile] ?? '{}') as SessionSummaryFile & {
    futureField?: string;
  };

const box = (page: Page, name: string | RegExp) => page.getByRole('textbox', { name });
const summary = (page: Page) => box(page, 'Summary');

async function edit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(summary(page)).toBeVisible();
}

/** Selects a paragraph's text (three clicks, as a user would) and types over it. */
async function typeOver(page: Page, text: string, typed: string): Promise<void> {
  await summary(page).getByText(text, { exact: true }).click({ clickCount: 3 });
  await page.keyboard.type(typed);
}

/** The caret right after `text`, as a click there would put it. */
async function caretAfter(page: Page, text: string): Promise<void> {
  await selectAcross(page, text, text, text.length, text.length);
}

/**
 * Selects from `skip` characters into `from` to `length` characters into `to`, as a drag with the mouse would. Each is
 * in one piece of text.
 */
async function selectAcross(
  page: Page,
  from: string,
  to: string,
  length: number,
  skip = 0,
): Promise<void> {
  await page.evaluate(
    ([a, b, n, k]) => {
      const textNode = (text: string) => {
        const walker = document.createTreeWalker(
          document.querySelector('.ProseMirror')!,
          NodeFilter.SHOW_TEXT,
        );
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(text);
          if (at >= 0) return [node, at] as const;
        }
        throw new Error(`No "${text}"`);
      };
      const [start, startAt] = textNode(a);
      const [end, endAt] = textNode(b);
      (document.querySelector('.ProseMirror') as HTMLElement).focus();
      document.getSelection()!.setBaseAndExtent(start, startAt + k, end, endAt + n);
    },
    [from, to, length, skip] as const,
  );
}

test('edits are typed in place, saved to the file, and there after a reload', async ({ page }) => {
  const folder = await openSummary(page);
  const headings = page.locator('.session-summary h3');
  await expect(headings).toHaveText(['Overview', 'Respondents', 'Research questions', 'Themes']);
  await edit(page);
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(box(page, 'Title')).toHaveAttribute('contenteditable', 'plaintext-only');
  // The same headings, in the document, and not to be typed in.
  await expect(headings).toHaveText(['Overview', 'Respondents', 'Research questions', 'Themes']);
  await expect(summary(page).locator('h3').first()).toHaveAttribute('contenteditable', 'false');

  await box(page, 'Title').click();
  await box(page, 'Title').press('Control+a');
  await page.keyboard.type('P07 – edited');
  await typeOver(page, 'Charging is part of the bedtime routine.', 'They charge by the bed.');
  await expect.poll(() => saved(folder).summary.title).toBe('P07 – edited');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe('They charge by the bed.');
  // Every other field is the model's, and a field this build doesn't know is kept.
  const file = saved(folder);
  expect(file).toMatchObject({
    createdAt: seeded.createdAt,
    transcriptHash: seeded.transcriptHash,
    model: seeded.model,
    futureField: 'kept',
  });
  expect(file.summary.researchQuestions[0]).toMatchObject({
    turnIds: ['t2'],
    quotes: seeded.summary.researchQuestions[0]!.quotes,
  });
  expect(file.summary.overview).toBe(seeded.summary.overview);
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText('P07 – edited');

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(page.locator('[contenteditable]')).toHaveCount(0);

  await page.reload();
  await enterProject(page);
  await page.getByRole('listbox').getByRole('option').filter({ hasText: 'P07' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'P07 – edited' })).toBeVisible();
  await expect(page.getByText('They charge by the bed.')).toBeVisible();
});

test('Return keeps to its text, the keys cross fields, and Escape goes to Done', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  const file = () => saved(folder).summary;

  // Return: a new paragraph, and Shift+Return a line break, in the same text.
  await caretAfter(page, 'The first paragraph.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A new paragraph.');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('On a line.');
  await expect
    .poll(() => file().overview)
    .toBe('The first paragraph.\n\nA new paragraph.  \nOn a line.\n\nThe second paragraph.');

  // In a line of its own, Return goes on to the next field.
  await caretAfter(page, 'Country');
  await page.keyboard.press('Enter');
  await page.keyboard.type('In ');
  await expect.poll(() => file().respondents[0]?.attributes[0]?.value).toBe('In Germany');

  // Backspace at a text's start goes to the end of the one above and joins nothing; ↓ comes back.
  await summary(page).getByText('The first paragraph.').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('!');
  await expect.poll(() => file().synopsis).toBe(`${seeded.summary.synopsis}!`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('>');
  await expect.poll(() => file().overview).toMatch(/^>The first paragraph\./);

  // ↑ from the first line goes to the title, and Return or ↓ from there back into the document.
  await summary(page)
    .getByText(seeded.summary.synopsis + '!')
    .click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await expect(box(page, 'Title')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(summary(page)).toBeFocused();
  await page.keyboard.type('<');
  await expect.poll(() => file().synopsis).toMatch(/^<A short session/);

  // Tab in a list's first item, which can't go in further, stays in the document.
  await typeOver(page, 'The second paragraph.', '- one');
  await page.keyboard.press('Tab');
  await expect(summary(page)).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
  expect(file().title).toBe(seeded.summary.title);
});

test('a selection across sections is cut or typed over field by field, and undone at once', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  const file = () => saved(folder).summary;

  // From the synopsis into the overview: each keeps what is outside the selection.
  await selectAcross(page, 'A short session', 'The first paragraph.', 4);
  await page.keyboard.press('Control+x');
  await expect.poll(() => file().synopsis).toBe('');
  expect(file().overview).toBe('first paragraph.\n\nThe second paragraph.');
  await page.keyboard.press('Control+z');
  await expect.poll(() => file().overview).toBe(seeded.summary.overview);
  expect(file().synopsis).toBe(seeded.summary.synopsis);

  await selectAcross(page, 'session about', 'The second', 4);
  await page.keyboard.type('X');
  await expect.poll(() => file().synopsis).toBe('A short X');
  expect(file().overview).toBe('second paragraph.');
  await page.keyboard.press('Control+z');
  await expect.poll(() => file().synopsis).toBe(seeded.summary.synopsis);
  expect(file().overview).toBe(seeded.summary.overview);

  // An input method's text goes in the same way (Japanese, through Chromium's own input).
  const cdp = await page.context().newCDPSession(page);
  await selectAcross(page, 'session about', 'The second', 4);
  await cdp.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '仮名' });
  await expect.poll(() => file().synopsis).toBe('A short 仮名');
  expect(file().overview).toBe('second paragraph.');
  expect(file().respondents).toEqual(seeded.summary.respondents);
  await page.keyboard.press('Control+z');
  await expect.poll(() => file().synopsis).toBe(seeded.summary.synopsis);
});

test('the buttons and the keys format the text, and undo and redo cover every change', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  const file = () => saved(folder).summary;
  const toolbar = page.locator('.head-actions').getByRole('toolbar', { name: 'Editing' });
  const tool = (name: string) => toolbar.getByRole('button', { name, exact: true });
  const formatting = ['Bold', 'Italic', 'Bulleted list', 'Numbered list'];

  // Bold from its button, italic from its key; the caret stays in the text.
  await selectAcross(page, 'The first paragraph.', 'The first paragraph.', 9, 4);
  await tool('Bold').click();
  await expect(tool('Bold')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+i');
  await expect
    .poll(() => file().overview)
    .toBe('The ***first*** paragraph.\n\nThe second paragraph.');
  await expect(summary(page)).toBeFocused();

  // A list from its button, and one from "1. " at a line's start.
  await caretAfter(page, 'The second paragraph.');
  await tool('Bulleted list').click();
  await expect(tool('Bulleted list')).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => file().overview)
    .toBe('The ***first*** paragraph.\n- The second paragraph.');
  await caretAfter(page, 'How charging fits the day.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1. Mornings');
  await expect(tool('Numbered list')).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => file().themes[0]?.description)
    .toBe('How charging fits the day.\n1. Mornings');

  // None of it in a line of its own: its key does nothing there.
  await caretAfter(page, 'charging routines');
  for (const name of formatting) await expect(tool(name)).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('!');
  await expect.poll(() => file().themes[0]?.name).toBe('charging routines!');

  // Removing a theme is undone with its quotes and turn ids, and redone, by the buttons and the keys.
  const removed = seeded.summary.themes[1]!;
  await page.getByRole('button', { name: `Remove theme: ${removed.name}` }).click();
  await expect.poll(() => file().themes).toHaveLength(1);
  await tool('Undo').click();
  await expect.poll(() => file().themes[1]).toEqual(removed);
  await tool('Redo').click();
  await expect.poll(() => file().themes).toHaveLength(1);
  await page.keyboard.press('Control+z');
  await expect.poll(() => file().themes[1]).toEqual(removed);
  await page.keyboard.press('Control+y');
  await expect.poll(() => file().themes).toHaveLength(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => file().themes).toHaveLength(1);
  await expect(tool('Redo')).toHaveAttribute('aria-disabled', 'true');

  // Done ends the history: Edit starts a new one, and the buttons go with Done.
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(toolbar).toHaveCount(0);
  await edit(page);
  await expect(tool('Undo')).toHaveAttribute('aria-disabled', 'true');
});

test('a quote is shown as its card, selected with the arrows, and removed', async ({ page }) => {
  const folder = await openSummary(page);
  await edit(page);
  const question = page.locator('.questions > li').first();
  const card = question.locator('.quote-card');
  await expect(card).toContainText('always take the charger with me');

  await card.getByRole('button', { name: /^Remove quote/ }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => saved(folder).summary.researchQuestions[0]?.quotes).toEqual([]);
  await page.keyboard.press('Control+z');
  await expect(card).toHaveCount(1);

  // ↓ at the end of the finding stops on the quote, and Backspace removes it.
  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await page.keyboard.press('ArrowDown');
  await expect(question.locator('.ProseMirror-selectednode')).toHaveCount(1);
  await page.keyboard.press('Backspace');
  await expect(card).toHaveCount(0);
  await expect.poll(() => saved(folder).summary.researchQuestions[0]?.quotes).toEqual([]);
  await page.keyboard.type(' Typed.');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe('Charging is part of the bedtime routine. Typed.');
});

/** A paste into what has focus, as the browser sends it. */
async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await page.evaluate((entries) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) clipboardData.setData(type, value);
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);
}

test('a quote is added from the toolbar by pasting its words, and taken back by one undo', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  const quotes = () => saved(folder).summary.researchQuestions[0]?.quotes;
  const addQuote = page.locator('.head-actions').getByRole('button', { name: 'Add quote' });
  const question = page.locator('.questions > li').first();
  const draft = question.locator('.quote-draft');
  const cards = question.locator('.quote-card');

  // Only in a question or a theme.
  await caretAfter(page, 'The first paragraph.');
  await expect(addQuote).toHaveAttribute('aria-disabled', 'true');
  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await expect(addQuote).not.toHaveAttribute('aria-disabled');
  await addQuote.click();
  await expect(draft).toHaveAttribute('data-placeholder', 'Quote');
  await expect(summary(page)).toBeFocused();
  await expect(addQuote).toHaveAttribute('aria-disabled', 'true');

  // Pasted as one line of plain words, then found in the transcript when the caret leaves.
  await paste(page, {
    'text/html': '<p>on the <b>charger</b></p><p>by the bed</p>',
    'text/plain': 'on the charger\n\nby the bed',
  });
  await expect(draft).toHaveText('on the charger by the bed');
  await page.keyboard.press('Enter');
  await expect(draft).toHaveCount(0);
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1)).toContainText('on the charger by the bed');
  await expect(cards.nth(1)).toContainText('Speaker 2');
  const added = { turnId: 't2', text: 'on the charger by the bed' };
  await expect.poll(quotes).toEqual([seeded.summary.researchQuestions[0]!.quotes[0], added]);

  // One undo gives the line back with its words; Done makes it the quote again.
  await page.keyboard.press('Control+z');
  await expect(draft).toHaveText('on the charger by the bed');
  await expect.poll(quotes).toHaveLength(1);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect.poll(quotes).toHaveLength(2);

  // An empty line goes when the caret leaves it, with nothing saved and nothing to undo.
  await edit(page);
  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await addQuote.click();
  await page.keyboard.press('ArrowUp');
  await expect(draft).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');

  await cards
    .nth(1)
    .getByRole('button', { name: /^Remove quote/ })
    .click();
  await expect.poll(quotes).toHaveLength(1);
});

test('the field the caret enters is named and tinted, and so is one pointed at (Phase 46)', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSummary(page);
  await edit(page);
  const live = page.locator('.summary-editor > [aria-live="polite"]');
  const background = (el: ReturnType<Page['locator']>) =>
    el.evaluate((node) => getComputedStyle(node).backgroundColor);
  const clear = 'rgba(0, 0, 0, 0)';
  const synopsis = summary(page).locator('.synopsis');
  const overview = summary(page).locator('.section').first().locator('.field');

  // From the title into the document, then ↓ into the next field.
  await box(page, 'Title').click();
  await page.keyboard.press('Enter');
  await expect(live).toHaveText('Synopsis');
  await expect(summary(page).locator('.has-caret')).toHaveCount(1);
  const withCaret = await background(synopsis);
  expect(withCaret).not.toBe(clear);
  await caretAfter(page, seeded.summary.synopsis);
  await page.keyboard.press('ArrowDown');
  await expect(live).toHaveText('Overview');
  await expect.poll(() => background(overview)).toBe(withCaret);
  await expect.poll(() => background(synopsis)).toBe(clear);

  // Pointed at: a lighter tint. None once the document has lost focus, except where the pointer is.
  await synopsis.hover();
  const pointed = await background(synopsis);
  expect(pointed).not.toBe(clear);
  expect(pointed).not.toBe(withCaret);
  await page.keyboard.press('Escape');
  await expect.poll(() => background(overview)).toBe(clear);

  // A quote stopped on with ↓, a line for a new one, and the quote it becomes.
  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await expect(live).toHaveText('Finding: How do people fit charging into…');
  await page.keyboard.press('ArrowDown');
  await expect(live).toHaveText('Quote: always take the charger with me');
  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await page.locator('.head-actions').getByRole('button', { name: 'Add quote' }).click();
  await expect(live).toHaveText('New quote');
  await page.keyboard.type('on the charger by the bed');
  await page.keyboard.press('ArrowUp');
  // ↑ stops on the quote above it.
  await expect(live).toHaveText('Quote added. Quote: always take the charger with me');
  await page.locator('.head-actions').getByRole('button', { name: 'Add quote' }).click();
  await page.keyboard.type('words nobody said');
  await page.keyboard.press('Escape');
  await expect(live).toHaveText('Quote added. Not found in the transcript');
});

test('pasted text keeps its bold and lists and loses the rest; dropped text goes in as one line in a name', async ({
  page,
  consoleErrors,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  const file = () => saved(folder).summary;

  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await page.keyboard.press('Enter');
  await paste(page, {
    'text/html':
      '<h2>Also</h2><p>Some <b>bold</b> and <a href="https://example.test">a link</a></p>' +
      '<ul><li>One</li><li>Two</li></ul><img src="x" onerror="window.__ran = 1">' +
      '<script>window.__ran = 2</script>',
    'text/plain': 'Also',
  });
  await expect
    .poll(() => file().researchQuestions[0]?.finding)
    .toBe(
      'Charging is part of the bedtime routine.\n\nAlso\n\nSome **bold** and a link\n- One\n- Two',
    );
  expect(await page.evaluate(() => (window as { __ran?: number }).__ran)).toBeUndefined();
  // Chromium 156 reports the image's onerror as blocked by the CSP even in the detached document that parses the paste,
  // where it could never run. Edge and Chrome 159 don't.
  const isBlockedHandler = (e: string) => e.startsWith('Executing inline event handler violates');
  const unexpected = consoleErrors.filter((e) => !isBlockedHandler(e));
  consoleErrors.splice(0, consoleErrors.length, ...unexpected);
  await expect(summary(page).locator('h2, h3:not([contenteditable="false"]), a, img')).toHaveCount(
    0,
  );

  // Dropped on a new theme's empty name, from another page: one line.
  await page.getByRole('button', { name: 'Add theme' }).click();
  await page.evaluate(() => {
    const name = [...document.querySelectorAll('.summary-document .theme-name')].at(-1)!;
    const box = name.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/html', '<p>Cost</p><p>and <b>time</b></p>');
    dataTransfer.setData('text/plain', 'Cost\n\nand time');
    name.dispatchEvent(
      new DragEvent('drop', {
        dataTransfer,
        clientX: box.left + 2,
        clientY: box.top + box.height / 2,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect.poll(() => file().themes.at(-1)?.name).toBe('Cost and time');
  expect(file().themes.at(-1)?.description).toBe('');
});

test('a file someone else changed stops saving, and Keep mine overwrites theirs', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  await folder.put(
    ROOT,
    summaryFile,
    JSON.stringify({ ...seeded, summary: { ...seeded.summary, synopsis: 'Theirs.' } }),
  );
  await typeOver(page, seeded.summary.synopsis, 'Mine.');
  await expect(page.getByText("The project's copy of this summary has changed.")).toBeVisible();
  expect(saved(folder).summary.synopsis).toBe('Theirs.');

  await page.getByRole('button', { name: 'Keep mine' }).click();
  await expect(page.getByText("The project's copy of this summary has changed.")).toHaveCount(0);
  expect(saved(folder).summary.synopsis).toBe('Mine.');
});

test("changes that couldn't be saved when the summary was left are kept, and said on every page", async ({
  page,
}) => {
  const folder = await openSummary(page);
  await edit(page);
  await folder.put(
    ROOT,
    summaryFile,
    JSON.stringify({ ...seeded, summary: { ...seeded.summary, synopsis: 'Theirs.' } }),
  );
  await typeOver(page, seeded.summary.synopsis, 'Mine.');
  // Leaves without waiting for the notice on the summary itself.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const notice = page.getByText("Your changes to the summary “P07 – home visit” aren't saved.");
  await expect(notice).toBeVisible();
  await page.getByRole('button', { name: 'Open summary' }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByText('Mine.')).toBeVisible();
  await page.getByRole('button', { name: 'Keep mine' }).click();
  await expect(page.getByText("The project's copy of this summary has changed.")).toHaveCount(0);
  expect(saved(folder).summary.synopsis).toBe('Mine.');
});

for (const width of [375, 1280]) {
  test(`nothing moves when Edit is pressed (${width}px wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openSummary(page);
    const places = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.session-summary :is(h3, .question, .respondent-name, .quote-card)',
          ),
        ].map((el) => {
          const box = el.getBoundingClientRect();
          return `${el.textContent!.slice(0, 20)} ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}`;
        }),
      );
    const read = await places();
    expect(read.length).toBeGreaterThan(7);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(summary(page)).toBeVisible();
    expect(await places()).toEqual(read);
  });
}

test('Find and replace changes the summary without Edit, saves it, and leaves the questions (D74)', async ({
  page,
}) => {
  const folder = await openSummary(page);
  const opener = page.getByRole('button', { name: 'Find and replace…' });
  await page
    .locator('.questions > li p')
    .nth(1)
    .dblclick({ position: { x: 5, y: 5 } });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  await expect(dialog.getByRole('textbox', { name: 'Find' })).toHaveValue('Charging');

  await dialog.getByRole('textbox', { name: 'Find' }).fill('paragraph');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('part');
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await expect(dialog.getByRole('option').first()).toContainText('Overview');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect
    .poll(() => saved(folder).summary.overview)
    .toBe('The first paragraph.\n\nThe second part.');

  await dialog.getByRole('textbox', { name: 'Find' }).fill('CHARGING');
  const matches = await dialog.getByRole('option').count();
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('Powering up');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.locator('.count')).toHaveText(/^\d+ replaced$/);
  expect(matches).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await expect(page.locator('[contenteditable]')).toHaveCount(0);

  await expect
    .poll(() => saved(folder).summary.researchQuestions[0])
    .toMatchObject({
      question: 'How do people fit charging into their day?',
      finding: 'Powering up is part of the bedtime routine.',
    });
  expect(saved(folder)).toMatchObject({ createdAt: seeded.createdAt, futureField: 'kept' });

  await page.reload();
  await enterProject(page);
  await page.getByRole('listbox').getByRole('option').filter({ hasText: 'P07' }).click();
  await expect(page.getByText('Powering up is part of the bedtime routine.')).toBeVisible();
});

test('a line break and bold italic are read as they are, and kept by an edit (Phase 46)', async ({
  page,
}) => {
  const folder = await openSummary(page, {
    ...seeded.summary,
    researchQuestions: [
      {
        ...seeded.summary.researchQuestions[0]!,
        finding: 'By the bed,  \nevery ***single*** night.\n\n- Cost  \n  and time',
      },
    ],
  });
  const finding = page.locator('.questions > li').first();
  const read = (el: HTMLElement) => el.innerText;
  expect(await finding.locator('.formatted-text > p').evaluate(read)).toBe(
    'By the bed,\nevery single night.',
  );
  expect(await finding.locator('.formatted-text').getByRole('listitem').evaluate(read)).toBe(
    'Cost\nand time',
  );
  await expect(finding.locator('strong > em')).toHaveText('single');

  await edit(page);
  // Shown in the document as when read.
  await expect(finding.locator('strong > em')).toHaveText('single');
  await caretAfter(page, 'and time');
  await page.keyboard.type(' too');
  await page.getByRole('button', { name: 'Done' }).click();
  // A changed text is written in the format's own way: a list on the line after its paragraph (Phase 46, Task 1).
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe('By the bed,  \nevery ***single*** night.\n- Cost  \n  and time too');
  expect(await finding.locator('.formatted-text').getByRole('listitem').evaluate(read)).toBe(
    'Cost\nand time too',
  );
  expect(await finding.locator('.formatted-text > p').evaluate(read)).toBe(
    'By the bed,\nevery single night.',
  );
});

test('a hostile summary from a shared folder opens and can be edited (security audit SEC-2)', async ({
  page,
}) => {
  const spaces = ' '.repeat(40_000);
  await openSummary(page, {
    ...seeded.summary,
    synopsis: `# Heading${spaces}end`,
    overview: `We need: 1. Batteries${spaces}end`,
    themes: [
      {
        name: 'Charging',
        description: '**open '.repeat(6_000),
        turnIds: ['t2'],
        isNew: false,
        quotes: [],
      },
    ],
  });
  await expect(page.locator('.synopsis')).toContainText('Heading');
  await edit(page);
  await caretAfter(page, 'Charging is part of the bedtime routine.');
  await page.keyboard.type(' Always.');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Charging is part of the bedtime routine. Always.')).toBeVisible();
});

test('a list in the text is shown as one, and edited and replaced with its lines (D75)', async ({
  page,
}) => {
  const list =
    'We need to improve:\n- How we talk to customers\n- Our landing page\n- Our portfolio planning process';
  const folder = await openSummary(page, {
    ...seeded.summary,
    overview: `First.\n\n${list}`,
    researchQuestions: [{ ...seeded.summary.researchQuestions[0]!, finding: list }],
  });
  const finding = page.locator('.questions > li').first();
  const items = ['How we talk to customers', 'Our landing page', 'Our portfolio planning process'];
  await expect(finding.locator('.formatted-text').getByRole('listitem')).toHaveText(items);

  await edit(page);
  await expect(finding.locator('.formatted-text').getByRole('listitem')).toHaveText(items);
  await finding.getByText('Our portfolio planning process').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Our prices');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe(`${list}\n- Our prices`);
  // Tab and Shift+Tab move an item in and out.
  await page.keyboard.press('Tab');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe(`${list}\n  - Our prices`);
  await page.keyboard.press('Shift+Tab');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe(`${list}\n- Our prices`);

  // Typing in one paragraph of the overview leaves the list in the next one.
  await typeOver(page, 'First.', 'Changed.');
  await expect.poll(() => saved(folder).summary.overview).toBe(`Changed.\n\n${list}`);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(finding.locator('.formatted-text').getByRole('listitem')).toHaveCount(4);

  await page.getByRole('button', { name: 'Find and replace…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  await dialog.getByRole('textbox', { name: 'Find' }).fill('prices');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('costs');
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe(`${list}\n- Our costs`);
  await page.keyboard.press('Escape');
  await expect(finding.locator('.formatted-text').getByRole('listitem')).toHaveCount(4);
});

for (const width of [1280, 600]) {
  test(`the actions scroll with the summary to the top, then stay there (${width}px wide)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 500 });
    const paragraphs = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of the overview.`);
    await openSummary(page, { ...seeded.summary, overview: paragraphs.join('\n\n') });
    const actions = page.locator('.head-actions');
    // The detail pane scrolls in a wide window, and the page in a narrow one.
    const scroller = await page.evaluateHandle((wide) => {
      const pane = document.querySelector('.detail-pane');
      return (wide ? pane : document.scrollingElement)!;
    }, width > 768);
    const scrollTo = (top: number) => scroller.evaluate((el, y) => el.scrollTo(0, y), top);
    /** How far the actions are below the top of what scrolls. */
    const offset = async () => {
      const top = await scroller.evaluate((el) =>
        el === document.scrollingElement ? 0 : el.getBoundingClientRect().top,
      );
      return (await actions.boundingBox())!.y - top;
    };

    await scrollTo(0);
    const rest = await offset();
    expect(rest).toBeGreaterThan(20);
    await scrollTo(10);
    expect(await offset()).toBeCloseTo(rest - 10, 0);
    for (const top of [rest + 20, 600, 100_000]) {
      await scrollTo(top);
      expect(await offset()).toBeCloseTo(0, 0);
    }

    // They work from there, without scrolling the summary, and text reached with the keyboard isn't under them.
    // (The mouse is moved by hand: Playwright's own click scrolls a pinned button first.)
    await scrollTo(600);
    const scrolled = () => scroller.evaluate((el) => el.scrollTop);
    const replace = page.getByRole('button', { name: 'Find and replace…' });
    const { x, y } = (await replace.boundingBox())!;
    await page.mouse.click(x + 10, y + 10);
    await expect(page.getByRole('dialog', { name: 'Find and replace' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(replace).toBeFocused();
    expect(await scrolled()).toBe(600);
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
    expect(await scrolled()).toBe(600);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
    await summary(page).getByText('Paragraph 20 of the overview.').click();
    for (let i = 20; i > 4; i--) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Home');
    await page.keyboard.type('>');
    const block = summary(page).getByText('>Paragraph 4 of the overview.');
    await expect(block).toBeVisible();
    const bar = (await actions.boundingBox())!;
    expect((await block.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  });
}
