import type { Locator, Page } from '@playwright/test';
import {
  agentMessage,
  apiError,
  brokenToolUseBlock,
  textBlock,
  thinkingBlock,
  toolUseBlock,
} from '../../src/testing/agent';
import { functionCallPart, geminiTurn, geminiUsage, textPart } from '../../src/testing/geminiAgent';
import {
  projectFiles,
  summaryFileText,
  summaryPath,
  transcriptFileText,
  transcriptPath,
} from '../../src/testing/projectSeed';
import { DEFAULT_CLAUDE, DEFAULT_GEMINI } from '../../src/testing/modelRoles';
import {
  enterProject,
  expect,
  mockAgent,
  mockGeminiAgent,
  openHome,
  test,
  useProjectFolder,
  type AgentReply,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// Phase 17: the project chat in Analyse mode. Claude is mocked with scripted streamed replies: tool calls, which run
// for real on the seeded project, then an answer.

const ROOT = 'Hearing at home';
const DOCS = [1, 2].map((n) => translated(germanSession(n)));
const SEEDED = {
  [ROOT]: {
    ...projectFiles(DOCS),
    ...Object.fromEntries(DOCS.map((d) => [summaryPath(d), summaryFileText(d)])),
  },
};

/** s1 is P01 (the oldest recording); its t2 is "I put them on the charger by the bed every evening." */
const QUOTE = 'I put them on the charger by the bed every evening.';
const CITATION = `"${QUOTE}" — Speaker 2, 00:00:10, Summary of P01 Hamburg home visit.m4a (translated from German)`;

/** What two requests with `USAGE` cost, as an answer shows it: "$0.60". */
const costOfTwo = ({ prices }: { prices: { input: number; output: number } }) =>
  `$${(2 * (0.1 * prices.input + 0.01 * prices.output)).toFixed(2)}`;

const USAGE = {
  input_tokens: 100_000,
  output_tokens: 10_000,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

const search = (query: string): AgentReply => ({
  message: agentMessage([toolUseBlock(`tu_${query}`, 'search_transcripts', { query })], {
    usage: USAGE,
  }),
});
const says = (text: string): AgentReply => ({
  message: agentMessage([textBlock(text)], { usage: USAGE }),
});

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** Opens the seeded project in Analyse mode, with the Claude key remembered. */
async function openChat(page: Page, withKey = true) {
  if (withKey) {
    await page.addInitScript(() =>
      localStorage.setItem('describe.v1.key.claude', JSON.stringify('test-key')),
    );
  }
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();
}

const question = (page: Page) => page.getByRole('textbox', { name: 'Question' });
const answers = (page: Page) => page.locator('.chat-message.answer');

async function ask(page: Page, text: string) {
  await question(page).fill(text);
  await question(page).press('Enter');
}

test('a question streams an answer with its activity, cost and a checked quote that copies', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, (n) =>
    n === 0
      ? search('charg*')
      : says(`Most people charge at night.\n\n<quote ref="s1/t2">${QUOTE}</quote>`),
  );
  await openChat(page);

  await ask(page, 'Where do people charge?');
  const answer = answers(page).first();
  await expect(answer).toContainText('Most people charge at night.');
  await expect(page.getByRole('status').filter({ hasText: 'Answer ready' })).toBeAttached();
  await expect(question(page)).toBeFocused();
  expect(calls).toHaveLength(2);
  expect(calls[0]!.key).toBe('test-key');
  expect(calls[0]!.body.tools.map((t) => t.name)).toContain('search_transcripts');

  // The details: collapsed, with the summary line, opening to the activity.
  const details = answer.locator('details');
  await expect(details.locator('summary')).toHaveText(`1 search · ≈ ${costOfTwo(DEFAULT_CLAUDE)}`);
  await expect(details.locator('li')).toBeHidden();
  await details.locator('summary').click();
  await expect(details.locator('li')).toHaveText([/^Searched "charg\*"/]);

  const card = answer.locator('.quote-card');
  await expect(card.locator('blockquote')).toHaveText(`“${QUOTE}”`);
  await expect(card.locator('.source')).toHaveText(
    'Speaker 2 · 00:00:10 · Summary of P01 Hamburg home visit.m4a · translated from German',
  );
  await card.getByRole('button', { name: /^Copy quote: I put them on the charger/ }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CITATION);
});

