// MAI-Transcribe's reply → words, and the whole transcript's words → NormalizedTokens (DECISIONS.md T3).
//
// A phrase's `text` is the display form. Whether `words[].text` has its punctuation isn't certain (live check FY2), so
// each word is looked up in the phrase's text, and what lies between two words comes from there. That works with and
// without punctuation in the words, and gives no spaces where the text has none (Japanese, Chinese, Thai).
import type { NormalizedToken } from '../../../domain/tokens';
import { ProviderError } from '../../errors';
import { FOUNDRY_SPEECH_MESSAGES } from './errors';
import { fromFoundryLocale } from './languages';
import { replySchema, type ReplyPhrase, type ReplyWord, type StitchedWord } from './types';

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** The end of a sentence in a script that puts no space after it. Thai does put one. */
const NO_SPACE_AFTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}。、！？」』）]$/u;

const seconds = (ms: number) => ms / 1000;

/** The words of a 200 reply, in the order they were said, and the length of the audio sent. */
export function readReply(bodyText: string): { words: ReplyWord[]; durationSec: number } {
  const reply = parseReply(bodyText);
  const phrases = [...(reply.phrases ?? [])]
    .filter((p) => p.text.trim() !== '' || (p.words ?? []).some((w) => w.text.trim() !== ''))
    .sort((a, b) => a.offsetMilliseconds - b.offsetMilliseconds);
  const words: ReplyWord[] = [];
  let space = '';
  for (const phrase of phrases) {
    const [first, ...rest] = phraseWords(phrase);
    if (!first) continue;
    words.push({ ...first, space }, ...rest);
    space = NO_SPACE_AFTER.test(words.at(-1)!.text) ? '' : ' ';
  }
  return { words, durationSec: seconds(reply.durationMilliseconds) };
}

function parseReply(bodyText: string) {
  const unreadable = (detail: string) =>
    new ProviderError('bad_output', FOUNDRY_SPEECH_MESSAGES.badOutput, { detail });
  let json: unknown;
  try {
    json = JSON.parse(bodyText);
  } catch {
    throw unreadable('the reply is not JSON');
  }
  const parsed = replySchema().safeParse(json);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw unreadable(`${issue?.path.join('.') || 'reply'}: ${issue?.message ?? 'invalid'}`);
}

function phraseWords(phrase: ReplyPhrase): ReplyWord[] {
  const text = phrase.text.replace(/\s+/g, ' ').trim();
  const common = { speaker: phrase.speaker ?? null, locale: phrase.locale ?? '' };
  const timed = (phrase.words ?? [])
    .filter((w) => w.text.trim() !== '')
    .map((w) => ({
      text: w.text.trim(),
      start: seconds(w.offsetMilliseconds),
      end: seconds(w.offsetMilliseconds + w.durationMilliseconds),
    }));
  if (timed.length === 0) {
    const start = seconds(phrase.offsetMilliseconds);
    const end = seconds(phrase.offsetMilliseconds + phrase.durationMilliseconds);
    return [{ text, start, end, space: '', ...common }];
  }
  const shown =
    findInText(
      text,
      timed.map((w) => w.text),
    ) ?? timed.map((w) => ({ text: w.text, space: text === '' || /\s/.test(text) ? ' ' : '' }));
  return timed.map((w, i) => ({ ...w, ...shown[i]!, ...common }));
}

/**
 * Each word as `text` shows it, with the punctuation next to it, and what separates it from the word before. Null if
 * the words aren't those of the text, e.g. "twenty five" for "25".
 */
function findInText(
  text: string,
  words: readonly string[],
): { text: string; space: string }[] | null {
  const lower = text.toLowerCase();
  // A few letters change length in lower case, which would move every position after them.
  const anyCase = lower.length === text.length ? lower : null;
  const places: { from: number; to: number }[] = [];
  let at = 0;
  for (const word of words) {
    // The nearest of both: the same letters can come again later, in this case or inside another word.
    const found = [text.indexOf(word, at), anyCase?.indexOf(word.toLowerCase(), at) ?? -1];
    const from = Math.min(...found.filter((place) => place !== -1));
    if (from === Infinity || LETTER_OR_DIGIT.test(text.slice(at, from))) return null;
    at = from + word.length;
    places.push({ from, to: at });
  }
  if (LETTER_OR_DIGIT.test(text.slice(at))) return null;

  const shown = places.map(({ from, to }) => ({ text: text.slice(from, to), space: '' }));
  shown[0]!.text = text.slice(0, places[0]!.from) + shown[0]!.text;
  shown.at(-1)!.text += text.slice(at);
  for (let i = 1; i < shown.length; i++) {
    // The last space separates the words: `said: "Come` is `said:` and `"Come`.
    const between = text.slice(places[i - 1]!.to, places[i]!.from);
    const space = between.lastIndexOf(' ');
    shown[i - 1]!.text += space === -1 ? between : between.slice(0, space);
    if (space === -1) continue;
    shown[i]!.space = ' ';
    shown[i]!.text = between.slice(space + 1) + shown[i]!.text;
  }
  return shown;
}

/** The transcript's words as tokens, with spacing tokens between them as ElevenLabs sends. */
export function toTokens(words: readonly StitchedWord[]): NormalizedToken[] {
  const tokens: NormalizedToken[] = [];
  words.forEach((word, i) => {
    const speakerId = `speaker_${word.speaker}`;
    const before = words[i - 1];
    if (before && word.space !== '') {
      tokens.push({
        text: word.space,
        start: before.end,
        end: Math.max(before.end, word.start),
        speakerId,
        kind: 'spacing',
        logprob: null,
      });
    }
    const { text, start, end } = word;
    tokens.push({ text, start, end, speakerId, kind: 'word', logprob: null });
  });
  return tokens;
}

/** The language most of the speech is in, or '' if the replies named none. */
export function mainLanguage(words: readonly StitchedWord[]): string {
  const spoken = new Map<string, number>();
  for (const { locale, start, end } of words) {
    if (locale === '') continue;
    const code = fromFoundryLocale(locale);
    spoken.set(code, (spoken.get(code) ?? 0) + (end - start));
  }
  return [...spoken].sort(([, a], [, b]) => b - a)[0]?.[0] ?? '';
}
