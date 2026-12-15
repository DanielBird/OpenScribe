// Generates the synthetic MAI-Transcribe replies and errors in fixtures/foundry/ (no real recordings or personal data).
// The shapes are the documented ones (docs/reference/foundry.md): no real reply has been seen yet (live check FY2).
// Deterministic: re-running produces identical files. Usage: node scripts/make-foundry-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../fixtures/foundry/', import.meta.url));
const WORD_MS = 300;
const GAP_MS = 100;
const PAUSE_MS = 600;

/** A word without the punctuation around it, as Microsoft's LLM Speech sample has them. */
const bare = (word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/**
 * One phrase per utterance. `words` overrides splitting the text at spaces; `punctuation: false` removes it from the
 * words, not from the phrase's text.
 */
function reply(utterances, { locale, punctuation = true }) {
  let t = 200;
  const phrases = utterances.map(({ speaker, text, words = text.split(' ') }) => {
    const start = t;
    const timed = words.map((word) => {
      const offsetMilliseconds = t;
      t += WORD_MS + GAP_MS;
      return {
        text: punctuation ? word : bare(word),
        offsetMilliseconds,
        durationMilliseconds: WORD_MS,
      };
    });
    const end = t - GAP_MS;
    t = end + PAUSE_MS;
    return {
      ...(speaker === undefined ? {} : { speaker }),
      offsetMilliseconds: start,
      durationMilliseconds: end - start,
      text,
      words: timed.filter((w) => w.text !== ''),
      locale,
      confidence: 0,
    };
  });
  return {
    durationMilliseconds: t,
    combinedPhrases: [{ text: utterances.map((u) => u.text).join(' ') }],
    phrases,
  };
}

function write(name, data) {
  let json;
  if (Array.isArray(data.phrases)) {
    // One word per line keeps the files reviewable and diff-friendly.
    const phrases = data.phrases.map(({ words, ...phrase }) => {
      const head = JSON.stringify(phrase).slice(0, -1);
      return `    ${head},"words":[\n${words.map((w) => `      ${JSON.stringify(w)}`).join(',\n')}\n    ]}`;
    });
    const { durationMilliseconds, combinedPhrases } = data;
    json =
      `{\n  "durationMilliseconds": ${durationMilliseconds},\n` +
      `  "combinedPhrases": ${JSON.stringify(combinedPhrases)},\n` +
      `  "phrases": [${phrases.length > 0 ? `\n${phrases.join(',\n')}\n  ` : ''}]\n}\n`;
  } else {
    json = `${JSON.stringify(data, null, 2)}\n`;
  }
  writeFileSync(`${OUT}${name}.json`, json);
  console.log(`wrote fixtures/foundry/${name}.json`);
}

mkdirSync(OUT, { recursive: true });

// 1. German, two speakers (numbered from 1, as fast transcription's sample is), punctuation in the words.
write(
  'two-speakers-de',
  reply(
    [
      { speaker: 1, text: 'Guten Tag und willkommen zu unserem Gespräch.' },
      { speaker: 2, text: 'Danke, ich freue mich sehr.' },
      { speaker: 1, text: 'Wie lange arbeiten Sie schon an dem Projekt?' },
      { speaker: 2, text: 'Seit ungefähr zwei Jahren, gemeinsam mit einem kleinen Team.' },
    ],
    { locale: 'de' },
  ),
);

// 2. English, two speakers (from 0, as MAI-Transcribe-2's sample is), no punctuation in the words.
write(
  'no-word-punctuation-en',
  reply(
    [
      { speaker: 0, text: 'So, what did the doctor say?' },
      { speaker: 1, text: 'She said: "Come back in two weeks (or sooner)."' },
      { speaker: 0, text: "That's good – isn't it?" },
    ],
    { locale: 'en-US', punctuation: false },
  ),
);

// 3. Japanese, which puts no spaces between words; the words without punctuation.
write(
  'japanese',
  reply(
    [
      {
        speaker: 0,
        text: '今日は、ありがとうございます。',
        words: ['今日', 'は', 'ありがとう', 'ござい', 'ます'],
      },
      { speaker: 0, text: '始めましょう。', words: ['始め', 'ましょう'] },
      { speaker: 1, text: 'はい。', words: ['はい'] },
    ],
    { locale: 'ja' },
  ),
);

// 4. No `speaker`: what a reply without diarization has.
write(
  'no-speakers',
  reply([{ text: 'Just one person here.' }, { text: 'Still the same person.' }], { locale: 'en' }),
);

// 5. Silence.
write('no-phrases', { durationMilliseconds: 5000, combinedPhrases: [], phrases: [] });

// The error bodies of decision 13. Only the 401 and the two from MAI have been seen, the latter in users' reports.
const error = (code, message, innerError) => ({
  error: { code, message, ...(innerError ? { innerError } : {}) },
});
write(
  'error-401',
  error(
    '401',
    'Access denied due to invalid subscription key or wrong API endpoint. Make sure to provide a valid key for an active subscription and use a correct regional API endpoint for your resource.',
  ),
);
write(
  'error-403',
  error(
    'AuthenticationTypeDisabled',
    'Public access is disabled. Please configure private endpoint.',
  ),
);
write('error-404', error('404', 'Resource not found'));
write(
  'error-400-language',
  error('InvalidArgument', 'The request is invalid.', {
    code: 'NoLanguageIdentified',
    message: 'No language was identified in the audio.',
  }),
);
write(
  'error-400-length',
  error('InvalidArgument', 'The request is invalid.', {
    code: 'AudioLengthLimitExceeded',
    message: 'The audio is longer than the limit.',
  }),
);
write('error-413', error('PayloadTooLarge', 'The audio file is too large.'));
write('error-415', error('UnsupportedMediaType', 'The audio format is not supported.'));
write(
  'error-429',
  error(
    '429',
    'Requests to the Transcriptions_Transcribe Operation have exceeded the call rate limit.',
  ),
);
// Assumed: Microsoft documents no body for the daily limit.
write(
  'error-429-daily-assumed',
  error(
    'QuotaViolation',
    'The daily audio limit for MAI-Transcribe-2.5 was reached for this resource.',
  ),
);
write('error-408', error('Timeout', 'The operation was timeout.'));
write(
  'error-503-diarization',
  error(
    'ServiceUnavailable',
    'MAI service returned an error: ServiceUnavailable - {"error":{"code":"diarization_unavailable","message":"Speaker diarization is temporarily unavailable."}}',
  ),
);
