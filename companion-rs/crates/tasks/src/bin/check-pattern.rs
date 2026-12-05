// Check pattern files without starting the game: what is wrong with each, or what it is made
// of and the tasks it turns into with its default parameters.
//
//   check-pattern [file.json…] [--mc <version>]
//   check-pattern --schema     prints the JSON schema of a pattern, to constrain a model that writes one
//
// With no file, checks the whole library. Exit code 1 when a pattern is refused.
//
// Run from the repository or from `companion-rs` (`cargo run -p tasks --bin check-pattern -- …`):
// the library and the game data are looked for from the folder it is started in, upwards.
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use indexmap::IndexMap;
use serde_json::Value;
use tasks::patterns::blank_world::BLANK_WORLD;
use tasks::patterns::check::{check_pattern, CheckContext};
use tasks::patterns::expand::{bind, expand, ExpandContext};
use tasks::patterns::library::{default_library, load_library};
use tasks::patterns::schema::{Diagnostic, Pattern, PATTERN_SCHEMA};
use tasks::patterns::structure::{lay_out, materials_of};
use tasks::schema::TaskRequest;
use tasks::validate::{resolve_task, ValidationContext};
use vocab::crops::field_word;
use vocab::game_data::DumpedGameData;
use vocab::shapes::{Shape, SpaceMode};
use vocab::site::TerrainMode;
use vocab::{BuildLocation, DigLocation, GameData, ItemSelection, Task, Work};

/**
 * `createGameData(version)`. The TypeScript reads minecraft-data, which a Rust program has not:
 * the tables are those the body dumps, `fixtures/game_data_<version>.json` of `companion-rs`,
 * written by `node companion-rs/body/dump_fixture.ts <version>`.
 */
fn game_data(version: &str) -> Result<DumpedGameData, String> {
    let file = format!("game_data_{version}.json");
    let start = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let found = start.ancestors().flat_map(|folder| [folder.join("companion-rs/fixtures").join(&file), folder.join("fixtures").join(&file)]).find(|path| path.is_file());
    let Some(path) = found else {
        return Err(format!("No game data for Minecraft {version}: {file} is not in companion-rs/fixtures. Write it with: node companion-rs/body/dump_fixture.ts {version}"));
    };
    let text = std::fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    DumpedGameData::from_json(&text).map_err(|error| format!("{}: {error}", path.display()))
}

// ---- `describeTask` of progress.ts ----
// It is ported in the crate `companion`, which is built on this one: a program of this crate
// cannot call it, so what it says of a task is written again here, word for word.

fn readable(name: &str) -> String {
    name.replace('_', " ")
}

