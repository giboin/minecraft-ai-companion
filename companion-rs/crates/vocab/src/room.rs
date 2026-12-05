use indexmap::IndexSet;
use serde::{Deserialize, Serialize};

use crate::shapes::Frame;
use crate::types::{literals, Position, WorldView};

literals! {
    Facing {
        North => "north",
        South => "south",
        East => "east",
        West => "west",
    }
}

/** A room to dig: `width` across, `length` going forward, `depth` blocks below where the bot stands. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSpec {
    pub width: i64,
    pub length: i64,
    pub height: i64,
    pub depth: i64,
}

/** Where the digging starts: the block the bot stood in, and the way it was facing. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Site {
    pub origin: Position,
    pub facing: Facing,
}

pub struct RoomLimits {
    pub width: i64,
    pub length: i64,
    pub min_height: i64,
    pub max_height: i64,
    pub depth: i64,
}

pub const ROOM_LIMITS: RoomLimits = RoomLimits { width: 16, length: 16, min_height: 2, max_height: 4, depth: 40 };

/** Blocks cleared above the floor of each step, on top of the step's own block. */
const STAIR_CLEARANCE: i64 = 3;

/** One step forward, on the horizontal plane. */
pub(crate) fn forward_of(facing: Facing) -> (i64, i64) {
    match facing {
        Facing::North => (0, -1),
        Facing::South => (0, 1),
        Facing::East => (1, 0),
        Facing::West => (-1, 0),
    }
}

/** Null when the room is fine, otherwise what is wrong with it. */
pub fn room_problem(spec: &RoomSpec) -> Option<String> {
    let RoomSpec { width, length, height, depth } = *spec;
    // 'room dimensions must be whole numbers.' has no place here: the dimensions are integers by
    // their type, and a room written with a fraction is refused when it is read.
    if !(1..=ROOM_LIMITS.width).contains(&width) {
        return Some(format!("room width must be between 1 and {}.", ROOM_LIMITS.width));
    }
    if !(1..=ROOM_LIMITS.length).contains(&length) {
        return Some(format!("room length must be between 1 and {}.", ROOM_LIMITS.length));
    }
    if !(ROOM_LIMITS.min_height..=ROOM_LIMITS.max_height).contains(&height) {
        return Some(format!("room height must be between {} and {}.", ROOM_LIMITS.min_height, ROOM_LIMITS.max_height));
    }
    if !(0..=ROOM_LIMITS.depth).contains(&depth) {
        return Some(format!("room depth must be between 0 and {}.", ROOM_LIMITS.depth));
    }
    None
}

struct Geometry {
    origin: Position,
    forward: (i64, i64),
    /// Perpendicular to forward, to the right when looking forward.
    right: (i64, i64),
    depth: i64,
    floor: i64,
    /** Leftmost column of a slice, as an offset from the axis. */
    leftmost: i64,
}

impl Geometry {
    /** Floor block of stair step `step` (1 = first step down); 0 is where the bot stood, -1 the block behind it. */
    fn stair_floor(&self, step: i64) -> Position {
        Position {
            x: self.origin.x + self.forward.0 * step,
            y: self.origin.y - step.max(0),
            z: self.origin.z + self.forward.1 * step,
        }
    }

    /** Floor block of the room column in slice `slice` (0 = nearest the stairs), `across` blocks to the right of the axis. */
    fn room_floor(&self, slice: i64, across: i64) -> Position {
        let along = self.depth + 1 + slice;
        Position {
            x: self.origin.x + self.forward.0 * along + self.right.0 * across,
            y: self.floor,
            z: self.origin.z + self.forward.1 * along + self.right.1 * across,
        }
    }
}

fn geometry(spec: &RoomSpec, site: &Site) -> Geometry {
    let origin = site.origin;
    let forward = forward_of(site.facing);
    Geometry {
        origin,
        forward,
        right: (-forward.1, forward.0),
        depth: spec.depth,
        floor: origin.y - spec.depth,
        leftmost: -(spec.width - 1).div_euclid(2),
    }
}

