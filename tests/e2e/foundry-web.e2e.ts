import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import type { SessionSummaryFile } from '../../src/domain/summary';
import { agentMessage, apiError, textBlock } from '../../src/testing/agent';
import {
  projectFiles,
  summaryFileText,
  summaryPath,
  SAVED_MODEL,
} from '../../src/testing/projectSeed';
import { DEFAULT_FOUNDRY, PROJECT_LABELS, STRONG_FOUNDRY } from '../../src/testing/modelRoles';
import {
  chooseNoProject,
  enterProject,
  expect,
  goToGlossary,
  isSummaryCall,
  mockAgent,
  mockAnthropic,
  mockElevenLabs,
  ok,
  openApp,
  openBand,
  openHome,
  openSettings,
  projectAnswer,
  reloadApp,
  run,
  test as base,
  TONE_WAV,
  useProjectFolder,
  type AgentReply,
  type Reply,
} from './helpers';
import { germanSession, translated } from './sessionDocs';

// Microsoft Foundry in the HTML file (Phase 44, D70), on a made-up resource: transcription, and Claude for translation,
// summaries and the chat.

const SPEECH = 'https://contoso.cognitiveservices.azure.com';
const CLAUDE = 'https://contoso.services.ai.azure.com';
const CLAUDE_ROUTE = `${CLAUDE}/anthropic/**`;
const DEPLOYMENT = 'contoso-deployment-7';
const KEY = 'test-key-foundry';
const FOUNDRY = { resource: 'contoso', deployments: { [DEFAULT_FOUNDRY.id]: DEPLOYMENT } };
const ROOT = 'Hearing at home';

/**
 * `hosts` is every host that a page of the test has asked. A test fails if one isn't the resource's two or ElevenLabs,
 * which some tests transcribe with. That includes `api.anthropic.com`: work for Claude in Foundry never goes there
 * instead. Nothing leaves this computer either way: a request that no test answers is ended.
 */
const test = base.extend<{ hosts: Set<string> }>({
  hosts: [
    async ({ context }, use) => {
      const origins = new Set<string>();
      context.on('request', (request) => {
        const { protocol, origin } = new URL(request.url());
        if (/^https?:$/.test(protocol)) origins.add(origin);
      });
      await context.route(/^https?:/, (route) => route.abort());
      await use(origins);
      const allowed = [SPEECH, CLAUDE, 'https://api.elevenlabs.io'];
      expect([...origins].filter((o) => !allowed.includes(o))).toEqual([]);
    },
    { auto: true },
  ],
});

/** Starts the page with `prefs` saved, and with remembered keys: Claude's and ElevenLabs' always, so that their use would show. */
const startWith = (page: Page, prefs: Record<string, unknown>, foundryKey?: string) =>
  page.addInitScript(
    ([saved, key]) => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify(saved));
      localStorage.setItem('describe.v1.key.claude', '"test-key-claude"');
      localStorage.setItem('describe.v1.key.elevenlabs', '"test-key-elevenlabs"');
      if (key) localStorage.setItem('describe.v1.key.foundry', JSON.stringify(key));
    },
    [prefs, foundryKey] as const,
  );

const endpoint = (page: Page) => page.getByLabel('Endpoint');
const foundryKey = (page: Page) => page.getByLabel('API key', { exact: true });

async function openFoundryBand(page: Page) {
  await openSettings(page);
  await openBand(page, 'Microsoft Foundry');
}

/** Sets Foundry up as a user does, with a deployment of Sonnet, and stays on Settings. */
async function setUpInSettings(page: Page) {
  await openFoundryBand(page);
  await endpoint(page).fill('https://contoso.openai.azure.com/');
  await foundryKey(page).fill(KEY);
  await page.getByRole('checkbox', { name: DEFAULT_FOUNDRY.label }).check();
  await page.getByLabel(`${DEFAULT_FOUNDRY.label} deployment name`).fill(DEPLOYMENT);
  await page.getByLabel(`${DEFAULT_FOUNDRY.label} deployment name`).blur();
}

