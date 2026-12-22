//! What the features share: worker processes, run places, the graphics cards' types, decoding and small Windows services.
//! Nothing here knows `stt`, `llm`, `foundry`, `packs` or `keys`, which use it (audit DES-1 of 21 December 2026;
//! `tests/layering.rs`).

pub mod events;
pub mod worker;