test('with Gemini, a question runs a function call, streams a checked quote that copies, and echoes the signature', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await useProjectFolder(page, SEEDED);
  await page.addInitScript(() =>
    localStorage.setItem('describe.v1.key.gemini', JSON.stringify('test-key-gemini')),
  );
  const claude = await mockAgent(page, () => says('Not Claude.'));
  // As many tokens as `USAGE`.
  const usage = geminiUsage(100_000, 10_000);
  const calls = await mockGeminiAgent(page, (n) =>
    n === 0
      ? {
          response: geminiTurn(
            [functionCallPart('search_transcripts', { query: 'charg*' }, { signature: 'sig-e2e' })],
            { usage },
          ),
        }
      : {
          response: geminiTurn(
            [textPart(`Most people charge at night.\n\n<quote ref="s1/t2">${QUOTE}</quote>`)],
            { usage },
          ),
        },
  );
  await openChat(page, false);
  await page.getByLabel('Model').selectOption({ label: DEFAULT_GEMINI.label });

  await ask(page, 'Where do people charge?');
  const answer = answers(page).first();
  await expect(answer).toContainText('Most people charge at night.');
  await expect(page.getByRole('status').filter({ hasText: 'Answer ready' })).toBeAttached();
  expect(claude).toHaveLength(0);
  expect(calls).toHaveLength(2);
  expect(calls[0]!.key).toBe('test-key-gemini');
  expect(calls[0]!.url).toContain(`/models/${DEFAULT_GEMINI.id}:streamGenerateContent?alt=sse`);
  expect(calls[0]!.body.tools[0]!.functionDeclarations.map((f) => f.name)).toContain(
    'search_transcripts',
  );
  // The model's turn goes back as it came, its thought signature included, then the function's response.
  const contents = calls[1]!.body.contents;
  expect(contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
  expect(contents[1]!.parts[0]).toEqual({
    functionCall: { name: 'search_transcripts', args: { query: 'charg*' } },
    thoughtSignature: 'sig-e2e',
  });
  expect(contents[2]!.parts[0]).toMatchObject({
    functionResponse: { name: 'search_transcripts', response: { output: expect.any(String) } },
  });

  const details = answer.locator('details');
  await expect(details.locator('summary')).toHaveText(`1 search · ≈ ${costOfTwo(DEFAULT_GEMINI)}`);
  await details.locator('summary').click();
  await expect(details.locator('li')).toHaveText([/^Searched "charg\*"/]);

  const card = answer.locator('.quote-card');
  await expect(card.locator('blockquote')).toHaveText(`“${QUOTE}”`);
  await card.getByRole('button', { name: /^Copy quote: I put them on the charger/ }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CITATION);
});

test('an invented or unsafely cut quote is marked, with Open and no Copy', async ({ page }) => {
  await useProjectFolder(page, SEEDED);
  await mockAgent(page, () =>
    says(
      [
        `<quote ref="s1/t2">${QUOTE}</quote>`,
        '<quote ref="s2/t4">Then I always take the charger with me</quote>',
        '<quote ref="s1/t4">I never charge them at all</quote>',
        // Its words are in the turn, but a part of two words is too short to keep (D44).
        '<quote ref="s1/t2">I put … every evening</quote>',
        // An invented quote is marked, however its tag is written.
        '<quote ref="s1/t4" speaker="Anna">I gave up on them</quote>',
        '<quote>They never fit me</quote>',
        'Text that looks like <b>HTML</b> stays text.',
      ].join('\n'),
    ),
  );
  await openChat(page);

  await ask(page, 'Quotes about charging?');
  const answer = answers(page).first();
  const cards = answer.locator('.quote-card');
  await expect(cards).toHaveCount(6);
  // No Copy; Open, to check them against their turns.
  const buttons = (card: Locator) =>
    card.getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  await expect(cards.nth(2)).toContainText('Not found in the transcript');
  expect(await buttons(cards.nth(2))).toEqual(['Open in transcript: I never charge them at all']);
  await expect(cards.nth(3)).toContainText('Left-out words may change the meaning');
  await expect(cards.nth(3).locator('blockquote')).toHaveText('“I put … every evening”');
  expect(await buttons(cards.nth(3))).toEqual(['Open in transcript: I put … every evening']);
  await expect(cards.nth(4)).toContainText('Not found in the transcript');
  expect(await buttons(cards.nth(4))).toEqual(['Open in transcript: I gave up on them']);
  await expect(cards.nth(5)).toContainText('Not found in the transcript');
  expect(await buttons(cards.nth(5))).toEqual([]);
  await expect(answer).not.toContainText('<quote');
  await expect(answer).toContainText('Text that looks like <b>HTML</b> stays text.');
  await expect(answer.locator('b')).toHaveCount(0);
  await expect(answer.getByRole('button', { name: 'Copy all quotes' })).toHaveCount(0);
});