const engine = (page: Page, name: string) => page.getByRole('radio', { name });
const nextButton = (page: Page) => page.getByRole('button', { name: 'Next' });
const resource = (page: Page) => page.getByText('Resource: contoso');
const jobStatus = (page: Page) => page.getByTestId('job-status');
const WRONG_FORMAT =
  "Microsoft Foundry can't take this format here. Convert the file to MP3, or choose ElevenLabs.";
const VIDEO = fileURLToPath(new URL('../../fixtures/audio/gap-2s.mp4', import.meta.url));

const speechReply = (name: string, status = 200): Reply => ({
  status,
  body: readFileSync(new URL(`../../fixtures/foundry/${name}.json`, import.meta.url), 'utf8'),
});

/** Answers each transcription request to the resource with `replies(n)`. Returns the requests seen. */
async function mockSpeech(page: Page, replies: (n: number) => Reply) {
  const requests: { url: string; key: string | undefined }[] = [];
  await page.route(`${SPEECH}/**`, async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { status, body } = replies(requests.length);
    requests.push({
      url: `${request.method()} ${request.url()}`,
      key: request.headers()['ocp-apim-subscription-key'],
    });
    return route.fulfill({ status, headers, contentType: 'application/json', body });
  });
  return requests;
}

/** A field of a form: its text, or a file with its content as a data: URI. */
type SentField = { name: string; text: string } | { name: string; file: string; data: string };

/**
 * Copies every form that the page sends with XMLHttpRequest, and sends it unchanged. Playwright leaves a file's bytes out
 * of `postDataBuffer()`, so a mock can't see them. Returns the forms sent since the page was loaded.
 */
async function watchForms(page: Page): Promise<() => Promise<SentField[][]>> {
  await page.addInitScript(() => {
    const forms: Promise<unknown>[] = [];
    Object.assign(window, { sentForms: forms });
    const read = (file: File) =>
      new Promise<unknown>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(file);
      });
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
      if (args[0] instanceof FormData) {
        const fields = [...args[0]].map(async ([name, value]) =>
          typeof value === 'string'
            ? { name, text: value }
            : { name, file: value.name, data: await read(value) },
        );
        forms.push(Promise.all(fields));
      }
      send.apply(this, args);
    };
  });
  return () =>
    page.evaluate(() =>
      Promise.all((window as unknown as { sentForms: Promise<SentField[]>[] }).sentForms),
    );
}

/** What is sent for the 5-second recording: the file as it is under a fixed name, and MAI's options. */
const toneForm = (phrases: string[] = []) => [
  {
    name: 'audio',
    file: 'audio.wav',
    data: `data:audio/wav;base64,${readFileSync(TONE_WAV).toString('base64')}`,
  },
  {
    name: 'definition',
    text: JSON.stringify({
      diarization: { enabled: true },
      ...(phrases.length > 0 && { phraseList: { phrases } }),
      profanityFilterMode: 'None',
      enhancedMode: {
        enabled: true,
        model: 'MAI-Transcribe-2.5',
        modelOptions: { timestamps: 'word', transcribeStyle: 'verbatim' },
      },
    }),
  },
];

/** Foundry chosen on Setup, set up and with its key remembered. */
const startWithFoundry = (page: Page) =>
  startWith(page, { transcriptionEngine: 'foundry', foundry: FOUNDRY }, KEY);

async function transcribe(page: Page) {
  await mockElevenLabs(page, () => ok());
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(page.locator('li.turn').first()).toBeVisible();
}

const translateDialog = (page: Page) => page.getByRole('dialog', { name: 'Translate to English' });
async function openTranslateDialog(page: Page) {
  await page.getByRole('button', { name: 'Translate to English' }).click();
  await expect(translateDialog(page)).toBeVisible();
}
const inFoundry = (page: Page) =>
  translateDialog(page).getByRole('radio', { name: 'Claude in Foundry' });

