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

// Editing a summary by hand in Project mode (Phase 39, DECISIONS.md D60): typed in place, autosaved to its file with
// the change check, read back after a reload.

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
        quotes: [],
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

async function replaceText(page: Page, name: string | RegExp, text: string): Promise<void> {
  const block = box(page, name);
  await block.click();
  await block.press('Control+a');
  await page.keyboard.type(text);
}

test('edits are typed in place, saved to the file, and there after a reload', async ({ page }) => {
  const folder = await openSummary(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(box(page, 'Title')).toHaveAttribute('contenteditable', 'plaintext-only');

  await replaceText(page, 'Title', 'P07 – edited');
  await replaceText(page, /^Finding: How do people fit/, 'They charge by the bed.');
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
  expect(file.summary.researchQuestions[0]?.turnIds).toEqual(['t2']);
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

test('the arrow keys cross blocks, Enter splits a paragraph, and Escape stays in the summary', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();

  const title = box(page, 'Title');
  await title.click();
  await title.press('End');
  await page.keyboard.press('ArrowDown');
  await expect(box(page, 'Synopsis')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(title).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(box(page, 'Synopsis')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(title).toBeFocused();

  const first = box(page, 'Overview, paragraph 1');
  await first.click();
  await first.press('End');
  await page.keyboard.press('Enter');
  await expect(box(page, 'Overview, paragraph 2')).toBeFocused();
  await page.keyboard.type('A new paragraph.');
  await expect
    .poll(() => saved(folder).summary.overview)
    .toBe('The first paragraph.\n\nA new paragraph.\n\nThe second paragraph.');
  await expect(box(page, 'Overview, paragraph 3')).toHaveText('The second paragraph.');

  // Backspace at a paragraph's start joins it to the one above.
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect
    .poll(() => saved(folder).summary.overview)
    .toBe('The first paragraph. A new paragraph.\n\nThe second paragraph.');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
  await expect(page.getByRole('heading', { level: 2 })).toBeVisible();
  await expect(box(page, 'Title')).toBeVisible();
});

test('a quote is added by pasting its words, and removed', async ({ page }) => {
  const folder = await openSummary(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();

  await page.getByRole('button', { name: 'Add quote' }).first().click();
  const draft = box(page, 'New quote');
  await expect(draft).toBeFocused();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '<b>always take</b> the charger\nwith me');
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(draft).toHaveText('<b>always take</b> the charger with me');
  await replaceText(page, 'New quote', 'always take the charger with me');
  await page.keyboard.press('Enter');

  const question = page.locator('.questions > li').first();
  const card = question.locator('.quote-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('always take the charger with me');
  await expect(card).toContainText('Speaker 2');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.quotes)
    .toEqual([{ turnId: 't4', text: 'always take the charger with me' }]);

  await card.getByRole('button', { name: /^Remove quote/ }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => saved(folder).summary.researchQuestions[0]?.quotes).toEqual([]);
});

test('a file someone else changed stops saving, and Keep mine overwrites theirs', async ({
  page,
}) => {
  const folder = await openSummary(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await folder.put(
    ROOT,
    summaryFile,
    JSON.stringify({ ...seeded, summary: { ...seeded.summary, synopsis: 'Theirs.' } }),
  );
  await replaceText(page, 'Synopsis', 'Mine.');
  await expect(page.getByText("The project's copy of this summary has changed.")).toBeVisible();
  expect(saved(folder).summary.synopsis).toBe('Theirs.');

  await page.getByRole('button', { name: 'Keep mine' }).click();
  await expect(page.getByText("The project's copy of this summary has changed.")).toHaveCount(0);
  expect(saved(folder).summary.synopsis).toBe('Mine.');
});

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
  expect(await finding.getByRole('listitem').evaluate(read)).toBe('Cost\nand time');
  await expect(finding.locator('strong > em')).toHaveText('single');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await box(page, /^Finding: How do people fit/).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' too');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe('By the bed,  \nevery ***single*** night.\n\n- Cost  \n  and time too');
  expect(await finding.locator('.formatted-text > p').evaluate(read)).toBe(
    'By the bed,\nevery single night.',
  );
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
  await expect(finding.getByRole('listitem')).toHaveText([
    'How we talk to customers',
    'Our landing page',
    'Our portfolio planning process',
  ]);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const block = box(page, /^Finding: How do people fit/);
  // A line per item, with nothing else between them.
  expect(await block.evaluate((el: HTMLElement) => el.innerText)).toBe(list);
  await block.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Our prices');
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe(`${list}\n- Our prices`);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await expect(block).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(block).not.toBeFocused();

  // Typing in one paragraph of the overview leaves the list in the next one.
  await replaceText(page, 'Overview, paragraph 1', 'Changed.');
  await expect.poll(() => saved(folder).summary.overview).toBe(`Changed.\n\n${list}`);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(finding.getByRole('listitem')).toHaveCount(4);

  await page.getByRole('button', { name: 'Find and replace…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  await dialog.getByRole('textbox', { name: 'Find' }).fill('prices');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('costs');
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect
    .poll(() => saved(folder).summary.researchQuestions[0]?.finding)
    .toBe(`${list}\n- Our costs`);
  await page.keyboard.press('Escape');
  await expect(finding.getByRole('listitem')).toHaveCount(4);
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
    await box(page, 'Overview, paragraph 20').click();
    for (let i = 20; i > 4; i--) await page.keyboard.press('ArrowUp');
    const block = box(page, 'Overview, paragraph 4');
    await expect(block).toBeFocused();
    const bar = (await actions.boundingBox())!;
    expect((await block.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  });
}
