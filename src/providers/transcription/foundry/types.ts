// MAI-Transcribe's reply (docs/reference/foundry.md, "Reply") and the words DeScribe makes of it. These shapes never
// leave this folder.
import { z } from '../../../lib/zod';

// Made when first used, never at import, so the web build leaves this module out (AGENTS.md rule 1).
function makeReplySchema() {
  const ms = z.number().nonnegative();
  return z.object({
    durationMilliseconds: ms,
    phrases: z
      .array(
        z.object({
          offsetMilliseconds: ms,
          durationMilliseconds: ms,
          text: z.string(),
          speaker: z.number().int().nullish(),
          locale: z.string().nullish(),
          words: z
            .array(z.object({ text: z.string(), offsetMilliseconds: ms, durationMilliseconds: ms }))
            .nullish(),
        }),
      )
      .nullish(),
  });
}

let cached: ReturnType<typeof makeReplySchema> | null = null;
export const replySchema = () => (cached ??= makeReplySchema());

export type ReplyPhrase = NonNullable<
  z.infer<ReturnType<typeof makeReplySchema>>['phrases']
>[number];

/** One word of one reply, with the punctuation around it. Times are in the part that was sent. */
export interface ReplyWord {
  text: string;
  start: number;
  end: number;
  /** The reply's own number for the speaker, which means nothing in another reply. Null without one. */
  speaker: number | null;
  /** The phrase's locale as sent; '' without one. */
  locale: string;
  /** What separates it from the word before: ' ', or '' in scripts without spaces. */
  space: string;
}

/** A word of the whole transcript: times in the recording, speakers numbered from 0 as they appear. */
export interface StitchedWord extends ReplyWord {
  speaker: number;
}
