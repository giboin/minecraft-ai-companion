// Where to put something down. A player does not build on top of what is already there, nor
// across a tree or a pond: they look around for a clear, level patch and build there. This
// looks at the ground around a starting point and picks the nearest patch where the whole
// footprint fits, at the level the bot stands on. Pure: it only reads blocks.
use indexmap::{IndexMap, IndexSet};
use serde::{Deserialize, Serialize};

use crate::crops::in_a_field;
use crate::room::Facing;
use crate::shapes::{to_world, Frame, PlannedCell};
use crate::types::{literals, BlockName, Position};

/** The box a build takes up in its frame, [right, up, forward], both corners included. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Footprint {
    pub min: [i64; 3],
    pub max: [i64; 3],
}

pub trait Ground {
    /** Name of the block at a position, null when the area is not loaded. */
    fn block_at(&self, position: Position) -> Option<BlockName>;
    fn is_walk_through(&self, block: &str) -> bool;
}

/**
 * A ground made of two functions: what TypeScript writes as an object literal
 * `{ blockAt: ..., isWalkThrough: ... }`, for the callers that have a world on one side and the
 * game data on the other.
 */
pub struct GroundOf<B, W> {
    pub block_at: B,
    pub is_walk_through: W,
}

impl<B: Fn(Position) -> Option<BlockName>, W: Fn(&str) -> bool> Ground for GroundOf<B, W> {
    fn block_at(&self, position: Position) -> Option<BlockName> {
        (self.block_at)(position)
    }
    fn is_walk_through(&self, block: &str) -> bool {
        (self.is_walk_through)(block)
    }
}

/** How far around the starting point a patch is looked for. */
pub const SITE_RADIUS: i64 = 16;
/** Clear blocks kept around the footprint, so that two builds do not touch. */
const MARGIN: i64 = 1;
/** What a column is under: water and lava, and what grows in water, which fills its block with it. */
const LIQUIDS: [&str; 7] = ["water", "lava", "seagrass", "tall_seagrass", "kelp", "kelp_plant", "bubble_column"];
/** Solid, but not ground: a canopy is no place to build, and nothing down there reaches it. */
fn not_ground(block: &str) -> bool {
    block.ends_with("_leaves")
}
/** Most blocks the bot removes to make room at a spot it was told to build on. */
pub const CLEAR_LIMIT: i64 = 200;
/** What holes in the ground are filled with. */
const FILL: &str = "dirt";

fn is_liquid(block: &str) -> bool {
    LIQUIDS.contains(&block)
}

fn is_free(ground: &dyn Ground, block: Option<&str>) -> bool {
    block.is_some_and(|block| !is_liquid(block) && (block == "air" || ground.is_walk_through(block)))
}

literals! {
    /** What to do with the ground before building: nothing, remove what stands in the footprint, or that and fill the holes under it. */
    Terrain {
        None => "none",
        Clear => "clear",
        Level => "level",
    }
}

literals! {
    /** A terrain that asks for work: `Exclude<Terrain, 'none'>`. */
    TerrainMode {
        Clear => "clear",
        Level => "level",
    }
}

impl Terrain {
    /** The work it asks for, `None` when it asks for none. */
    pub fn mode(self) -> Option<TerrainMode> {
        match self {
            Terrain::None => None,
            Terrain::Clear => Some(TerrainMode::Clear),
            Terrain::Level => Some(TerrainMode::Level),
        }
    }
}

impl From<TerrainMode> for Terrain {
    fn from(mode: TerrainMode) -> Self {
        match mode {
            TerrainMode::Clear => Terrain::Clear,
            TerrainMode::Level => Terrain::Level,
        }
    }
}

/**
 * The cells to change to make room for a build at a given frame: what stands in the box of
 * the footprint, from the feet up, is dug out; with "level", what is missing under it is
 * filled in. `taken` are the cells the build itself decides on, as "right,up,forward": those
 * are left to it. Null when part of the area is not loaded, so nothing can be said.
 */
