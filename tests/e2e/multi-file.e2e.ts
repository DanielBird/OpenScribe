import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import JSZip from 'jszip';
import type { SessionSummaryFile } from '../../src/domain/summary';
import type { TranscriptDoc } from '../../src/domain/transcript';
import {
  clickInHeader,
  enterProject,
  expect,
  fixture,
  goToGlossaryWithFiles,
  matchDialog,
  mockAnthropic,
  mockElevenLabs,
  ok,
  openApp,
  openSearch,
  projectAnswer,
  reloadApp,
  run,
  runAndSkipMatching,
  skipMatching,
  test,
  TONE_12S_WAV,
  TONE_WAV,
  useProjectFolder,
  type Reply,
  type SeenRequest,
} from './helpers';

// One session from several recordings (Phase 48, DECISIONS.md D92): choosing them and the order window, the run,
// Output, playback, who is who, the Word file, and a project.

const wav = (name: string, path = TONE_WAV) => ({
  name,
  mimeType: 'audio/wav',
  buffer: readFileSync(path),
});
const PARTS = [wav('part10.wav'), wav('part2.wav', TONE_12S_WAV), wav('part1.wav')];

const orderWindow = (page: Page) => page.getByRole('dialog', { name: 'Order the recordings' });
const names = (page: Page) => orderWindow(page).locator('.file-name');
const onSetup = (page: Page) => page.getByTestId('drop-zone').locator('ol li');
const handle = (page: Page, name: string) =>
  orderWindow(page).getByRole('listitem').filter({ hasText: name }).locator('.handle');

async function openWindow(page: Page, files = PARTS): Promise<void> {
  await openApp(page);
  await page.locator('input[type="file"]').setInputFiles(files);
  await expect(orderWindow(page)).toBeVisible();
}

/** Holds `name` by its handle over the bottom part of `target`. */
async function dragOver(page: Page, name: string, target: string): Promise<void> {
  await handle(page, name).hover();
  await page.mouse.down();
  const box = (await orderWindow(page).locator('.row').filter({ hasText: target }).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height - 4, { steps: 5 });
}

test('several files are ordered by dragging, named, and shown on Setup', async ({ page }) => {
  await openWindow(page);
  await expect(names(page)).toHaveText(['part1.wav', 'part2.wav', 'part10.wav']);
  const name = orderWindow(page).getByLabel('Name', { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('part1');

  await dragOver(page, 'part1.wav', 'part2.wav');
  await expect(orderWindow(page).locator('.line-above')).toContainText('part10.wav');
  await page.mouse.up();
  await expect(names(page)).toHaveText(['part2.wav', 'part1.wav', 'part10.wav']);
  await expect(orderWindow(page).getByRole('status').first()).toHaveText('part1.wav, 2 of 3');
  await expect(name).toHaveValue('part2');

  await name.fill('Interview 12.3');
  await name.press('Enter');
  await expect(orderWindow(page)).toHaveCount(0);
  await expect(onSetup(page)).toHaveText([/^part2\.wav/, /^part1\.wav/, /^part10\.wav/]);
  await expect(page.getByTestId('drop-zone')).toContainText('Interview 12.3');
  await expect(page.getByTestId('drop-zone')).toContainText('00:00:22');
  await expect(page.getByRole('button', { name: 'Edit order…' })).toBeFocused();
});

test('Escape puts a dragged file back, and only the next one closes the window', async ({
  page,
}) => {
  await openWindow(page);
  await dragOver(page, 'part1.wav', 'part10.wav');
  await expect(orderWindow(page).locator('.dragging')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(orderWindow(page).locator('.dragging')).toHaveCount(0);
  await expect(orderWindow(page).getByLabel('Name', { exact: true })).toBeFocused();
  await page.mouse.up();
  await expect(names(page)).toHaveText(['part1.wav', 'part2.wav', 'part10.wav']);

  await page.keyboard.press('Escape');
  await expect(orderWindow(page)).toHaveCount(0);
  await expect(page.getByText('Choose a recording.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose files…' })).toBeFocused();
});

test('a long list scrolls while a file is held at its edge', async ({ page }) => {
  await openWindow(
    page,
    Array.from({ length: 20 }, (_, i) => wav(`part${i + 1}.wav`)),
  );
  const list = (await orderWindow(page).locator('ol').boundingBox())!;
  await handle(page, 'part1.wav').hover();
  await page.mouse.down();
  await page.mouse.move(list.x + 20, list.y + list.height - 2, { steps: 5 });
  await expect(orderWindow(page).locator('.line-below')).toContainText('part20.wav');
  await page.mouse.up();
  await expect(names(page).last()).toHaveText('part1.wav');
});

test('cancelling the file picker, and a file dropped on the window, leave it open', async ({
  page,
}) => {
  await openWindow(page);
  // Chromium's own cancel, not a made-up event: it bubbles from the input to the dialog.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true });
  await page.evaluate(() => {
    document
      .querySelector('dialog input[type="file"]')!
      .addEventListener('cancel', () => (document.body.dataset.pickerCancelled = 'yes'));
  });
  await orderWindow(page).getByRole('button', { name: 'Add files…' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-picker-cancelled', 'yes');
  await expect(names(page)).toHaveCount(3);

  const taken = await orderWindow(page).evaluate((dialog) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'stray.wav'));
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
    dialog.dispatchEvent(drop);
    return drop.defaultPrevented; // or the browser would open the file and leave the app
  });
  expect(taken).toBe(true);
  await expect(names(page)).toHaveCount(3);
});

const status = (page: Page) => page.getByTestId('job-status').getByRole('status');
const breaks = (page: Page) => page.locator('.file-break');
/** The files sent, by name. */
const sent = (requests: SeenRequest[]) =>
  requests.map(({ body }) => /filename="([^"]+)"/.exec(body)?.[1]);