/** Opens a project with one translated and summarised session, in Analyse mode. */
async function openProject(page: Page) {
  const doc = translated(germanSession(1));
  await useProjectFolder(page, {
    [ROOT]: { ...projectFiles([doc]), [summaryPath(doc)]: summaryFileText(doc) },
  });
  await openHome(page);
  await enterProject(page);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(page.getByRole('heading', { name: /^Summaries/ })).toBeVisible();
}

async function ask(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Question' }).fill(text);
  await page.getByRole('textbox', { name: 'Question' }).press('Enter');
}
const says = (text: string): AgentReply => ({ message: agentMessage([textBlock(text)]) });

/** A request to the deployment, signed in with Foundry's key, without what only Anthropic's own API takes. */
function expectForFoundry({ key, body }: { key: string | null; body: Record<string, unknown> }) {
  expect(key).toBe(KEY);
  expect(body.model).toBe(DEPLOYMENT);
  expect(body).not.toHaveProperty('betas');
  expect(body).not.toHaveProperty('fallbacks');
}

test('Settings sets Foundry up, and Verify checks both halves', async ({ page }) => {
  const checked: [string, string | null][] = [];
  await page.route(`${SPEECH}/**`, async (route) => {
    const key = await route.request().headerValue('ocp-apim-subscription-key');
    checked.push([new URL(route.request().url()).pathname, key]);
    await route.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route(CLAUDE_ROUTE, async (route) => {
    const request = route.request();
    checked.push([new URL(request.url()).pathname, await request.headerValue('x-api-key')]);
    expect(request.postDataJSON()).toMatchObject({ model: DEPLOYMENT });
    await route.fulfill({
      json: { input_tokens: 8 },
      headers: { 'access-control-allow-origin': '*' },
    });
  });
  await openHome(page);
  await setUpInSettings(page);
  await expect(endpoint(page)).toHaveValue('contoso');
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByTestId('foundry-check')).toHaveText([
    /Transcription: The key and MAI-Transcribe-2\.5 work\./,
    `✓ ${DEFAULT_FOUNDRY.label}: The key and the deployment work.`,
  ]);
  expect(checked.sort()).toEqual([
    ['/anthropic/v1/messages/count_tokens', KEY],
    ['/speechtotext/transcriptions:transcribe', KEY],
  ]);
});

test('a recording goes to the resource alone, as it is, and its transcript names the engine', async ({
  page,
  hosts,
}) => {
  const requests = await mockSpeech(page, () => speechReply('two-speakers-de'));
  const forms = await watchForms(page);
  await openHome(page);
  await setUpInSettings(page);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Transcribe' }).click();
  await expect(engine(page, 'ElevenLabs')).toBeChecked();
  await expect(resource(page)).toBeHidden();
  // The band keeps its height as the engine changes.
  const bandHeight = async () =>
    (await page.getByRole('region', { name: 'Transcribe with' }).boundingBox())?.height;
  const height = await bandHeight();
  expect(height).toBeGreaterThan(0);
  await engine(page, 'Microsoft Foundry').check();
  await expect(resource(page)).toBeVisible();
  expect(await bandHeight()).toBe(height);
  await expect(page.getByRole('heading', { level: 2, name: 'API key' })).toHaveCount(0);
  await expect(page.getByText('Language: Auto-detect')).toBeVisible();
  await goToGlossary(page);
  await page.getByLabel('Add terms').fill('Oticon');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await run(page);

  await expect(page.locator('li.turn')).toHaveCount(4);
  await expect(page.locator('li.turn .speaker')).toHaveText([
    'Speaker 1',
    'Speaker 2',
    'Speaker 1',
    'Speaker 2',
  ]);
  await expect(page.locator('li.turn .timestamp').nth(1)).toHaveText('00:00:03');
  const url = `POST ${SPEECH}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`;
  expect(requests).toEqual([{ url, key: KEY }]);
  expect(await forms()).toEqual([toneForm(['Oticon'])]);
  expect([...hosts]).toEqual([SPEECH]);

  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('li.turn')).toHaveCount(4);
  await expect(page.locator('.transcript-header')).toContainText(
    'Microsoft Foundry MAI-Transcribe-2.5',
  );
});

