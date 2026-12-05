// How the game turns a block put down, from the look of whoever puts it down. A fact of the game,
// kept as a table: a gate, a door or stairs face the way the player looks; a furnace or a chest
// faces the player. Placing one the right way round is then a matter of looking the right way.
use std::f64::consts::PI;

use once_cell::sync::Lazy;
use regex::Regex;

use crate::room::Facing;

/** What sets the `facing` of a block when it is put down. */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Orientation {
    Look,
    Toward,
}

static ORIENTED: Lazy<Vec<(Regex, Orientation)>> = Lazy::new(|| {
    let table = [
        // A family name ("fence_gate", any wood) as well as one of its members ("oak_fence_gate").
        (r"(^|_)(fence_gate|door|stairs|bed)$", Orientation::Look),
        (r"^(furnace|blast_furnace|smoker|chest|trapped_chest|carved_pumpkin|jack_o_lantern|lectern)$|_glazed_terracotta$", Orientation::Toward),
    ];
    table.into_iter().map(|(pattern, orientation)| (Regex::new(pattern).expect("a pattern of the table"), orientation)).collect()
});

pub fn orientation_of(block: &str) -> Option<Orientation> {
    ORIENTED.iter().find(|(pattern, _)| pattern.is_match(block)).map(|(_, orientation)| *orientation)
}

fn opposite(facing: Facing) -> Facing {
    match facing {
        Facing::North => Facing::South,
        Facing::South => Facing::North,
        Facing::East => Facing::West,
        Facing::West => Facing::East,
    }
}

/** Mineflayer's yaw: 0 looks north, and it turns counter-clockwise seen from above. */
fn yaw(facing: Facing) -> f64 {
    match facing {
        Facing::North => 0.0,
        Facing::West => PI / 2.0,
        Facing::South => PI,
        Facing::East => -PI / 2.0,
    }
}

/** The yaw to put a block down with so that it faces `facing`; null when the game does not orient it. */
pub fn yaw_to_face(block: &str, facing: Facing) -> Option<f64> {
    let orientation = orientation_of(block)?;
    Some(yaw(if orientation == Orientation::Look { facing } else { opposite(facing) }))
}
