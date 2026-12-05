// Where a single thing goes down: a fire, a piece of furniture, a station. Read from the world
// around a frame or around the bot; nothing is decided here about what to put.
use vocab::crops::in_a_field;
use vocab::fire::FIRE_REACH;
use vocab::js;
use vocab::shapes::{to_world, Frame};
use vocab::{Position, WorldView};

use crate::model::AIR;

const HEARTH_REACH: i64 = 6;
/** How far from the bot a station may go down: still within reach of the hand. */
const STATION_REACH: i64 = 4;

/** Where a fire is lit: on the nearest obsidian with room above it (the foot of a portal frame), else on the ground in front. */
pub fn hearth(world: &dyn WorldView, frame: &Frame) -> Position {
    let here = frame.origin;
    let mut best: Option<(Position, f64)> = None;
    for dx in -HEARTH_REACH..=HEARTH_REACH {
        for dz in -HEARTH_REACH..=HEARTH_REACH {
            for dy in -2..=2 {
                let under = Position { x: here.x + dx, y: here.y + dy - 1, z: here.z + dz };
                let at = Position { y: under.y + 1, ..under };
                if world.block_at(under).as_deref() != Some("obsidian") || world.solid_count(&[at]) == 1 {
                    continue;
                }
                let distance = js::hypot(&[dx as f64, dy as f64, dz as f64]);
                if best.is_none_or(|(_, nearest)| distance < nearest) {
                    best = Some((at, distance));
                }
            }
        }
    }
    best.map_or_else(|| to_world(frame, 0, 0, 1), |(at, _)| at)
}

/** The largest portal frame the game lights, inside: how far a frame is looked for around a cell. */
const PORTAL_SPAN: i64 = 21;

/**
 * True when the cell lies inside a frame of obsidian: obsidian above it, and on both sides of it
 * along one axis. A fire lit there is a portal, or nothing: the fire alone is a portal that did
 * not form (something in the frame, a frame not closed) and burns out.
 */
pub fn inside_portal_frame(world: &dyn WorldView, at: Position) -> bool {
    let obsidian_from = |dx: i64, dy: i64, dz: i64| -> bool {
        for step in 1..=PORTAL_SPAN {
            let cell = Position { x: at.x + dx * step, y: at.y + dy * step, z: at.z + dz * step };
            match world.block_at(cell) {
                Some(block) if block == "obsidian" => return true,
                None => return false,
                Some(_) if world.solid_count(&[cell]) == 1 => return false,
                Some(_) => {}
            }
        }
        false
    };
    if world.block_at(Position { y: at.y - 1, ..at }).as_deref() != Some("obsidian") || !obsidian_from(0, 1, 0) {
        return false;
    }
    (obsidian_from(1, 0, 0) && obsidian_from(-1, 0, 0)) || (obsidian_from(0, 0, 1) && obsidian_from(0, 0, -1))
}

/** A free cell in front of the frame, the nearest first: empty, with ground under it and headroom over it. */
pub fn free_spot(world: &dyn WorldView, frame: &Frame, long: bool) -> Position {
    let solid = |position: Position| world.solid_count(&[position]) == 1;
    let free = |position: Position| !solid(position) && !solid(Position { y: position.y + 1, ..position }) && world.block_at(position).is_none_or(|block| block.ends_with(AIR));
    for forward in [1, 2, 3] {
        for right in [0, 1, -1, 2, -2] {
            let spot = to_world(frame, right, 0, forward);
            // A bed takes a second cell beyond its foot.
            if free(spot) && solid(Position { y: spot.y - 1, ..spot }) && (!long || free(to_world(frame, right, 0, forward + 1))) {
                return spot;
            }
        }
    }
    to_world(frame, 0, 0, 1)
}

/** Where a station goes down, and what has to be dug out for it first. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spot {
    pub at: Position,
    pub clear: Vec<Position>,
}

/**
 * Where to put a station down: a free cell beside the bot with ground under it, or failing that one
 * to dig out. Never a cell the work in hand wants open (`spared`): a table put down in the room being
 * dug is dug out again at once, and then wanted again, round and round.
 */