/** A reply that waits until the test lets it go. */
function held(name: string) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const reply = async (): Promise<Reply> => {
    await released;
    return { status: 200, body: fixture(name) };
  };
  return { reply, release };
}

async function runParts(page: Page): Promise<void> {
  await openApp(page);
  await goToGlossaryWithFiles(page, PARTS);
  await run(page);
}

test('the files are sent one after another, and joined with a line where each starts', async ({
  page,
}) => {
  const replies = [held('two-speakers-short'), held('silence'), held('tone-12s')];
  const requests = await mockElevenLabs(page, (n) => replies[n]!.reply());
  await runParts(page);
  for (const [i, { release }] of replies.entries()) {
    // Chromium reports a mocked upload as done only with the reply, so this never gets to Transcribing.
    await expect(status(page)).toHaveText(`Uploading file ${i + 1} of 3`);
    await expect.poll(() => requests.length).toBe(i + 1);
    release();
  }
  await skipMatching(page);

  await expect(breaks(page)).toHaveText([
    'File 1 of 3 part1.wav',
    'File 2 of 3 part2.wavNo turns',
    'File 3 of 3 part10.wav',
  ]);
  expect(sent(requests)).toEqual(['part1.wav', 'part2.wav', 'part10.wav']);
  await expect(page.getByRole('heading', { level: 2, name: 'part1' })).toBeVisible();
  await expect(page.locator('.transcript-header')).toContainText('3 files');
  // 16.6 s and 6 s of recordings come before the third.
  await expect(page.locator('li.turn .timestamp').nth(5)).toHaveText('00:00:22');

  // A range runs across the lines, and a file without turns keeps its own.
  await page.getByRole('button', { name: 'Delete turns…' }).click();
  await page.locator('li.turn').nth(4).getByRole('checkbox').click();
  await page
    .locator('li.turn')
    .nth(8)
    .getByRole('checkbox')
    .click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Delete 5 turns' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('li.turn')).toHaveCount(4);
  await expect(breaks(page).last()).toContainText('No turns');
});

test('after a failure, Try again goes on from the file that failed', async ({
  page,
  consoleErrors,
}) => {
  const requests = await mockElevenLabs(page, (n) =>
    n === 1 ? Promise.resolve({ status: 429, body: fixture('error-429') }) : ok(),
  );
  await runParts(page);
  await expect(status(page)).toHaveText(
    "File 2 of 3, part2.wav: ElevenLabs is busy or your plan's limit was reached. Try again in a minute.",
  );
  await page.getByRole('button', { name: 'Try again' }).click();
  await skipMatching(page);
  await expect(page.locator('li.turn')).toHaveCount(15);
  await expect(breaks(page)).toHaveCount(3);
  expect(sent(requests)).toEqual(['part1.wav', 'part2.wav', 'part2.wav', 'part10.wav']);
  // Chromium logs the mocked 429 as a failed resource load.
  consoleErrors.splice(0, consoleErrors.length, ...consoleErrors.filter((e) => !/429/.test(e)));
});

