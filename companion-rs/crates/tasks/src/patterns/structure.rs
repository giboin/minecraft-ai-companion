// From the structures of a pattern to cells in the frame of the build: [right, up, forward],
// the builder standing at the origin and looking forward. Together they are centred on the
// builder's axis and start one block ahead, so the bot never stands inside what it builds.
// They share that frame: a cell written at the same coordinates in two structures is the same cell.
use indexmap::IndexMap;
use serde::Serialize;
use vocab::js;
use vocab::orientation::orientation_of;

use super::expr::{evaluate, name_of, Env, Named};
use super::schema::{Diagnostic, Expr, Heading, Mark, Structure, AIR, KEEP};

pub type Triple = [i64; 3];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalCell {
    pub at: Triple,
    pub block: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub facing: Option<Heading>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
pub struct LaidOut {
    pub structures: IndexMap<String, Vec<LocalCell>>,
    pub marks: IndexMap<String, Triple>,
    pub problems: Vec<Diagnostic>,
}

struct Raw {
    x: i64,
    y: i64,
    z: i64,
    block: String,
    facing: Option<Heading>,
}

/** A key JavaScript treats as an array index: such keys come first in an object, in ascending order. */
fn index_key(key: &str) -> Option<u32> {
    if key.is_empty() || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|index| *index < u32::MAX)
}

/** `Object.entries`: a legend may well name a block "1", and JavaScript goes through such keys first. */
pub(crate) fn entries<V>(object: &IndexMap<String, V>) -> Vec<(&String, &V)> {
    let mut indices: Vec<(u32, (&String, &V))> = object.iter().filter_map(|entry| index_key(entry.0).map(|index| (index, entry))).collect();
    indices.sort_by_key(|(index, _)| *index);
    let mut all: Vec<(&String, &V)> = indices.into_iter().map(|(_, entry)| entry).collect();
    all.extend(object.iter().filter(|entry| index_key(entry.0).is_none()));
    all
}

fn problem(problems: &mut Vec<Diagnostic>, path: impl Into<String>, message: impl Into<String>) {
    problems.push(Diagnostic { path: path.into(), message: message.into() });
}

/** Past this a JavaScript number is no longer a whole one it can count with; held to it, the sums below cannot overflow. */
const LARGEST: i64 = 1 << 53;

fn number(expr: &Expr, path: String, env: &Env, problems: &mut Vec<Diagnostic>) -> i64 {
    match evaluate(expr, env) {
        Ok(value) => value.clamp(-LARGEST, LARGEST),
        Err(error) => {
            problem(problems, path, error);
            0
        }
    }
}

/** A block, or "=name" for the one a choice parameter holds. */
fn block_of(written: &str, path: String, env: &Env, problems: &mut Vec<Diagnostic>) -> String {
    if !written.starts_with('=') {
        return written.to_string();
    }
    match name_of(written, env) {
        Some(Named::Name(chosen)) => chosen,
        _ => {
            problem(problems, path, format!("\"{written}\" names no choice parameter: a block is written as its name, or \"=param\" for a parameter with \"choices\""));
            KEEP.to_string()
        }
    }
}