/** What ends a line for the `.` of a JavaScript regular expression. */
fn ends_line(character: char) -> bool {
    matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

fn items_label(items: &[String]) -> String {
    let first = items.first().map_or("nothing", String::as_str);
    // A group (any log, any planks) reads better by its family name.
    if items.len() > 1 {
        // first.replace(/^.*_/, 'any ')
        let line = first.find(ends_line).unwrap_or(first.len());
        if let Some(underscore) = first[..line].rfind('_') {
            return format!("any {}", &first[underscore + 1..]);
        }
    }
    first.to_string()
}

fn selection_label(items: &ItemSelection) -> String {
    match items {
        ItemSelection::All => "everything".to_string(),
        ItemSelection::Items(items) => items_label(items),
    }
}

/** `${count ?? word}`. */
fn count_or(count: Option<i64>, word: &str) -> String {
    count.map_or_else(|| word.to_string(), |count| count.to_string())
}

/** `${text}` of something that may be null. */
fn or_null(text: Option<&str>) -> &str {
    text.unwrap_or("null")
}

/** What JavaScript takes for true in a string: one that is there and not empty. */
fn said(text: &Option<String>) -> Option<&str> {
    text.as_deref().filter(|text| !text.is_empty())
}

fn describe_task(task: &Task) -> String {
    match &task.work {
        Work::Obtain(obtain) => match obtain.trees.filter(|trees| *trees != 0) {
            Some(trees) => format!("fell {trees} tree{} and sow {} back", if trees > 1 { "s" } else { "" }, if trees > 1 { "them" } else { "it" }),
            None => format!("obtain {} {}", obtain.count, items_label(&obtain.items)),
        },
        Work::Give(give) => format!("give {} {} to {}", count_or(give.count, "all"), selection_label(&give.items), give.player),
        Work::Store(store) => {
            let into = match store.into.as_deref() {
                None => "a chest".to_string(),
                Some("ender") => "the ender chest".to_string(),
                Some("player") => "the chest at your side".to_string(),
                Some(place) => format!("the chest at {place}"),
            };
            format!("store {} {} in {into}", count_or(store.count, "all"), selection_label(&store.items))
        }
        Work::Come(come) => format!("come to {}", come.player),
        Work::Goto(goto) => format!("go to {}", goto.place),
        Work::Travel(travel) => format!("go to {} through a portal", readable(&travel.dimension)),
        Work::Mark(mark) => format!("remember this place as {}", mark.place),
        Work::Locate(locate) => {
            let then = match locate.y {
                Some(y) => format!(" and go there, down to y {y}"),
                None if locate.go => " and go there".to_string(),
                None => String::new(),
            };
            format!("find the nearest {} from the seed{then}", readable(&locate.what))
        }
        Work::Take(take) => {
            let what = match &take.items {
                None => "look into".to_string(),
                Some(items) => format!("take {} {} out of", count_or(take.count, "all the"), items_label(items)),
            };
            let chest = match take.place.as_deref() {
                None => "the nearest chest".to_string(),
                Some("ender") => "the ender chest".to_string(),
                Some("player") => "the chest at your side".to_string(),
                Some(place) => format!("the chest at {place}"),
            };
            format!("{what} {chest}")
        }
        Work::Reserve(reserve) => {
            let chests = match reserve.place.as_deref() {
                None => "any chest".to_string(),
                Some("player") => "the chest at your side".to_string(),
                Some(place) => format!("the chests around {place}"),
            };
            format!("{} taking {} out of {chests}", if reserve.allowed { "allow" } else { "forbid" }, reserve.item.as_deref().unwrap_or("anything"))
        }
        Work::Explore => "explore".to_string(),
        Work::Breed(breed) => format!("breed {} pair(s) of {}", breed.pairs, breed.mob),
        Work::Herd(herd) => format!("lead {} {} to {}", herd.count, herd.mob, herd.place),
        Work::Search(search) => format!("go far looking for {} {}", search.count, items_label(&search.items)),
        Work::Recover(recover) => format!("go back for what was dropped at x:{} y:{} z:{}", recover.at.x, recover.at.y, recover.at.z),
        Work::Build(build) => {
            if let Some(terrain) = build.terrain {
                return if terrain == TerrainMode::Level { "level the ground for what comes next" } else { "clear the ground for what comes next" }.to_string();
            }
            let block = said(&build.block);
            let what = match &build.shape {
                Shape::Space { mode: SpaceMode::Light } => "light the space with torches".to_string(),
                Shape::Space { .. } => format!("fill the space in{}", block.map(|block| format!(" with {block}")).unwrap_or_default()),
                Shape::Hole { width, length, depth } => format!("dig a {width}x{length} hole {depth} deep"),
                // What a pattern builds is said by its name: a count of boxes tells nobody what it is.
                Shape::Boxes { boxes } => match task.purpose.as_ref().and_then(|purpose| said(&purpose.pattern).map(|pattern| purpose.part.as_deref().unwrap_or(pattern))) {
                    Some(part) => format!("build the {}", readable(part)),
                    None => format!("build {} box(es) of blocks", boxes.len()),
                },
                Shape::Frame { width, height } => format!("build a {width}x{height} frame of {}", or_null(build.block.as_deref())),
                Shape::Single => format!("place one {}", or_null(build.block.as_deref())),
                shape => format!("build a {} {}", block.map_or_else(|| or_null(build.block.as_deref()).to_string(), field_word), shape.kind()),
            };
            let spot = match &build.r#where {
                BuildLocation::Here => String::new(),
                BuildLocation::Room => " in the room".to_string(),
                BuildLocation::Player { player } => format!(" where {player} stands"),
                BuildLocation::Place { place } => format!(" at {place}"),
                BuildLocation::Block { blocks } => format!(" next to the nearest {}", items_label(blocks)),
            };
            what + &spot
        }
        Work::Script(script) => script.label.clone(),
        Work::Fill(fill) => format!("fill the room back in{}", fill.materials.as_ref().map(|materials| format!(" with {}", items_label(materials))).unwrap_or_default()),
        Work::Dig(dig) => {
            let room = &dig.room;
            let spot = match &dig.r#where {
                DigLocation::Here => String::new(),
                DigLocation::Player { player } => format!(" where {player} stands"),
                DigLocation::Place { place } => format!(" at {place}"),
                DigLocation::Block { blocks } => format!(" next to the nearest {}", items_label(blocks)),
            };
            let heading = dig.direction.map(|direction| format!(", heading {direction}")).unwrap_or_default();
            let down = if room.depth > 0 { format!(" {} blocks down", room.depth) } else { String::new() };
            format!("dig a {}x{}x{} room{down}{spot}{heading}", room.width, room.length, room.height)
        }
    }
}