test('after a cancel, Continue goes on from the file that was cancelled', async ({ page }) => {
  const second = held('two-speakers-short');
  const requests = await mockElevenLabs(page, (n) => (n === 1 ? second.reply() : ok()));
  await runParts(page);
  await expect(status(page)).toHaveText('Uploading file 2 of 3');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(status(page)).toHaveText('Transcription cancelled.');
  await page.getByRole('button', { name: 'Continue' }).click();
  await skipMatching(page);
  await expect(page.locator('li.turn')).toHaveCount(15);
  expect(sent(requests)).toEqual(['part1.wav', 'part2.wav', 'part2.wav', 'part10.wav']);
  second.release();
});

// --- Playback -------------------------------------------------------------------------------------
// The 12 s recording, whose turns start at 0, 3, 6 and 9 s, and then the 5 s one, whose turns start at 0 and 3 s: 12 and 15
// on the running clock.

const LONG = wav('part1.wav', TONE_12S_WAV);
const SHORT = wav('part2.wav');
/** 4 KB that is no audio. */
const BROKEN = {
  name: 'part2.mp3',
  mimeType: 'audio/mpeg',
  buffer: Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 73 + 41) % 256)),
};

/** ElevenLabs' reply for the first `seconds` of tone-12s.wav. */
function replyFor(seconds: number): Reply {
  const whole = JSON.parse(fixture('tone-12s')) as { words: { start: number }[] };
  const words = whole.words.filter((word) => word.start < seconds);
  return {
    status: 200,
    body: JSON.stringify({ ...whole, words, audio_duration_secs: seconds }),
  };
}

const bar = (page: Page) => page.getByTestId('audio-bar');
const menu = (page: Page) => bar(page).getByLabel('Recording', { exact: true });
const playFrom = (page: Page, timestamp: string) =>
  page.getByRole('button', { name: `Play from ${timestamp}` });
const active = (page: Page) => page.locator('li.turn[aria-current="true"] .timestamp');
const media = (page: Page) =>
  page
    .locator('audio')
    .evaluate((a: HTMLAudioElement) => ({ time: a.currentTime, paused: a.paused }));
/** Waits until the player has loaded its file and is where it is to start. */
const loaded = (page: Page) =>
  expect
    .poll(() =>
      page.locator('audio').evaluate((a: HTMLAudioElement) => a.readyState > 0 && !a.seeking),
    )
    .toBe(true);
const mute = (page: Page) =>
  page.locator('audio').evaluate((a: HTMLAudioElement) => {
    a.muted = true;
  });
const attach = (page: Page, files: (typeof LONG)[]) =>
  bar(page).locator('input[type="file"]').setInputFiles(files);

/** Chooses part1 and `second`, up to Run. */
async function chooseTwo(page: Page, second = SHORT): Promise<void> {
  await mockElevenLabs(page, (n) => Promise.resolve(replyFor(n === 0 ? 12 : 5)));
  await openApp(page);
  await goToGlossaryWithFiles(page, [LONG, second]);
}

/** Transcribes part1 and `second`, and opens Output. */
async function transcribeTwo(page: Page, second = SHORT): Promise<void> {
  await chooseTwo(page, second);
  await runAndSkipMatching(page);
  await expect(page.locator('li.turn')).toHaveCount(6);
}

async function reloadAndOpen(page: Page): Promise<void> {
  await reloadApp(page);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('li.turn')).toHaveCount(6);
}