test('a follow-up carries the earlier questions and answers; New chat starts afresh', async ({
  page,
}) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, (n) => says(`Answer ${n + 1}.`));
  await openChat(page);

  await ask(page, 'First question?');
  await expect(answers(page).first()).toContainText('Answer 1.');
  await ask(page, 'Second question?');
  await expect(answers(page).nth(1)).toContainText('Answer 2.');

  const followUp = calls[1]!.body.messages;
  expect(followUp.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(JSON.stringify(followUp[0])).toContain('First question?');
  expect(JSON.stringify(followUp[1])).toContain('Answer 1.');

  await page.getByRole('tab', { name: /^Chats/ }).click();
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await expect(question(page)).toBeFocused();

  await ask(page, 'Third question?');
  await expect(answers(page).first()).toContainText('Answer 3.');
  expect(calls[2]!.body.messages.map((m) => m.role)).toEqual(['user']);
});

test("a follow-up leaves the earlier question's thinking, tool calls and results behind (D47)", async ({
  page,
}) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, (n) => {
    if (n === 0)
      return {
        message: agentMessage(
          [
            thinkingBlock('sig_1'),
            textBlock('Let me look.'),
            toolUseBlock('tu_1', 'search_transcripts', { query: 'charg*' }),
          ],
          { usage: USAGE },
        ),
      };
    return says(n === 1 ? 'By the bed.' : 'Her husband helps.');
  });
  await openChat(page);

  await ask(page, 'Where do people charge?');
  await expect(answers(page).first()).toContainText('By the bed.');
  // The question's own loop sends its tool call and result back, as before.
  expect(JSON.stringify(calls[1]!.body.messages)).toContain('"tool_result"');

  await ask(page, 'Who helps?');
  await expect(answers(page).nth(1)).toContainText('Her husband helps.');
  const followUp = calls[2]!.body;
  expect(followUp.messages).toEqual([
    { role: 'user', content: 'Where do people charge?' },
    { role: 'assistant', content: [{ type: 'text', text: 'Let me look.\n\nBy the bed.' }] },
    { role: 'user', content: 'Who helps?' },
  ]);
  // The tools, instructions and context are the same bytes, so they are still read from the cache.
  expect(followUp.system).toEqual(calls[0]!.body.system);
  expect(followUp.tools).toEqual(calls[0]!.body.tools);
});

test('Stop ends the answer at once, keeps what was written, and the next question works', async ({
  page,
}) => {
  await useProjectFolder(page, SEEDED);
  const hold = deferred();
  const calls = await mockAgent(page, (n) => {
    if (n === 0)
      return {
        message: agentMessage([
          textBlock('Let me look through the sessions.'),
          toolUseBlock('tu_1', 'search_transcripts', { query: 'charg*' }),
        ]),
      };
    if (n === 1) return { after: hold.promise, then: says('Too late.') };
    return says('A fresh answer.');
  });
  await openChat(page);

  await ask(page, 'Where do people charge?');
  const answer = answers(page).first();
  await expect(answer).toContainText('Let me look through the sessions.');
  await expect.poll(() => calls.length).toBe(2);
  await page.getByRole('button', { name: 'Stop' }).click();

  await expect(answer.locator('.status')).toHaveText('Stopped');
  await expect(answer).toContainText('Let me look through the sessions.');
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();

  await ask(page, 'Try once more?');
  await expect(answers(page).nth(1)).toContainText('A fresh answer.');
  // The stopped question isn't part of the conversation.
  expect(calls[2]!.body.messages.map((m) => m.role)).toEqual(['user']);
  hold.resolve();
});

