// The tests of `patterns.test.ts` that go through the checker, the validator or the engine. Those
// that only read `expr`, `structure` or `expand` are beside the file they test.
use std::cell::RefCell;
use std::rc::Rc;

use engine::engine::harness::{local, no_wait};
use engine::engine::{Engine, EngineDeps, SubmitMode};
use engine::fake_game::{data, shared_data, FakeContainers, FakeGame, FakePlaces, FakeRooms, OnBrick};
use indexmap::IndexMap;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use vocab::orientation::yaw_to_face;
use vocab::room::Facing;
use vocab::shapes::{heading_to_world, shape_cells, Frame, Heading, Shape};
use vocab::{ExecutorEvent, ExecutorState, Position, Purpose, ScriptGoal, ScriptTask, Task, TaskReport, Work, WorldView};

use super::blank_world::BLANK_WORLD;
use super::check::{check_pattern, CheckContext};
use super::expand::{expand, ExpandContext, Expansion};
use super::expr::{evaluate, Env, EnvValue};
use super::library::{catalogue, default_library, examples, load_library, Library, EXAMPLES_SHOWN};
use super::schema::{Expr, Pattern, Structure};
use super::structure::lay_out;
use crate::schema::{parse_as, turn_schema_for, Arg, PatternSignature, TaskRequest, Turn};
use crate::validate::{resolve_task, validate_turn, Validation, ValidationContext};

static LIBRARY: Lazy<Library> = Lazy::new(|| load_library(&default_library(), data()));

/**
 * Patterns that exist only to exercise the mechanics (layers, a shared frame, a pattern calling
 * another, a script). They are test data, not part of what the bot is taught.
 */
static FIXTURES: Lazy<Vec<Value>> = Lazy::new(|| {
    let structure_steps = |names: &[&str]| -> Vec<Value> { names.iter().map(|name| json!({ "type": "structure", "name": name })).collect() };
    let obtain_steps: Vec<Value> = ["stone_pickaxe", "stone_axe", "stone_sword", "furnace"].iter().map(|item| json!({ "type": "obtain", "item": item, "count": 1 })).collect();
    vec![
        json!({
            "format": 1,
            "name": "lookout",
            "doc": "A small cobblestone watchtower, three blocks high, with torches on top.",
            "structures": {
                "tower": {
                    "legend": { "S": "cobblestone", "T": "torch", "o": "keep" },
                    "layers": [["SSS", "S S", "SSS"], ["SSS", "S S", "SSS"], ["SSS", "S S", "SSS"], ["SSS", "SSS", "SSS"], ["T T", " o ", "T T"]],
                    "marks": { "top": "o" },
                },
            },
            "steps": [{ "type": "structure", "name": "tower" }],
        }),
        json!({
            "format": 1,
            "name": "roofed_well",
            "doc": "A pit three deep ringed with cobblestone, under a plank roof on four posts.",
            "structures": {
                "pit": { "base": -3, "boxes": [{ "block": "air", "from": [1, 0, 1], "to": [1, 2, 1] }] },
                "ring": { "legend": { "C": "cobblestone", "F": "fence" }, "layers": [["CCC", "C C", "CCC"], ["F F", "   ", "F F"]], "marks": { "water": [1, -2, 1] } },
                "scaffold": { "base": 2, "boxes": [{ "block": "dirt", "from": [1, -2, 1], "to": [1, -1, 1] }] },
                "roof": { "base": 2, "boxes": [{ "block": "planks", "from": [0, 0, 0], "to": [2, 0, 2] }] },
                "cleanup": { "base": 2, "boxes": [{ "block": "air", "from": [1, -2, 1], "to": [1, -1, 1] }] },
            },
            "steps": structure_steps(&["pit", "ring", "scaffold", "roof", "cleanup"]),
        }),
        json!({
            "format": 1,
            "name": "stone_age",
            "doc": "Stone pickaxe, axe and sword, then a furnace.",
            "steps": obtain_steps,
        }),
        json!({
            "format": 1,
            "name": "settle",
            "doc": "Stone tools, then a small stone house with a chest inside.",
            "params": { "size": { "default": 5, "min": 4, "max": 9 } },
            "steps": [
                { "type": "do", "pattern": "stone_age" },
                { "type": "build", "shape": "hollow_box", "block": "cobblestone", "width": "=size", "length": "=size", "height": 4 },
                { "type": "build", "shape": "single", "block": "chest", "at": "inside" },
            ],
        }),
        json!({
            "format": 1,
            "name": "gather_eggs",
            "doc": "Pick up an egg a chicken laid.",
            "steps": [{ "type": "script", "ensures": { "has": "egg" }, "do": ["pickup"] }],
        }),
    ]
});

fn read(raw: &Value) -> Pattern {
    serde_json::from_value(raw.clone()).unwrap_or_else(|error| panic!("{}: {error}", raw["name"]))
}

static PATTERNS: Lazy<IndexMap<String, Pattern>> = Lazy::new(|| {
    let mut patterns = LIBRARY.patterns.clone();
    for fixture in FIXTURES.iter() {
        let pattern = read(fixture);
        patterns.insert(pattern.name.clone(), pattern);
    }
    patterns
});

fn known(name: &str) -> &'static Pattern {
    PATTERNS.get(name).unwrap_or_else(|| panic!("{name} is a known pattern"))
}

/** A pattern as the JSON it was read from, to be written over: `{ ...pattern }`. */
fn raw(name: &str) -> Value {
    json!(known(name))
}

/** `{ ...pattern, ...over }`: a key given as null is taken out, as one given `undefined` is to the checker. */
fn with(pattern: Value, over: Value) -> Value {
    let mut pattern = pattern;
    for (key, value) in over.as_object().expect("an object") {
        if value.is_null() {
            pattern.as_object_mut().unwrap().shift_remove(key);
        } else {
            pattern[key] = value.clone();
        }
    }
    pattern
}

fn messages_in(raw: &Value, library: Option<&IndexMap<String, Pattern>>) -> Vec<String> {
    check_pattern(raw, &CheckContext { data: data(), library }).into_iter().map(|problem| format!("{}: {}", problem.path, problem.message)).collect()
}

fn messages(raw: &Value) -> Vec<String> {
    messages_in(raw, Some(&PATTERNS))
}

fn first(lines: &[String]) -> &str {
    lines.first().map_or("", String::as_str)
}

fn assert_match(text: &str, pattern: &str) {
    assert!(Regex::new(pattern).unwrap().is_match(text), "{text:?} does not match /{pattern}/");
}

fn args_of(args: Value) -> IndexMap<String, Arg> {
    serde_json::from_value(args).expect("arguments")
}

fn call(pattern: &Pattern, args: Value, direction: Option<Facing>, exact: bool) -> Expansion {
    let resolve = |request: &TaskRequest, places: &[String]| resolve_task(request, &ValidationContext { known_places: places.to_vec(), has_room: true, ..ValidationContext::new(data(), &BLANK_WORLD, Some("louis")) });
    expand(pattern, &args_of(args), &ExpandContext { data: data(), library: &PATTERNS, at: None, direction, exact, terrain: None, resolve: &resolve, places: Vec::new(), clock: None }, 0)
}

fn turn_of(tasks: Value) -> Turn {
    serde_json::from_value(json!({ "queue": "replace", "tasks": tasks, "stance": "keep", "remember": [], "reply": "" })).expect("a turn")
}