pub fn lay_out(structures: &IndexMap<String, Structure>, env: &Env) -> LaidOut {
    let mut problems: Vec<Diagnostic> = Vec::new();
    let mut raw: IndexMap<String, Vec<Raw>> = IndexMap::new();
    let mut marks: IndexMap<String, Triple> = IndexMap::new();

    for (name, structure) in entries(structures) {
        let root = format!("/structures/{name}");
        let base = match &structure.base {
            None => 0,
            Some(base) => number(base, format!("{root}/base"), env, &mut problems),
        };
        let mut legend: IndexMap<String, String> = IndexMap::from([(" ".to_string(), KEEP.to_string())]);
        if let Some(written) = &structure.legend {
            for (character, block) in entries(written) {
                let block = block_of(block, format!("{root}/legend/{character}"), env, &mut problems);
                legend.insert(character.clone(), block);
            }
        }
        let mut cells: IndexMap<(i64, i64, i64), Raw> = IndexMap::new();
        let mut seen: IndexMap<String, Vec<Triple>> = IndexMap::new();

        for (level, layer) in structure.layers.iter().flatten().enumerate() {
            let width = layer.first().map_or(0, |row| js::length(row));
            let y = level as i64 + base;
            for (index, row) in layer.iter().enumerate() {
                let path = format!("{root}/layers/{level}/{index}");
                if js::length(row) != width {
                    problem(&mut problems, path.clone(), format!("this row is {} wide, the first row of the layer is {width} wide", js::length(row)));
                }
                // The first row is the far side: it gets the largest "forward".
                let z = (layer.len() - 1 - index) as i64;
                for (x, character) in row.chars().enumerate() {
                    let x = x as i64;
                    let character = character.to_string();
                    let Some(block) = legend.get(&character) else {
                        problem(&mut problems, path.clone(), format!("\"{character}\" is not in the legend"));
                        continue;
                    };
                    seen.entry(character).or_default().push([x, y, z]);
                    if block != KEEP {
                        cells.insert((x, y, z), Raw { x, y, z, block: block.clone(), facing: None });
                    }
                }
            }
        }

        for (index, filled) in structure.boxes.iter().flatten().enumerate() {
            let path = format!("{root}/boxes/{index}");
            let block = block_of(&filled.block, format!("{path}/block"), env, &mut problems);
            if filled.facing.is_some() && block != KEEP && orientation_of(&block).is_none() {
                problem(&mut problems, format!("{path}/facing"), format!("{block} is not a block the game turns when it is put down: leave \"facing\" out"));
            }
            let mut from = [0i64; 3];
            for (axis, expr) in filled.from.iter().enumerate() {
                from[axis] = number(expr, format!("{path}/from/{axis}"), env, &mut problems);
            }
            let mut to = [0i64; 3];
            for (axis, expr) in filled.to.iter().enumerate() {
                to[axis] = number(expr, format!("{path}/to/{axis}"), env, &mut problems);
            }
            let span = |axis: usize| (from[axis].min(to[axis]), from[axis].max(to[axis]));
            let ((x0, x1), (y0, y1), (z0, z1)) = (span(0), span(1), span(2));
            // A box gone wrong must not freeze the checker: the size limit is enforced on the result anyway.
            let side = |low: i64, high: i64| high as f64 - low as f64 + 1.0;
            if side(x0, x1) * side(y0, y1) * side(z0, z1) > 100_000.0 {
                problem(&mut problems, path, "this box is far too big");
                continue;
            }
            for y in y0 + base..=y1 + base {
                for z in z0..=z1 {
                    for x in x0..=x1 {
                        if block == KEEP {
                            cells.shift_remove(&(x, y, z));
                        } else {
                            cells.insert((x, y, z), Raw { x, y, z, block: block.clone(), facing: filled.facing });
                        }
                    }
                }
            }
        }

        if let Some(written) = &structure.marks {
            for (mark, spot) in entries(written) {
                let path = format!("{root}/marks/{mark}");
                if marks.contains_key(mark) {
                    problem(&mut problems, path, format!("\"{mark}\" is already a mark of another structure"));
                    continue;
                }
                match spot {
                    Mark::Char(character) => {
                        let places = seen.get(character).map_or(&[][..], Vec::as_slice);
                        if places.len() == 1 {
                            marks.insert(mark.clone(), places[0]);
                        } else {
                            problem(&mut problems, path, format!("\"{character}\" appears {} times in the layers, a mark needs exactly one", places.len()));
                        }
                    }
                    Mark::Coords(spot) => {
                        let x = number(&spot[0], format!("{path}/0"), env, &mut problems);
                        let y = number(&spot[1], format!("{path}/1"), env, &mut problems) + base;
                        let z = number(&spot[2], format!("{path}/2"), env, &mut problems);
                        marks.insert(mark.clone(), [x, y, z]);
                    }
                }
            }
        }

        if cells.is_empty() {
            problem(&mut problems, root, "this structure has no block: give it layers or boxes");
        }
        raw.insert(name.clone(), cells.into_values().collect());
    }

    // Into the frame of the build: centred across and one block ahead, all structures together.
    let mut bounds: Option<(i64, i64, i64)> = None;
    for cell in raw.values().flatten() {
        bounds = Some(match bounds {
            None => (cell.x, cell.x, cell.z),
            Some((low, high, near)) => (low.min(cell.x), high.max(cell.x), near.min(cell.z)),
        });
    }
    let (shift, ahead) = match bounds {
        Some((min_x, max_x, min_z)) => (-min_x - (max_x - min_x).div_euclid(2), 1 - min_z),
        None => (0, 1),
    };
    let framed = |x: i64, y: i64, z: i64| -> Triple { [x + shift, y, z + ahead] };

    LaidOut {
        structures: raw.into_iter().map(|(name, cells)| (name, cells.into_iter().map(|cell| LocalCell { at: framed(cell.x, cell.y, cell.z), block: cell.block, facing: cell.facing }).collect())).collect(),
        marks: marks.into_iter().map(|(name, [x, y, z])| (name, framed(x, y, z))).collect(),
        problems,
    }
}