pub fn terrain_cells(ground: &dyn Ground, frame: &Frame, footprint: &Footprint, taken: &IndexSet<String>, mode: TerrainMode) -> Option<Vec<PlannedCell>> {
    let mut cells = Vec::new();
    let top = footprint.max[1].max(1);
    for right in footprint.min[0]..=footprint.max[0] {
        for forward in footprint.min[2]..=footprint.max[2] {
            for up in (if mode == TerrainMode::Level { -1 } else { 0 })..=top {
                if taken.contains(&format!("{right},{up},{forward}")) {
                    continue;
                }
                let at = to_world(frame, right, up, forward);
                let block = ground.block_at(at)?;
                if up == -1 {
                    if is_free(ground, Some(&block)) || is_liquid(&block) {
                        cells.push(PlannedCell::new(at, FILL));
                    }
                } else if !is_free(ground, Some(&block)) && !is_liquid(&block) {
                    cells.push(PlannedCell::new(at, "air"));
                }
            }
        }
    }
    Some(cells)
}

/** How far above and below the starting point the ground of a column is looked for: down from a tree top, up a small rise. */
const CLIMB: i64 = 4;
const DROP: i64 = 24;
/** Solid, but standing on the ground rather than being it: a trunk is walked round, not built on. */
fn grows(block: &str) -> bool {
    ["_log", "_wood", "_stem", "_hyphae"].iter().any(|ending| block.ends_with(ending))
}

/** The look at the ground `choose_site` takes: one per column, kept. */
struct Survey<'a> {
    ground: &'a dyn Ground,
    start: Position,
    height: i64,
    soil: Option<&'a IndexSet<BlockName>>,
    // The level a column is walked on (the block above its ground), null when it has none: water,
    // a hole too deep, an area not loaded. One look per column, kept: candidates overlap a lot.
    levels: IndexMap<(i64, i64), Option<i64>>,
    wet: bool,
}

impl Survey<'_> {
    fn free(&self, block: Option<&str>) -> bool {
        is_free(self.ground, block)
    }

    fn level_of(&mut self, x: i64, z: i64) -> Option<i64> {
        if let Some(known) = self.levels.get(&(x, z)) {
            return *known;
        }
        let start = self.start;
        let mut level: Option<i64> = None;
        // Ground has room above it: what lies inside the rock is no surface.
        let mut open = false;
        for y in (start.y - DROP..=start.y + CLIMB).rev() {
            let Some(block) = self.ground.block_at(Position { x, y, z }) else { break };
            if is_liquid(&block) {
                self.wet = true;
                break;
            }
            // A canopy and what holds it up are looked through, down to the ground under them.
            if self.free(Some(&block)) || not_ground(&block) || grows(&block) {
                open = true;
                continue;
            }
            if open {
                // The surface nearest to the level the bot is on: a ceiling over its head, or the roof
                // above that, is no ground while there is a floor under it.
                if level.is_none_or(|level| (y + 1 - start.y).abs() < (level - start.y).abs()) {
                    level = Some(y + 1);
                }
                if y < start.y {
                    break;
                }
            }
            open = false;
        }
        self.levels.insert((x, z), level);
        level
    }

    /** In the way at a level: no ground right under it, or something standing where the build goes. */
    fn blocked(&mut self, x: i64, z: i64, level: i64) -> bool {
        if self.level_of(x, z) != Some(level) {
            return true;
        }
        let ground = self.ground;
        let under = ground.block_at(Position { x, y: level - 1, z });
        // A field is taken ground, though what grows on it can be walked through.
        if in_a_field(ground.block_at(Position { x, y: level, z }).as_deref(), under.as_deref()) {
            return true;
        }
        // What is sown wants its own ground: bare rock would have to be dug out and earth brought in.
        if self.soil.is_some_and(|soil| !soil.contains(under.as_deref().unwrap_or(""))) {
            return true;
        }
        (0..self.height).any(|up| !self.free(ground.block_at(Position { x, y: level + up, z }).as_deref()))
    }

    fn in_the_way(&mut self, origin: Position, facing: Facing, footprint: &Footprint) -> i64 {
        let frame = Frame { origin, facing };
        let a = to_world(&frame, footprint.min[0] - MARGIN, 0, footprint.min[2] - MARGIN);
        let b = to_world(&frame, footprint.max[0] + MARGIN, 0, footprint.max[2] + MARGIN);
        // The bot has to be able to stand where it builds from.
        let mut count = if self.blocked(origin.x, origin.z, origin.y) { 1 } else { 0 };
        for x in a.x.min(b.x)..=a.x.max(b.x) {
            for z in a.z.min(b.z)..=a.z.max(b.z) {
                if self.blocked(x, z, origin.y) {
                    count += 1;
                }
            }
        }
        count
    }
}

