// What Gemma's download and removal failures call it. Drafts (D13).
import type { PackWording } from '../../packs/errors';

export const GEMMA_WORDING: PackWording = {
  need: (size) => `Gemma needs ${size}`,
  save: "DeScribe couldn't save Gemma.",
  gone: "This version of DeScribe can't download Gemma any more.",
  inUse: 'Wait for Gemma to finish, then try again.',
  otherWindow: 'Another DeScribe window is using Gemma. Close it, then try again.',
  remove: "DeScribe couldn't remove Gemma.",
};
