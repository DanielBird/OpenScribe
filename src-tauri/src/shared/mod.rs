//! What the features share: worker processes, run places, the graphics cards' types, decoding and small Windows services.
//! Nothing here knows `stt`, `llm`, `foundry`, `packs` or `keys`, which use it (audit DES-1 of 21 December 2026;
//! `tests/layering.rs`).

pub mod ask;
pub mod cpu;
pub mod decode;
pub mod detail;
pub mod disk;
pub mod events;
pub mod gpu;
pub mod mp4;
pub mod power;
pub mod recording;
pub mod runs;
pub mod worker;