/**
 * The spot to stand on so that the footprint, laid out from there facing `facing`, lies on
 * level ground with nothing in the way. Each column is judged on its own ground, wherever that
 * is: from a tree top the build goes down to the forest floor, not onto the canopy. The
 * starting point itself when it will do; otherwise the nearest spot that does; when none is
 * clear, the one with the least in the way. With `soil`, ground of another kind counts as in the way.
 * Null when no column around has any ground and water is why: a lake, the sea.
 *
 * `radius` is `SITE_RADIUS` when TypeScript leaves it out.
 */
pub fn choose_site(ground: &dyn Ground, start: Position, facing: Facing, footprint: &Footprint, radius: i64, soil: Option<&IndexSet<BlockName>>) -> Option<Position> {
    let mut survey = Survey { ground, start, height: (footprint.max[1] + 1).max(2), soil, levels: IndexMap::new(), wet: false };

    let mut candidates: Vec<Position> = Vec::new();
    for dx in -radius..=radius {
        for dz in -radius..=radius {
            let x = start.x + dx;
            let z = start.z + dz;
            if let Some(level) = survey.level_of(x, z) {
                candidates.push(Position { x, y: level, z });
            }
        }
    }
    let far = |spot: &Position| ((spot.x - start.x) as f64).hypot((spot.z - start.z) as f64) + (spot.y - start.y).abs() as f64 * 0.5;
    candidates.sort_by(|one, other| far(one).total_cmp(&far(other)));

    // No ground anywhere and water in the way: a lake. (Rock every way is another matter: the build goes where the bot stands.)
    if candidates.is_empty() && survey.wet {
        return None;
    }
    let mut best = start;
    let mut least = i64::MAX;
    for candidate in candidates {
        let count = survey.in_the_way(candidate, facing, footprint);
        if count < least {
            best = candidate;
            least = count;
        }
        if count == 0 {
            break;
        }
    }
    Some(best)
}

#[cfg(test)]
mod tests {
    use super::*;

    type Things = IndexMap<String, String>;

    fn things(list: &[(&str, &str)]) -> Things {
        list.iter().map(|(at, block)| (at.to_string(), block.to_string())).collect()
    }

    /** Flat ground at level 63, with whatever is put on it. */
    fn ground_loaded(things: Things, loaded: impl Fn(Position) -> bool) -> impl Ground {
        GroundOf {
            block_at: move |position: Position| {
                if !loaded(position) {
                    return None;
                }
                Some(things.get(&format!("{},{},{}", position.x, position.y, position.z)).cloned().unwrap_or_else(|| if position.y >= 64 { "air" } else { "stone" }.to_string()))
            },
            is_walk_through: |block: &str| block == "air" || block == "short_grass" || block == "water",
        }
    }
    fn ground(list: &[(&str, &str)]) -> impl Ground {
        ground_loaded(things(list), |_| true)
    }
    fn lake_block(position: Position) -> Option<String> {
        Some(if position.y >= 63 { "air" } else if position.y >= 50 { "water" } else { "gravel" }.to_string())
    }
    fn choose(ground: &dyn Ground, start: Position, facing: Facing) -> Option<Position> {
        choose_site(ground, start, facing, &FOOTPRINT, SITE_RADIUS, None)
    }

    const START: Position = Position { x: 0, y: 64, z: 0 };
    /** Three wide, three deep, two high, one block ahead: facing north it covers x -1..1, z -3..-1. */
    const FOOTPRINT: Footprint = Footprint { min: [-1, 0, 1], max: [1, 1, 3] };

    fn hypot(spot: Position) -> f64 {
        (spot.x as f64).hypot(spot.z as f64)
    }

    #[test]
    fn clear_level_ground_the_build_goes_right_where_the_bot_stands() {
        assert_eq!(choose(&ground(&[]), START, Facing::North), Some(START));
        // Grass is not in the way.
        assert_eq!(choose(&ground(&[("0,64,-2", "short_grass")]), START, Facing::North), Some(START));
    }

