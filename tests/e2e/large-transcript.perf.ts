import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page, TestInfo } from '@playwright/test';
import {
  expect,
  goToGlossary,
  goToGlossaryWithFiles,
  mockElevenLabs,
  openApp,
  reloadApp,
  run,
  runAndSkipMatching,
  test,
  TONE_WAV,
} from './helpers';

// Performance on a 3-hour, 4-speaker transcript (Phase 8; Edit text in Phase 9; Find and replace in Phase 38; merging
// speakers in Phase 45; deleting turns in Phase 47; the same in three files in Phase 48). Run with `npm run test:perf`, which generates fixtures/large/large-3h.json first. Targets:
// render, Edit text on, Delete turns on, deleting 200 turns and Replace all < 1 s; a merge < 300 ms; rename and edit
// keystrokes, a tick and Find's list, < 100 ms; export < 5 s; asserted at normal speed. The same run at 4× CPU throttling (a slow laptop) is reported only.

const LARGE_FIXTURE = fileURLToPath(new URL('../../fixtures/large/large-3h.json', import.meta.url));
const TARGETS = {
  renderMs: 1000,
  renameMs: 100,
  mergeMs: 300,
  selectOnMs: 1000,
  tickMs: 100,
  deleteMs: 1000, // every turn is repainted, as its checkbox goes
  editOnMs: 1000,
  editMs: 100,
  findMs: 100,
  replaceAllMs: 1000,
  exportMs: 5000,
};
/** How long Find waits for the typing to stop before it searches (ReplaceDialog's SEARCH_DELAY_MS). */
const FIND_DELAY_MS = 150;
/** The name the fixture puts at the start of most utterances (scripts/make-large-fixture.mjs). */
const NAME = 'Anna';

interface Metrics {
  turns: number;
  /** From the transcription response arriving to the transcript painted. */
  renderAfterRunMs: number;
  /** After a reload: from the page starting to load to the "Last transcript" banner (load + check). */
  startupMs: number;
  /** From clicking Open on that banner to the transcript painted. */
  renderOnOpenMs: number;
  scroll: { frames: number; p95Ms: number; maxMs: number; over50Ms: number };
  rename: { meanMs: number; maxMs: number; allMs: number[] };
  /** From clicking the merge icon, for two of the four speakers, to their turns painted. */
  mergeMs: number;
  /** From clicking Delete turns… to a checkbox painted beside every turn. */
  selectOnMs: number;
  /** One turn ticked in the middle, then a range of 200 with Shift. */
  tick: { oneMs: number; rangeMs: number };
  /** From confirming to the transcript painted without those 200 turns. */
  deleteMs: number;
  /** From clicking Edit text to every turn painted as a text box. */
  editOnMs: number;
  edit: { meanMs: number; maxMs: number; allMs: number[] };
  replace: {
    matches: number;
    /** From typing the name into Find to its list painted, less Find's wait for the typing to stop. */
    findMs: number;
    /** From confirming Replace all to the transcript painted without the name. */
    replaceAllMs: number;
  };
  exportMs: number;
  autosave: { putMs: number; getMs: number };
}