/** A turn of these tasks, validated in a game: the player is louis, no place is known, no room was dug. */
fn validate(tasks: Value, game: &FakeGame, patterns: Option<&IndexMap<String, Pattern>>) -> Validation {
    validate_turn(&turn_of(tasks), &ValidationContext { patterns, ..ValidationContext::new(data(), game, Some("louis")) })
}

fn errors_of(validation: &Validation) -> Vec<String> {
    validation.as_ref().err().map(|refused| refused.errors.clone()).unwrap_or_default()
}

fn kinds(tasks: &[Task]) -> Vec<&'static str> {
    tasks.iter().map(Task::kind).collect()
}

fn build_of(task: &Task) -> &vocab::BuildTask {
    match &task.work {
        Work::Build(build) => build,
        other => panic!("a {} where a build was expected", other.kind()),
    }
}

fn do_task(pattern: &str, args: Value, direction: Option<&str>, site: Option<&str>) -> Value {
    json!({ "type": "do", "pattern": pattern, "args": args, "at": null, "direction": direction, "site": site, "terrain": null })
}

struct Setup {
    game: Rc<FakeGame>,
    places: Rc<FakePlaces>,
    executor: Rc<Engine>,
    outcomes: Rc<RefCell<Vec<String>>>,
    saved: Rc<RefCell<Vec<ExecutorState>>>,
}

/** An engine over a fake game. Inside a `LocalSet` (see `local`): the engine starts its watch when it is made. */
fn setup() -> Setup {
    let game = Rc::new(FakeGame::new());
    let outcomes: Rc<RefCell<Vec<String>>> = Rc::default();
    let saved: Rc<RefCell<Vec<ExecutorState>>> = Rc::default();
    let places = Rc::new(FakePlaces::default());
    let (finished, persisted) = (outcomes.clone(), saved.clone());
    let executor = Engine::new(EngineDeps {
        data: shared_data(),
        world: game.clone(),
        skills: game.clone(),
        places: places.clone(),
        rooms: Rc::new(FakeRooms::default()),
        containers: Rc::new(FakeContainers::default()),
        seed: None,
        emit: Rc::new(move |event| {
            if let ExecutorEvent::TaskFinished { report, .. } = event {
                finished.borrow_mut().push(match report {
                    TaskReport::Done { .. } => "done".to_string(),
                    TaskReport::Blocked { reason, subject, detail, .. } => format!("blocked {} {subject} {detail}", reason.as_str()),
                });
            }
        }),
        persist: Rc::new(move |state| persisted.borrow_mut().push(state)),
        sleep: Some(no_wait()),
        now: None,
    });
    Setup { game, places, executor, outcomes, saved }
}

fn block_at(game: &FakeGame, x: i64, y: i64, z: i64) -> String {
    game.block_at(Position { x, y, z }).unwrap_or_default()
}

fn only_builds(tasks: Vec<Task>) -> Vec<Task> {
    tasks.into_iter().filter(|task| task.kind() == "build").collect()
}

const NORTH: Option<Facing> = Some(Facing::North);

#[test]
fn a_file_that_is_not_shaped_as_a_pattern_is_not_there_for_the_others_to_call() {
    let folder = std::env::temp_dir().join(format!("patterns-{}", std::process::id()));
    std::fs::create_dir_all(&folder).expect("a folder to write in");
    // Read first, by its name: it calls the one whose file holds no steps.
    std::fs::write(folder.join("a_caller.json"), json!({ "format": 1, "name": "caller", "doc": "Calls a pattern whose file is broken.", "steps": [{ "type": "do", "pattern": "broken" }] }).to_string()).unwrap();
    std::fs::write(folder.join("z_broken.json"), json!({ "format": 1, "name": "broken", "doc": "No steps." }).to_string()).unwrap();
    std::fs::write(folder.join("tools.json"), json!({ "format": 1, "name": "tools", "doc": "A pickaxe.", "steps": [{ "type": "obtain", "item": "wooden_pickaxe", "count": 1 }] }).to_string()).unwrap();
    let loaded = load_library(&folder, data());
    std::fs::remove_dir_all(&folder).expect("the folder is taken away");
    assert_eq!(loaded.patterns.keys().collect::<Vec<_>>(), ["tools"]);
    assert_eq!(
        json!(loaded.rejected.iter().map(|rejected| json!({ "file": rejected.file, "problems": rejected.problems.iter().map(|problem| json!({ "path": problem.path, "message": problem.message })).collect::<Vec<_>>() })).collect::<Vec<_>>()),
        json!([
            { "file": "a_caller.json", "problems": [{ "path": "/steps/0/pattern", "message": "\"broken\" is not a known pattern (known: caller, tools)" }] },
            { "file": "z_broken.json", "problems": [{ "path": "/steps", "message": "Expected required property" }] },
        ]),
    );
}

#[test]
fn a_name_every_object_answers_to_is_no_parameter_no_structure_and_no_mark_of_a_pattern() {
    let wrong = call(known("pen"), json!({ "constructor": 5 }), None, false);
    assert_eq!(wrong.err().unwrap_or_default().into_iter().map(|error| error.message).collect::<Vec<_>>(), ["\"pen\" has no parameter \"constructor\" (it has: width, length)."]);
    assert_eq!(evaluate(&Expr::from("=constructor"), &Env::from([("size".to_string(), EnvValue::Number(6))])), Err("\"constructor\" is not a parameter in \"constructor\"".to_string()));
    let coop = raw("pen");
    assert_eq!(messages(&with(coop, json!({ "steps": [{ "type": "structure", "name": "pen" }, { "type": "structure", "name": "constructor" }] }))), ["/steps/1/name: \"constructor\" is not a structure of this pattern (structures: pen)"]);
    // A mark may be called so: it is the first of its name.
    let post: IndexMap<String, Structure> = serde_json::from_value(json!({ "post": { "boxes": [{ "block": "cobblestone", "from": [0, 0, 0], "to": [0, 0, 0] }], "marks": { "constructor": [0, 0, 0] } } })).expect("a structure");
    let marked = lay_out(&post, &Env::new());
    assert_eq!((marked.problems, marked.marks.keys().map(String::as_str).collect::<Vec<_>>()), (vec![], vec!["constructor"]));
}

#[test]
fn every_pattern_of_the_library_passes_the_checker_and_so_do_the_fixtures() {
    assert_eq!(LIBRARY.rejected, vec![]);
    assert_eq!(LIBRARY.patterns.keys().collect::<Vec<_>>(), ["fell_and_replant", "field", "giant_tree", "nether_portal", "pen"]);
    for fixture in FIXTURES.iter() {
        assert_eq!(messages(fixture), Vec::<String>::new(), "{}", fixture["name"]);
    }
    assert_match(&catalogue(&LIBRARY.patterns)[4], r"^pen \(width 3-15, default 5; length 3-15, default 5\): ");
    assert_eq!(
        examples(&LIBRARY.patterns, EXAMPLES_SHOWN)[3],
        "Player: \"build a pen 5 by 7\"\n{\"queue\":\"replace\",\"tasks\":[{\"type\":\"do\",\"pattern\":\"pen\",\"args\":{\"width\":5,\"length\":7},\"at\":null,\"direction\":null,\"site\":null,\"terrain\":null}],\"stance\":\"keep\",\"remember\":[],\"reply\":\"On it.\"}",
    );
}