test('a turn plays in its own file, and playback runs on across the break', async ({ page }) => {
  await transcribeTwo(page);
  await mute(page);
  await playFrom(page, '00:00:15').click();
  await expect.poll(async () => (await media(page)).paused).toBe(false);
  await expect(menu(page)).toHaveValue('1');
  await expect(active(page)).toHaveText('00:00:15');
  // The player has the file's time, and the bar the session's.
  const { time } = await media(page);
  expect(time).toBeGreaterThanOrEqual(2.95);
  expect(time).toBeLessThan(4);
  await expect(bar(page).locator('.session-time')).toContainText(/00:00:1[56] of 00:00:17/);

  // Two quick clicks: the last one counts.
  await playFrom(page, '00:00:12').click();
  await playFrom(page, '00:00:09').click();
  await expect(menu(page)).toHaveValue('0');
  await expect(active(page)).toHaveText('00:00:09');
  await expect(active(page)).toHaveText('00:00:12', { timeout: 8000 });
  await expect(menu(page)).toHaveValue('1');
  expect((await media(page)).paused).toBe(false);

  // Leaving Output pauses. Coming back, the same file is where it was.
  await playFrom(page, '00:00:09').blur(); // on a button, Space clicks it
  await page.keyboard.press('Space');
  await expect.poll(async () => (await media(page)).paused).toBe(true);
  const left = (await media(page)).time;
  await clickInHeader(page, 'Glossary');
  await expect(page.locator('audio')).toHaveCount(0);
  await clickInHeader(page, 'Output');
  await expect(menu(page)).toHaveValue('1');
  await expect.poll(async () => (await media(page)).time).toBeCloseTo(left, 1);
  await mute(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await media(page)).time).toBeGreaterThan(left + 0.2);
});

test('after a reload, the recordings are attached in any order', async ({ page }) => {
  await transcribeTwo(page);
  await reloadAndOpen(page);
  await expect(bar(page)).toContainText('Attach the recordings to listen along.');
  await expect(page.getByRole('button', { name: /^Play from/ })).toHaveCount(0);

  await attach(page, [wav('notes.wav'), SHORT]);
  await expect(bar(page).getByRole('alert')).toHaveText("notes.wav isn't part of this transcript.");
  await expect(bar(page)).toContainText('1 of 2 attached.');
  await expect(page.getByRole('button', { name: /^Play from/ })).toHaveCount(2);
  await mute(page);
  await playFrom(page, '00:00:12').click();
  await expect(active(page)).toHaveText('00:00:12');

  await attach(page, [LONG]);
  await expect(bar(page).getByRole('alert')).toHaveCount(0);
  await expect(bar(page).getByRole('button', { name: 'Choose files…' })).toHaveCount(0);
  await expect(menu(page)).toHaveValue('1');
  await playFrom(page, '00:00:06').click();
  await expect(menu(page)).toHaveValue('0');
  await expect(active(page)).toHaveText('00:00:06');

  await menu(page).selectOption('1');
  await expect.poll(async () => (await media(page)).time).toBeLessThan(3);
  await expect(active(page)).toHaveText('00:00:12');
});

