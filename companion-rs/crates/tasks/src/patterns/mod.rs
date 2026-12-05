// Layer 6 of CLAUDE.md: a pattern is plain data, and what is here only reads it. One file per
// file of `src/companion/patterns/`.
pub mod blank_world;
pub mod check;
pub mod expand;
pub mod expr;
pub mod library;
pub mod schema;
pub mod structure;
#[cfg(test)]
mod patterns_test;