/** What a structure is made of, air left out. */
pub fn materials_of(cells: &[LocalCell]) -> IndexMap<String, i64> {
    let mut counts: IndexMap<String, i64> = IndexMap::new();
    for cell in cells {
        if cell.block != AIR {
            *counts.entry(cell.block.clone()).or_insert(0) += 1;
        }
    }
    counts
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::super::expr::EnvValue;
    use super::super::schema::Pattern;
    use super::*;

    // The patterns `known` gives in patterns.test.ts: two of its fixtures, written there only to
    // exercise the mechanics, and the pen of the library.
    fn known(name: &str) -> IndexMap<String, Structure> {
        let structures: Value = match name {
            "lookout" => json!({
                "tower": {
                    "legend": { "S": "cobblestone", "T": "torch", "o": "keep" },
                    "layers": [["SSS", "S S", "SSS"], ["SSS", "S S", "SSS"], ["SSS", "S S", "SSS"], ["SSS", "SSS", "SSS"], ["T T", " o ", "T T"]],
                    "marks": { "top": "o" },
                },
            }),
            "roofed_well" => json!({
                "pit": { "base": -3, "boxes": [{ "block": "air", "from": [1, 0, 1], "to": [1, 2, 1] }] },
                "ring": { "legend": { "C": "cobblestone", "F": "fence" }, "layers": [["CCC", "C C", "CCC"], ["F F", "   ", "F F"]], "marks": { "water": [1, -2, 1] } },
                "scaffold": { "base": 2, "boxes": [{ "block": "dirt", "from": [1, -2, 1], "to": [1, -1, 1] }] },
                "roof": { "base": 2, "boxes": [{ "block": "planks", "from": [0, 0, 0], "to": [2, 0, 2] }] },
                "cleanup": { "base": 2, "boxes": [{ "block": "air", "from": [1, -2, 1], "to": [1, -1, 1] }] },
            }),
            _ => {
                let pen: Pattern = serde_json::from_str(include_str!("../../../../../src/companion/patterns/library/pen.json")).unwrap();
                return pen.structures.unwrap();
            }
        };
        serde_json::from_value(structures).unwrap()
    }

    fn env(values: &[(&str, i64)]) -> Env {
        values.iter().map(|(name, value)| (name.to_string(), EnvValue::Number(*value))).collect()
    }

    fn counts(values: &[(&str, i64)]) -> IndexMap<String, i64> {
        values.iter().map(|(name, value)| (name.to_string(), *value)).collect()
    }

    fn spots(values: &[(&str, Triple)]) -> IndexMap<String, Triple> {
        values.iter().map(|(name, value)| (name.to_string(), *value)).collect()
    }

    #[test]
    fn layers_first_row_is_the_far_side_the_structure_is_centred_and_starts_one_block_ahead() {
        let laid = lay_out(&known("lookout"), &Env::new());
        let cells = &laid.structures["tower"];
        assert_eq!(laid.problems, vec![]);
        assert_eq!(materials_of(cells), counts(&[("cobblestone", 33), ("torch", 4)]));
        // 3 wide: from one block to the left to one block to the right; 3 deep: forward 1 to 3.
        assert_eq!([cells.iter().map(|cell| cell.at[0]).min(), cells.iter().map(|cell| cell.at[0]).max()], [Some(-1), Some(1)]);
        assert_eq!([cells.iter().map(|cell| cell.at[2]).min(), cells.iter().map(|cell| cell.at[2]).max()], [Some(1), Some(3)]);
        assert_eq!(laid.marks, spots(&[("top", [0, 4, 2])]));
    }

    #[test]
    fn boxes_follow_the_parameters_a_later_box_overrides_an_earlier_one() {
        let pen = known("pen");
        let made_of = |width: i64, length: i64| materials_of(&lay_out(&pen, &env(&[("width", width), ("length", length)])).structures["pen"]);
        assert_eq!(made_of(5, 5), counts(&[("fence", 15), ("fence_gate", 1)]));
        assert_eq!(made_of(3, 3), counts(&[("fence", 7), ("fence_gate", 1)]));
        assert_eq!(made_of(3, 7), counts(&[("fence", 15), ("fence_gate", 1)]));
        // The gate is in the middle of the near side.
        assert_eq!(lay_out(&pen, &env(&[("width", 5), ("length", 5)])).marks, spots(&[("gate", [0, 0, 1]), ("center", [0, 0, 3])]));
    }

    #[test]
    fn the_structures_of_a_pattern_share_one_frame() {
        let well = lay_out(&known("roofed_well"), &Env::new());
        // The pit, the scaffold and what removes it are all on the axis of the ring, two blocks ahead.
        assert_eq!(well.structures["pit"].iter().map(|cell| cell.at).collect::<Vec<_>>(), [[0, -3, 2], [0, -2, 2], [0, -1, 2]]);
        assert_eq!(well.structures["scaffold"].iter().map(|cell| cell.at).collect::<Vec<_>>(), [[0, 0, 2], [0, 1, 2]]);
        assert_eq!(well.structures["cleanup"].iter().map(|cell| format!("{},{},{} {}", cell.at[0], cell.at[1], cell.at[2], cell.block)).collect::<Vec<_>>(), ["0,0,2 air", "0,1,2 air"]);
    }

    // What the TypeScript answers to the same structures (node, on structure.ts): every problem,
    // in its order, and what is laid out all the same.
    #[test]
    fn what_is_wrong_with_a_structure_is_said_where_it_is_and_in_the_order_of_the_typescript() {
        let structures: IndexMap<String, Structure> = serde_json::from_value(json!({
            "wall": {
                "base": "=height",
                "legend": { "S": "=stone", "é": "=wood", "1": "torch", "G": "oak_fence_gate" },
                "layers": [["SéS", "S1", "x G"]],
                "boxes": [
                    { "block": "dirt", "from": [0, 0, 0], "to": [0, 0, 0], "facing": "left" },
                    { "block": "keep", "from": [0, 0, 2], "to": [0, 0, 2] },
                    { "block": "oak_stairs", "from": [1, 0, 0], "to": ["=size", 0, 0], "facing": "back" },
                    { "block": "stone", "from": [0, 0, 0], "to": [99, 99, 99] },
                ],
                "marks": { "gate": "G", "side": "S", "none": "T", "spot": ["=size", 1, "=nope"] },
            },
            "empty": { "marks": { "gate": [0, 0, 0] } },
        }))
        .unwrap();
        let mut given = env(&[("size", 2)]);
        given.insert("wood".to_string(), EnvValue::from("oak_planks"));
        let laid = lay_out(&structures, &given);
        assert_eq!(serde_json::to_value(&laid).unwrap(), serde_json::from_str::<Value>(include_str!("../../fixtures/laid_out.json")).unwrap());
        assert_eq!(serde_json::to_string(&laid).unwrap(), crate::typebox::compact(include_str!("../../fixtures/laid_out.json")));
    }
}