test('one recording that cannot be played leaves the others, and can be replaced', async ({
  page,
}) => {
  await transcribeTwo(page, BROKEN);
  await mute(page);
  await playFrom(page, '00:00:09').click();
  const alert = bar(page).getByRole('alert');
  // Playback runs into it.
  await expect(alert).toHaveText(/^This file format can't be played/, { timeout: 8000 });
  await expect(menu(page)).toHaveValue('1');
  await expect(page.getByRole('button', { name: /^Play from/ })).toHaveCount(4);
  await playFrom(page, '00:00:03').click();
  await expect(alert).toHaveCount(0);
  await expect.poll(async () => (await media(page)).time).toBeGreaterThan(3.2);

  await menu(page).selectOption('1');
  await attach(page, [SHORT]);
  const dialog = page.getByRole('dialog', { name: 'Use this recording?' });
  await expect(dialog).toContainText('("part2.mp3")');
  await dialog.getByRole('button', { name: 'Use it' }).click();
  await playFrom(page, '00:00:15').click();
  await expect(active(page)).toHaveText('00:00:15');
  await expect(alert).toHaveCount(0);
});

test('after a turn in a recording that cannot be played, the next one starts at its beginning', async ({
  page,
}) => {
  await transcribeTwo(page, BROKEN);
  await playFrom(page, '00:00:15').click();
  await expect(bar(page).getByRole('alert')).toHaveText(/^This file format can't be played/);
  await menu(page).selectOption('0');
  await loaded(page);
  expect(await media(page)).toEqual({ time: 0, paused: true });
  await expect(active(page)).toHaveText('00:00:00');
});

test('a recording that replaces one that cannot be played starts at its beginning', async ({
  page,
}) => {
  await transcribeTwo(page, BROKEN);
  await playFrom(page, '00:00:15').click();
  await expect(bar(page).getByRole('alert')).toHaveText(/^This file format can't be played/);
  await attach(page, [SHORT]);
  await page.getByRole('dialog').getByRole('button', { name: 'Use it' }).click();
  await loaded(page);
  expect(await media(page)).toEqual({ time: 0, paused: true });
});

test('a turn clicked before the file of the last one has loaded plays from its own start', async ({
  page,
}) => {
  await transcribeTwo(page);
  await mute(page);
  // Both clicks in one task, so the second file can't load in between. Paused as it loads, so the time read is where it starts.
  const start = await page.evaluate(() => {
    const player = document.querySelector('audio')!;
    const atLoad = new Promise<{ time: number; paused: boolean }>((resolve) => {
      player.addEventListener(
        'loadedmetadata',
        () => {
          resolve({ time: player.currentTime, paused: player.paused });
          player.pause();
        },
        { once: true },
      );
    });
    for (const time of ['00:00:15', '00:00:00']) {
      document.querySelector<HTMLElement>(`[aria-label="Play from ${time}"]`)!.click();
    }
    return atLoad;
  });
  expect(start.paused).toBe(false);
  expect(start.time).toBeLessThan(1);
  await expect(menu(page)).toHaveValue('0');
  await expect(active(page)).toHaveText('00:00:00');
});

// --- Who is who ------------------------------------------------------------------------------------

test('speakers are heard, matched, and the matching undone', async ({ page }) => {
  await chooseTwo(page);
  await page.getByRole('button', { name: 'Run' }).click();
  const dialog = matchDialog(page);
  await expect(dialog.getByRole('heading', { name: 'Match speakers across files' })).toBeFocused();
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['part1.wav', 'part2.wav']);
  await mute(page);

  // Speaker 4's line is the last of the session's: it plays to its end, and stops there.
  await dialog.getByRole('button', { name: 'Play Speaker 1' }).click();
  await expect(dialog.getByRole('button', { name: 'Stop Speaker 1' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Play Speaker 3' }).click();
  await expect(dialog.getByRole('button', { name: 'Stop Speaker 3' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Stop/ })).toHaveCount(0, { timeout: 8000 });
  expect((await media(page)).paused).toBe(true);
  await expect(dialog).toBeVisible();

  const third = dialog.getByLabel('Who is Speaker 3?');
  const fourth = dialog.getByLabel('Who is Speaker 4?');
  await fourth.selectOption({ label: 'Speaker 3' });
  await third.selectOption({ label: 'Speaker 1' });
  await expect(fourth.locator('option:checked')).toHaveText('Speaker 1');
  await fourth.selectOption({ label: 'Speaker 2' });
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);

  const nameFields = page.locator('.speaker-panel input');
  const undo = page.getByRole('button', { name: 'Undo matching' });
  await expect(undo).toBeFocused();
  await expect(nameFields).toHaveCount(2);
  const speakers = page.locator('li.turn button.speaker');
  const matched = ['Speaker 1', 'Speaker 2', 'Speaker 1', 'Speaker 2', 'Speaker 1', 'Speaker 2'];
  await expect(speakers).toHaveText(matched);
  await undo.click();
  await expect(speakers).toHaveText([...matched.slice(0, 4), 'Speaker 3', 'Speaker 4']);
});

test('who is who can be opened again, and never opens by itself after a reload', async ({
  page,
}) => {
  await transcribeTwo(page);
  const open = page.getByRole('button', { name: 'Match speakers…' });
  await open.click();
  await matchDialog(page).getByLabel('Who is Speaker 3?').selectOption({ label: 'Speaker 2' });
  await page.keyboard.press('Escape');
  await expect(matchDialog(page)).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(page.locator('.speaker-panel input')).toHaveCount(4);

  await clickInHeader(page, 'Glossary');
  await clickInHeader(page, 'Output');
  await expect(open).toBeVisible();
  await expect(matchDialog(page)).toHaveCount(0);
  await reloadAndOpen(page);
  await expect(open).toBeVisible();
  await expect(matchDialog(page)).toHaveCount(0);
  await open.click();
  await expect(matchDialog(page).getByRole('button', { name: /^Play/ })).toHaveCount(0);
});

test('who is who waits until the user comes to Output', async ({ page }) => {
  const replies = [held('tone-12s'), held('tone-12s')];
  await mockElevenLabs(page, (n) => replies[n]!.reply());
  await openApp(page);
  await goToGlossaryWithFiles(page, [LONG, SHORT]);
  await run(page);
  await clickInHeader(page, 'Setup');
  for (const { release } of replies) release();
  await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  await expect(matchDialog(page)).toHaveCount(0);
  await clickInHeader(page, 'Output');
  await expect(matchDialog(page)).toBeVisible();
});

// --- The Word file and a project ------------------------------------------------------------------

test('the Word file lists the recordings, and has no line where each starts', async ({ page }) => {
  await transcribeTwo(page);
  await expect(breaks(page)).toHaveCount(2);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .docx' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('part1 - transcript (English).docx');

  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const xml = await zip.file('word/document.xml')!.async('string');
  const text = xml.replace(/<[^>]+>/g, ' ');
  expect(text).toContain('Transcript – part1');
  expect(text).toContain('Source files: ');
  // Each name once, in the details: none above a file's first turn.
  expect(text.match(/part\d\.wav/g)).toEqual(['part1.wav', 'part2.wav']);
  expect(text).not.toMatch(/File \d/);
  // The turns run on into the second file.
  expect(text).toContain('00:00:12');
  expect(text).toContain('00:00:15');
});

test('in a project: saved with its files, summarised, found, and opened at a turn of the second', async ({
  page,
}) => {
  const root = 'Hearing at home';
  const folder = await useProjectFolder(page, { [root]: {} });
  const calls = await mockAnthropic(page, projectAnswer);
  // The second recording says something of its own.
  const second = replyFor(5);
  second.body = second.body.replaceAll('"Low"', '"Charger"');
  await mockElevenLabs(page, (n) => Promise.resolve(n === 0 ? replyFor(12) : second));
  await openApp(page);
  await goToGlossaryWithFiles(page, [LONG, SHORT]);
  await runAndSkipMatching(page);

  await page.getByRole('button', { name: 'Add to project…' }).click();
  await page
    .getByRole('dialog', { name: 'Add to project' })
    .getByRole('button', { name: 'New project…' })
    .click();
  const brief = page.getByRole('dialog', { name: 'Brief' });
  await brief.getByRole('button', { name: 'Save' }).click();
  await expect(brief).toBeHidden();
  const add = page.getByRole('dialog', { name: `Add to ${root}` });
  await add.getByRole('checkbox', { name: 'Summarise' }).check();
  await add.getByLabel('Claude (Anthropic) API key').fill('test-key');
  await add.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open summary' })).toBeVisible();

  const files = folder.files(root);
  const read = (suffix: string): unknown =>
    JSON.parse(files[Object.keys(files).find((path) => path.endsWith(suffix))!]!);
  const { doc } = read('.transcript.json') as { doc: TranscriptDoc };
  expect(doc.source.fileName).toBe('part1');
  expect(doc.source.files).toMatchObject([
    { fileName: 'part1.wav', start: 0, durationSec: 12 },
    { fileName: 'part2.wav', start: 12, durationSec: 5.3 }, // to the end of its last word
  ]);
  const { summary } = read('.summary.json') as SessionSummaryFile;
  // The model gets the session's name, and not the files'.
  expect(calls).toHaveLength(1);
  expect(calls[0]!.text).toContain('Recording: part1 ·');
  expect(calls[0]!.text).not.toContain('.wav');

  const revealed = page.locator('li.turn.is-revealed');
  await clickInHeader(page, 'Home');
  await enterProject(page);
  const box = await openSearch(page);
  await box.fill('charger');
  await page.getByRole('button', { name: 'Open in transcript, Speaker 3 at 00:00:12' }).click();
  await expect(revealed).toContainText('Charger tone first.');
  await expect(revealed.locator('.timestamp')).toHaveText('00:00:12');

  await page.getByRole('button', { name: 'Open summary' }).click();
  await expect(page.getByRole('heading', { level: 2, name: summary.title })).toBeVisible();
  const quote = page.locator('.quote-card').filter({ hasText: 'Charger tone first.' }).first();
  await quote.hover();
  await quote.getByRole('button', { name: /^Open in transcript/ }).click();
  await expect(revealed).toContainText('Charger tone first.');
  await expect(revealed.locator('.timestamp')).toHaveText('00:00:12');
});