test('Stop after a request was sent again keeps its text once, on screen and in the chat file', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, SEEDED);
  const LOOK = 'Let me look through the sessions.';
  const hold = deferred();
  const calls = await mockAgent(page, (n) => {
    // Tool JSON the SDK can't parse: the same request goes again.
    if (n === 0)
      return {
        message: agentMessage([textBlock(LOOK), brokenToolUseBlock('tu_1', 'search_transcripts')]),
      };
    if (n === 1)
      return {
        message: agentMessage([
          textBlock(LOOK),
          toolUseBlock('tu_2', 'search_transcripts', { query: 'charg*' }),
        ]),
      };
    return { after: hold.promise, then: says('Too late.') };
  });
  await openChat(page);

  await ask(page, 'Where do people charge?');
  await expect.poll(() => calls.length).toBe(3);
  expect(calls[1]!.body.messages).toEqual(calls[0]!.body.messages);
  const answer = answers(page).first();
  await expect(answer).toContainText(LOOK);
  await page.getByRole('button', { name: 'Stop' }).click();

  await expect(answer.locator('.status')).toHaveText('Stopped');
  expect((await answer.innerText()).split(LOOK)).toHaveLength(2);
  const savedAnswers = () =>
    Object.entries(folder.files(ROOT))
      .filter(([path]) => path.startsWith('chats/'))
      .flatMap(([, text]) =>
        (JSON.parse(text) as { messages: { role: string; text?: string }[] }).messages
          .filter((m) => m.role === 'assistant')
          .map((m) => m.text),
      );
  await expect.poll(savedAnswers).toEqual([LOOK]);
  hold.resolve();
});

test('a session added during the chat shows the notice, and its New chat starts afresh', async ({
  page,
}) => {
  const folder = await useProjectFolder(page, SEEDED);
  await mockAgent(page, () => says('An answer.'));
  await openChat(page);
  await ask(page, 'Where do people charge?');
  await expect(answers(page).first()).toContainText('An answer.');

  const added = translated(germanSession(3));
  await folder.put(ROOT, transcriptPath(added), transcriptFileText(added));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  const notice = page.locator('.chat-pane .notice');
  await expect(notice).toHaveText(/1 session added, changed or removed since this chat started\./);
  await notice.getByRole('button', { name: 'New chat' }).click();
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test('a 429 shows the message in place of the answer, and Try again asks again', async ({
  page,
  consoleErrors,
}) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, (n) =>
    n === 0
      ? {
          status: 429,
          body: apiError('rate_limit_error', 'Number of requests has exceeded your rate limit'),
        }
      : says('It worked this time.'),
  );
  await openChat(page);

  await ask(page, 'Where do people charge?');
  const answer = answers(page).first();
  await expect(answer.locator('.error')).toBeVisible();
  await expect(answer.getByRole('button', { name: 'Try again' })).toBeVisible();

  await answer.getByRole('button', { name: 'Try again' }).click();
  await expect(answers(page).first()).toContainText('It worked this time.');
  await expect(page.locator('.chat-message')).toHaveCount(2);
  expect(calls[1]!.body.messages.map((m) => m.role)).toEqual(['user']);
  // Chromium logs the mocked 429 as a failed resource load.
  consoleErrors.splice(0, consoleErrors.length, ...consoleErrors.filter((e) => !/429/.test(e)));
});

test('a missing Claude key opens the key dialog before asking', async ({ page }) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, () => says('Answered with the new key.'));
  await openChat(page, false);

  await ask(page, 'Where do people charge?');
  const dialog = page.getByRole('dialog', { name: 'Ask about the project' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Ask' })).toBeDisabled();
  await dialog.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await dialog.getByRole('button', { name: 'Ask' }).click();

  await expect(answers(page).first()).toContainText('Answered with the new key.');
  expect(calls[0]!.key).toBe('test-key');
});

