// A world with nothing in it, to check a pattern without the game: empty bags, nothing in
// sight, nobody around. Enough to ask "is there any way at all to do this?", which is all
// the checker asks; what is really around is only known when the pattern is called.
use std::rc::Rc;

use vocab::crops::{crop_kind, Stage};
use vocab::room::Facing;
use vocab::{BlockLookup, BlockName, ContainerAt, Creatures, FireResistance, Inventory, Position, Surroundings, Threat, Vitals, Whereabouts, WorldView};

struct Nothing;

impl BlockLookup for Nothing {
    fn has(&self, _block: &str) -> bool {
        false
    }
}

/** "Is there any way at all": what grows can be harvested somewhere, some day. */
struct Fields;

impl BlockLookup for Fields {
    fn has(&self, kind: &str) -> bool {
        crop_kind(kind).is_some_and(|(_, stage)| stage == Stage::Ripe)
    }
}

/** The type of `BLANK_WORLD`: an object in TypeScript, which has no state either. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct BlankWorld;

pub const BLANK_WORLD: BlankWorld = BlankWorld;

impl WorldView for BlankWorld {
    fn inventory(&self) -> Inventory {
        Inventory::new()
    }
    fn worn(&self) -> Inventory {
        Inventory::new()
    }
    fn light(&self) -> i64 {
        15
    }
    fn surroundings(&self) -> Surroundings {
        Surroundings { nearby_blocks: Rc::new(Fields), stations: Rc::new(Nothing), nearby_mobs: Rc::new(Nothing) }
    }
    fn position(&self) -> Position {
        Position::new(0, 64, 0)
    }
    fn distance_to_player(&self, _player: &str) -> Option<f64> {
        None
    }
    fn player_position(&self, _player: &str) -> Option<Position> {
        None
    }
    fn nearest_block(&self, _blocks: &[BlockName]) -> Option<Position> {
        None
    }
    // "Is there any way at all": there are animals somewhere.
    fn creatures(&self, _mob: &str, _near: Option<Position>, _within: f64) -> Creatures {
        Creatures { adults: 2, young: 0 }
    }
    fn hostiles(&self, _range: f64) -> i64 {
        0
    }
    fn niche_near(&self) -> bool {
        false
    }
    fn fire_resistance(&self) -> FireResistance {
        FireResistance::None
    }
    fn cover_near(&self) -> bool {
        false
    }
    fn threats(&self, _range: f64) -> Vec<Threat> {
        Vec::new()
    }
    fn chest_nearby(&self) -> bool {
        false
    }
    fn containers_around(&self, _near: Option<Position>, _radius: f64) -> Vec<ContainerAt> {
        Vec::new()
    }
    fn vitals(&self) -> Vitals {
        Vitals { health: 20, food: 20, air: 20, night: false }
    }
    fn facing(&self) -> Facing {
        Facing::North
    }
    fn block_at(&self, _position: Position) -> Option<BlockName> {
        Some("air".to_string())
    }
    fn open_space(&self, _from: Position, _limit: i64) -> Option<Vec<Position>> {
        Some(Vec::new())
    }
    fn solid_count(&self, _cells: &[Position]) -> i64 {
        0
    }
    fn light_at(&self, _position: Position) -> Option<i64> {
        Some(15)
    }
    fn whereabouts(&self, _position: Option<Position>) -> Whereabouts {
        Whereabouts { dimension: "overworld".to_string(), biome: None }
    }
    fn biome_near(&self, _words: &[String]) -> Option<Position> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The TypeScript has no test of the blank world alone: this holds what it answers, line for line.
    #[test]
    fn the_blank_world_holds_nothing_but_what_makes_anything_possible() {
        let world = BLANK_WORLD;
        assert!(world.inventory().is_empty() && world.worn().is_empty());
        assert_eq!((world.light(), world.light_at(Position::new(5, 5, 5))), (15, Some(15)));
        let around = world.surroundings();
        assert!(around.nearby_blocks.has("wheat:ripe") && !around.nearby_blocks.has("wheat:growing") && !around.nearby_blocks.has("stone") && !around.nearby_blocks.has("wheat"));
        assert!(!around.stations.has("crafting_table") && !around.nearby_mobs.has("cow"));
        assert_eq!(around.nearby_blocks.distance("wheat:ripe"), None);
        assert_eq!(world.position(), Position::new(0, 64, 0));
        assert_eq!((world.distance_to_player("louis"), world.player_position("louis"), world.nearest_block(&["stone".to_string()])), (None, None, None));
        assert_eq!(world.creatures("cow", None, 4.0), Creatures { adults: 2, young: 0 });
        assert_eq!((world.hostiles(16.0), world.threats(16.0).len(), world.containers_around(None, 8.0).len()), (0, 0, 0));
        assert!(!world.niche_near() && !world.cover_near() && !world.chest_nearby());
        assert_eq!(world.fire_resistance(), FireResistance::None);
        assert_eq!(world.vitals(), Vitals { health: 20, food: 20, air: 20, night: false });
        assert_eq!(world.facing(), Facing::North);
        assert_eq!(world.block_at(Position::new(0, 0, 0)).as_deref(), Some("air"));
        assert_eq!(world.open_space(Position::new(0, 64, 0), 100), Some(vec![]));
        assert_eq!(world.solid_count(&[Position::new(0, 63, 0)]), 0);
        assert_eq!(world.whereabouts(None), Whereabouts { dimension: "overworld".to_string(), biome: None });
        assert_eq!(world.biome_near(&["plains".to_string()]), None);
    }
}
