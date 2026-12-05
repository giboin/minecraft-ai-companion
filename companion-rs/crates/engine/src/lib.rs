//! Layer 4 of `CLAUDE.md`: the engine. A port, file for file, of `src/companion/engine/`:
//! the model (state, conditions, actions, knowledge: all plain data), the knowledge tables, one
//! operator per kind of action, the backward planner, the perception that reads only what the
//! goals can need, what is said of a plan and of the reasons it cannot be made, and the loop
//! itself (`engine`: the queue, perceive, plan, do the first action, perceive again). No LLM in
//! here, and no item, block or mob name in the planner.
//!
//! `fake_game` (behind the feature `fake`) is the test double of the game every crate tests against.

pub mod actions;
pub mod dry_run;
pub mod engine;
#[cfg(feature = "fake")]
pub mod fake_game;
pub mod knowledge;
pub mod model;
pub mod obstacle;
pub mod operators;
pub mod perception;
pub mod planner;
pub mod spots;
pub mod verdict;