test('a long chat suggests /compact, which summarises it; the next question carries only the summary', async ({
  page,
}) => {
  await useProjectFolder(page, SEEDED);
  const SUMMARY = 'You asked where people charge: at night, by the bed (s1).';
  const calls = await mockAgent(page, (n) =>
    n === 0
      ? {
          message: agentMessage([textBlock('At night.')], {
            usage: { ...USAGE, input_tokens: 700_000 },
          }),
        }
      : says(n === 1 ? SUMMARY : 'Her husband helps.'),
  );
  await openChat(page);

  await ask(page, 'Where do people charge?');
  const notice = page.locator('.chat-pane .notice');
  await expect(notice).toHaveText(
    'This chat is long. Type /compact to summarise it, or start a new chat.',
  );

  await ask(page, '/compact keep the quotes');
  await expect(page.getByRole('status').filter({ hasText: 'Chat compacted' })).toBeAttached();
  const divider = page.locator('.chat-compaction');
  await expect(divider.locator('summary')).toHaveText('Earlier messages summarised');
  await expect(notice).toHaveCount(0);
  // The earlier question and answer stay on screen; the command isn't a question.
  await expect(page.locator('.chat-message')).toHaveCount(2);

  // The summary is asked for on the same prefix, so it is read from the cache.
  const [asked, summarised] = calls.map((c) => c.body);
  expect(summarised!.system).toEqual(asked!.system);
  expect(summarised!.tools).toEqual(asked!.tools);
  expect(summarised!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(JSON.stringify(summarised!.messages[2])).toContain(
    'The researcher asked you to keep this in particular: keep the quotes',
  );

  await divider.locator('summary').click();
  await expect(divider.locator('.summary')).toContainText(SUMMARY);

  await ask(page, 'Who helps?');
  await expect(answers(page).nth(1)).toContainText('Her husband helps.');
  const after = calls[2]!.body.messages;
  expect(after.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(after[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: SUMMARY }] });
  expect(after[2]).toEqual({ role: 'user', content: 'Who helps?' });
  expect(JSON.stringify(after)).not.toContain('Where do people charge?');
});

