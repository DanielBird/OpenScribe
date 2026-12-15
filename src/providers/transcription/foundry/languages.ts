// MAI-Transcribe-2.5's languages (docs/reference/foundry.md, "Languages").
import { normalizeLanguage } from '../../../domain/transcript';

/** The codes MAI takes in `locales`. */
// prettier-ignore
export const FOUNDRY_LANGUAGES = [
  'af', 'ar', 'as', 'az', 'bg', 'bn', 'bs', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'fa',
  'fi', 'fil', 'fr', 'gl', 'gu', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'jv', 'kk', 'kn',
  'ko', 'lt', 'lv', 'mk', 'ml', 'mr', 'ms', 'my', 'nb', 'ne', 'nl', 'or', 'pa', 'pl', 'pt', 'ro', 'ru',
  'sk', 'sl', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi', 'yue', 'zh',
] as const;

/** MAI writes Norwegian as Bokmål. DeScribe has one Norwegian, so a choice of it survives a change of engine. */
const MAI_NORWEGIAN = 'nb';
const NORWEGIAN = 'no';

/** DeScribe's code for a language or locale in a reply: `en-US` → `en`, `nb` → `no`. '' stays ''. */
export function fromFoundryLocale(locale: string): string {
  const code = normalizeLanguage(locale);
  return code === MAI_NORWEGIAN ? NORWEGIAN : code;
}

/** MAI's code for a language chosen on Setup. */
export function toFoundryLanguage(code: string): string {
  return code === NORWEGIAN ? MAI_NORWEGIAN : code;
}