// ---- the script ----

fn show(pattern: &Pattern, patterns: &IndexMap<String, Pattern>, data: &dyn GameData) {
    println!("OK  {}: {}", pattern.name, pattern.doc);
    let no_args = IndexMap::new();
    let no_structures = IndexMap::new();
    let laid = lay_out(pattern.structures.as_ref().unwrap_or(&no_structures), &bind(pattern, &no_args).env);
    for (name, cells) in &laid.structures {
        let materials: Vec<String> = materials_of(cells).into_iter().map(|(block, count)| format!("{count} {block}")).collect();
        println!("    {name}: {}", if materials.is_empty() { "digging only".to_string() } else { materials.join(", ") });
    }
    let resolve = |request: &TaskRequest, places: &[String]| resolve_task(request, &ValidationContext { known_places: places.to_vec(), has_room: true, ..ValidationContext::new(data, &BLANK_WORLD, Some("player")) });
    let context = ExpandContext { data, library: patterns, at: None, direction: None, exact: false, terrain: None, resolve: &resolve, places: Vec::new(), clock: None };
    if let Ok(expansion) = expand(pattern, &no_args, &context, 0) {
        for (index, task) in expansion.tasks.iter().enumerate() {
            println!("    {}. {}", index + 1, describe_task(task));
        }
    }
}

fn reject(file: &str, problems: &[Diagnostic]) {
    println!("REFUSED  {file}");
    for problem in problems {
        println!("    {}: {}", problem.path, problem.message);
    }
}

/** `basename(file)`. */
fn basename(file: &str) -> String {
    Path::new(file).file_name().map_or_else(|| file.to_string(), |name| name.to_string_lossy().into_owned())
}

fn main() -> ExitCode {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--schema") {
        println!("{}", serde_json::to_string_pretty(&*PATTERN_SCHEMA).expect("a schema is JSON"));
        return ExitCode::SUCCESS;
    }
    // `args.splice(versionAt, 2)[1] ?? '1.21.1'`.
    let version = match args.iter().position(|arg| arg == "--mc") {
        None => "1.21.1".to_string(),
        Some(at) => args.drain(at..(at + 2).min(args.len())).nth(1).unwrap_or_else(|| "1.21.1".to_string()),
    };
    let data = match game_data(&version) {
        Ok(data) => data,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(2);
        }
    };
    let library = load_library(&default_library(), &data);

    let mut refused = 0;
    if args.is_empty() {
        for pattern in library.patterns.values() {
            show(pattern, &library.patterns, &data);
        }
        for rejected in &library.rejected {
            refused += 1;
            reject(&rejected.file, &rejected.problems);
        }
    } else {
        for file in &args {
            let read = std::fs::read_to_string(file).map_err(|error| error.to_string()).and_then(|text| serde_json::from_str::<Value>(&text).map_err(|error| error.to_string()));
            let raw = match read {
                Ok(raw) => raw,
                Err(error) => {
                    refused += 1;
                    reject(&basename(file), &[Diagnostic { path: "/".to_string(), message: format!("invalid JSON: {error}") }]);
                    continue;
                }
            };
            let mut problems = check_pattern(&raw, &CheckContext { data: &data, library: Some(&library.patterns) });
            // What passes the checker reads into a pattern; were it not to, that is said rather than shown wrong.
            let pattern = match serde_json::from_value::<Pattern>(raw) {
                Ok(pattern) => Some(pattern),
                Err(error) => {
                    if problems.is_empty() {
                        problems.push(Diagnostic { path: "/".to_string(), message: error.to_string() });
                    }
                    None
                }
            };
            match pattern.filter(|_| problems.is_empty()) {
                Some(pattern) => {
                    let mut patterns = library.patterns.clone();
                    patterns.insert(pattern.name.clone(), pattern.clone());
                    show(&pattern, &patterns, &data);
                }
                None => {
                    refused += 1;
                    reject(&basename(file), &problems);
                }
            }
        }
    }
    if refused > 0 {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}
