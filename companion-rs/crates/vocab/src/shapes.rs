// Everything the bot can build comes down to one thing: a list of cells, each with the block
// it must hold ("air" = dug out). The functions here produce such lists; the executor only
// knows how to carry a list out. Adding a shape means adding a function here.
use indexmap::{IndexMap, IndexSet};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};

use crate::crops::{crop_of_block, Crop, Plot, CROPS as ALL_CROPS};
use crate::light::DARK;
use crate::room::{forward_of, Facing};
use crate::site::Footprint;
use crate::types::{literals, BlockName, Position};

fn is_false(value: &bool) -> bool {
    !*value
}

/** A position and what it must hold. In TypeScript it extends `Position`: `x`, `y`, `z` are its own fields, and `at()` gives them back as one. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedCell {
    pub x: i64,
    pub y: i64,
    pub z: i64,
    /** Block the cell must hold in the end; "air" means dug out. */
    pub block: BlockName,
    /** The item to put it down with, when it is not the block itself (wheat is sown with seeds). */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub with: Option<String>,
    /** Blocks the cell is just as good holding: ground that is fine as it is (grass or sand for sugar cane). */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accept: Option<Vec<BlockName>>,
    /** The neighbour it is put against, for what hangs on a side (cocoa on its log): the hands click that one. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub against: Option<Position>,
    /** Which way it faces, for a block the game orients (a gate, stairs): the hands see to it when they put it down. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub facing: Option<Facing>,
}

impl PlannedCell {
    /** A cell that must hold this block, and nothing more said of it. */
    pub fn new(at: Position, block: impl Into<BlockName>) -> Self {
        PlannedCell { x: at.x, y: at.y, z: at.z, block: block.into(), with: None, accept: None, against: None, facing: None }
    }

    pub fn at(&self) -> Position {
        Position { x: self.x, y: self.y, z: self.z }
    }

    fn accepting(mut self, accept: &[BlockName]) -> Self {
        self.accept = Some(accept.to_vec());
        self
    }
}

/** Where a shape is laid out: a starting block and the way "forward" points. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub origin: Position,
    pub facing: Facing,
}

/** A box in frame coordinates [right, up, forward], both corners included. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Box {
    pub block: BlockName,
    pub from: [i64; 3],
    pub to: [i64; 3],
    /** Which way the blocks face, in the frame: "forward" is away from the builder. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub facing: Option<Heading>,
}

literals! {
    Heading {
        Forward => "forward",
        Back => "back",
        Left => "left",
        Right => "right",
    }
}

fn turns(heading: Heading) -> usize {
    match heading {
        Heading::Forward => 0,
        Heading::Right => 1,
        Heading::Back => 2,
        Heading::Left => 3,
    }
}

/** Clockwise seen from above. */
const CLOCKWISE: [Facing; 4] = [Facing::North, Facing::East, Facing::South, Facing::West];

/** A heading in a frame, as a direction in the world. */
pub fn heading_to_world(frame: &Frame, heading: Heading) -> Facing {
    let index = CLOCKWISE.iter().position(|facing| *facing == frame.facing).unwrap_or(0);
    CLOCKWISE[(index + turns(heading)) % 4]
}