pub fn spot_beside(world: &dyn WorldView, turn: usize, spared: Option<&dyn Fn(Position) -> bool>) -> Spot {
    let here = world.position();
    let around: Vec<Position> = [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().map(|(dx, dz)| Position { x: here.x + dx, y: here.y, z: here.z + dz }).collect();
    // Not within reach of lava: a crafting table there catches fire, and the `kindling` rule refuses it.
    let hot = |side: Position| -> bool {
        for dx in -FIRE_REACH.across..=FIRE_REACH.across {
            for dz in -FIRE_REACH.across..=FIRE_REACH.across {
                for dy in -FIRE_REACH.above..=FIRE_REACH.below {
                    if world.block_at(Position { x: side.x + dx, y: side.y + dy, z: side.z + dz }).as_deref() == Some("lava") {
                        return true;
                    }
                }
            }
        }
        false
    };
    // Nor against water: the cell is dug out when it is rock, and a dig beside water is refused.
    let wet = |side: Position| -> bool {
        [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, 0, 1), (0, 0, -1)].iter().any(|(dx, dy, dz)| {
            let block = world.block_at(Position { x: side.x + dx, y: side.y + dy, z: side.z + dz });
            matches!(block.as_deref(), Some("water" | "lava"))
        })
    };
    let fit = |side: &Position| !spared.is_some_and(|spared| spared(*side)) && !hot(*side) && !wet(*side);
    // In the middle of a wide room being dug, every side may be wanted open, or by a lava lake every
    // side may be too hot: then further out, ring by ring, within reach.
    let mut sides: Vec<Position> = around.iter().copied().filter(fit).collect();
    let mut distance = 2;
    while sides.is_empty() && distance <= STATION_REACH {
        let mut ring: Vec<Position> = Vec::new();
        for dx in -distance..=distance {
            for dz in -distance..=distance {
                if dx.abs().max(dz.abs()) == distance {
                    ring.push(Position { x: here.x + dx, y: here.y, z: here.z + dz });
                }
            }
        }
        sides = ring.into_iter().filter(fit).collect();
        distance += 1;
    }
    if sides.is_empty() {
        sides = around;
    }
    let solid = |position: Position| world.solid_count(&[position]) == 1;
    // A station is not put down in a field: the `field` rule would refuse it, and the crop with it.
    let field = |position: Position| in_a_field(world.block_at(position).as_deref(), world.block_at(Position { y: position.y - 1, ..position }).as_deref());
    let free: Vec<Position> = sides.iter().copied().filter(|side| !solid(*side) && solid(Position { y: side.y - 1, ..*side }) && !field(*side)).collect();
    if let Some(chosen) = free.get(turn % free.len().max(1)) {
        return Spot { at: *chosen, clear: Vec::new() };
    }
    let walled = sides.iter().copied().find(|side| solid(*side)).unwrap_or(sides[0]);
    Spot { at: walled, clear: vec![walled] }
}

#[cfg(all(test, feature = "fake"))]
mod tests {
    use super::*;
    use crate::fake_game::FakeGame;

    // The one test of `engine.test.ts` that asks nothing of the engine's loop.
    #[test]
    fn a_station_is_never_put_down_where_the_work_wants_the_ground_open() {
        let game = FakeGame::new();
        // The only free side of the bot (south) is a cell of the room being dug: the table goes into the rock beside instead.
        let here = game.here.get();
        let south = Position { x: here.x, y: here.y, z: here.z + 1 };
        let spared = |position: Position| position == south;
        assert_eq!(spot_beside(&game, 0, None), Spot { at: south, clear: Vec::new() });
        let spot = spot_beside(&game, 0, Some(&spared));
        assert!(!spared(spot.at));
        assert_eq!(spot.clear, [spot.at]);
    }
}
