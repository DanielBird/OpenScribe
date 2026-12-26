// About's credits for the models the desktop app downloads: from each pack.json, so they can't disagree with what it
// downloads.
import { z } from '../../lib/zod';

/** A licence a downloaded model is under, by its SPDX id: how About names it and where its text is. */
export const MODEL_LICENCES: Readonly<Record<string, { name: string; url: string }>> = {
  'Apache-2.0': { name: 'Apache 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
  'CC-BY-4.0': {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/legalcode.en',
  },
  'OpenMDW-1.1': { name: 'OpenMDW 1.1', url: 'https://openmdw.ai/license/1-1/' },
};

/** About's credit for one model (Phase 36): from pack.json, so it can't disagree with what the app downloads. */
export interface ModelCredit {
  name: string;
  /** The model's card on Hugging Face. */
  card: string;
  licence: { id: string; name: string; url: string };
  copyright: string;
}

/** A pack.json's `models` as About's credits (both packs, D54). Throws for a licence `MODEL_LICENCES` doesn't know. */
export function modelCredits(listed: unknown): readonly ModelCredit[] {
  const models = z
    .array(
      z.object({
        name: z.string().min(1),
        card: z.string().startsWith('https://huggingface.co/'),
        licence: z.string().min(1),
        copyright: z.string().min(1),
      }),
    )
    .parse(listed);
  return models.map((m) => {
    const licence = MODEL_LICENCES[m.licence];
    if (!licence) throw new Error(`No link for the model licence ${m.licence}`);
    return {
      name: m.name,
      card: m.card,
      licence: { id: m.licence, ...licence },
      copyright: m.copyright,
    };
  });
}