/** The halves of this test that only read `expand` are in expand.rs. */
#[test]
fn a_choice_parameter_a_name_from_a_list_written_param_where_a_block_goes() {
    let field = raw("field");
    assert_match(
        &catalogue(&LIBRARY.patterns)[1],
        r"^field \(crop one of wheat\|carrots\|potatoes\|beetroots\|melons\|pumpkins\|sugar_cane\|cocoa\|bamboo\|cactus\|sweet_berries\|sapling\|brown_mushroom\|red_mushroom\|glow_berries\|nether_wart, default wheat; width 2-15, default 5; length 2-15, default 5; irrigate true\|false, default true\): ",
    );
    let crops = |args: Value| -> Vec<String> {
        match call(known("field"), args, None, false) {
            Err(errors) => errors.into_iter().map(|error| error.message).collect(),
            Ok(expansion) => expansion.tasks.first().map(build_of).map(|build| format!("{} {}", build.block.as_deref().unwrap_or("null"), json!(build.shape))).into_iter().collect(),
        }
    };
    assert_eq!(crops(json!({})), ["wheat {\"kind\":\"floor\",\"width\":5,\"length\":5}"]);
    // Said the way a player says it.
    assert_eq!(crops(json!({ "crop": "Carrots", "width": 3 })), ["carrots {\"kind\":\"floor\",\"width\":3,\"length\":5}"]);
    assert_eq!(
        crops(json!({ "crop": "kelp" })),
        ["\"crop\" of \"field\" is one of wheat, carrots, potatoes, beetroots, melons, pumpkins, sugar_cane, cocoa, bamboo, cactus, sweet_berries, sapling, brown_mushroom, red_mushroom, glow_berries, nether_wart, not \"kelp\"."]
    );
    assert_eq!(crops(json!({ "width": "wide" })), ["\"width\" of \"field\" is a number from 2 to 15, not \"wide\"."]);

    // The checker: the default is a choice, a choice is something of the game, a choice is not a number.
    let with_crop = |params: Value, block: &str| {
        messages(&with(field.clone(), json!({ "exampleArgs": null, "params": params, "structures": { "field": { "boxes": [{ "block": block, "from": [0, 0, 0], "to": [2, 0, 2] }] } }, "steps": [{ "type": "structure", "name": "field" }] })))
    };
    assert_eq!(with_crop(json!({ "crop": { "default": "melon", "choices": ["wheat", "carrots"] } }), "=crop"), ["/params/crop/default: \"melon\" is not one of the choices (wheat, carrots)"]);
    // What the example is shown with is checked like the arguments of a call.
    assert_eq!(
        messages(&with(field.clone(), json!({ "exampleArgs": { "crop": "kelp", "width": 5 } }))),
        ["/exampleArgs: \"crop\" of \"field\" is one of wheat, carrots, potatoes, beetroots, melons, pumpkins, sugar_cane, cocoa, bamboo, cactus, sweet_berries, sapling, brown_mushroom, red_mushroom, glow_berries, nether_wart, not \"kelp\"."]
    );
    assert_match(first(&with_crop(json!({ "crop": { "default": "wheat", "choices": ["wheat", "carots"] } }), "=crop")), r#"^/params/crop/choices/1: "carots" is neither a block, an item nor an animal that is kept\. Closest names: carrot"#);
    assert_eq!(
        first(&with_crop(json!({ "crop": { "default": "wheat", "choices": ["wheat", "carrots"] } }), "=kind")),
        "/structures/field/boxes/0/block: \"=kind\" names no choice parameter: a block is written as its name, or \"=param\" for a parameter with \"choices\""
    );
    assert_match(first(&messages(&with(field.clone(), json!({ "steps": [{ "type": "obtain", "item": "torch", "count": "=crop + 1" }] })))), r#""crop" is a choice \(here "wheat"\), not a number"#);

    // The model sees the choices, and nothing else gets through.
    let schema = turn_schema_for(LIBRARY.patterns.values().map(PatternSignature::from));
    let turn = |args: Value| parse_as::<Turn>(&schema, &json!({ "queue": "replace", "tasks": [do_task("field", args, None, None)], "stance": "keep", "remember": [], "reply": "" }).to_string());
    assert!(turn(json!({ "crop": "potatoes", "width": null, "length": 7, "irrigate": null })).is_ok());
    assert!(turn(json!({ "crop": "kelp", "width": null, "length": null, "irrigate": null })).is_err());
    assert!(turn(json!({ "crop": 5, "width": null, "length": null, "irrigate": null })).is_err());
}

/** The halves of this test that only read `expand` are in expand.rs. */
#[test]
fn a_flag_parameter_true_or_false_written_param_where_a_task_takes_one() {
    let shape = |args: Value| -> String {
        match call(known("field"), args, None, false) {
            Err(errors) => errors.into_iter().map(|error| error.message).collect::<Vec<_>>().join(" "),
            Ok(expansion) => expansion.tasks.first().map(|task| json!(build_of(task).shape).to_string()).unwrap_or_default(),
        }
    };
    assert_eq!(shape(json!({ "irrigate": false })), "{\"kind\":\"floor\",\"width\":5,\"length\":5,\"dry\":true}");
    // A small model writes a no in many ways.
    assert_eq!(shape(json!({ "irrigate": "no" })), "{\"kind\":\"floor\",\"width\":5,\"length\":5,\"dry\":true}");
    assert_eq!(shape(json!({ "irrigate": 1 })), "{\"kind\":\"floor\",\"width\":5,\"length\":5}");
    assert_eq!(shape(json!({ "irrigate": "maybe" })), "\"irrigate\" of \"field\" is true or false, not \"maybe\".");
    assert_eq!(shape(json!({ "width": true })), "\"width\" of \"field\" is a number from 2 to 15, not true.");
    // A flag is no number.
    assert_match(first(&messages(&with(raw("field"), json!({ "steps": [{ "type": "obtain", "item": "torch", "count": "=irrigate + 1" }] })))), r#""irrigate" is a flag \(here true\), not a number"#);
    // Dry, tilled earth gets no water; sugar cane gets its channels all the same.
    let blocks = |crop: &str| -> Vec<String> {
        shape_cells(&Shape::Floor { width: 5, length: 5, dry: true }, &Frame { origin: Position { x: 0, y: 64, z: 0 }, facing: Facing::North }, crop, true).into_iter().map(|cell| cell.block).collect()
    };
    assert!(!blocks("wheat").contains(&"water".to_string()));
    assert!(blocks("sugar_cane").contains(&"water".to_string()));
}

#[tokio::test]
async fn a_field_of_carrots_built_tilled_sown_and_watered_in_its_middle() {
    local(async {
        let Setup { game, executor, outcomes, .. } = setup();
        game.ground_level.set(Some(64));
        game.set_inv(&[("carrot", 8), ("water_bucket", 1), ("wooden_hoe", 1), ("stone_pickaxe", 1), ("dirt", 9), ("stick", 2), ("crafting_table", 1)]);
        let expansion = call(known("field"), json!({ "crop": "carrots", "width": 3, "length": 3 }), NORTH, false).expect("the field expands");
        executor.submit(SubmitMode::Replace, expansion.tasks).await;
        executor.settled().await;
        assert_eq!(*outcomes.borrow(), ["done"]);
        // Facing north from 0,64,0: three by three from z -1 to -3, the water in the middle at z -2.
        assert_eq!(block_at(&game, 0, 63, -2), "water");
        assert_eq!(block_at(&game, 1, 63, -3), "farmland");
        assert_eq!(block_at(&game, 1, 64, -3), "carrots");
        assert_eq!(block_at(&game, -1, 64, -1), "carrots");
    })
    .await;
}

#[test]
fn the_checker_says_where_and_what() {
    let coop = raw("pen");
    let pen = json!({ "type": "structure", "name": "pen" });
    let steps = |steps: Value| messages(&with(coop.clone(), json!({ "steps": steps })));
    // A step is a task of a turn: same kinds, same fields, same messages.
    assert_match(first(&steps(json!([pen, { "type": "dance" }]))), r#"^/steps/1/type: "dance" is not a kind of step; it is one of: obtain, give, store, come, goto, mark, locate, explore, search, breed, herd, build, do, dig, structure, script$"#);
    assert_match(first(&steps(json!([pen, { "type": "obtain", "item": "wheat_seeds", "amount": 4 }]))), r#"^/steps/1/amount: Unexpected property \(a "obtain" has exactly these fields: type, item, count\)$"#);
    assert_match(first(&steps(json!([pen, { "type": "obtain", "item": "wheat_seeds", "count": "four" }]))), r"^/steps/1/count: ");
    assert_match(first(&steps(json!([pen, { "type": "obtain", "item": "weat_seeds" }]))), r#"^/steps/1: "weat_seeds" is not an item\. Closest names: wheat_seeds"#);
    assert_match(first(&steps(json!([pen, { "type": "obtain", "item": "bedrock" }]))), r#"^/steps/1: I have no way to obtain "bedrock""#);
    assert_match(first(&steps(json!([pen, { "type": "build", "shape": "wall", "block": "cobblestone", "width": 5 }]))), r#"^/steps/1: a wall needs "height""#);
    assert_eq!(steps(json!([pen, { "type": "obtain", "item": "wheat_seeds", "count": "=width - 3" }])), ["/steps/1: count for \"wheat_seeds\" must be at least 1. with {\"width\":3,\"length\":3}"]);

    // Names: blocks, structures, marks, patterns, parameters.
    assert_match(
        first(&messages(&with(coop.clone(), json!({ "structures": { "pen": { "boxes": [{ "block": "oak_fense", "from": [0, 0, 0], "to": [1, 0, 0] }] } }, "steps": [pen] })))),
        r#"^/structures/pen/boxes/0/block: "oak_fense" is not a block\. Closest blocks: oak_fence"#,
    );
    assert_eq!(steps(json!([{ "type": "structure", "name": "barn" }]))[..1], ["/structures/pen: no step builds this structure: add {\"type\":\"structure\",\"name\":\"pen\"} to the steps"]);
    assert_eq!(steps(json!([pen, { "type": "goto", "place": "@door" }])), ["/steps/1/place: \"door\" is not a mark of this pattern (marks: gate, center)"]);
    assert_match(first(&steps(json!([{ "type": "goto", "place": "@gate" }, pen]))), r#"^/steps/0: I do not know a place called "pen.gate""#);
    assert_eq!(steps(json!([pen, { "type": "do", "pattern": "lookout", "args": { "height": 3 } }])), ["/steps/1: in \"lookout\", /args: \"lookout\" has no parameter \"height\" (it has none)."]);
    assert_match(first(&steps(json!([pen, { "type": "do", "pattern": "pigsty" }]))), r#"^/steps/1/pattern: "pigsty" is not a known pattern \(known: "#);
    assert_eq!(steps(json!([pen, { "type": "do", "pattern": "pen" }])), ["/steps: the pattern ends up calling itself: pen > pen"]);

    // Scripts.
    assert_match(first(&steps(json!([pen, { "type": "script", "ensures": { "has": "egg" }, "do": ["dance wildly"] }]))), r#"^/steps/1/do/0: "dance" is not a brick\. Bricks: goto, "#);
    assert_match(first(&steps(json!([pen, { "type": "script", "do": ["pickup"] }]))), r#"^/steps/1/ensures: .* \(a "script" has exactly these fields: type, ensures, do\)$"#);
    assert_eq!(
        steps(json!([{ "type": "script", "ensures": { "block": "@gate", "is": ["oak_fence_gate"] }, "do": ["activate @gate"] }, pen])),
        [
            "/steps/0/ensures/block: \"gate\" is known only once a structure is built: put a \"structure\" step before",
            "/steps/0/do/0: \"gate\" is known only once a structure is built: put a \"structure\" step before",
        ]
    );

    // Sizes: cells to dig out count as work too, 40 by 40 is 1600 cells.
    assert_eq!(
        messages(&with(coop.clone(), json!({ "params": { "width": { "default": 5, "min": 3, "max": 40 }, "length": { "default": 5, "min": 3, "max": 40 } } }))),
        [
            "/structures/pen: 1600 cells with {\"width\":40,\"length\":40}: the bot takes on 600 at most",
            "/structures/pen: reaches further than 32 blocks from the builder with {\"width\":40,\"length\":40}",
        ]
    );
    assert_eq!(
        messages(&with(raw("lookout"), json!({ "structures": { "tower": { "legend": { "S": "cobblestone" }, "layers": [["SS", "S?S"]] } } }))),
        ["/structures/tower/layers/0/1: this row is 3 wide, the first row of the layer is 2 wide", "/structures/tower/layers/0/1: \"?\" is not in the legend"]
    );
}

#[test]
fn the_turn_schema_knows_each_pattern_its_name_its_parameters_their_range() {
    let schema = turn_schema_for(LIBRARY.patterns.values().map(PatternSignature::from));
    let answer = |task: Value| parse_as::<Turn>(&schema, &json!({ "queue": "replace", "tasks": [task], "stance": "keep", "remember": [], "reply": "" }).to_string());
    let error = |task: Value| answer(task).err().unwrap_or_default();
    let coop = json!({ "type": "do", "pattern": "pen", "args": { "width": 7, "length": 5 }, "at": null, "direction": null, "site": null, "terrain": null });
    assert_match(&error(with(coop.clone(), json!({ "site": "anywhere" }))), r"^/tasks/0/site: ");
    assert!(answer(coop.clone()).is_ok());
    assert!(answer(with(coop.clone(), json!({ "args": { "width": null, "length": null } }))).is_ok());
    assert_match(&error(with(coop.clone(), json!({ "pattern": "pigsty" }))), r#"^/tasks/0/pattern: "pigsty" is not allowed here; it is one of: fell_and_replant, field, giant_tree, nether_portal, pen$"#);
    assert_match(&error(with(coop.clone(), json!({ "args": { "width": 20, "length": 5 } }))), r"^/tasks/0/args/width: ");
    assert_match(&error(with(coop.clone(), json!({ "args": { "width": 5, "length": 5, "size": 3 } }))), r"^/tasks/0/args/size: Unexpected property");
    assert_match(&error(with(coop, json!({ "args": {} }))), r"^/tasks/0/args/(width|length): ");
    assert_match(&error(json!({ "type": "fly" })), r#"^/tasks/0/type: "fly" is not allowed here; it is one of: obtain, give, "#);
    assert_match(&error(json!({ "type": "obtain", "item": "torch" })), r#"^/tasks/0/count: .* \(a "obtain" has exactly these fields: type, item, count\)$"#);
}

#[test]
fn the_model_asks_for_a_pattern_by_name_in_a_turn() {
    let game = FakeGame::new();
    let ask = |pattern: &str, args: Value| validate(json!([do_task(pattern, args, Some("north"), None), { "type": "goto", "place": "pen.center" }]), &game, Some(&LIBRARY.patterns));
    let fine = ask(" Pen ", json!({ "width": 7, "length": 5 })).expect("the pen is fine");
    assert_eq!(kinds(&fine.tasks), ["build", "goto"]);
    let unknown = ask("pigsty", json!({}));
    assert_eq!(errors_of(&unknown)[..1], ["I know no pattern called \"pigsty\". Patterns: fell_and_replant, field, giant_tree, nether_portal, pen."]);
}

#[test]
fn a_pattern_goes_beside_the_shelter_built_earlier_in_the_same_turn() {
    let build = |shape: &str, block: &str, at: Option<&str>| {
        let size = |size: i64| if shape == "single" { Value::Null } else { json!(size) };
        json!({ "type": "build", "shape": shape, "block": block, "width": size(5), "length": size(5), "height": size(4), "at": at, "direction": null, "boxes": [] })
    };
    let field = json!({ "type": "do", "pattern": "field", "args": { "crop": "wheat", "width": 3, "length": 3, "irrigate": null }, "at": "outside", "direction": null, "site": null, "terrain": null });
    let validation = validate(json!([build("hollow_box", "cobblestone", None), build("single", "chest", Some("inside")), field]), &FakeGame::new(), Some(&LIBRARY.patterns));
    assert_eq!(validation.as_ref().map(|valid| kinds(&valid.tasks)).map_err(|refused| refused.errors.clone()), Ok(vec!["build", "build", "build"]));
}

/** The half of this test that reads `expand` is in expand.rs. */
#[test]
fn trees_felled_to_be_sown_back_the_pattern_says_so_on_its_obtain_which_the_model_does_not_write() {
    let request: TaskRequest = serde_json::from_value(json!({ "type": "obtain", "item": "wood", "count": 8 })).unwrap();
    let plain = resolve_task(&request, &ValidationContext::new(data(), &FakeGame::new(), Some("louis")));
    assert!(matches!(plain, Ok(Task { work: Work::Obtain(ref obtain), .. }) if obtain.trees.is_none()), "{plain:?}");
}

#[test]
fn a_refused_obtain_says_what_to_ask_for_instead() {
    let game = FakeGame::new();
    let nothing: IndexMap<String, Pattern> = IndexMap::new();
    let refusal = |item: &str, taught: &IndexMap<String, Pattern>| -> Option<String> { errors_of(&validate(json!([{ "type": "obtain", "item": item, "count": 1 }]), &game, Some(taught))).into_iter().next() };
    // An ingredient asked for in place of the thing made of it.
    assert_eq!(
        refusal("iron_ore", &PATTERNS).as_deref(),
        Some(
            "I have no way to obtain \"iron_ore\": it is a block in the ground, and mining it gives raw_iron, not the block. Do not ask for what a thing is made of: ask for the finished thing the player wants (the tool, the armor, the ingot), in one \"obtain\", and the mining and smelting are worked out for you."
        ),
    );
    // Something a pattern is there for.
    assert_eq!(refusal("egg", &PATTERNS).as_deref(), Some("I have no way to obtain \"egg\" with \"obtain\", but the pattern \"gather_eggs\" gets it: use {\"type\":\"do\",\"pattern\":\"gather_eggs\",...} instead."));
    assert_match(&refusal("egg", &nothing).unwrap_or_default(), r#"^I have no way to obtain "egg": it does not come from crafting, mining, hunting or smelting .* tell the player it cannot be done\.$"#);
    // Milk is a line of the knowledge table, not a pattern: a bucket used on a cow.
    assert_eq!(refusal("milk_bucket", &PATTERNS), None);
    // Something that simply cannot be had.
    assert_match(&refusal("bedrock", &PATTERNS).unwrap_or_default(), r#"^I have no way to obtain "bedrock": .* tell the player it cannot be done\.$"#);
    assert_eq!(refusal("iron_pickaxe", &PATTERNS), None);
}

#[test]
fn what_the_place_refuses_is_said_before_the_pattern_is_promised_daylight_for_mushrooms() {
    let ask = |game: &FakeGame| validate(json!([do_task("field", json!({ "crop": "brown_mushroom", "width": 3, "length": 3, "irrigate": null }), Some("north"), None)]), game, Some(&LIBRARY.patterns));
    let day = FakeGame::new();
    day.ground_level.set(Some(64));
    day.set_inv(&[("brown_mushroom", 4)]);
    day.ambient.set(15);
    assert_match(first(&errors_of(&ask(&day))), r"^It is too bright there for brown_mushroom: ");
    let cave = FakeGame::new();
    cave.ground_level.set(Some(64));
    cave.set_inv(&[("brown_mushroom", 4)]);
    assert!(ask(&cave).is_ok());
}

#[test]
fn right_on_a_spot_where_something_is_planted_refused_the_clear_spot_beside_it_offered() {
    let game = FakeGame::new();
    game.ground_level.set(Some(64));
    game.set_inv(&[("jungle_sapling", 4)]);
    let ask = |site: Option<&str>| validate(json!([do_task("giant_tree", json!({ "sapling": "jungle_sapling" }), Some("north"), site)]), &game, Some(&LIBRARY.patterns));
    assert!(ask(Some("exact")).is_ok());
    // A spruce sapling stands where the square would go.
    game.placed.borrow_mut().insert("0,64,-1".to_string(), "spruce_sapling".to_string());
    assert_match(first(&errors_of(&ask(Some("exact")))), r#"^Building "giant_tree" right there \("site":"exact"\) would tear out what is planted there \(spruce_sapling\)\. Leave "site" null"#);
    assert!(ask(None).is_ok());
}

#[tokio::test]
async fn a_giant_tree_four_saplings_of_the_wood_asked_for_in_a_square_on_demand_only() {
    local(async {
        let Setup { game, executor, outcomes, .. } = setup();
        game.ground_level.set(Some(64));
        // The bare ground of this world is no earth: what the saplings stand on is brought in, as for a plantation.
        game.set_inv(&[("spruce_sapling", 4), ("dirt", 4), ("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        let validation = validate(json!([do_task("giant_tree", json!({ "sapling": "spruce_sapling" }), Some("north"), None)]), &game, Some(&LIBRARY.patterns));
        assert_eq!(errors_of(&validation), Vec::<String>::new());
        executor.submit(SubmitMode::Replace, validation.unwrap().tasks).await;
        executor.settled().await;
        assert_eq!(*outcomes.borrow(), ["done"]);
        assert_eq!(game.placed.borrow().values().filter(|block| *block == "spruce_sapling").count(), 4);
    })
    .await;
}

#[tokio::test]
async fn a_family_in_a_pattern_the_variant_at_hand_and_the_same_wood_all_through() {
    local(async {
        async fn build(inventory: &[(&str, i64)]) -> (Rc<FakeGame>, Vec<String>) {
            let Setup { game, executor, outcomes, .. } = setup();
            game.ground_level.set(Some(64));
            game.set_inv(inventory);
            let validation = validate(json!([do_task("pen", json!({ "width": 3, "length": 3 }), Some("north"), None)]), &game, Some(&PATTERNS)).expect("the pen is fine");
            executor.submit(SubmitMode::Replace, only_builds(validation.tasks)).await;
            executor.settled().await;
            let outcomes = outcomes.borrow().clone();
            (game, outcomes)
        }
        // Birch fences in the bags: the pen is birch, and so is its gate, though no gate is carried.
        let (birch, outcomes) = build(&[("birch_fence", 7), ("birch_planks", 8), ("stick", 8), ("crafting_table", 1)]).await;
        assert_eq!(outcomes, ["done"]);
        assert_eq!(block_at(&birch, 1, 64, -3), "birch_fence");
        assert_eq!(block_at(&birch, 0, 64, -1), "birch_fence_gate");
        // Nothing at hand: the first of the family, as before.
        let (oak, _) = build(&[("oak_fence", 7), ("oak_fence_gate", 1)]).await;
        assert_eq!(block_at(&oak, 1, 64, -3), "oak_fence");
        assert_eq!(block_at(&oak, 0, 64, -1), "oak_fence_gate");
    })
    .await;
}

#[test]
fn a_family_asked_for_by_the_model_what_is_carried_decides() {
    let tasks = |inventory: &[(&str, i64)], request: Value| -> Vec<Task> {
        let game = FakeGame::new();
        game.set_inv(inventory);
        validate(json!([request]), &game, Some(&LIBRARY.patterns)).expect("the turn is fine").tasks
    };
    let obtained = |task: &Task| match &task.work {
        Work::Obtain(obtain) => obtain.items.clone(),
        _ => Vec::new(),
    };
    let single = json!({ "type": "build", "shape": "single", "block": "bed", "width": null, "length": null, "height": null, "at": null, "direction": null, "boxes": [] });
    let gray = tasks(&[("gray_wool", 3), ("oak_planks", 3), ("crafting_table", 1)], single.clone());
    assert_eq!(build_of(&gray[0]).block.as_deref(), Some("gray_bed"));
    let white = tasks(&[], single);
    assert_eq!(build_of(&white[0]).block.as_deref(), Some("white_bed"));
    // To hold rather than to place: every bed is acceptable, the planner takes the cheapest when it gets there.
    let any = tasks(&[], json!({ "type": "obtain", "item": "bed", "count": 1 }));
    assert_eq!(obtained(&any[0]).len(), 16);
    // A colour that was asked for is kept, whatever is carried.
    let asked = tasks(&[("gray_wool", 3)], json!({ "type": "obtain", "item": "white_bed", "count": 1 }));
    assert_eq!(obtained(&asked[0]), ["white_bed"]);
}

#[tokio::test]
async fn built_in_the_game_the_blocks_are_there_and_the_marks_are_places() {
    local(async {
        let Setup { game, executor, places, outcomes, .. } = setup();
        game.ground_level.set(Some(64));
        game.set_inv(&[("oak_fence", 7), ("oak_fence_gate", 1)]);
        let expansion = call(known("pen"), json!({ "width": 3, "length": 3 }), NORTH, false).expect("the pen expands");
        executor.submit(SubmitMode::Replace, expansion.tasks).await;
        executor.settled().await;
        assert_eq!(*outcomes.borrow(), ["done"]);
        // Facing north from 0,64,0: the gate is right in front, the pen behind it.
        assert_eq!(places.at("pen.gate"), Some(Position { x: 0, y: 64, z: -1 }));
        assert_eq!(block_at(&game, 0, 64, -1), "oak_fence_gate");
        assert_eq!(block_at(&game, 1, 64, -3), "oak_fence");
        assert_eq!(block_at(&game, 0, 64, -2), "air");
        assert_eq!(game.inv.borrow().get("oak_fence"), None);
    })
    .await;
}

#[tokio::test]
async fn structures_built_one_after_the_other_line_up_even_when_the_bot_has_moved_in_between() {
    local(async {
        let Setup { game, executor, outcomes, .. } = setup();
        game.ground_level.set(Some(64));
        // More planks than the roof takes: the engine makes itself a tool on the way.
        game.set_inv(&[("cobblestone", 8), ("oak_fence", 4), ("dirt", 2), ("oak_planks", 24), ("stone_pickaxe", 1)]);
        // Checked against what is carried, as a turn is: the family names become oak.
        let mut tasks = call(known("roofed_well"), json!({}), NORTH, false).expect("the well expands").tasks;
        // Walk away between the first structure and the others: the frame must not follow the bot.
        tasks.insert(1, Task { work: Work::Mark(vocab::MarkTask { place: "start".to_string() }), purpose: None });
        executor.submit(SubmitMode::Replace, tasks).await;
        executor.settled().await;
        assert_eq!(*outcomes.borrow(), ["done", "done", "done", "done", "done", "done"]);
        // Ring around 0,64,-2; roof two above; the scaffold under the roof is gone.
        assert_eq!(block_at(&game, 1, 64, -1), "cobblestone");
        assert_eq!(block_at(&game, 1, 65, -1), "oak_fence");
        assert_eq!(block_at(&game, 0, 66, -2), "oak_planks");
        assert_eq!(block_at(&game, 0, 65, -2), "air");
        assert_eq!(block_at(&game, 0, 64, -2), "air");
    })
    .await;
}

#[tokio::test]
async fn two_patterns_asked_from_the_same_spot_do_not_land_on_one_another() {
    local(async {
        let Setup { game, executor, places, outcomes, .. } = setup();
        game.ground_level.set(Some(64));
        game.set_inv(&[("oak_fence", 15), ("oak_fence_gate", 1), ("cobblestone", 33), ("torch", 4)]);
        let coop = call(known("pen"), json!({}), NORTH, false).expect("the pen expands");
        let tower = call(known("lookout"), json!({}), NORTH, false).expect("the lookout expands");
        let mut tasks = vec![coop.tasks[0].clone()];
        tasks.extend(tower.tasks);
        executor.submit(SubmitMode::Replace, tasks).await;
        executor.settled().await;
        assert_eq!(*outcomes.borrow(), ["done", "done"]);
        // The pen is where it was put: x -2..2, z -5..-1.
        assert_eq!(block_at(&game, 0, 64, -1), "oak_fence_gate");
        assert_eq!(block_at(&game, -2, 64, -5), "oak_fence");
        assert_eq!(block_at(&game, 0, 64, -3), "air");
        // The tower is whole, somewhere else, and not touching the pen.
        let top = places.at("lookout.top").expect("the top of the lookout is a place");
        assert_eq!(block_at(&game, top.x - 1, 64, top.z - 1), "cobblestone");
        assert_eq!(block_at(&game, top.x, 67, top.z), "cobblestone");
        let apart = top.x - 1 > 3 || top.x + 1 < -3 || top.z - 1 > 0 || top.z + 1 < -6;
        assert!(apart, "tower at {},{} touches the pen", top.x, top.z);
    })
    .await;
}

#[tokio::test]
async fn asked_for_right_there_what_stands_in_the_way_is_removed_and_the_pattern_is_built_on_the_spot() {
    local(async {
        async fn build(exact: bool) -> (Rc<FakeGame>, Option<Position>, Vec<String>) {
            let Setup { game, executor, places, outcomes, .. } = setup();
            game.ground_level.set(Some(64));
            game.set_inv(&[("oak_fence", 15), ("oak_fence_gate", 1), ("stone_pickaxe", 1)]);
            for key in ["0,64,-2", "0,65,-2", "1,64,-3"] {
                game.placed.borrow_mut().insert(key.to_string(), "mossy_cobblestone".to_string());
            }
            let expansion = call(known("pen"), json!({}), NORTH, exact).expect("the pen expands");
            executor.submit(SubmitMode::Replace, only_builds(expansion.tasks)).await;
            executor.settled().await;
            let outcomes = outcomes.borrow().clone();
            (game, places.at("pen.gate"), outcomes)
        }

        // The usual way: the pen goes beside what is there, which is left alone.
        let (game, gate, outcomes) = build(false).await;
        assert_eq!(outcomes, ["done"]);
        assert_ne!(gate, Some(Position { x: 0, y: 64, z: -1 }));
        assert_eq!(block_at(&game, 0, 64, -2), "mossy_cobblestone");

        // Right there: room is made first, then the pen is built where it was asked.
        let (game, gate, outcomes) = build(true).await;
        assert_eq!(outcomes, ["done", "done"]);
        assert_eq!(gate, Some(Position { x: 0, y: 64, z: -1 }));
        assert_eq!(block_at(&game, 0, 64, -2), "air");
        assert_eq!(block_at(&game, 0, 65, -2), "air");
        assert_eq!(block_at(&game, 1, 64, -3), "air");
        assert_eq!(block_at(&game, 2, 64, -5), "oak_fence");
    })
    .await;
}

#[test]
fn too_much_to_remove_refused_before_anything_is_said_with_the_count() {
    // Something wide and tall, most of it empty: a low wall with a post, twelve by twelve, four high.
    let plaza = json!({
        "format": 1,
        "name": "plaza",
        "doc": "A low wall with a post.",
        "structures": { "wall": { "boxes": [{ "block": "cobblestone", "from": [0, 0, 0], "to": [11, 0, 0] }, { "block": "cobblestone", "from": [0, 0, 11], "to": [0, 3, 11] }] } },
        "steps": [{ "type": "structure", "name": "wall" }],
    });
    assert_eq!(messages(&plaza), Vec::<String>::new());
    let game = FakeGame::new();
    game.ground_level.set(Some(64));
    // Solid rock where it would go: x -5..6, z -12..-1, four levels.
    for x in -5..=6 {
        for z in -12..=-1 {
            for y in 64..=67 {
                game.placed.borrow_mut().insert(format!("{x},{y},{z}"), "stone".to_string());
            }
        }
    }
    let taught: IndexMap<String, Pattern> = IndexMap::from([("plaza".to_string(), read(&plaza))]);
    let ask = |site: Option<&str>| validate(json!([do_task("plaza", json!({}), Some("north"), site)]), &game, Some(&taught));
    // 12 x 12 x 4 cells of rock, less the 16 the wall and the post take themselves.
    assert_eq!(
        errors_of(&ask(Some("exact"))),
        ["Building \"plaza\" right there means changing 560 blocks of what is already there, and I stop at 200. Tell the player, and offer another spot or \"site\": null to use the nearest clear one."]
    );
    // The usual way has nothing to remove: it goes elsewhere.
    assert!(ask(None).is_ok());
}

#[tokio::test]
async fn a_script_is_played_until_what_it_ensures_holds_and_skipped_when_it_already_does() {
    local(async {
        /** A game where the bricks of a script do something: milking fills a bucket. */
        async fn run(inventory: &[(&str, i64)], interrupt: bool) -> (Rc<FakeGame>, Vec<String>) {
            let script = Task {
                work: Work::Script(ScriptTask {
                    label: "milk, step 2".to_string(),
                    ensures: ScriptGoal::Has { items: vec!["milk_bucket".to_string()], count: 2 },
                    bricks: vec!["hold bucket".to_string(), "useon bucket cow".to_string()],
                }),
                purpose: None,
            };
            let Setup { game, executor, outcomes, .. } = setup();
            let dairy: OnBrick = Rc::new(|game: &FakeGame, words: &[String]| {
                if words.first().map(String::as_str) == Some("useon") && game.count("bucket") > 0 {
                    let mut inv = game.inv.borrow_mut();
                    let left = inv.get("bucket").copied().unwrap_or(0) - 1;
                    if left == 0 {
                        inv.shift_remove("bucket");
                    } else {
                        inv.insert("bucket".to_string(), left);
                    }
                    *inv.entry("milk_bucket".to_string()).or_insert(0) += 1;
                }
            });
            *game.on_brick.borrow_mut() = Some(dairy);
            game.set_inv(inventory);
            if interrupt {
                game.interrupt_once.borrow_mut().insert("brick".to_string());
            }
            executor.submit(SubmitMode::Replace, vec![script]).await;
            executor.settled().await;
            let outcomes = outcomes.borrow().clone();
            (game, outcomes)
        }

        let (twice, outcomes) = run(&[("bucket", 2)], false).await;
        assert_eq!(outcomes, ["done"]);
        assert_eq!(*twice.played.borrow(), ["hold bucket", "useon bucket cow", "hold bucket", "useon bucket cow"]);
        assert_eq!(twice.count("milk_bucket"), 2);

        let (already, outcomes) = run(&[("milk_bucket", 2)], false).await;
        assert_eq!(outcomes, ["done"]);
        assert_eq!(*already.played.borrow(), Vec::<String>::new());

        // Cut short by a reflex on the first gesture: played again from the top.
        let (resumed, outcomes) = run(&[("bucket", 2)], true).await;
        assert_eq!(outcomes, ["done"]);
        assert_eq!(resumed.count("milk_bucket"), 2);

        let (_, outcomes) = run(&[("bucket", 1)], false).await;
        assert_eq!(outcomes, ["blocked step_failed milk, step 2 "]);
    })
    .await;
}

#[tokio::test]
async fn the_frame_of_a_pattern_is_saved_as_soon_as_it_is_fixed_a_restart_halfway_builds_on_in_it() {
    local(async {
        let Setup { game, executor, saved, .. } = setup();
        game.ground_level.set(Some(64));
        game.set_inv(&[("oak_fence", 15), ("oak_fence_gate", 1)]);
        let coop = call(known("pen"), json!({}), NORTH, false).expect("the pen expands");
        executor.submit(SubmitMode::Replace, vec![coop.tasks[0].clone()]).await;
        executor.settled().await;
        // Saved while the pen is still in the queue, that is before it is finished: with where it goes.
        assert!(saved.borrow().iter().any(|state| matches!(state.queue.first().map(|task| &task.work), Some(Work::Build(build)) if build.site.as_ref().is_some_and(|site| site.frame.is_some()))));
    })
    .await;
}

#[tokio::test]
async fn the_frame_of_a_pattern_stays_on_its_build_once_the_cells_are_laid_out() {
    local(async {
        let Setup { game, executor, saved, .. } = setup();
        game.ground_level.set(Some(64));
        game.set_inv(&[("oak_fence", 15), ("oak_fence_gate", 1)]);
        let coop = call(known("pen"), json!({}), NORTH, false).expect("the pen expands");
        executor.submit(SubmitMode::Replace, vec![coop.tasks[0].clone()]).await;
        executor.settled().await;
        // Laid out, the build still says where: the cells are written on the task as the layout left it.
        let saved = saved.borrow();
        let laid_out: Vec<_> = saved.iter().filter_map(|state| if let Some(Work::Build(build)) = state.queue.first().map(|task| &task.work) { Some(build).filter(|build| build.cells.is_some()) } else { None }).collect();
        assert!(!laid_out.is_empty() && laid_out.iter().all(|build| build.site.as_ref().is_some_and(|site| site.frame.is_some())));
    })
    .await;
}

#[tokio::test]
async fn water_is_a_block_a_structure_can_hold_a_fenced_field_sown_and_watered_in_its_middle() {
    local(async {
        let Setup { game, executor, outcomes, .. } = setup();
        game.ground_level.set(Some(64));
        game.set_inv(&[("oak_fence", 20), ("oak_fence_gate", 1), ("wheat_seeds", 8), ("water_bucket", 1), ("wooden_hoe", 1), ("stone_pickaxe", 1), ("dirt", 9), ("stick", 2), ("crafting_table", 1)]);
        let field = json!({
            "format": 1,
            "name": "fenced_field",
            "doc": "Three by three of wheat around a block of water, fenced, with a gate.",
            "structures": {
                "field": {
                    "boxes": [
                        { "block": "fence", "from": [-2, 0, 1], "to": [2, 0, 5] },
                        { "block": "air", "from": [-1, 0, 2], "to": [1, 1, 4] },
                        { "block": "wheat", "from": [-1, 0, 2], "to": [1, 0, 4] },
                        { "block": "water", "from": [0, -1, 3], "to": [0, -1, 3] },
                        { "block": "air", "from": [0, 0, 3], "to": [0, 0, 3] },
                        { "block": "fence_gate", "from": [0, 0, 1], "to": [0, 0, 1] },
                    ],
                },
            },
            "steps": [{ "type": "structure", "name": "field" }],
        });
        assert_eq!(check_pattern(&field, &CheckContext { data: data(), library: None }), vec![]);
        let expansion = call(&read(&field), json!({}), NORTH, false).expect("the fenced field expands");
        executor.submit(SubmitMode::Replace, expansion.tasks).await;
        executor.settled().await;
        assert_eq!(*outcomes.borrow(), ["done"]);
        // Facing north from 0,64,0: the middle of the field is 3 ahead, at z -3; the water under it.
        assert_eq!(block_at(&game, 0, 63, -3), "water");
        assert_eq!(block_at(&game, 1, 63, -3), "farmland");
        assert_eq!(block_at(&game, 1, 64, -3), "wheat");
    })
    .await;
}

#[test]
fn a_gate_faces_the_way_its_pattern_says_turned_with_the_frame_down_to_the_cell_the_hands_put_down() {
    let frame = |facing: Facing| Frame { origin: Position { x: 0, y: 0, z: 0 }, facing };
    // Forward is the way the frame faces; right turns clockwise.
    assert_eq!(heading_to_world(&frame(Facing::North), Heading::Forward), Facing::North);
    assert_eq!(heading_to_world(&frame(Facing::North), Heading::Right), Facing::East);
    assert_eq!(heading_to_world(&frame(Facing::West), Heading::Back), Facing::East);
    // A gate faces the way one looks, a furnace faces the one who puts it down; stone is not turned.
    assert_eq!(yaw_to_face("oak_fence_gate", Facing::North), Some(0.0));
    assert_eq!(yaw_to_face("furnace", Facing::North), Some(std::f64::consts::PI));
    assert_eq!(yaw_to_face("stone", Facing::North), None);

    let pen = json!({
        "format": 1,
        "name": "gated",
        "doc": "A gate.",
        "structures": { "s": { "boxes": [{ "block": "oak_fence_gate", "from": [0, 0, 0], "to": [0, 0, 0], "facing": "forward" }] } },
        "steps": [{ "type": "structure", "name": "s" }],
    });
    assert_eq!(check_pattern(&pen, &CheckContext { data: data(), library: None }), vec![]);
    let taught: IndexMap<String, Pattern> = IndexMap::from([("gated".to_string(), read(&pen))]);
    let validation = validate(json!([do_task("gated", json!({}), Some("east"), None)]), &FakeGame::new(), Some(&taught));
    let valid = validation.unwrap_or_else(|refused| panic!("{}", refused.errors.join("\n")));
    let build = valid.tasks.iter().find(|task| task.kind() == "build").map(build_of).expect("a build");
    assert!(matches!(build.shape, Shape::Boxes { .. }));
    let cells = shape_cells(&build.shape, &Frame { origin: Position { x: 0, y: 64, z: 0 }, facing: Facing::East }, "air", false);
    assert_eq!(cells.first().and_then(|cell| cell.facing), Some(Facing::East));

    // On a block the game does not turn, "facing" is a mistake, said where it is.
    let stone = with(pen, json!({ "structures": { "s": { "boxes": [{ "block": "stone", "from": [0, 0, 0], "to": [0, 0, 0], "facing": "forward" }] } } }));
    assert_match(&messages_in(&stone, None).join("\n"), r"/structures/s/boxes/0/facing: stone is not a block the game turns");
}

#[test]
fn a_parameter_with_no_default_has_to_be_given_the_player_is_asked_for_it_and_nothing_is_made_up() {
    // Test data: what the animals are is not something a pattern can pick for the player.
    let paddock_raw = json!({
        "format": 1,
        "name": "paddock",
        "doc": "A pen for one kind of animal.",
        "params": { "animal": { "choices": ["cow", "sheep"], "doc": "Which animal is kept there." }, "count": { "min": 2, "max": 8 }, "size": { "default": 5, "min": 3, "max": 9 } },
        "steps": [{ "type": "do", "pattern": "pen", "args": { "width": "=size", "length": "=size" } }],
    });
    let paddock = read(&paddock_raw);
    assert_eq!(messages(&paddock_raw), Vec::<String>::new());
    let alone: IndexMap<String, Pattern> = IndexMap::from([("paddock".to_string(), paddock.clone())]);
    assert_match(
        first(&catalogue(&alone)),
        r"^paddock \(animal one of cow\|sheep, no default: ask the player when they did not say; count 2-8, no default: ask the player when they did not say; size 3-9, default 5\): ",
    );
    // The model may still write null: that is how it says the player did not tell.
    let schema = turn_schema_for([PatternSignature::from(&paddock)]);
    let written = json!({ "queue": "replace", "tasks": [do_task("paddock", json!({ "animal": null, "count": 4, "size": null }), None, None)], "stance": "keep", "remember": [], "reply": "" });
    assert!(parse_as::<Turn>(&schema, &written.to_string()).is_ok());

    let mut taught = LIBRARY.patterns.clone();
    taught.insert("paddock".to_string(), paddock);
    let asked = |args: Value| validate(json!([do_task("paddock", args, None, None)]), &FakeGame::new(), Some(&taught));
    assert_eq!(
        errors_of(&asked(json!({ "animal": null, "count": 4, "size": null }))),
        ["\"paddock\" has no usual value for \"animal\" (Which animal is kept there: one of cow|sheep). If the player said it, write it in \"args\". If they did not, send no \"paddock\" task now: ask them for it in \"reply\", and send the task once they have answered."]
    );
    assert_match(first(&errors_of(&asked(json!({})))), r#"for "animal" \(.*\) and "count" \(2-8\)\."#);
    let given = asked(json!({ "animal": "cow", "count": 4 })).expect("a paddock for cows is fine");
    // Each task knows which pattern it is part of. That it is said by its name ("build the pen") is
    // `describe_task`, of the crate above this one: that half is asserted there.
    assert_eq!(given.tasks.iter().map(|task| (task.kind(), task.purpose.clone())).collect::<Vec<_>>(), [("build", Some(Purpose { pattern: Some("paddock".to_string()), part: Some("pen".to_string()), ..Purpose::default() }))]);

    // A pattern that calls it has to give it too: said when that pattern is checked, not in the middle of a game.
    let farm = json!({ "format": 1, "name": "farm", "doc": "A paddock.", "steps": [{ "type": "do", "pattern": "paddock", "args": { "count": 2 } }] });
    assert_eq!(messages_in(&farm, Some(&taught)), ["/steps/0: in \"paddock\", /args: \"animal\" of \"paddock\" has no usual value and was not given: it is one of cow|sheep."]);
    // An example is a call like any other.
    assert_eq!(messages(&with(paddock_raw, json!({ "example": "a paddock for cows", "exampleArgs": { "animal": "cow" } }))), ["/exampleArgs: \"count\" of \"paddock\" has no usual value and was not given: it is 2-8."]);
}
