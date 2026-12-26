// About's credit for Gemma (Phase 40, decision 12): from src-tauri/llm-pack/pack.json, which Rust compiles in too, so
// it can't disagree with what the app downloads. Read when first asked, never at import (AGENTS.md rule 1).
import pack from '../../../../src-tauri/llm-pack/pack.json';
import { modelCredits, type ModelCredit } from '../../packs/credits';

let credits: readonly ModelCredit[] | null = null;

/** Gemma's name, card, licence and copyright. */
export function gemmaCredits(): readonly ModelCredit[] {
  return (credits ??= modelCredits(pack.models));
}