test("the chat settings set the next question's effort and budgets, and are remembered (D48)", async ({
  page,
}) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, (n) => (n === 0 ? search('charg*') : says('By the bed.')));
  await openChat(page);

  // By keyboard: the button opens the panel, Tab reaches the checked Effort, an arrow key moves it.
  const button = page.getByRole('button', { name: 'Chat settings' });
  const panel = page.getByRole('group', { name: 'Chat settings' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  const effort = panel.getByRole('group', { name: 'Effort' });
  await expect(effort.getByRole('radio', { name: 'Medium' })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(effort.getByRole('radio', { name: 'Medium' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(effort.getByRole('radio', { name: 'High' })).toBeChecked();

  await panel
    .getByRole('group', { name: 'Tool calls' })
    .locator('label', { hasText: '60' })
    .click();
  await panel.getByRole('group', { name: 'Reading' }).locator('label', { hasText: '40 h' }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();

  await ask(page, 'Where do people charge?');
  await expect(answers(page).first()).toContainText('By the bed.');
  expect(calls[0]!.body).toMatchObject({ output_config: { effort: 'high' } });
  expect(JSON.stringify(calls[1]!.body.messages)).toContain(
    'Left for this question: 59 of 60 tool calls · reading budget 500k of 500k tokens · summary budget 150k of 150k tokens',
  );

  // A reload opens the project again by itself.
  await page.reload();
  await enterProject(page);
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();
  await page.getByRole('button', { name: 'Chat settings' }).click();
  await expect(effort.getByRole('radio', { name: 'High' })).toBeChecked();
  await expect(
    panel.getByRole('group', { name: 'Tool calls' }).getByRole('radio', { name: '60' }),
  ).toBeChecked();
  await expect(
    panel
      .getByRole('group', { name: 'Reading' })
      .getByRole('radio', { name: '40 h of transcript' }),
  ).toBeChecked();
});

test('each chat setting explains itself on hover and on keyboard focus', async ({ page }) => {
  await useProjectFolder(page, SEEDED);
  await openChat(page);
  await page.getByRole('button', { name: 'Chat settings' }).click();
  const panel = page.getByRole('group', { name: 'Chat settings' });
  const tip = panel.getByRole('tooltip');
  await expect(tip).toHaveCount(0);
  // The last one stays a moment after the pointer leaves its label.
  const shows = async (text: string) => {
    await expect(tip).toHaveCount(1);
    await expect(tip).toHaveText(text);
  };

  await panel.locator('legend', { hasText: 'Tool calls' }).hover();
  await shows('How many searches and reads the model can make.');
  await panel.locator('legend', { hasText: 'Reading' }).hover();
  await shows('How many hours of transcript the model can read.');
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  await page.keyboard.press('Tab');
  await expect(panel.getByRole('radio', { name: 'Medium' })).toBeFocused();
  await shows('How hard the model thinks at each step.');
  await page.keyboard.press('Escape');

  // In a narrow window it's above its group, never over the label: hover fails if something covers the label.
  await page.setViewportSize({ width: 375, height: 700 });
  await page.getByRole('button', { name: 'Chat settings' }).click();
  for (const name of ['Effort', 'Tool calls', 'Reading']) {
    await panel.locator('legend', { hasText: name }).hover();
  }
  await shows('How many hours of transcript the model can read.');
});

// --- Naming a session with @ (Phase 49) ---------------------------------------------------------

const mentionList = (page: Page) => page.getByRole('listbox', { name: 'Sessions to reference' });
const TITLES = DOCS.map((d) => `Summary of ${d.source.fileName}`);

test('a session is named with @ by keyboard, and the agent gets its key', async ({ page }) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, () => says('By the bed.'));
  await openChat(page);

  await question(page).pressSequentially('What did  say?');
  for (let i = 0; i < ' say?'.length; i++) await question(page).press('ArrowLeft');
  await question(page).pressSequentially('@');
  await expect(mentionList(page).getByRole('option')).toHaveCount(2);
  await question(page).press('ArrowDown');
  await question(page).press('ArrowUp');
  await question(page).pressSequentially('p01 hamb');
  await expect(mentionList(page).getByRole('option')).toHaveText([TITLES[0]!]);

  // A choice sends nothing, and one Ctrl+Z takes it back.
  await question(page).press('Enter');
  await expect(question(page)).toHaveValue(`What did @${TITLES[0]} say?`);
  await expect(mentionList(page)).toHaveCount(0);
  await question(page).press('Control+z');
  await expect(question(page)).toHaveValue('What did @p01 hamb say?');
  await question(page).press('Control+y');
  await expect(question(page)).toHaveValue(`What did @${TITLES[0]} say?`);
  expect(calls).toHaveLength(0);

  // The caret is after the space, ready to type on.
  await question(page).pressSequentially('really ');
  await question(page).press('Enter');
  await expect(answers(page).first()).toContainText('By the bed.');
  const sent = JSON.stringify(calls[0]!.body.messages);
  expect(sent).toContain(`What did @${TITLES[0]} really say?`);
  expect(sent).toContain(`- s1: ${TITLES[0]}`);
  expect(sent).not.toContain('- s2:');
});

test('a session is named with @ by mouse, and Escape closes the list', async ({ page }) => {
  await useProjectFolder(page, SEEDED);
  const calls = await mockAgent(page, () => says('At night.'));
  await openChat(page);

  await question(page).pressSequentially('Ask @');
  await mentionList(page).getByRole('option', { name: TITLES[1] }).click();
  await expect(question(page)).toHaveValue(`Ask @${TITLES[1]} `);
  await expect(question(page)).toBeFocused();

  await question(page).pressSequentially('and @sum');
  await expect(mentionList(page)).toBeVisible();
  await question(page).press('Escape');
  await expect(mentionList(page)).toHaveCount(0);
  await question(page).press('Enter');
  await expect(answers(page).first()).toContainText('At night.');
  const sent = JSON.stringify(calls[0]!.body.messages);
  expect(sent).toContain(`- s2: ${TITLES[1]}`);
  expect(sent).not.toContain('- s1:');
});

test('the @ list fits above the box, and the placeholder in a narrow window', async ({ page }) => {
  const docs = Array.from({ length: 9 }, (_, i) => germanSession(i + 1));
  await useProjectFolder(page, { [ROOT]: projectFiles(docs) });
  await openChat(page);

  const fits = () =>
    question(page).evaluate((box) => box.scrollHeight <= box.clientHeight && box.clientHeight > 0);
  const sizes = [
    { width: 1280, height: 720 },
    { width: 375, height: 700 },
    { width: 1000, height: 420 },
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    expect(await fits(), `placeholder at ${size.width}`).toBe(true);
    // A box at its full height leaves the least room.
    for (const lines of [0, 9]) {
      await question(page).fill('x\n'.repeat(lines));
      await question(page).pressSequentially('@');
      await expect(mentionList(page)).toBeVisible();
      const list = (await mentionList(page).boundingBox())!;
      const box = (await question(page).boundingBox())!;
      const at = `${size.width} × ${size.height}, ${lines} lines`;
      expect(list.y, at).toBeGreaterThanOrEqual(0);
      expect(list.y + list.height, at).toBeLessThanOrEqual(box.y);
      expect(list.height, at).toBeGreaterThan(60);
      expect(Math.abs(list.width - box.width), at).toBeLessThan(1);

      // The last row, reached by going up from the first, is scrolled into the list.
      await question(page).press('ArrowUp');
      const last = mentionList(page).getByRole('option').last();
      await expect(last).toHaveAttribute('aria-selected', 'true');
      await expect
        .poll(async () => {
          const row = (await last.boundingBox())!;
          return row.y >= list.y && row.y + row.height <= list.y + list.height;
        }, at)
        .toBe(true);
      await question(page).fill('');
    }
  }
});

test('a sent mention shows the summary, and Escape goes back to the chat', async ({ page }) => {
  await useProjectFolder(page, SEEDED);
  await mockAgent(page, () => says('By the bed.'));
  await openChat(page);
  await ask(page, `What did @${TITLES[0]} say?`);
  await expect(answers(page).first()).toContainText('By the bed.');

  const mention = page.locator('.question').getByRole('button', { name: `@${TITLES[0]}` });
  const heading = page.getByRole('heading', { level: 2, name: TITLES[0] });
  const opened = async () => {
    await expect(heading).toBeFocused();
    await expect(question(page)).toBeHidden();
  };

  await question(page).press('Shift+Tab');
  for (let i = 0; i < 5 && !(await mention.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Shift+Tab');
  }
  await expect(mention).toBeFocused();
  await page.keyboard.press('Enter');
  await opened();
  await expect(page.getByRole('option', { name: TITLES[0] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(question(page)).toBeFocused();
  await expect(page.locator('.question')).toHaveText(`What did @${TITLES[0]} say?`);

  // By mouse, then the browser's Back.
  await mention.click();
  await opened();
  await page.goBack();
  await expect(question(page)).toBeFocused();

  // In a narrow window the list is above the chat, and hidden here: the chat is still where Escape goes.
  await page.setViewportSize({ width: 375, height: 700 });
  await page.getByRole('tab', { name: /^Chats/ }).click();
  await mention.click();
  await opened();
  await page.keyboard.press('Escape');
  await expect(question(page)).toBeFocused();
});

test('a long title wraps with the text of the question', async ({ page }) => {
  const title = 'P01 – a long kitchen interview with Mary and her daughter in Leeds, second visit';
  const summary = JSON.parse(summaryFileText(DOCS[0]!)) as { summary: { title: string } };
  summary.summary.title = title;
  await useProjectFolder(page, {
    [ROOT]: { ...projectFiles(DOCS), [summaryPath(DOCS[0]!)]: JSON.stringify(summary) },
  });
  await mockAgent(page, () => says('By the bed.'));
  await openChat(page);
  await ask(page, `What did @${title} say about charging?`);
  await expect(answers(page).first()).toContainText('By the bed.');

  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 700 });
    const bubble = (await page.locator('.question').boundingBox())!;
    const button = page.locator('.question').getByRole('button');
    const mention = (await button.boundingBox())!;
    // It starts on the line of the words before it, and the words after it follow on its last line.
    const lines = await button.evaluate((el) => {
      const top = (node: Node, end: boolean) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()];
        return Math.round((end ? rects.at(-1) : rects[0])!.top);
      };
      // Vue leaves empty text nodes between the pieces.
      const beside = (side: 'previousSibling' | 'nextSibling') => {
        let node = el[side];
        while (node && !node.textContent) node = node[side];
        return node!;
      };
      return {
        before: top(beside('previousSibling'), true),
        first: top(el, false),
        last: top(el, true),
        after: top(beside('nextSibling'), false),
      };
    });
    expect(lines.first, `at ${width}`).toBe(lines.before);
    expect(lines.after, `at ${width}`).toBe(lines.last);
    expect(lines.last, `at ${width}`).toBeGreaterThan(lines.first);
    expect(mention.x, `at ${width}`).toBeGreaterThanOrEqual(bubble.x);
    expect(mention.x + mention.width, `at ${width}`).toBeLessThanOrEqual(bubble.x + bubble.width);
    expect(bubble.x + bubble.width, `at ${width}`).toBeLessThanOrEqual(width);
  }
});