test('an M4A or a video is refused with Foundry and taken with ElevenLabs', async ({
  page,
  hosts,
}) => {
  await startWithFoundry(page);
  await openApp(page);
  await chooseNoProject(page);
  const m4a = { name: 'interview.m4a', mimeType: 'audio/mp4', buffer: readFileSync(VIDEO) };
  for (const file of [m4a, VIDEO]) {
    await page.locator('input[type="file"]').setInputFiles(file);
    await expect(page.getByText(WRONG_FORMAT)).toBeVisible();
    await expect(nextButton(page)).toBeDisabled();
    await engine(page, 'ElevenLabs').check();
    await expect(page.getByText(WRONG_FORMAT)).toHaveCount(0);
    await expect(nextButton(page)).toBeEnabled();
    await engine(page, 'Microsoft Foundry').check();
    await expect(page.getByText(WRONG_FORMAT)).toBeVisible();
  }

  // With a name that Foundry takes, its first bytes give it away before anything is sent.
  await page.locator('input[type="file"]').setInputFiles({ ...m4a, name: 'interview.mp3' });
  await nextButton(page).click();
  await run(page);
  await expect(jobStatus(page).getByRole('status')).toHaveText(WRONG_FORMAT);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect([...hosts]).toEqual([]);
});

test('after a 403, Try again needs the key and sends the same recording to the resource', async ({
  page,
  hosts,
  consoleErrors,
}) => {
  const requests = await mockSpeech(page, (n) =>
    n === 0 ? speechReply('error-403', 403) : speechReply('two-speakers-de'),
  );
  const forms = await watchForms(page);
  await startWithFoundry(page);
  await openApp(page);
  await goToGlossary(page);
  await run(page);
  await expect(jobStatus(page).getByRole('status')).toHaveText(
    'Your Foundry resource refused the request. It may accept only some networks: ask whoever manages it.',
  );
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();

  await openFoundryBand(page);
  await foundryKey(page).fill('');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(jobStatus(page)).toBeVisible();
  await expect(tryAgain).toHaveCount(0);

  await openFoundryBand(page);
  await foundryKey(page).fill('test-key-2');
  await page.getByRole('button', { name: 'Back' }).click();
  await tryAgain.click();
  await expect(page.locator('li.turn')).toHaveCount(4);
  expect(requests.map((r) => r.key)).toEqual([KEY, 'test-key-2']);
  expect(await forms()).toEqual([toneForm(), toneForm()]);
  expect([...hosts]).toEqual([SPEECH]);
  // Chromium logs the mocked 403 as a failed resource load.
  consoleErrors.splice(0, consoleErrors.length, ...consoleErrors.filter((e) => !/403/.test(e)));
});