literals! {
    /** What is done with a space the bot perceives. */
    SpaceMode {
        Fill => "fill",
        Light => "light",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Shape {
    /** One block: at the spot itself for something walk-through like a torch, right in front otherwise. */
    Single,
    /** Upright, right in front, centred, facing the spot. */
    Wall { width: i64, height: i64 },
    /**
     * Replaces the ground, centred on the spot. Of a crop, a field: `dry` leaves out the water of
     * tilled earth (what is sown still grows, slower); a crop that cannot grow without water ignores it.
     */
    Floor {
        width: i64,
        length: i64,
        #[serde(default, skip_serializing_if = "is_false")]
        dry: bool,
    },
    Pillar { height: i64 },
    /** Dug in front of the spot, going down. */
    Hole { width: i64, length: i64, depth: i64 },
    /** A block of blocks in front of the spot; hollow keeps only walls, floor and roof. */
    Box { width: i64, length: i64, height: i64, hollow: bool },
    /** An upright rectangle in front of the spot, of which only the outline is built: a doorway, a window, a portal frame. */
    Frame { width: i64, height: i64 },
    /** Free-form: boxes written by the model itself. */
    Boxes { boxes: Vec<Box> },
    /** The enclosed space the bot perceives around the spot, filled in or lit. */
    Space { mode: SpaceMode },
}

impl Shape {
    /** The `kind` of the shape, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            Shape::Single => "single",
            Shape::Wall { .. } => "wall",
            Shape::Floor { .. } => "floor",
            Shape::Pillar { .. } => "pillar",
            Shape::Hole { .. } => "hole",
            Shape::Box { .. } => "box",
            Shape::Frame { .. } => "frame",
            Shape::Boxes { .. } => "boxes",
            Shape::Space { .. } => "space",
        }
    }
}

/** What is sown rather than placed, in a field the bot knows how to lay out. */
pub static CROPS: Lazy<IndexSet<BlockName>> = Lazy::new(|| ALL_CROPS.iter().filter(|crop| crop.plot.is_some()).map(|crop| crop.block.clone()).collect());

/** How far water runs along a level channel from where it was poured. */
const WATER_RUN: i64 = 8;

/**
 * The plan of a field: the ground under each plant, the water it needs, and the plant.
 * `width` runs across, `length` away from the builder; the field starts right in front.
 */
fn field_cells(crop: &Crop, frame: &Frame, width: i64, length: i64, irrigated: bool) -> Vec<PlannedCell> {
    let left = left_of(width);
    let mut cells: Vec<PlannedCell> = Vec::new();
    // A plant the game names differently while it is a shoot is fine as either.
    let plant_at = |at: Position| {
        let cell = PlannedCell::new(at, crop.block.clone());
        match &crop.sprout {
            Some(sprout) => cell.accepting(&[crop.block.clone(), sprout.clone()]),
            None => cell,
        }
    };
    let plant = |across: i64, along: i64| plant_at(to_world(frame, left + across, 0, 1 + along));
    let under = |across: i64, along: i64| to_world(frame, left + across, -1, 1 + along);
    let first = |list: &[BlockName], otherwise: &str| list.first().cloned().unwrap_or_else(|| otherwise.to_string());
    match crop.plot {
        Some(Plot::Tilled) => {
            // Tilled earth needs water within four blocks: one block of it every nine, in the middle when the field is small.
            let wet = |size: i64| move |index: i64| if size <= 9 { index == (size - 1).div_euclid(2) } else { index % 9 == 4 };
            let (wet_across, wet_along) = (wet(width), wet(length));
            for across in 0..width {
                for along in 0..length {
                    let water = irrigated && wet_across(across) && wet_along(along);
                    // A stem puts its fruit on the ground beside it: every other row is left bare for it, with nothing standing there.
                    if let Some(bears) = &crop.bears {
                        if across % 2 == 1 && !water {
                            cells.push(PlannedCell::new(under(across, along), first(&bears.ground, "dirt")).accepting(&bears.ground));
                            cells.push(PlannedCell::new(to_world(frame, left + across, 0, 1 + along), "air").accepting(&["air".to_string(), bears.fruit.clone()]));
                            continue;
                        }
                    }
                    cells.push(PlannedCell::new(under(across, along), if water { "water" } else { "farmland" }));
                    if !water {
                        cells.push(plant(across, along));
                    }
                }
            }
            cells
        }
        Some(Plot::Bank) => {
            // It only grows with water right beside its ground: a channel every third column, a row on
            // either side. The channel is dug, and water poured in at its near end runs down it; a
            // long channel gets more. One column wide would leave no room for water: it takes two.
            for across in 0..width.max(2) {
                for along in 0..length {
                    if across % 3 == 1 {
                        cells.push(PlannedCell::new(under(across, along), if along % WATER_RUN == 0 { "water" } else { "air" }));
                    } else {
                        cells.push(PlannedCell::new(under(across, along), first(&crop.ground, "dirt")).accepting(&crop.ground));
                        cells.push(plant(across, along));
                    }
                }
            }
            cells
        }
        Some(Plot::Post) => {
            // It hangs on the side of a post: one every third block each way, two blocks tall, a plant
            // on each side of each block of it, with room to walk round every post.
            // The remainder keeps the sign of the index, as in JavaScript: no post at -1.
            let post = |index: i64| index % 3 == 1;
            let hold: &[BlockName] = crop.beside.as_deref().unwrap_or(&[]);
            for across in 0..width.max(2) {
                for along in 0..length.max(2) {
                    let beside_post = (post(across) && (post(along - 1) || post(along + 1))) || (post(along) && (post(across - 1) || post(across + 1)));
                    if !(post(across) && post(along)) && !beside_post {
                        continue;
                    }
                    for up in [0, 1] {
                        let cell = to_world(frame, left + across, up, 1 + along);
                        if beside_post {
                            cells.push(PlannedCell::new(cell, crop.block.clone()));
                        } else {
                            cells.push(PlannedCell::new(cell, first(hold, "jungle_log")).accepting(hold));
                        }
                    }
                }
            }
            cells
        }
        Some(Plot::Trellis) => {
            // It hangs under a beam: one every third column, two blocks up, held by a post at its near
            // end, a vine under each block of it past the post, with room to walk along either side.
            let beam: &[BlockName] = crop.under.as_deref().unwrap_or(&[]);
            let of = |at: Position| PlannedCell::new(at, first(beam, "cobblestone")).accepting(beam);
            for across in 0..width.max(2) {
                if across % 3 != 1 {
                    continue;
                }
                for along in 0..length.max(2) {
                    cells.push(of(to_world(frame, left + across, 2, 1 + along)));
                    if along == 0 {
                        for up in [0, 1] {
                            cells.push(of(to_world(frame, left + across, up, 1 + along)));
                        }
                    } else {
                        cells.push(plant_at(to_world(frame, left + across, 1, 1 + along)));
                    }
                }
            }
            cells
        }
        Some(Plot::Bed) | None => {
            // A bed: the ground it needs under every plant, and nothing else.
            for across in 0..width {
                for along in 0..length {
                    // What breaks with a neighbour beside it is planted every other cell, in a checkerboard.
                    if crop.apart && (across + along) % 2 == 1 {
                        continue;
                    }
                    // What needs room to grow is planted every so many cells each way; what only grows as a
                    // square, as whole squares that far apart: half a square at the edge would never grow.
                    let side = crop.square.unwrap_or(1);
                    let out = |index: i64, size: i64| crop.every.is_some_and(|every| index % every >= side || index - (index % every) + side > size);
                    if out(across, width) || out(along, length) {
                        continue;
                    }
                    // What stands on anything is put on the ground as it is.
                    if !crop.ground.is_empty() {
                        cells.push(PlannedCell::new(under(across, along), first(&crop.ground, "dirt")).accepting(&crop.ground));
                    }
                    cells.push(plant(across, along));
                }
            }
            cells
        }
    }
}

pub struct BuildLimits {
    pub size: i64,
    pub cells: i64,
}

pub const BUILD_LIMITS: BuildLimits = BuildLimits { size: 16, cells: 600 };

/** Frame coordinates to world coordinates. */
pub fn to_world(frame: &Frame, right: i64, up: i64, forward: i64) -> Position {
    let ahead = forward_of(frame.facing);
    // Perpendicular to forward, to the right when looking forward.
    let side = (-ahead.1, ahead.0);
    Position {
        x: frame.origin.x + ahead.0 * forward + side.0 * right,
        y: frame.origin.y + up,
        z: frame.origin.z + ahead.1 * forward + side.1 * right,
    }
}

fn box_cells(frame: &Frame, block: &str, from: [i64; 3], to: [i64; 3], facing: Option<Heading>) -> Vec<PlannedCell> {
    let mut cells = Vec::new();
    let range = |a: i64, b: i64| (a.min(b), a.max(b));
    let (r0, r1) = range(from[0], to[0]);
    let (u0, u1) = range(from[1], to[1]);
    let (f0, f1) = range(from[2], to[2]);
    for up in u0..=u1 {
        for forward in f0..=f1 {
            for right in r0..=r1 {
                let mut cell = PlannedCell::new(to_world(frame, right, up, forward), block);
                cell.facing = facing.map(|heading| heading_to_world(frame, heading));
                cells.push(cell);
            }
        }
    }
    cells
}

/** Leftmost offset of something `width` wide centred on the axis. */
fn left_of(width: i64) -> i64 {
    -(width - 1).div_euclid(2)
}

/** Null when the shape is fine, otherwise what is wrong with it. */
pub fn shape_problem(shape: &Shape) -> Option<String> {
    let sizes: Vec<i64> = match shape {
        Shape::Wall { width, height } => vec![*width, *height],
        Shape::Floor { width, length, .. } => vec![*width, *length],
        Shape::Pillar { height } => vec![*height],
        Shape::Hole { width, length, depth } => vec![*width, *length, *depth],
        Shape::Box { width, length, height, .. } => vec![*width, *length, *height],
        Shape::Frame { width, height } => vec![*width, *height],
        _ => vec![],
    };
    // "Whole" needs no check: the sizes are integers by their type.
    if sizes.iter().any(|size| *size < 1 || *size > BUILD_LIMITS.size) {
        return Some(format!("every dimension of a {} must be a whole number between 1 and {}.", shape.kind(), BUILD_LIMITS.size));
    }
    if let Shape::Boxes { boxes } = shape {
        if boxes.is_empty() {
            return Some("a \"boxes\" build needs at least one box.".to_string());
        }
        if boxes.iter().flat_map(|entry| entry.from.iter().chain(entry.to.iter())).any(|n| n.abs() > 32) {
            return Some("box coordinates must be whole numbers between -32 and 32.".to_string());
        }
    }
    None
}

/**
 * The box a shape takes up, in frame coordinates [right, up, forward], both corners included:
 * what is looked for room for before building it. Null for a single block, which goes beside
 * the bot wherever it stands. Not for "space", which has no cells of its own: null too.
 */
pub fn shape_extent(shape: &Shape, block: &str) -> Option<Footprint> {
    if matches!(shape, Shape::Single) {
        return None;
    }
    // Facing north from the origin, right is +x, up is +y and forward is -z.
    let cells = shape_cells(shape, &Frame { origin: Position::new(0, 0, 0), facing: Facing::North }, block, false);
    if cells.is_empty() {
        return None;
    }
    let coords: Vec<[i64; 3]> = cells.iter().map(|cell| [cell.x, cell.y, -cell.z]).collect();
    let bound = |pick: fn(i64, i64) -> i64| [0, 1, 2].map(|axis| coords.iter().map(|c| c[axis]).reduce(pick).unwrap_or(0));
    Some(Footprint { min: bound(i64::min), max: bound(i64::max) })
}

/**
 * The cells of a shape. `block` is what the shape is made of; `passable` tells whether that
 * block can be walked through (a torch), which decides if a single block goes at the spot or in front.
 * Not for "space": that one comes from what the bot perceives, see `space_cells`; asked for here, it has no cell.
 */
pub fn shape_cells(shape: &Shape, frame: &Frame, block: &str, passable: bool) -> Vec<PlannedCell> {
    let make = |from: [i64; 3], to: [i64; 3], of: &str| box_cells(frame, of, from, to, None);
    match shape {
        Shape::Single => {
            if passable {
                make([0, 0, 0], [0, 0, 0], block)
            } else {
                make([0, 0, 1], [0, 0, 1], block)
            }
        }
        Shape::Wall { width, height } => {
            let left = left_of(*width);
            make([left, 0, 1], [left + width - 1, height - 1, 1], block)
        }
        Shape::Floor { width, length, dry } => {
            let left = left_of(*width);
            // A floor of a crop is a field: its ground, its water and its plants.
            if let Some(crop) = crop_of_block(block) {
                if crop.plot.is_some() {
                    return field_cells(crop, frame, *width, *length, !*dry);
                }
            }
            let back = left_of(*length);
            make([left, -1, back], [left + width - 1, -1, back + length - 1], block)
        }
        Shape::Frame { width, height } => {
            let left = left_of(*width);
            let (right, top) = (left + width - 1, height - 1);
            let mut cells = Vec::new();
            for across in left..=right {
                for up in 0..=top {
                    let edge = across == left || across == right || up == 0 || up == top;
                    cells.push(PlannedCell::new(to_world(frame, across, up, 1), if edge { block } else { "air" }));
                }
            }
            cells
        }
        Shape::Pillar { height } => make([0, 0, 1], [0, height - 1, 1], block),
        Shape::Hole { width, length, depth } => {
            let left = left_of(*width);
            make([left, -1, 1], [left + width - 1, -depth, *length], "air")
        }
        Shape::Box { width, length, height, hollow } => {
            let (width, length, height) = (*width, *length, *height);
            let left = left_of(width);
            let cells = make([left, 0, 1], [left + width - 1, height - 1, length], block);
            if !hollow {
                return cells;
            }
            // Keep the shell only: the cells on a face of the box.
            let inner: IndexSet<Position> = if width > 2 && height > 2 && length > 2 {
                make([left + 1, 1, 2], [left + width - 2, height - 2, length - 1], block).iter().map(PlannedCell::at).collect()
            } else {
                IndexSet::new()
            };
            // A shelter one can walk into: a doorway two blocks high in the middle of the wall facing the builder.
            let door: Vec<Position> = if width >= 3 && height >= 4 { vec![to_world(frame, 0, 1, 1), to_world(frame, 0, 2, 1)] } else { vec![] };
            cells
                .into_iter()
                .filter(|cell| !inner.contains(&cell.at()))
                .map(|cell| if door.contains(&cell.at()) { PlannedCell { block: "air".to_string(), ..cell } } else { cell })
                .collect()
        }
        Shape::Boxes { boxes } => {
            // A later box overrides an earlier one on the cells they share.
            let mut by_cell: IndexMap<Position, PlannedCell> = IndexMap::new();
            for entry in boxes {
                for cell in box_cells(frame, &entry.block, entry.from, entry.to, entry.facing) {
                    by_cell.insert(cell.at(), cell);
                }
            }
            by_cell.into_values().collect()
        }
        Shape::Space { .. } => Vec::new(),
    }
}

/** A torch gives 14 and one level is lost per block: it keeps this far from it out of the dark. */
const TORCH_REACH: i64 = 14 - DARK;

/** The floor of a space: the lowest walk-through cell of each column, where one stands and a torch stands. */
fn floors_of(space: &[Position]) -> Vec<Position> {
    let mut floors: IndexMap<(i64, i64), Position> = IndexMap::new();
    for cell in space {
        match floors.get_mut(&(cell.x, cell.z)) {
            Some(lowest) => {
                if cell.y < lowest.y {
                    *lowest = *cell;
                }
            }
            None => {
                floors.insert((cell.x, cell.z), *cell);
            }
        }
    }
    floors.into_values().collect()
}

/** Every floor cell of a space that is dark, as it is lit now. */
pub fn dark_floors(space: &[Position], light_at: impl Fn(Position) -> Option<i64>) -> Vec<Position> {
    floors_of(space).into_iter().filter(|cell| light_at(*cell).unwrap_or(0) < DARK).collect()
}

/**
 * Where torches go so that no floor of the space stays dark: only where it is dark now, each
 * one where it brings the most dark floor into the light, the nearest to `from` among equals.
 * A space already lit gets none. How far a torch reaches is counted in blocks, as the light
 * spreads, so what a wall hides is found dark again when the space is looked at once more.
 */
pub fn torch_cells(space: &[Position], light_at: impl Fn(Position) -> Option<i64>, from: Position) -> Vec<PlannedCell> {
    let reach = |a: &Position, b: &Position| (a.x - b.x).abs() + (a.y - b.y).abs() + (a.z - b.z).abs();
    // Math.hypot of whole numbers: the square of it orders the same, without a root.
    let near = |cell: &Position| (cell.x - from.x).pow(2) + (cell.y - from.y).pow(2) + (cell.z - from.z).pow(2);
    let mut dark = dark_floors(space, light_at);
    dark.sort_by_key(near);
    let mut torches = Vec::new();
    while let Some(first) = dark.first() {
        let mut best = *first;
        let mut lit = 0;
        for spot in &dark {
            let count = dark.iter().filter(|cell| reach(cell, spot) <= TORCH_REACH).count();
            if count > lit {
                best = *spot;
                lit = count;
            }
        }
        torches.push(PlannedCell::new(best, "torch"));
        dark.retain(|cell| reach(cell, &best) > TORCH_REACH);
    }
    torches
}

/** Filling an open space the bot perceived (its walk-through cells): `block` everywhere. */
pub fn space_cells(space: &[Position], block: &str) -> Vec<PlannedCell> {
    space.iter().map(|cell| PlannedCell::new(*cell, block)).collect()
}

/**
 * Working order. Digging comes first, from the top down, so nothing falls on the bot.
 * Placing goes from the bottom up, so every block has something to rest on, and from the
 * far side towards the bot, so it backs away from what it builds instead of being walled in.
 */
pub fn order_cells(cells: &[PlannedCell], from: Position) -> Vec<PlannedCell> {
    // Math.hypot of whole numbers: the square of it orders the same, without a root.
    let distance = |cell: &PlannedCell| (cell.x - from.x).pow(2) + (cell.z - from.z).pow(2);
    let mut digs: Vec<PlannedCell> = cells.iter().filter(|cell| cell.block == "air").cloned().collect();
    digs.sort_by(|a, b| b.y.cmp(&a.y).then(distance(a).cmp(&distance(b))));
    let mut places: Vec<PlannedCell> = cells.iter().filter(|cell| cell.block != "air").cloned().collect();
    places.sort_by(|a, b| a.y.cmp(&b.y).then(distance(b).cmp(&distance(a))));
    digs.extend(places);
    digs
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRAME: Frame = Frame { origin: Position { x: 10, y: 64, z: 20 }, facing: Facing::North };
    fn facing(facing: Facing) -> Frame {
        Frame { facing, ..FRAME }
    }
    fn keys(cells: &[PlannedCell]) -> Vec<String> {
        let mut keys: Vec<String> = cells.iter().map(|c| format!("{},{},{}", c.x, c.y, c.z)).collect();
        keys.sort();
        keys
    }
    fn cell(x: i64, y: i64, z: i64, block: &str) -> PlannedCell {
        PlannedCell::new(Position::new(x, y, z), block)
    }

    #[test]
    fn frame_coordinates_follow_the_facing() {
        assert_eq!(to_world(&FRAME, 1, 2, 3), Position::new(11, 66, 17));
        assert_eq!(to_world(&facing(Facing::East), 1, 0, 3), Position::new(13, 64, 21));
        assert_eq!(to_world(&facing(Facing::South), 1, 0, 3), Position::new(9, 64, 23));
        assert_eq!(to_world(&facing(Facing::West), 1, 0, 3), Position::new(7, 64, 19));
    }

    #[test]
    fn a_wall_stands_right_in_front_centred_flat() {
        let cells = shape_cells(&Shape::Wall { width: 5, height: 3 }, &FRAME, "cobblestone", false);
        assert_eq!(cells.len(), 15);
        assert!(cells.iter().all(|c| c.z == 19 && c.x >= 8 && c.x <= 12 && c.y >= 64 && c.y <= 66 && c.block == "cobblestone"));
    }

    #[test]
    fn a_floor_replaces_the_ground_around_the_spot() {
        let cells = shape_cells(&Shape::Floor { width: 5, length: 5, dry: false }, &FRAME, "oak_planks", false);
        assert_eq!(cells.len(), 25);
        assert!(cells.iter().all(|c| c.y == 63 && (c.x - 10).abs() <= 2 && (c.z - 20).abs() <= 2));
    }

    #[test]
    fn a_pillar_and_a_single_block_go_in_front_a_torch_at_the_feet() {
        assert_eq!(keys(&shape_cells(&Shape::Pillar { height: 4 }, &FRAME, "stone", false)), ["10,64,19", "10,65,19", "10,66,19", "10,67,19"]);
        assert_eq!(keys(&shape_cells(&Shape::Single, &FRAME, "stone", false)), ["10,64,19"]);
        assert_eq!(keys(&shape_cells(&Shape::Single, &FRAME, "torch", true)), ["10,64,20"]);
    }

    #[test]
    fn a_hole_is_dug_in_front_downwards_never_under_the_feet() {
        let cells = shape_cells(&Shape::Hole { width: 2, length: 2, depth: 3 }, &FRAME, "air", false);
        assert_eq!(cells.len(), 12);
        assert!(cells.iter().all(|c| c.block == "air" && c.y <= 63 && c.y >= 61 && c.z <= 19));
        assert!(!keys(&cells).contains(&"10,63,20".to_string()));
    }

    #[test]
    fn a_hollow_box_is_a_shell_a_full_one_is_not() {
        let full = shape_cells(&Shape::Box { width: 4, length: 4, height: 3, hollow: false }, &FRAME, "stone", false);
        let shell = shape_cells(&Shape::Box { width: 4, length: 4, height: 3, hollow: true }, &FRAME, "stone", false);
        assert_eq!(full.len(), 48);
        assert_eq!(shell.len(), 48 - 2 * 2);
        // Too thin to have an inside: nothing is removed.
        assert_eq!(shape_cells(&Shape::Box { width: 2, length: 4, height: 3, hollow: true }, &FRAME, "stone", false).len(), 24);
    }

    #[test]
    fn free_boxes_both_corners_included_later_boxes_win() {
        let boxed = |block: &str, from: [i64; 3], to: [i64; 3]| Box { block: block.to_string(), from, to, facing: None };
        let cells = shape_cells(
            &Shape::Boxes { boxes: vec![boxed("dirt", [0, 0, 1], [2, 0, 1]), boxed("torch", [1, 0, 1], [1, 0, 1]), boxed("air", [0, -1, 2], [0, -2, 2])] },
            &FRAME,
            "air",
            false,
        );
        assert_eq!(cells.len(), 5);
        assert_eq!(cells.iter().find(|c| c.x == 11 && c.z == 19).map(|c| c.block.as_str()), Some("torch"));
        assert_eq!(cells.iter().filter(|c| c.block == "air").count(), 2);
    }

    #[test]
    fn a_perceived_space_is_filled_whole_or_lit_where_it_is_dark() {
        let mut space = Vec::new();
        for x in 0..13 {
            for z in 0..7 {
                for y in 50..53 {
                    space.push(Position::new(x, y, z));
                }
            }
        }
        let anchor = Position::new(2, 50, 2);
        assert_eq!(space_cells(&space, "dirt").len(), space.len());
        let dark = |_: Position| Some(0);
        let torches = torch_cells(&space, dark, anchor);
        assert!(!torches.is_empty() && torches.iter().all(|c| c.block == "torch" && c.y == 50));
        // Each floor cell ends up within a torch's reach.
        assert!(space.iter().filter(|cell| cell.y == 50).all(|cell| torches.iter().any(|t| (t.x - cell.x).abs() + (t.z - cell.z).abs() <= 6)));
        // Lit already, none; lit on one side, only the other side gets them.
        assert_eq!(torch_cells(&space, |_| Some(15), anchor), []);
        assert!(torch_cells(&space, |cell| Some(if cell.x < 7 { 15 } else { 0 }), anchor).iter().all(|t| t.x >= 7));
        // A cranny still gets its torch, on its floor.
        assert_eq!(keys(&torch_cells(&[Position::new(3, 9, 3), Position::new(3, 10, 3)], dark, Position::new(0, 9, 0))), ["3,9,3"]);
    }

    #[test]
    fn working_order_digs_from_the_top_then_placements_from_the_bottom_and_from_the_far_side() {
        let ordered = order_cells(
            &[cell(0, 1, 1, "stone"), cell(0, 0, 1, "stone"), cell(0, 0, 5, "stone"), cell(0, -1, 2, "air"), cell(0, 3, 2, "air")],
            Position::new(0, 0, 0),
        );
        assert_eq!(ordered.iter().map(|c| format!("{}@{},{}", c.block, c.y, c.z)).collect::<Vec<_>>(), ["air@3,2", "air@-1,2", "stone@0,5", "stone@0,1", "stone@1,1"]);
    }

    #[test]
    fn limits() {
        assert_eq!(shape_problem(&Shape::Wall { width: 5, height: 3 }), None);
        assert!(shape_problem(&Shape::Wall { width: 50, height: 3 }).unwrap_or_default().contains("between 1 and 16"));
        assert!(shape_problem(&Shape::Boxes { boxes: vec![] }).unwrap_or_default().contains("at least one"));
    }

    #[test]
    fn a_floor_of_a_crop_is_a_field_tilled_earth_sown_with_it_one_block_of_water_in_the_middle() {
        let cells = shape_cells(&Shape::Floor { width: 5, length: 5, dry: false }, &Frame { origin: Position::new(0, 64, 0), facing: Facing::South }, "wheat", true);
        let count = |block: &str| cells.iter().filter(|cell| cell.block == block).count();
        assert_eq!([count("farmland"), count("water"), count("wheat")], [24, 1, 24]);
        assert_eq!(cells.iter().find(|cell| cell.block == "water"), Some(&cell(0, 63, 3, "water")));
    }

    #[test]
    fn a_hollow_box_tall_enough_to_stand_in_has_a_doorway_facing_the_builder() {
        let cells = shape_cells(&Shape::Box { width: 5, length: 5, height: 4, hollow: true }, &Frame { origin: Position::new(0, 64, 0), facing: Facing::South }, "cobblestone", false);
        let air: Vec<PlannedCell> = cells.into_iter().filter(|cell| cell.block == "air").collect();
        assert_eq!(keys(&air), ["0,65,1", "0,66,1"]);
    }
}