/** Times kept in the page: the response's arrival, the banner, and the first paint of the turn list. */
function installProbes(page: Page) {
  return page.addInitScript(() => {
    const perf: Record<string, number> = {};
    (window as unknown as { __perf: Record<string, number> }).__perf = perf;
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args) {
      this.addEventListener('load', () => (perf.responseAt = performance.now()));
      return send.apply(this, args);
    };
    // The time after the next paint: a timeout queued from requestAnimationFrame runs after it.
    const afterPaint = (name: string) =>
      requestAnimationFrame(() => setTimeout(() => (perf[name] = performance.now())));
    new MutationObserver(() => {
      if (perf.bannerAt === undefined && document.querySelector('.last-transcript')) {
        perf.bannerAt = performance.now();
      }
      if (perf.listPainted === undefined && document.querySelector('ol.turn-list')) {
        perf.listPainted = -1; // pending
        afterPaint('listPainted');
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

const probe = (page: Page, name: string) =>
  page
    .waitForFunction(
      (n) => {
        const value = (window as unknown as { __perf: Record<string, number> }).__perf[n];
        return value !== undefined && value >= 0 ? value : null;
      },
      name,
      { timeout: 120_000 },
    )
    .then((handle) => handle.jsonValue() as Promise<number>);

const round = (ms: number) => Math.round(ms);

interface LargeReply {
  audio_duration_secs: number;
  words: { start: number; end: number; speaker_id: string }[];
}

/** The fixture as the replies for `count` files of the same length, cut where the speaker changes. */
function replies(count: number): string[] {
  const whole = JSON.parse(readFileSync(LARGE_FIXTURE, 'utf8')) as LargeReply;
  const { words, audio_duration_secs: length } = whole;
  const cuts = Array.from({ length: count + 1 }, (_, i) => {
    if (i === 0) return 0;
    const cut = words.findIndex(
      (word, w) =>
        word.start >= (length * i) / count && word.speaker_id !== words[w - 1]?.speaker_id,
    );
    return cut < 0 ? words.length : cut;
  });
  return cuts.slice(1).map((to, i) => {
    const from = words[cuts[i]!]!.start;
    const own = words
      .slice(cuts[i], to)
      .map((word) => ({ ...word, start: word.start - from, end: word.end - from }));
    return JSON.stringify({
      ...whole,
      audio_duration_secs: (words[to]?.start ?? length) - from,
      words: own,
    });
  });
}

async function measure(page: Page, fileCount = 1): Promise<Metrics> {
  const bodies = replies(fileCount);
  await installProbes(page);
  await mockElevenLabs(page, async (n) => ({ status: 200, body: bodies[n]! }));

  // 1. Transcribe: the response arrives, the doc is built and saved, and the list is painted.
  await openApp(page);
  if (fileCount === 1) await goToGlossary(page);
  else {
    const buffer = readFileSync(TONE_WAV);
    const files = bodies.map((_, i) => ({
      name: `part${i + 1}.wav`,
      mimeType: 'audio/wav',
      buffer,
    }));
    await goToGlossaryWithFiles(page, files);
  }
  if (fileCount === 1) await run(page);
  else await runAndSkipMatching(page);
  const renderAfterRunMs = (await probe(page, 'listPainted')) - (await probe(page, 'responseAt'));
  const turns = await page.locator('li.turn').count();
  await expect(page.locator('.file-break')).toHaveCount(fileCount === 1 ? 0 : fileCount);

  // Speakers of different files start apart. Speaker 1 is one person in all of them, so that a rename is as much work as in
  // one file. A file has 4 speakers.
  await page.locator('.speaker-panel').evaluate((panel: HTMLDetailsElement) => (panel.open = true));
  for (let n = 5; n <= 4 * fileCount; n += 4) {
    await page
      .getByRole('textbox', { name: `Name for Speaker ${n}`, exact: true })
      .fill('Speaker 1');
    await page.getByRole('button', { name: /^Merge / }).click(); // not Undo merging
    await expect(
      page.getByRole('textbox', { name: `Name for Speaker ${n}`, exact: true }),
    ).toHaveCount(0);
  }
  const speakers = await page.locator('.speaker-panel input').count();
  expect(speakers).toBe(3 * fileCount + 1);

  // 2. Scroll through the whole transcript, one step per frame.
  const scroll = await page.evaluate(async () => {
    window.scrollTo(0, 0);
    const deltas: number[] = [];
    const bottom = document.documentElement.scrollHeight - window.innerHeight;
    await new Promise<void>((resolve) => {
      let last = performance.now();
      const step = (now: number) => {
        deltas.push(now - last);
        last = now;
        if (window.scrollY >= bottom - 1) return resolve();
        window.scrollBy(0, 600);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    deltas.shift();
    const sorted = [...deltas].sort((a, b) => a - b);
    return {
      frames: deltas.length,
      p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      maxMs: sorted.at(-1) ?? 0,
      over50Ms: deltas.filter((d) => d > 50).length,
    };
  });

  // 3. Rename Speaker 1, one keystroke at a time: input event → every turn relabelled and painted.
  const renameTimes = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('input[placeholder="Speaker 1"]')!;
    const afterPaint = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    // Focus is its own event in real typing, so its re-render isn't counted as a keystroke.
    input.focus();
    await afterPaint();
    const times: number[] = [];
    // A realistic long name: once it is the longest name, each keystroke widens the speaker column.
    const full = 'Interviewer, Dr. Schmidt';
    for (let n = 1; n <= full.length; n++) {
      const name = full.slice(0, n);
      input.value = name;
      const start = performance.now();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await afterPaint();
      times.push(performance.now() - start);
    }
    return times;
  });
  await expect(
    page.locator('li.turn .speaker', { hasText: 'Interviewer, Dr. Schmidt' }).last(),
  ).toBeVisible();

  // 4. Edit text: from the click to every turn's text box painted.
  const editOnMs = await page.evaluate(async () => {
    const afterPaint = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    const button = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Edit text',
    )!;
    const turns = document.querySelectorAll('li.turn').length;
    const start = performance.now();
    button.click();
    await afterPaint();
    while (document.querySelectorAll('li.turn textarea').length < turns) await afterPaint();
    return performance.now() - start;
  });

  // 5. Correct a turn in the middle, one keystroke at a time: input event → saved to the store and
  //    painted. The text gets longer than a line, so the box grows and the turns below it move.
  const editTimes = await page.evaluate(async () => {
    const boxes = document.querySelectorAll<HTMLTextAreaElement>('li.turn textarea');
    const box = boxes[Math.floor(boxes.length / 2)]!;
    const afterPaint = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    // Focus is its own event in real typing, so its re-render isn't counted as a keystroke.
    box.focus();
    await afterPaint();
    const before = box.value;
    const times: number[] = [];
    const typed = ' — checked against the recording by Dr. Schmidt.';
    for (let n = 1; n <= typed.length; n++) {
      box.value = before + typed.slice(0, n);
      const start = performance.now();
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await afterPaint();
      times.push(performance.now() - start);
    }
    return times;
  });
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(
    page.locator('li.turn p.text', { hasText: 'checked against the recording by Dr. Schmidt.' }),
  ).toHaveCount(1);

  // 6. Find and replace the name that is in most turns.
  await page.getByRole('button', { name: 'Find and replace…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  await expect(dialog).toBeVisible();

  //    a. Type it into Find: the input → the list painted, less Find's wait. A late timer counts against it.
  const found = await page.evaluate(
    async ({ name, delay }) => {
      const dialog = document.querySelector('dialog[open]')!;
      const input = dialog.querySelector<HTMLInputElement>('input')!; // Find comes first
      const afterPaint = () =>
        new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      const listed = new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          if (!dialog.querySelector('[role="listbox"]')) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(dialog, { childList: true, subtree: true });
      });
      input.value = name;
      const start = performance.now();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await listed;
      await afterPaint();
      return {
        ms: performance.now() - start - delay,
        matches: dialog.querySelectorAll('[role="option"]').length,
      };
    },
    { name: NAME, delay: FIND_DELAY_MS },
  );

  //    b. Replace all: from the confirmation's Replace all to the transcript painted without the name. The time is
  //       taken before each check, so the check isn't counted.
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('Participant 1');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByText(`Replace all ${found.matches}?`)).toBeVisible();
  const replaceAllMs = await page.evaluate(async (name) => {
    const afterPaint = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    const list = document.querySelector('ol.turn-list')!;
    const confirm = document.querySelector<HTMLButtonElement>('dialog[open] .button-danger')!;
    const start = performance.now();
    confirm.click();
    let end: number;
    do {
      await afterPaint();
      end = performance.now();
    } while (list.textContent!.includes(name));
    return end - start;
  }, NAME);
  await expect(dialog.locator('.count')).toHaveText(`${found.matches} replaced`);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // 7. Export the .docx.
  const exportStart = Date.now();
  const downloading = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('button', { name: 'Download .docx' }).click();
  await downloading;
  const exportMs = Date.now() - exportStart;

  // 8. Autosave: write the saved doc again (what each save does) and read it back.
  const autosave = await page.evaluate(
    () =>
      new Promise<{ putMs: number; getMs: number }>((resolve, reject) => {
        const open = indexedDB.open('describe-v1');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const key = 'describe.v1.lastTranscript';
          const getStart = performance.now();
          const get = db.transaction('keyval').objectStore('keyval').get(key);
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            const getMs = performance.now() - getStart;
            const putStart = performance.now();
            const tx = db.transaction('keyval', 'readwrite');
            tx.objectStore('keyval').put(get.result, key);
            tx.onerror = () => reject(tx.error);
            tx.oncomplete = () => {
              db.close();
              resolve({ putMs: performance.now() - putStart, getMs });
            };
          };
        };
      }),
  );

  // 9. Reload: the saved transcript is loaded and checked, then opened from the Setup banner.
  await reloadApp(page);
  const startupMs = await probe(page, 'bannerAt');
  const renderOnOpenMs = await page.evaluate(async () => {
    const perf = (window as unknown as { __perf: Record<string, number> }).__perf;
    const open = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open')!;
    const start = performance.now();
    open.click();
    while (!(perf.listPainted && perf.listPainted > 0)) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return perf.listPainted - start;
  });

  // Last, as it would slow the next measure: merge Speaker 2 into Speaker 1, who was named above.
  await page.locator('.speaker-panel summary').click();
  await page
    .getByRole('textbox', { name: 'Name for Speaker 2', exact: true })
    .fill(
      await page.getByRole('textbox', { name: 'Name for Speaker 1', exact: true }).inputValue(),
    );
  await expect(page.locator('button.merge')).toBeVisible();
  const mergeMs = await page.evaluate(async () => {
    const start = performance.now();
    document.querySelector<HTMLButtonElement>('button.merge')!.click();
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    return performance.now() - start;
  });
  await expect(page.locator('.speaker-panel input')).toHaveCount(speakers - 1);

  // Then delete 200 turns from the middle.
  const { selectOnMs, oneMs, rangeMs } = await page.evaluate(async () => {
    const afterPaint = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    const timed = async (act: () => void) => {
      const start = performance.now();
      act();
      await afterPaint();
      return performance.now() - start;
    };
    const button = document.querySelector<HTMLButtonElement>('[aria-label="Delete turns…"]')!;
    const selectOnMs = await timed(() => button.click());
    const boxes = document.querySelectorAll<HTMLInputElement>('li.turn input[type="checkbox"]');
    const middle = Math.floor(boxes.length / 2);
    const click = (i: number, shiftKey: boolean) =>
      boxes[i]!.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey }),
      );
    const oneMs = await timed(() => click(middle, false));
    const rangeMs = await timed(() => click(middle + 199, true));
    return { selectOnMs, oneMs, rangeMs };
  });
  await expect(page.locator('li.turn input[type="checkbox"]')).toHaveCount(turns);
  await page.getByRole('button', { name: 'Delete 200 turns' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete 200 turns?' })).toBeVisible();
  const deleteMs = await page.evaluate(async () => {
    const start = performance.now();
    document.querySelector<HTMLButtonElement>('dialog[open] .button-danger')!.click();
    let end: number;
    do {
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      end = performance.now();
    } while (document.querySelector('li.turn input[type="checkbox"]'));
    return end - start;
  });
  await expect(page.locator('li.turn')).toHaveCount(turns - 200);

  return {
    turns,
    renderAfterRunMs: round(renderAfterRunMs),
    startupMs: round(startupMs),
    renderOnOpenMs: round(renderOnOpenMs),
    scroll: {
      frames: scroll.frames,
      p95Ms: round(scroll.p95Ms),
      maxMs: round(scroll.maxMs),
      over50Ms: scroll.over50Ms,
    },
    rename: {
      meanMs: round(renameTimes.reduce((a, b) => a + b, 0) / renameTimes.length),
      maxMs: round(Math.max(...renameTimes)),
      allMs: renameTimes.map(round),
    },
    mergeMs: round(mergeMs),
    selectOnMs: round(selectOnMs),
    tick: { oneMs: round(oneMs), rangeMs: round(rangeMs) },
    deleteMs: round(deleteMs),
    editOnMs: round(editOnMs),
    edit: {
      meanMs: round(editTimes.reduce((a, b) => a + b, 0) / editTimes.length),
      maxMs: round(Math.max(...editTimes)),
      allMs: editTimes.map(round),
    },
    replace: { matches: found.matches, findMs: round(found.ms), replaceAllMs: round(replaceAllMs) },
    exportMs,
    autosave: { putMs: round(autosave.putMs), getMs: round(autosave.getMs) },
  };
}

function report(testInfo: TestInfo, label: string, m: Metrics) {
  const lines = [
    `${label}: ${m.turns} turns`,
    `  render after transcription  ${m.renderAfterRunMs} ms   (target < ${TARGETS.renderMs})`,
    `  startup to banner           ${m.startupMs} ms`,
    `  render on Open              ${m.renderOnOpenMs} ms   (target < ${TARGETS.renderMs})`,
    `  scroll                      ${m.scroll.frames} frames, p95 ${m.scroll.p95Ms} ms, max ${m.scroll.maxMs} ms, ${m.scroll.over50Ms} over 50 ms`,
    `  rename (per keystroke)      mean ${m.rename.meanMs} ms, max ${m.rename.maxMs} ms   (target < ${TARGETS.renameMs}; ${m.rename.allMs.join(', ')})`,
    `  merge two speakers          ${m.mergeMs} ms   (target < ${TARGETS.mergeMs})`,
    `  delete turns on             ${m.selectOnMs} ms   (target < ${TARGETS.selectOnMs})`,
    `  tick                        one ${m.tick.oneMs} ms, 200 with Shift ${m.tick.rangeMs} ms   (target < ${TARGETS.tickMs})`,
    `  delete 200 turns            ${m.deleteMs} ms   (target < ${TARGETS.deleteMs})`,
    `  edit text on                ${m.editOnMs} ms   (target < ${TARGETS.editOnMs})`,
    `  edit (per keystroke)        mean ${m.edit.meanMs} ms, max ${m.edit.maxMs} ms   (target < ${TARGETS.editMs}; ${m.edit.allMs.join(', ')})`,
    `  find (list painted)         ${m.replace.findMs} ms after the ${FIND_DELAY_MS} ms wait, ${m.replace.matches} matches   (target < ${TARGETS.findMs})`,
    `  replace all                 ${m.replace.replaceAllMs} ms   (target < ${TARGETS.replaceAllMs})`,
    `  export .docx                ${m.exportMs} ms   (target < ${TARGETS.exportMs})`,
    `  autosave                    put ${m.autosave.putMs} ms, get ${m.autosave.getMs} ms`,
  ];
  // The numbers are the point of this spec, so they go to the terminal as well as the report.
  process.stdout.write(`${lines.join('\n')}\n`);
  testInfo.annotations.push({ type: 'perf', description: lines.join('\n') });
}

// In order, and a target missed by one doesn't keep the others from running.
test.describe.configure({ mode: 'default' });

test.beforeAll(() => {
  if (!existsSync(LARGE_FIXTURE)) {
    throw new Error(
      'fixtures/large/large-3h.json is missing. Run: node scripts/make-large-fixture.mjs',
    );
  }
});

function expectTargets(m: Metrics) {
  expect(m.turns).toBeGreaterThan(2000);
  expect(m.renderAfterRunMs).toBeLessThan(TARGETS.renderMs);
  expect(m.renderOnOpenMs).toBeLessThan(TARGETS.renderMs);
  expect(m.rename.maxMs).toBeLessThan(TARGETS.renameMs);
  expect(m.mergeMs).toBeLessThan(TARGETS.mergeMs);
  expect(m.selectOnMs).toBeLessThan(TARGETS.selectOnMs);
  expect(m.tick.oneMs).toBeLessThan(TARGETS.tickMs);
  expect(m.tick.rangeMs).toBeLessThan(TARGETS.tickMs);
  expect(m.deleteMs).toBeLessThan(TARGETS.deleteMs);
  expect(m.editOnMs).toBeLessThan(TARGETS.editOnMs);
  expect(m.edit.maxMs).toBeLessThan(TARGETS.editMs);
  expect(m.replace.matches).toBeGreaterThan(m.turns / 2);
  expect(m.replace.findMs).toBeLessThan(TARGETS.findMs);
  expect(m.replace.replaceAllMs).toBeLessThan(TARGETS.replaceAllMs);
  expect(m.exportMs).toBeLessThan(TARGETS.exportMs);
}

test('a 3-hour transcript meets the targets', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const m = await measure(page);
  report(testInfo, '1× CPU', m);
  expectTargets(m);
});

test('a 3-hour transcript of three files meets the targets', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const m = await measure(page, 3);
  report(testInfo, '1× CPU, three files', m);
  expectTargets(m);
});

test('a 3-hour transcript on a 4× slower CPU (reported only)', async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  report(testInfo, '4× CPU throttling', await measure(page));
});
