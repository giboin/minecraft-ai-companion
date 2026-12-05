//! The Rust side of the one seam with TypeScript (see the README of the workspace).
//!
//! The mineflayer bot, the hands, the bricks and the compositions live in a Node process, the body
//! (`companion-rs/body`). This crate starts no process and takes no decision: it gives the traits
//! `vocab::WorldView` and `vocab::Skills` over a socket to that body, and nothing else in Rust
//! knows there is one.
pub mod link;
pub mod protocol;
pub mod skills;
pub mod world;

pub use link::{Door, Incoming, Link};
pub use protocol::{Access, BodyEvent, EndingKind, FromBody, Port, Spot, ToBody};
pub use skills::BodySkills;
pub use world::{on_lost, BodyWorld};