fn up(position: Position, dy: i64) -> Position {
    Position { y: position.y + dy, ..position }
}

/** Past this share of its roof open, a room is no room: it comes out in the open, on a slope or under the sky. */
const OPEN_ROOF: f64 = 0.25;

/** What makes a ceiling: solid ground, not the canopy of a tree, which leaves a room open to the sky beside it. */
pub fn covers_of<W: WorldView + ?Sized>(world: &W) -> impl Fn(Position) -> bool + '_ {
    move |position| {
        if world.solid_count(&[position]) != 1 {
            return false;
        }
        let block = world.block_at(position).unwrap_or_default();
        !block.ends_with("_leaves") && !block.ends_with("_log")
    }
}

/** The share of the room's roof, the blocks right over it, that is not solid. */
pub fn open_roof(spec: &RoomSpec, site: &Site, solid: impl Fn(Position) -> bool) -> f64 {
    let shape = geometry(spec, site);
    let mut open = 0;
    for slice in 0..spec.length {
        for across in shape.leftmost..shape.leftmost + spec.width {
            if !solid(up(shape.room_floor(slice, across), spec.height)) {
                open += 1;
            }
        }
    }
    open as f64 / (spec.length * spec.width) as f64
}

/** A room that would come out in the open: the share of its roof that is, and the least depth that puts it under ground (null when no depth does). */
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OpenGround {
    pub open: f64,
    pub depth: Option<i64>,
}

/**
 * Whether a room dug from this site would be under ground: null when it would, otherwise the
 * least depth that puts it there (null too when no depth does). Dug from the top of a slope, a
 * room six blocks down can stand in the open air beside the hill, every cell of it already empty.
 */
pub fn under_ground(spec: &RoomSpec, site: &Site, solid: impl Fn(Position) -> bool) -> Option<OpenGround> {
    let open = open_roof(spec, site, &solid);
    if open <= OPEN_ROOF {
        return None;
    }
    for depth in spec.depth + 1..=ROOM_LIMITS.depth {
        if open_roof(&RoomSpec { depth, ..*spec }, site, &solid) <= OPEN_ROOF {
            return Some(OpenGround { open, depth: Some(depth) });
        }
    }
    Some(OpenGround { open, depth: None })
}

const SIDES: [(i64, i64, i64); 6] = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)];

/** Water or lava touching a block to dig, and where. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiquidBeside {
    pub at: Position,
    pub liquid: String,
}

/**
 * The first water or lava touching a block to dig: digging it would let the liquid in, and the
 * digging stops there. The game holds every block of the chunks around, behind rock too, so this
 * is known before the first stroke.
 */