    #[test]
    fn something_in_the_way_the_nearest_spot_where_everything_fits_margin_included() {
        // A block on the far edge of the margin (z -4): two steps back clear it, nothing nearer does.
        let moved = choose(&ground(&[("0,64,-4", "cobblestone")]), START, Facing::North).expect("a site");
        assert_eq!(hypot(moved), 1.0);
        assert_eq!(moved, Position::new(0, 64, 1));
        // A tree trunk in the middle of it: aside, by the shortest way.
        let aside = choose(&ground(&[("0,64,-2", "oak_log"), ("0,65,-2", "oak_log")]), START, Facing::North).expect("a site");
        assert_eq!(hypot(aside), 3.0);
    }

    #[test]
    fn a_hole_water_or_an_unloaded_area_are_not_ground_to_build_on() {
        assert_ne!(choose(&ground(&[("1,63,-2", "air")]), START, Facing::North), Some(START));
        assert_ne!(choose(&ground(&[("1,63,-2", "water")]), START, Facing::North), Some(START));
        assert_ne!(choose(&ground(&[("1,64,-2", "water")]), START, Facing::North), Some(START));
        // A tree top is solid, but no ground: nothing down there reaches it.
        assert_ne!(choose(&ground(&[("1,63,-2", "birch_leaves")]), START, Facing::North), Some(START));
        // Nothing is known beyond z -4, where the margin reaches: one step back.
        let edge = choose(&ground_loaded(Things::new(), |position| position.z > -4), START, Facing::North);
        assert_eq!(edge, Some(Position::new(0, 64, 1)));
    }

    #[test]
    fn up_a_tree_the_build_goes_down_to_the_ground_beside_the_trunk_not_onto_the_canopy() {
        let mut tree = Things::new();
        for y in 64..=69 {
            tree.insert(format!("0,{y},0"), "oak_log".to_string());
        }
        for x in -3..=3 {
            for z in -3..=3 {
                if x != 0 || z != 0 {
                    tree.insert(format!("{x},69,{z}"), "oak_leaves".to_string());
                }
            }
        }
        let top = Position::new(0, 70, 0);
        let site = choose(&ground_loaded(tree, |_| true), top, Facing::North).expect("a site");
        assert_eq!(site.y, 64);
        // Under the leaves there is room enough: the trunk is all that stands in the way.
        assert!(hypot(site) <= 3.0, "{site:?}");
    }

    #[test]
    fn a_field_is_taken_ground_nothing_is_built_over_it() {
        assert_ne!(choose(&ground(&[("0,63,-2", "farmland"), ("0,64,-2", "wheat")]), START, Facing::North), Some(START));
        assert_ne!(choose(&ground(&[("1,63,-3", "farmland")]), START, Facing::North), Some(START));
    }

    #[test]
    fn the_footprint_turns_with_the_way_the_build_faces() {
        // Something to the east only bothers a build that faces east.
        let things = [("3,64,0", "cobblestone")];
        assert_eq!(choose(&ground(&things), START, Facing::North), Some(START));
        assert_ne!(choose(&ground(&things), START, Facing::East), Some(START));
    }

    #[test]
    fn nowhere_clear_the_spot_with_the_least_in_the_way_the_starting_point_when_all_are_alike() {
        let rock = GroundOf { block_at: |_: Position| Some("stone".to_string()), is_walk_through: |_: &str| false };
        assert_eq!(choose(&rock, START, Facing::North), Some(START));
    }

    #[test]
    fn making_room_what_stands_in_the_footprint_goes_what_the_build_decides_on_stays_its_own() {
        let frame = Frame { origin: START, facing: Facing::North };
        let things = [("0,64,-2", "oak_log"), ("0,65,-2", "oak_log"), ("0,66,-2", "oak_leaves"), ("1,64,-1", "short_grass"), ("-1,64,-3", "cobblestone"), ("5,64,-2", "cobblestone")];
        // The cell at right -1, up 0, forward 3 is one the build writes itself.
        let taken: IndexSet<String> = ["-1,0,3".to_string()].into_iter().collect();
        let cleared = terrain_cells(&ground(&things), &frame, &FOOTPRINT, &taken, TerrainMode::Clear);
        // Up to the top of the footprint (two high): the leaves above and the block outside are not its business.
        assert_eq!(cleared, Some(vec![PlannedCell::new(Position::new(0, 64, -2), "air"), PlannedCell::new(Position::new(0, 65, -2), "air")]));
    }

