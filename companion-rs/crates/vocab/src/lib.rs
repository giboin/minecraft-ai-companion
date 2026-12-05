//! The vocabulary every layer of the companion shares: the tasks, the ports towards the game, and
//! the tables and pure geometry they are written with. A port, file for file, of what
//! `src/companion/` keeps at its root (`types.ts`, `room.ts`, `shapes.ts`, `site.ts`, `crops.ts`,
//! `fire.ts`, `items.ts`, `livestock.ts`, `threats.ts`, `defense.ts`, `scarce.ts`, `chests.ts`,
//! `armor.ts`, `places.ts`) and of the pure parts of two bricks (`orientation.ts`, the threshold of
//! `light.ts`). `game_data.rs` holds the game data as the TypeScript dumps it, and `js.rs` the few
//! things JavaScript does its own way (spaces, `localeCompare`, `Math.hypot`).
// The lists of JSON the tests read are longer than the `json!` macro unfolds by default.
#![cfg_attr(test, recursion_limit = "512")]

pub mod armor;
pub mod chests;
pub mod crops;
pub mod defense;
pub mod fire;
pub mod game_data;
pub mod items;
pub mod js;
pub mod light;
pub mod livestock;
pub mod orientation;
pub mod places;
pub mod room;
pub mod scarce;
pub mod shapes;
pub mod site;
pub mod threats;
pub mod types;

pub use types::*;