pub fn liquid_beside(spec: &RoomSpec, site: &Site, block_at: impl Fn(Position) -> Option<String>) -> Option<LiquidBeside> {
    let RoomCells { stairs, room } = room_cells(spec, site);
    for cell in stairs.iter().chain(room.iter()) {
        for (dx, dy, dz) in SIDES {
            let at = Position { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
            if let Some(liquid) = block_at(at) {
                if liquid == "water" || liquid == "lava" {
                    return Some(LiquidBeside { at, liquid });
                }
            }
        }
    }
    None
}

/** What to tell the model of a room that would come out in the open. */
pub fn open_ground_problem(spec: &RoomSpec, found: &OpenGround) -> String {
    // Math.round: halves go up.
    let share = format!("{}% of its ceiling would be open", (found.open * 100.0 + 0.5).floor() as i64);
    match found.depth {
        Some(depth) => format!(
            "A room {} blocks down from here would not be under ground: {share} (the ground slopes away, or it is level with the surface). With \"depth\": {depth} it is.",
            spec.depth
        ),
        None => format!("A room cannot be dug under ground from here: {share} at any depth. Ask the player for another spot."),
    }
}

pub fn cell_key(position: Position) -> String {
    format!("{},{},{}", position.x, position.y, position.z)
}

/** The blocks to clear for a room: the staircase down to it, then the room itself. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoomCells {
    pub stairs: Vec<Position>,
    pub room: Vec<Position>,
}

/**
 * Blocks to clear, in digging order.
 *
 * The bot never digs under its feet: it goes down a staircase, one step forward and one
 * down per block of depth, then opens the room at the bottom, slice by slice away from the
 * stairs and from the ceiling down, so it always stands on ground it has already seen.
 */
pub fn room_cells(spec: &RoomSpec, site: &Site) -> RoomCells {
    let shape = geometry(spec, site);
    let mut stairs = Vec::new();
    for step in 1..=spec.depth {
        // Four blocks per step. A step is entered from one block higher or lower, so the
        // passage measured along the slope is one less: three, enough to walk and jump up
        // without hitting the ceiling.
        for dy in (0..=STAIR_CLEARANCE).rev() {
            stairs.push(up(shape.stair_floor(step), dy));
        }
    }
    let mut room = Vec::new();
    for slice in 0..spec.length {
        for across in shape.leftmost..shape.leftmost + spec.width {
            for dy in (0..spec.height).rev() {
                room.push(up(shape.room_floor(slice, across), dy));
            }
        }
    }
    RoomCells { stairs, room }
}

/** Frame whose origin is the near-left floor corner of the room: right 0..width-1, up 0..height-1, forward 0..length-1. */
pub fn room_frame(spec: &RoomSpec, site: &Site) -> Frame {
    let shape = geometry(spec, site);
    Frame { origin: shape.room_floor(0, shape.leftmost), facing: site.facing }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FillColumn {
    /** Where to stand while filling: two steps closer to the way out, on ground not filled yet. */
    pub stand: Position,
    /** Blocks to put back, from the bottom up. */
    pub cells: Vec<Position>,
}

/**
 * How to fill a room back without walling oneself in: the far end first, each slice from its
 * sides towards the axis, then the staircase from the bottom up. Only blocks listed in
 * `dug` are put back, so what was open air before the digging stays open.
 */
pub fn fill_columns(spec: &RoomSpec, site: &Site, dug: &[Position]) -> Vec<FillColumn> {
    let shape = geometry(spec, site);
    let was_dug: IndexSet<Position> = dug.iter().copied().collect();
    let column = |floor: Position, height: i64| -> Vec<Position> { (0..height).map(|dy| up(floor, dy)).filter(|cell| was_dug.contains(cell)).collect() };
    // The walk from a room column back to the surface, one column at a time.
    let way_out = |slice: i64, across: i64| -> Vec<Position> {
        let mut path = Vec::new();
        let mut a = across;
        while a != 0 {
            a -= a.signum();
            path.push(shape.room_floor(slice, a));
        }
        for s in (0..slice).rev() {
            path.push(shape.room_floor(s, 0));
        }
        for step in (-1..=spec.depth).rev() {
            path.push(shape.stair_floor(step));
        }
        path
    };
    let two_steps_out = |path: &[Position]| -> Position { path.get(1).or(path.first()).copied().unwrap_or(site.origin) };

    let mut columns = Vec::new();
    for slice in (0..spec.length).rev() {
        let mut offsets: Vec<i64> = (0..spec.width).map(|index| shape.leftmost + index).collect();
        offsets.sort_by_key(|offset| std::cmp::Reverse(offset.abs()));
        for across in offsets {
            columns.push(FillColumn {
                stand: two_steps_out(&way_out(slice, across)),
                cells: column(shape.room_floor(slice, across), spec.height),
            });
        }
    }
    for step in (1..=spec.depth).rev() {
        let path: Vec<Position> = (-1..step).rev().map(|s| shape.stair_floor(s)).collect();
        columns.push(FillColumn { stand: two_steps_out(&path), cells: column(shape.stair_floor(step), STAIR_CLEARANCE + 1) });
    }
    columns.retain(|entry| !entry.cells.is_empty());
    columns
}

#[cfg(test)]
mod tests {
    use super::*;
    use indexmap::IndexSet;

    const ORIGIN: Position = Position { x: 100, y: 64, z: 200 };
    fn key(p: Position) -> String {
        format!("{},{},{}", p.x, p.y, p.z)
    }
    fn sorted(values: impl Iterator<Item = i64>) -> Vec<i64> {
        let mut unique: Vec<i64> = values.collect::<IndexSet<_>>().into_iter().collect();
        unique.sort();
        unique
    }
    fn spec(width: i64, length: i64, height: i64, depth: i64) -> RoomSpec {
        RoomSpec { width, length, height, depth }
    }
    fn site(facing: Facing) -> Site {
        Site { origin: ORIGIN, facing }
    }

    #[test]
    fn a_room_at_feet_level_starts_right_in_front_of_the_bot() {
        let RoomCells { stairs, room } = room_cells(&spec(3, 2, 2, 0), &site(Facing::East));
        assert_eq!(stairs.len(), 0);
        assert_eq!(room.len(), 3 * 2 * 2);
        assert_eq!(sorted(room.iter().map(|p| p.x)), [101, 102]);
        assert_eq!(sorted(room.iter().map(|p| p.z)), [199, 200, 201]);
        assert_eq!(sorted(room.iter().map(|p| p.y)), [64, 65]);
    }

    #[test]
    fn the_staircase_goes_one_forward_and_one_down_per_block_of_depth_with_headroom() {
        let RoomCells { stairs, room } = room_cells(&spec(5, 10, 3, 10), &site(Facing::North));
        assert_eq!(stairs.len(), 40);
        assert_eq!(stairs[..4], [Position::new(100, 66, 199), Position::new(100, 65, 199), Position::new(100, 64, 199), Position::new(100, 63, 199)]);
        assert_eq!(stairs.last(), Some(&Position::new(100, 54, 190)));
        assert_eq!(room.len(), 5 * 10 * 3);
        assert!(room.iter().all(|p| p.y >= 54 && p.y <= 56 && p.z <= 189 && p.z >= 180 && p.x >= 98 && p.x <= 102));
        // Nothing is dug twice, and never the block under the starting point.
        let all: Vec<String> = stairs.iter().chain(room.iter()).map(|p| key(*p)).collect();
        assert_eq!(all.iter().collect::<IndexSet<_>>().len(), all.len());
        assert!(!all.contains(&key(Position::new(100, 63, 200))));
    }

    #[test]
    fn the_staircase_leaves_three_blocks_of_passage_along_its_slope() {
        let RoomCells { stairs, .. } = room_cells(&spec(1, 1, 2, 4), &site(Facing::East));
        let open: IndexSet<String> = stairs.iter().map(|p| key(*p)).collect();
        // Standing on step n and stepping to step n+1 or back: the three blocks above both floors are open.
        for step in 1..4 {
            let upper_floor = ORIGIN.y - step;
            for x in [ORIGIN.x + step, ORIGIN.x + step + 1] {
                for y in upper_floor..upper_floor + 3 {
                    assert!(open.contains(&key(Position::new(x, y, ORIGIN.z))), "{x},{y}");
                }
            }
        }
    }

    #[test]
    fn each_column_is_dug_from_the_ceiling_down() {
        let RoomCells { room, .. } = room_cells(&spec(1, 1, 3, 0), &site(Facing::South));
        assert_eq!(room.iter().map(|p| p.y).collect::<Vec<_>>(), [66, 65, 64]);
    }

    #[test]
    fn limits() {
        assert_eq!(room_problem(&spec(10, 5, 3, 10)), None);
        assert!(room_problem(&spec(40, 5, 3, 10)).unwrap_or_default().contains("width"));
        assert!(room_problem(&spec(4, 5, 9, 10)).unwrap_or_default().contains("height"));
        assert!(room_problem(&spec(4, 5, 3, 200)).unwrap_or_default().contains("depth"));
    }

    #[test]
    fn filling_never_stands_on_a_block_already_filled_nor_inside_the_column_being_filled() {
        let spec = spec(5, 4, 3, 3);
        let site = site(Facing::East);
        let RoomCells { stairs, room } = room_cells(&spec, &site);
        let dug: Vec<Position> = stairs.iter().chain(room.iter()).copied().collect();
        let columns = fill_columns(&spec, &site, &dug);
        assert_eq!(columns.iter().map(|column| column.cells.len()).sum::<usize>(), stairs.len() + room.len());
        let mut filled: IndexSet<String> = IndexSet::new();
        for column in &columns {
            let own: IndexSet<String> = column.cells.iter().map(|cell| cell_key(*cell)).collect();
            for dy in [0, 1] {
                let body = cell_key(Position { y: column.stand.y + dy, ..column.stand });
                assert!(!filled.contains(&body), "standing in a filled block at {body}");
                assert!(!own.contains(&body), "standing in the column being filled at {body}");
            }
            // Within reach: at most three blocks away horizontally.
            let floor = column.cells[0];
            assert!(((floor.x - column.stand.x) as f64).hypot((floor.z - column.stand.z) as f64) <= 3.0);
            let ys: Vec<i64> = column.cells.iter().map(|cell| cell.y).collect();
            let mut ascending = ys.clone();
            ascending.sort();
            assert_eq!(ys, ascending);
            for cell in &column.cells {
                filled.insert(cell_key(*cell));
            }
        }
    }

    #[test]
    fn only_blocks_that_were_dug_are_put_back() {
        let spec = spec(1, 1, 2, 2);
        let site = site(Facing::South);
        let RoomCells { stairs, room } = room_cells(&spec, &site);
        // The top of the first step was open air before the digging.
        let dug: Vec<Position> = stairs.iter().chain(room.iter()).copied().filter(|cell| cell.y <= ORIGIN.y).collect();
        let cells: Vec<Position> = fill_columns(&spec, &site, &dug).into_iter().flat_map(|column| column.cells).collect();
        assert_eq!(cells.len(), dug.len());
        assert!(cells.iter().all(|cell| cell.y <= ORIGIN.y));
    }

    #[test]
    fn a_room_is_under_ground_only_when_its_ceiling_is_dug_from_the_top_of_a_slope_it_is_not() {
        let spec = spec(5, 7, 3, 6);
        let site = site(Facing::East);
        // Level ground at the bot's feet: six blocks down, the ceiling is rock.
        let level = |p: Position| p.y < ORIGIN.y;
        assert_eq!(open_roof(&spec, &site, level), 0.0);
        assert_eq!(under_ground(&spec, &site, level), None);
        // The hill falls away eastwards, a block down for every two across: beside it, the room stands in the air.
        let slope = |p: Position| p.y < ORIGIN.y - (p.x - ORIGIN.x).div_euclid(2);
        let found = under_ground(&spec, &site, slope).expect("in the open");
        assert!(found.open > 0.25);
        // Deeper, the same room is in the rock again.
        let depth = found.depth.expect("a depth that will do");
        assert!(depth > spec.depth);
        assert_eq!(under_ground(&RoomSpec { depth, ..spec }, &site, slope), None);
        // At feet level on flat ground, it would be a trench under the sky.
        assert!(under_ground(&RoomSpec { depth: 0, ..spec }, &site, level).is_some());
    }

    #[test]
    fn water_or_lava_beside_a_block_to_dig_is_found_before_digging() {
        let spec = spec(3, 3, 2, 0);
        let site = site(Facing::North);
        let dry = |_: Position| Some("stone".to_string());
        assert_eq!(liquid_beside(&spec, &site, dry), None);
        // Just beyond the far wall of the room.
        let far = Position::new(ORIGIN.x, ORIGIN.y, ORIGIN.z - 4);
        let wet = |p: Position| Some(if p == far { "water" } else { "stone" }.to_string());
        assert_eq!(liquid_beside(&spec, &site, wet), Some(LiquidBeside { at: far, liquid: "water".into() }));
    }

    #[test]
    fn down_a_slope_steeper_than_the_stairs_no_depth_puts_the_room_under_ground() {
        let steep = |p: Position| p.y < ORIGIN.y - (p.x - ORIGIN.x);
        assert_eq!(under_ground(&spec(5, 7, 3, 6), &site(Facing::East), steep).map(|found| found.depth), Some(None));
    }
}