    #[test]
    fn levelling_holes_and_water_under_the_footprint_are_filled_the_ground_that_is_there_is_kept() {
        let frame = Frame { origin: START, facing: Facing::North };
        let levelled = terrain_cells(&ground(&[("1,63,-1", "air"), ("0,63,-2", "water"), ("0,64,-1", "cobblestone")]), &frame, &FOOTPRINT, &IndexSet::new(), TerrainMode::Level);
        let mut expected = vec![PlannedCell::new(Position::new(0, 63, -2), "dirt"), PlannedCell::new(Position::new(1, 63, -1), "dirt"), PlannedCell::new(Position::new(0, 64, -1), "air")];
        expected.sort_by(|a, b| a.x.cmp(&b.x).then(b.z.cmp(&a.z)).then(a.y.cmp(&b.y)));
        assert_eq!(levelled, Some(expected));
        // Nothing can be said of ground that is not loaded.
        assert_eq!(terrain_cells(&ground_loaded(Things::new(), |position| position.z > -3), &frame, &FOOTPRINT, &IndexSet::new(), TerrainMode::Clear), None);
    }

    #[test]
    fn a_field_goes_on_earth_bare_rock_around_the_bot_is_passed_over_for_the_nearest_grass() {
        // Stone everywhere, but a patch of grass to the east.
        let mut patch = Things::new();
        for x in 6..=14 {
            for z in -8..=4 {
                patch.insert(format!("{x},63,{z}"), "grass_block".to_string());
            }
        }
        let soil: IndexSet<String> = ["farmland", "dirt", "grass_block"].iter().map(|name| name.to_string()).collect();
        let site = choose_site(&ground_loaded(patch.clone(), |_| true), START, Facing::North, &FOOTPRINT, SITE_RADIUS, Some(&soil)).expect("a site");
        assert!(site.x >= 7 && site.x <= 13, "{site:?}");
        // Without a soil to prefer, the rock where the bot stands will do.
        assert_eq!(choose(&ground_loaded(patch, |_| true), START, Facing::North), Some(START));
    }

    #[test]
    fn open_water_every_way_there_is_no_site_which_is_said_instead_of_building_on_the_lake() {
        let walk_through = |block: &str| block == "air" || block == "water";
        let from = Position::new(0, 62, 0);
        let lake = GroundOf { block_at: lake_block, is_walk_through: walk_through };
        assert_eq!(choose(&lake, from, Facing::North), None);
        // Kelp from the bed to the surface is water all the same: no site at the bottom of the lake.
        let weeds = GroundOf {
            block_at: |position: Position| if position.x == 3 && position.y < 63 && position.y >= 50 { Some("kelp_plant".to_string()) } else { lake_block(position) },
            is_walk_through: |block: &str| block != "gravel",
        };
        assert_eq!(choose(&weeds, from, Facing::North), None);
        // A shore within reach is a site like any other.
        let shore = GroundOf {
            block_at: |position: Position| if position.x >= 6 { Some(if position.y >= 63 { "air" } else { "grass_block" }.to_string()) } else { lake_block(position) },
            is_walk_through: walk_through,
        };
        assert_eq!(choose(&shore, from, Facing::North).map(|site| site.y), Some(63));
    }

    #[test]
    fn under_a_low_ceiling_the_floor_of_the_room_is_the_ground_not_the_land_outside() {
        // A room three high around the start, closed over at 67, on the flat ground of the helper.
        let room = GroundOf {
            block_at: |position: Position| Some(if position.y == 67 && position.x.abs() <= 5 && position.z.abs() <= 5 { "stone" } else if position.y >= 64 { "air" } else { "stone" }.to_string()),
            is_walk_through: |block: &str| block == "air",
        };
        assert_eq!(choose(&room, START, Facing::North), Some(START));
    }
}