test('a chosen Foundry that isn’t set up stays chosen, whatever else has a key', async ({
  page,
  hosts,
}) => {
  // As an older build saved it: one deployment for all.
  const foundry = { resource: 'contoso', deployment: '', model: SAVED_MODEL.id };
  await startWith(page, { transcriptionEngine: 'foundry', foundry }, KEY);
  await openApp(page);
  await page.locator('input[type="file"]').setInputFiles(TONE_WAV);
  await expect(page.getByText('00:00:05')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(engine(page, 'Microsoft Foundry')).toBeChecked();
  await expect(engine(page, 'Microsoft Foundry')).toBeDisabled();
  await expect(resource(page)).toBeVisible();
  await expect(nextButton(page)).toBeDisabled();
  await expect(page.getByTestId('step-footer')).toContainText(
    'Set up Microsoft Foundry in Settings.',
  );
  const tooltip = page.getByText('Set up in Settings', { exact: true });
  await expect(tooltip).toBeHidden();
  await page.getByText('Microsoft Foundry', { exact: true }).hover();
  await expect(tooltip).toBeVisible();
  expect([...hosts]).toEqual([]);
});

test('the longest resource name fits a narrow window', async ({ page }) => {
  const name = 'a'.repeat(64);
  await startWith(
    page,
    { transcriptionEngine: 'foundry', foundry: { ...FOUNDRY, resource: name } },
    KEY,
  );
  await openApp(page);
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const box = (await page.getByText(name, { exact: true }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(width);
  }
  await expect(page.locator('body')).not.toContainText(KEY);
});

test('Claude in Foundry is greyed out until it is set up, then translates', async ({ page }) => {
  const calls = await mockAnthropic(page, undefined, CLAUDE_ROUTE);
  await transcribe(page);
  await openTranslateDialog(page);
  await expect(translateDialog(page).getByRole('radio')).toHaveCount(3);
  await expect(inFoundry(page)).toBeDisabled();
  await translateDialog(page).getByRole('button', { name: 'Set up in Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeFocused();
  await page.getByRole('button', { name: 'Back' }).click();

  await setUpInSettings(page);
  await page.getByRole('button', { name: 'Back' }).click();
  await openTranslateDialog(page);
  await inFoundry(page).check();
  await expect(translateDialog(page)).toContainText(
    'Only the transcript text goes to Microsoft (Claude in Foundry)',
  );
  await translateDialog(page).getByRole('button', { name: 'Translate', exact: true }).click();
  await expect(page.locator('li.turn .text').first()).toHaveText('English t1.');
  expect(calls).toHaveLength(1);
  expectForFoundry(calls[0]!);
});

test('Add to project translates and summarises with Claude in Foundry', async ({ page }) => {
  await startWith(page, { projectModel: DEFAULT_FOUNDRY.projectId, foundry: FOUNDRY }, KEY);
  const folder = await useProjectFolder(page, { [ROOT]: projectFiles([]) });
  const calls = await mockAnthropic(page, projectAnswer, CLAUDE_ROUTE);
  await transcribe(page);
  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'Open project…' })
    .click();
  const ready = page.getByRole('dialog', { name: `Add to ${ROOT}` });
  await expect(ready.getByRole('checkbox', { name: 'Translate and summarise' })).toBeChecked();
  await expect(ready).toContainText('The transcript text is sent to Microsoft.');
  await ready.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open summary' })).toBeVisible();

  expect(calls.map((c) => (isSummaryCall(c) ? 'summary' : 'translation'))).toEqual([
    'translation',
    'summary',
  ]);
  calls.forEach(expectForFoundry);
  // The file records the Claude model, and nothing of the resource.
  const files = folder.files(ROOT);
  const text = files[Object.keys(files).find((p) => p.endsWith('.summary.json'))!]!;
  const summary = JSON.parse(text) as SessionSummaryFile;
  expect(summary).toMatchObject({ provider: 'foundry', model: DEFAULT_FOUNDRY.id });
  expect(text).not.toContain('contoso');
});

test('the chat asks Claude in Foundry, and Try again works once a refusal is fixed', async ({
  page,
  consoleErrors,
}) => {
  await startWith(page, { projectModel: DEFAULT_FOUNDRY.projectId, foundry: FOUNDRY }, KEY);
  const calls = await mockAgent(
    page,
    (n) =>
      n === 0
        ? { status: 403, body: apiError('permission_error', 'Access denied') }
        : says('At night.'),
    CLAUDE_ROUTE,
  );
  await openProject(page);
  await ask(page, 'When do people charge?');
  const answer = page.locator('.chat-message.answer');
  await expect(answer).toContainText('Your Foundry resource refused the request.');
  await answer.getByRole('button', { name: 'Try again' }).click();
  await expect(answer).toContainText('At night.');
  expect(calls).toHaveLength(2);
  calls.forEach(expectForFoundry);
  // Chromium logs the mocked 403 as a failed resource load.
  consoleErrors.splice(0, consoleErrors.length, ...consoleErrors.filter((e) => !/403/.test(e)));
});

test('once its key is removed, a chat in Foundry asks nobody and leads to Settings', async ({
  page,
}) => {
  await startWith(page, { projectModel: DEFAULT_FOUNDRY.projectId, foundry: FOUNDRY }, KEY);
  const calls = await mockAgent(page, () => says('At night.'), CLAUDE_ROUTE);
  await openProject(page);
  await ask(page, 'When do people charge?');
  const answers = page.locator('.chat-message.answer');
  await expect(answers).toContainText('At night.');

  await openFoundryBand(page);
  await foundryKey(page).fill('');
  await page.getByRole('button', { name: 'Back' }).click();
  await ask(page, 'And where?');
  await expect(answers.last()).toContainText('Set up Microsoft Foundry in Settings first.');
  await expect(answers.last().getByRole('button', { name: 'Open Settings' })).toBeVisible();
  expect(calls).toHaveLength(1);
});

test('a saved Foundry that isn’t set up stays the translation provider, and leads to Settings', async ({
  page,
}) => {
  await startWith(page, { translationProvider: 'foundry', translationModel: STRONG_FOUNDRY.id });
  await transcribe(page);
  await openTranslateDialog(page);
  await expect(inFoundry(page)).toBeChecked();
  await expect(inFoundry(page)).toBeDisabled();
  await expect(
    translateDialog(page).getByRole('button', { name: 'Translate', exact: true }),
  ).toBeDisabled();
  await translateDialog(page).getByRole('button', { name: 'Set up in Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeFocused();
});

test('a saved Foundry model that isn’t set up stays the project model, and leads to Settings', async ({
  page,
}) => {
  await startWith(page, { projectModel: STRONG_FOUNDRY.projectId });
  await openProject(page);
  const model = page.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveValue(STRONG_FOUNDRY.projectId);
  await expect(model.locator('option')).toHaveText(PROJECT_LABELS);
  await expect(model.locator('option:disabled')).toHaveText([
    DEFAULT_FOUNDRY.projectLabel,
    STRONG_FOUNDRY.projectLabel,
  ]);
  await ask(page, 'When do people charge?');
  const answer = page.locator('.chat-message.answer');
  await expect(answer).toContainText('Set up Microsoft Foundry in Settings first.');
  await answer.getByRole('button', { name: 'Open Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeFocused();
});

for (const remember of [false, true]) {
  test(`the endpoint and the engine stay, and the key ${remember ? 'too, with' : 'only for a reload, without'} Remember keys`, async ({
    page,
    context,
  }) => {
    await openHome(page);
    await setUpInSettings(page);
    await page
      .getByRole('checkbox', { name: 'Remember keys on this computer' })
      .setChecked(remember);
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('button', { name: 'Transcribe' }).click();
    await engine(page, 'Microsoft Foundry').check();

    await reloadApp(page);
    await expect(engine(page, 'Microsoft Foundry')).toBeChecked();
    await expect(engine(page, 'Microsoft Foundry')).toBeEnabled();
    await openFoundryBand(page);
    await expect(endpoint(page)).toHaveValue('contoso');
    await expect(foundryKey(page)).toHaveValue(KEY);

    const newTab = await context.newPage();
    await openApp(newTab);
    await expect(engine(newTab, 'Microsoft Foundry')).toBeChecked();
    await expect(engine(newTab, 'Microsoft Foundry')).toBeEnabled({ enabled: remember });
    await expect(resource(newTab)).toBeVisible();
    await expect(newTab.getByText('Set up Microsoft Foundry in Settings.')).toHaveCount(
      remember ? 0 : 1,
    );
    await openFoundryBand(newTab);
    await expect(endpoint(newTab)).toHaveValue('contoso');
    await expect(newTab.getByLabel(`${DEFAULT_FOUNDRY.label} deployment name`)).toHaveValue(
      DEPLOYMENT,
    );
    await expect(foundryKey(newTab)).toHaveValue(remember ? KEY : '');
    await foundryKey(newTab).fill(KEY);
    await newTab.getByRole('button', { name: 'Back' }).click();
    await expect(engine(newTab, 'Microsoft Foundry')).toBeEnabled();
    await newTab.close();
  });
}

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
  await expect(
    page.getByText(`Made with ${SAVED_MODEL.label} on 15 Oct 2026`, { exact: true }),
  ).toBeVisible();
});
