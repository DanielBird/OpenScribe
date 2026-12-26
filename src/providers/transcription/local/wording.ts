// What the speech models' download and removal failures call them. Drafts (D13).
import type { PackWording } from '../../packs/errors';

export const SPEECH_WORDING: PackWording = {
  need: (size) => `the speech models need ${size}`,
  save: "DeScribe couldn't save the speech models.",
  gone: "This version of DeScribe can't download its speech models any more.",
  inUse: 'Wait for the transcription to finish, then try again.',
  otherWindow: 'Another DeScribe window is using the speech models. Close it, then try again.',
  remove: "DeScribe couldn't remove the speech models.",
};
