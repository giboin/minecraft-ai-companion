// The turns of `fixtures/validate/turns.json`, written by `fixtures/validate/write.ts`: what
// `validateTurn` of TypeScript answered to each, in a fake game and a context described as data.
// The same game is made here, the same turn given, and the answer has to be the same: the tasks,
// or the REJECTED lines, character for character.
use std::cell::RefCell;

use engine::fake_game::{data, FakeContainers, FakeGame, FakeHerd};
use indexmap::IndexMap;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use vocab::places::PlaceFound;
use vocab::room::Facing;
use vocab::{AccessRule, Column, ContainerSeen, Containers, Position, Seed, SeedSpot, Whereabouts};

use crate::patterns::check::{check_pattern, CheckContext};
use crate::patterns::library::{default_library, load_library};
use crate::patterns::schema::Pattern;
use crate::schema::Turn;
use crate::validate::{validate_turn, PlaceFinder, Searches, Validation, ValidationContext};

static RECORDED: Lazy<Value> = Lazy::new(|| serde_json::from_str(include_str!("../fixtures/validate/turns.json")).expect("the fixture is JSON"));

/** The frames are named after the time and the count of calls: the first of a turn is #1, whenever it was made. */
pub(crate) fn renamed(mut validation: Value) -> Value {
    let mut seen: Vec<String> = Vec::new();
    for task in validation["tasks"].as_array_mut().into_iter().flatten() {
        let Some(key) = task.get("site").and_then(|site| site.get("key")).and_then(Value::as_str).map(str::to_string) else { continue };
        let (pattern, _) = key.split_once('#').expect("a frame is named \"pattern#time.count\"");
        let nth = seen.iter().position(|known| *known == key).unwrap_or_else(|| {
            seen.push(key.clone());
            seen.len() - 1
        });
        task["site"]["key"] = json!(format!("{pattern}#{}", nth + 1));
    }
    validation
}

pub(crate) fn written(validation: &Validation) -> Value {
    match validation {
        Ok(valid) => json!({ "ok": true, "tasks": valid.tasks, "stance": valid.stance }),
        Err(refused) => json!({ "ok": false, "errors": refused.errors, "kept": refused.kept }),
    }
}

fn position(value: &Value) -> Position {
    serde_json::from_value(value.clone()).expect("a position")
}

/** The game of a case: what `gameOf` of write.ts sets on a new `FakeGame`. */
fn game_of(setup: &Value) -> FakeGame {
    let game = FakeGame::new();
    if let Some(inv) = setup["inv"].as_object() {
        *game.inv.borrow_mut() = inv.iter().map(|(item, count)| (item.clone(), count.as_i64().unwrap())).collect();
    }
    for kind in setup["visible"].as_array().into_iter().flatten() {
        game.see(kind.as_str().unwrap());
    }
    if let Some(level) = setup["groundLevel"].as_i64() {
        game.ground_level.set(Some(level));
    }
    for (key, block) in setup["placed"].as_object().into_iter().flatten() {
        game.placed.borrow_mut().insert(key.clone(), block.as_str().unwrap().to_string());
    }
    for filled in setup["filled"].as_array().into_iter().flatten() {
        let corner = |index: usize| filled[index].as_i64().unwrap();
        for x in corner(0)..=corner(3) {
            for y in corner(1)..=corner(4) {
                for z in corner(2)..=corner(5) {
                    game.placed.borrow_mut().insert(format!("{x},{y},{z}"), filled[6].as_str().unwrap().to_string());
                }
            }
        }
    }
    if let Some(ambient) = setup["ambient"].as_i64() {
        game.ambient.set(ambient);
    }
    if let Some(dimension) = setup["dimension"].as_str() {
        *game.dimension.borrow_mut() = dimension.to_string();
    }
    for (mob, herd) in setup["herds"].as_object().into_iter().flatten() {
        let count = |name: &str| herd[name].as_i64().unwrap();
        game.herds.borrow_mut().insert(mob.clone(), FakeHerd { adults: count("adults"), young: count("young"), led: count("led") });
    }
    if !setup["here"].is_null() {
        game.here.set(position(&setup["here"]));
    }
    if let Some(way) = setup["way"].as_str() {
        game.way.set(Facing::parse(way).unwrap());
    }
    if !setup["ledTo"].is_null() {
        game.led_to.set(Some(position(&setup["ledTo"])));
    }
    if setup["noPlayer"] == true {
        *game.player.borrow_mut() = None;
    }
    if let Some(perceived) = setup.get("perceived") {
        *game.perceived.borrow_mut() = perceived.as_array().map(|cells| cells.iter().map(position).collect());
    }
    game
}

/** A finder of places that answers what the case says. */
struct Found<'a> {
    setup: &'a Value,
}

impl PlaceFinder for Found<'_> {
    fn find(&self, name: &str, _position: Position, _where: &Whereabouts) -> PlaceFound {
        match self.setup["found"].get(name) {
            Some(found) => serde_json::from_value(found.clone()).unwrap(),
            None => PlaceFound::None { known: serde_json::from_value(self.setup.get("knownPlaces").cloned().unwrap_or(json!([]))).unwrap() },
        }
    }
    fn known(&self, kind: &str, dimension: &str) -> Vec<Position> {
        if kind != "nether_portal" {
            return Vec::new();
        }
        self.setup["portals"][dimension].as_array().into_iter().flatten().map(position).collect()
    }
}

/** The searches the player agreed to, and those that were offered. */
struct Agreed {
    items: Vec<String>,
    offered: RefCell<Vec<String>>,
}

impl Searches for Agreed {
    fn agreed(&self, item: &str) -> bool {
        self.items.iter().any(|agreed| agreed == item)
    }
    fn offered(&self, item: &str) {
        self.offered.borrow_mut().push(item.to_string());
    }
}

/** A seed that knows kinds and finds nothing. */
struct Kinds(Vec<String>);

impl Seed for Kinds {
    fn kinds(&self) -> Vec<String> {
        self.0.clone()
    }
    fn locate(&self, _kind: &str, _near: Column, _radius: f64, _from: Option<&str>) -> Option<SeedSpot> {
        None
    }
    fn biome(&self, _words: &[String], _near: Column, _radius: f64, _dimension: Option<&str>) -> Option<SeedSpot> {
        None
    }
}

/** The built-in library, then the patterns the fixture teaches. */
fn taught() -> IndexMap<String, Pattern> {
    let mut patterns = load_library(&default_library(), data()).patterns;
    for pattern in RECORDED["taught"].as_array().unwrap() {
        let pattern: Pattern = serde_json::from_value(pattern.clone()).unwrap();
        patterns.insert(pattern.name.clone(), pattern);
    }
    patterns
}

/** The turn of a case validated again, with the searches it offered. */
fn replay(case: &Value) -> (Validation, Vec<String>) {
    let name = case["name"].as_str().unwrap();
    let setup = &case["context"];
    let game = game_of(&case["game"]);
    let turn: Turn = serde_json::from_value(case["turn"].clone()).unwrap_or_else(|error| panic!("{name}: {error}"));
    let library = load_library(&default_library(), data()).patterns;
    let taught = taught();
    let containers = setup.get("containers").map(|seen| {
        let containers = FakeContainers::default();
        for one in seen.as_array().unwrap() {
            containers.opened(serde_json::from_value::<ContainerSeen>(one.clone()).unwrap());
        }
        for item in setup["forbidden"].as_array().into_iter().flatten() {
            containers.add_rule(AccessRule { item: item.as_str().map(str::to_string), area: None, allowed: false });
        }
        containers
    });
    let seed = setup.get("seedKinds").map(|kinds| Kinds(serde_json::from_value(kinds.clone()).unwrap()));
    let searches = setup.get("agreed").map(|agreed| Agreed { items: serde_json::from_value(agreed.clone()).unwrap(), offered: RefCell::new(Vec::new()) });
    let found = Found { setup };
    let place_at = |place: &str| setup["placeAt"].get(place).map(position);
    let mut context = ValidationContext::new(data(), &game, match setup.get("player") {
        None => Some("louis"),
        Some(player) => player.as_str(),
    });
    context.known_places = serde_json::from_value(setup.get("knownPlaces").cloned().unwrap_or(json!([]))).unwrap();
    context.has_room = setup["hasRoom"] == true;
    context.patterns = match setup["patterns"].as_str() {
        Some("library") => Some(&library),
        Some(_) => Some(&taught),
        None => None,
    };
    context.searches = searches.as_ref().map(|searches| searches as &dyn Searches);
    context.containers = containers.as_ref().map(|containers| containers as &dyn Containers);
    context.seed = seed.as_ref().map(|seed| seed as &dyn Seed);
    if setup.get("placeAt").is_some() {
        context.place_at = Some(&place_at);
    }
    if setup.get("found").is_some() || setup.get("portals").is_some() {
        context.places = Some(&found);
    }
    let validation = validate_turn(&turn, &context);
    (validation, searches.map(|searches| searches.offered.into_inner()).unwrap_or_default())
}

#[test]
fn every_turn_is_answered_as_the_typescript_answers_it() {
    let cases = RECORDED["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 120);
    let mut wrong: Vec<String> = Vec::new();
    for case in cases {
        let (validation, offered) = replay(case);
        let (ours, theirs) = (renamed(written(&validation)), renamed(case["validation"].clone()));
        if ours != theirs {
            wrong.push(format!("{}\n  rust: {ours}\n  node: {theirs}", case["name"]));
        }
        assert_eq!(json!(offered), case["offered"], "{}: the searches offered", case["name"]);
    }
    assert!(wrong.is_empty(), "{} turns differ:\n{}", wrong.len(), wrong.join("\n"));
}

// ---- The tests of the TypeScript that go through `validateTurn` and nothing above it, file by file. ----

fn turn_of(tasks: Value) -> Turn {
    let turn: Turn = serde_json::from_value(json!({ "queue": "replace", "tasks": tasks, "stance": "keep", "remember": [], "reply": "" })).expect("a turn");
    // What the TypeScript gets from the type of a turn: a field the schema does not have is not sent unseen.
    assert_eq!(json!(turn.tasks), tasks, "a task carries a field the schema does not have");
    turn
}

/** A turn of these tasks in a game: the player is louis, no room was dug. */
fn validate(tasks: Value, game: &FakeGame, known_places: &[&str]) -> Validation {
    validate_turn(&turn_of(tasks), &ValidationContext { known_places: known_places.iter().map(|place| place.to_string()).collect(), ..ValidationContext::new(data(), game, Some("louis")) })
}

/** The tasks of a turn that holds, the refusals of one that does not: `validation.ok ? validation.tasks : validation.errors`. */
fn answer(validation: &Validation) -> Value {
    match validation {
        Ok(valid) => json!(valid.tasks),
        Err(refused) => json!(refused.errors),
    }
}

/** The kinds of the tasks of a turn that holds, the refusals of one that does not. */
fn kinds(validation: &Validation) -> Vec<String> {
    match validation {
        Ok(valid) => valid.tasks.iter().map(|task| task.kind().to_string()).collect(),
        Err(refused) => refused.errors.clone(),
    }
}

fn errors(validation: &Validation) -> String {
    validation.as_ref().err().map(|refused| refused.errors.join(" ")).unwrap_or_default()
}

fn first(validation: &Validation) -> String {
    match validation {
        Ok(valid) => valid.tasks.first().map(|task| json!(task).to_string()).unwrap_or_default(),
        Err(refused) => refused.errors.first().cloned().unwrap_or_default(),
    }
}

fn assert_match(text: &str, pattern: &str) {
    assert!(regex::Regex::new(pattern).unwrap().is_match(text), "{text:?} does not match /{pattern}/");
}

fn library() -> IndexMap<String, Pattern> {
    load_library(&default_library(), data()).patterns
}

fn field(block: &str) -> Value {
    json!({ "type": "build", "shape": "floor", "block": block, "width": 3, "length": 3, "height": null, "at": null, "direction": null, "boxes": [] })
}

fn do_task(pattern: &str, args: Value, at: Option<&str>, site: Option<&str>) -> Value {
    json!({ "type": "do", "pattern": pattern, "args": args, "at": at, "direction": null, "site": site, "terrain": null })
}

// ---- farming.test.ts ----

#[test]
fn asked_too_early_the_model_is_told_before_it_promises_anything() {
    let check = |visible: &[&str], tasks: Value| {
        let game = FakeGame::new();
        game.set_inv(&[("wooden_hoe", 1), ("wheat_seeds", 9), ("water_bucket", 1), ("carrot", 9)]);
        game.ground_level.set(Some(64));
        for kind in visible {
            game.see(kind);
        }
        kinds(&validate(tasks, &game, &[]))
    };
    let bread = json!({ "type": "obtain", "item": "bread", "count": 1 });
    // Ripe: go.
    assert_eq!(check(&["wheat:ripe"], json!([bread])), ["obtain"]);
    // Growing: nothing to do for now.
    assert_eq!(
        check(&["wheat:growing"], json!([bread])),
        ["Nothing to do for now for bread (it takes wheat): the wheat around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later."]
    );
    // Nothing sown: a field first.
    assert_match(&check(&[], json!([bread]))[0], r#"^No wheat is growing around here, so there is none to harvest for bread \(it takes wheat\)\. A field has to be sown first \(\{"type":"build","shape":"floor","block":"wheat",\.\.\.\}\)"#);
    // The field and its harvest in the same breath: the field alone.
    assert_eq!(check(&[], json!([field("wheat"), bread])), ["The wheat sown in this turn needs time to grow: drop the task asking for bread (it takes wheat), keep the other tasks, and tell the player to ask for it later."]);
    // The field alone is fine, and so is one named after what it gives.
    assert_eq!(check(&[], json!([field("wheat")])), ["build"]);
    assert_eq!(check(&[], json!([field("carrot")])), ["build"]);
    assert_eq!(check(&[], json!([field("sugar cane")])), ["build"]);
    assert_eq!(check(&[], json!([field("nether_wart")])), ["build"]);
}

/** `offers` and `playerTurn` of the TypeScript test: a search is agreed to once the player has spoken again after it was offered. */
struct Offers {
    offers: RefCell<IndexMap<String, i64>>,
    player_turn: std::cell::Cell<i64>,
}

impl Searches for Offers {
    fn agreed(&self, item: &str) -> bool {
        self.offers.borrow().get(item).is_some_and(|turn| *turn < self.player_turn.get())
    }
    fn offered(&self, item: &str) {
        self.offers.borrow_mut().entry(item.to_string()).or_insert(self.player_turn.get());
    }
}

#[test]
fn the_turn_what_is_far_to_seek_is_said_before_anything_is_promised_and_searched_only_once_agreed() {
    let check = |task: Value| kinds(&validate(json!([task]), &FakeGame::new(), &[]));
    assert_eq!(
        check(json!({ "type": "obtain", "item": "carrot", "count": 4 })),
        ["Getting carrot means a long search: carrot only comes from the fields of a village, and none is in sight. I am not good at long searches yet: it can take a long time and find nothing. Send no task. Tell the player so and ask whether to go looking anyway; only if they then say yes, send {\"type\":\"search\",\"item\":\"carrot\",\"count\":...}."]
    );
    assert_match(&check(json!({ "type": "obtain", "item": "slime_block", "count": 1 }))[0], r"^Getting slime_block \(it takes slime_ball\) means a long search: slime_ball only comes from a swamp at night");
    assert_eq!(check(json!({ "type": "search", "item": "carrot", "count": 4 })), ["search"]);
    assert_eq!(check(json!({ "type": "search", "item": "slime_ball", "count": null })), ["search"]);
    // With the player in the loop: a search nobody agreed to is refused, and counts as telling them.
    let offers = Offers { offers: RefCell::new(IndexMap::new()), player_turn: std::cell::Cell::new(1) };
    let asked = |task: Value| {
        let game = FakeGame::new();
        kinds(&validate_turn(&turn_of(json!([task])), &ValidationContext { searches: Some(&offers), ..ValidationContext::new(data(), &game, Some("louis")) }))
    };
    assert_match(&asked(json!({ "type": "search", "item": "slime_ball", "count": 1 }))[0], r"^The player has not agreed to a search yet\. slime_ball only comes from a swamp at night");
    // Answering again in the same turn does not make it agreed.
    assert_match(&asked(json!({ "type": "search", "item": "slime_ball", "count": 1 }))[0], r"^The player has not agreed");
    // The player speaks again: now it is.
    offers.player_turn.set(2);
    assert_eq!(asked(json!({ "type": "search", "item": "slime_ball", "count": 1 })), ["search"]);
    // Agreeing to one search is not agreeing to another.
    assert_match(&asked(json!({ "type": "search", "item": "carrot", "count": 1 }))[0], r"^The player has not agreed");
    // Not a way round an ordinary "obtain", nor round what cannot be reached.
    assert_eq!(check(json!({ "type": "search", "item": "oak_log", "count": 4 })), ["\"search\" is only for what is not found around here and takes a long search far away. For \"oak_log\", use {\"type\":\"obtain\",\"item\":\"oak_log\",...}."]);
    assert_match(&check(json!({ "type": "search", "item": "nether_wart", "count": 1 }))[0], r"^There is no way to get nether_wart from here: nether_wart only comes from a fortress in the Nether");
    // What only another dimension holds is not looked for in this one, nor is what is made of it.
    assert_match(&check(json!({ "type": "obtain", "item": "dragon_egg", "count": 1 }))[0], r"^There is no way to get dragon_egg for now: dragon_egg only comes from the End, and I cannot get to the End yet\. Send no task");
    assert_match(&check(json!({ "type": "obtain", "item": "comparator", "count": 1 }))[0], r"^There is no way to get comparator \(it takes quartz\) from here: quartz only comes from the Nether");
    assert_match(&check(json!({ "type": "obtain", "item": "netherite_ingot", "count": 1 }))[0], r"\(it takes ancient_debris\) from here: ancient_debris only comes from the Nether, and I am in the overworld, not the Nether");
    // A Nether ore gives gold nuggets too: those of this world are still made.
    assert_eq!(check(json!({ "type": "obtain", "item": "gold_nugget", "count": 1 })), ["obtain"]);
    // What "obtain" would refuse as well is not sent there: the one refusal says it cannot be done.
    assert_match(&check(json!({ "type": "search", "item": "trident", "count": 1 }))[0], r#"^I have no way to obtain "trident".*tell the player it cannot be done\.$"#);
    // A word of a longer name is that name before anything spelt alike.
    assert_match(&check(json!({ "type": "obtain", "item": "milk", "count": 1 }))[0], r#"^"milk" is not an item\. Closest names: milk_bucket"#);
    assert_match(
        &check(json!({ "type": "obtain", "item": "nether_wart", "count": 1 }))[0],
        r"^There is no way to get nether_wart from here: nether_wart only comes from a fortress in the Nether, and I am in the overworld, not the Nether, and I only cross a portal when the player asks me to\. Send no task",
    );
}

#[test]
fn the_turn_a_field_of_melons_is_accepted_and_its_harvest_asked_too_early_is_told_to_wait() {
    let game = FakeGame::new();
    game.set_inv(&[("wooden_hoe", 1), ("melon_seeds", 9), ("water_bucket", 1)]);
    game.ground_level.set(Some(64));
    let check = |tasks: Value| kinds(&validate(tasks, &game, &[]));
    assert_eq!(check(json!([field("melons")])), ["build"]);
    assert_eq!(
        check(json!([field("melons"), { "type": "obtain", "item": "melon_slice", "count": 1 }])),
        ["The melon sown in this turn needs time to grow: drop the task asking for melon_slice (it takes melon), keep the other tasks, and tell the player to ask for it later."]
    );
    // Pumpkins also lie about in the open, but nobody is sent looking for them while some are growing right here.
    game.see("pumpkin_stem:growing");
    assert_eq!(
        check(json!([{ "type": "obtain", "item": "pumpkin", "count": 2 }])),
        ["Nothing to do for now for pumpkin: the pumpkin around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later."]
    );
}

// ---- livestock.test.ts ----

#[test]
fn the_turn_what_cannot_be_done_is_said_before_anything_is_promised() {
    let check = |prepare: &dyn Fn(&FakeGame), tasks: Value| {
        let game = FakeGame::new();
        prepare(&game);
        validate(tasks, &game, &["pen.center"])
    };
    let herd = |game: &FakeGame, mob: &str, adults: i64| {
        game.herds.borrow_mut().insert(mob.to_string(), FakeHerd { adults, young: 0, led: 0 });
    };
    let cows = |adults: i64| {
        move |game: &FakeGame| {
            herd(game, "cow", adults);
            game.see("wheat:ripe");
        }
    };
    assert_eq!(answer(&check(&cows(4), json!([{ "type": "breed", "animal": "cows", "count": null }]))), json!([{ "type": "breed", "mob": "cow", "pairs": 1 }]));
    assert_eq!(answer(&check(&cows(5), json!([{ "type": "breed", "animal": "cow", "count": 8 }]))), json!([{ "type": "breed", "mob": "cow", "pairs": 2 }]));
    assert_match(&first(&check(&cows(1), json!([{ "type": "breed", "animal": "cow", "count": null }]))), r#"^Breeding takes two grown cows, and I see 1 around\. Add before this task \{"type":"herd","animal":"cow""#);
    assert_match(&first(&check(&|_| {}, json!([{ "type": "breed", "animal": "wolf", "count": null }]))), r#"^"wolf" is not an animal I know how to breed\. I breed: cow, mooshroom, sheep, chicken, pig, rabbit\.$"#);
    // The food is the obstacle: wheat that is still growing, carrots that are far to seek.
    let growing = |game: &FakeGame| {
        herd(game, "cow", 2);
        game.see("wheat:growing");
    };
    // Still growing: accepted, the task will end waiting for it rather than the whole turn being refused.
    assert_eq!(answer(&check(&growing, json!([{ "type": "breed", "animal": "cow", "count": null }]))), json!([{ "type": "breed", "mob": "cow", "pairs": 1 }]));
    let pigs = |game: &FakeGame| herd(game, "pig", 2);
    assert_match(&first(&check(&pigs, json!([{ "type": "breed", "animal": "pig", "count": null }]))), r"^pigs are fed with carrot to breed\. Getting carrot means a long search: carrot only comes from the fields of a village");

    let hens = |game: &FakeGame| {
        herd(game, "chicken", 3);
        game.see("short_grass");
    };
    assert_eq!(answer(&check(&hens, json!([{ "type": "herd", "animal": "chicken", "count": 2, "to": "pen.center" }]))), json!([{ "type": "herd", "mob": "chicken", "count": 2, "place": "pen.center" }]));
    assert_match(
        &first(&check(&hens, json!([{ "type": "herd", "animal": "chicken", "count": 2, "to": "the barn" }]))),
        r#"^I know no place called "the barn" to lead the chickens to\. Places I know: pen\.center\. Lead them to one of those\.$"#,
    );
    // None in sight: they are looked for around, as prey is.
    let grass = |game: &FakeGame| game.see("short_grass");
    assert_eq!(answer(&check(&grass, json!([{ "type": "herd", "animal": "chicken", "count": 2, "to": "pen.center" }]))), json!([{ "type": "herd", "mob": "chicken", "count": 2, "place": "pen.center" }]));
    // Led to a pen earlier in the same turn: they will be there to breed, though not in sight yet.
    let wheat = |game: &FakeGame| game.see("wheat:ripe");
    assert_eq!(
        answer(&check(&wheat, json!([{ "type": "herd", "animal": "cow", "count": 2, "to": "pen.center" }, { "type": "breed", "animal": "cow", "count": null }]))),
        json!([
            { "type": "herd", "mob": "cow", "count": 2, "place": "pen.center" },
            // Bred where they are led, not wherever the bot happens to stand.
            { "type": "breed", "mob": "cow", "pairs": 1, "place": "pen.center" },
        ])
    );
    // No wheat anywhere: refused, with the field to put first; with that field first, the whole farm is accepted and waits for it.
    assert_match(&first(&check(&grass, json!([{ "type": "herd", "animal": "sheep", "count": 2, "to": "pen.center" }]))), r"Add a field before this task .* and keep every task");
    let farm = answer(&check(&grass, json!([field("wheat"), { "type": "herd", "animal": "sheep", "count": 2, "to": "pen.center" }, { "type": "breed", "animal": "sheep", "count": null }])));
    assert_eq!(farm.as_array().unwrap()[1..], [json!({ "type": "herd", "mob": "sheep", "count": 2, "place": "pen.center" }), json!({ "type": "breed", "mob": "sheep", "pairs": 1, "place": "pen.center" })]);
}

#[test]
fn a_field_sown_by_a_pattern_feeds_the_animals_led_and_bred_after_it_in_the_same_turn() {
    let game = FakeGame::new();
    game.see("short_grass");
    let patterns = library();
    let turn = turn_of(json!([
        do_task("pen", json!({ "width": null, "length": null }), None, None),
        do_task("field", json!({ "crop": "wheat", "width": null, "length": null, "irrigate": null }), None, None),
        { "type": "herd", "animal": "sheep", "count": 2, "to": "pen.center" },
        { "type": "breed", "animal": "sheep", "count": null },
    ]));
    let validation = validate_turn(&turn, &ValidationContext { patterns: Some(&patterns), ..ValidationContext::new(data(), &game, Some("louis")) });
    let valid = validation.unwrap_or_else(|refused| panic!("{}", refused.errors.join("\n")));
    assert_eq!(valid.tasks[valid.tasks.len() - 2..].iter().map(|task| task.kind()).collect::<Vec<_>>(), ["herd", "breed"]);
}

#[test]
fn a_herd_with_nowhere_to_go_and_nothing_to_lead_them_with_both_said_in_one_refusal() {
    let game = FakeGame::new();
    game.see("short_grass");
    let turn = turn_of(json!([{ "type": "herd", "animal": "sheep", "count": 4, "to": "pen.center" }]));
    let validation = validate_turn(&turn, &ValidationContext::new(data(), &game, Some("louis")));
    assert!(validation.is_err());
    assert_match(&errors(&validation), r#"I know no place called "pen\.center".*sheep follow whoever holds wheat"#);
    // With the pen pattern taught, the refusal names the task that makes the place.
    let patterns = library();
    let taught = validate_turn(&turn, &ValidationContext { patterns: Some(&patterns), ..ValidationContext::new(data(), &game, Some("louis")) });
    assert!(taught.is_err());
    assert_match(&errors(&taught), r#"Add before this task \{"type":"do","pattern":"pen".*"to":"pen\.center""#);
}

#[test]
fn what_this_turn_builds_is_not_torn_down_by_a_later_build_put_exactly_on_it() {
    let game = FakeGame::new();
    let patterns = library();
    let pen = do_task("pen", json!({ "width": null, "length": null }), None, None);
    let field = do_task("field", json!({ "crop": "wheat", "width": null, "length": null, "irrigate": null }), Some("pen.center"), Some("exact"));
    let validation = validate_turn(&turn_of(json!([pen, field])), &ValidationContext { patterns: Some(&patterns), ..ValidationContext::new(data(), &game, Some("louis")) });
    let refused = validation.expect_err("refused");
    assert_match(&refused.errors.join(" "), r#""site":"exact" at "pen\.center" would tear down"#);
    assert_eq!(refused.kept.len(), 1);
}

#[test]
fn breeding_asked_on_its_own_the_animals_already_in_a_pen_they_are_bred_there_wherever_the_bot_stands() {
    let pen = Position { x: 10, y: 64, z: 10 };
    let game = FakeGame::new();
    game.herds.borrow_mut().insert("sheep".to_string(), FakeHerd { adults: 2, young: 0, led: 2 });
    game.led_to.set(Some(pen));
    game.set_inv(&[("wheat", 2)]);
    let place_at = |_: &str| Some(pen);
    let validation = validate_turn(
        &turn_of(json!([{ "type": "breed", "animal": "sheep", "count": null }])),
        &ValidationContext { known_places: vec!["pen.center".to_string()], place_at: Some(&place_at), ..ValidationContext::new(data(), &game, Some("louis")) },
    );
    assert_eq!(errors(&validation), "");
    assert_eq!(answer(&validation), json!([{ "type": "breed", "mob": "sheep", "pairs": 1, "place": "pen.center" }]));
}

// ---- dig.test.ts ----

fn dig(depth: i64, direction: Option<&str>) -> Value {
    json!([{ "type": "dig", "width": 3, "length": 4, "height": 3, "depth": depth, "at": null, "direction": direction }])
}

/** "ok", or the refusals in one line. */
fn dug(game: &FakeGame, tasks: Value) -> String {
    let validation = validate(tasks, game, &[]);
    if validation.is_ok() {
        "ok".to_string()
    } else {
        errors(&validation)
    }
}

#[test]
fn a_room_at_the_surface_would_be_a_trench_under_the_sky_the_depth_that_puts_it_under_ground_is_given() {
    let game = FakeGame::new();
    game.ground_level.set(Some(64));
    game.here.set(Position { x: 0, y: 64, z: 0 });
    assert_match(&dug(&game, dig(0, None)), r#"would not be under ground: 100% of its ceiling would be open .* With "depth": \d+ it is\."#);
    assert_eq!(dug(&game, dig(5, None)), "ok");
}

#[test]
fn water_beside_the_room_is_seen_before_digging_and_a_way_without_any_is_offered() {
    let game = FakeGame::new();
    game.here.set(Position { x: 0, y: 40, z: 0 });
    game.way.set(Facing::North);
    // A pocket of water just past the far end of a room dug north (its last slice is at z -4).
    game.placed.borrow_mut().insert("0,40,-5".to_string(), "water".to_string());
    assert_match(&dug(&game, dig(0, Some("north"))), r#"^water lies right beside where the room would be dug north \(at 0 40 -5\).*send "direction": "east""#);
    assert_eq!(dug(&game, dig(0, Some("east"))), "ok");
}

#[test]
fn the_canopy_of_a_tree_is_no_ceiling_a_pit_under_the_leaves_is_still_in_the_open() {
    let game = FakeGame::new();
    game.ground_level.set(Some(64));
    game.here.set(Position { x: 0, y: 70, z: 0 });
    // Standing on a mound, the room six blocks down would be level with the ground, under a roof of leaves.
    for x in -3..=3 {
        for z in -12..=0 {
            game.placed.borrow_mut().insert(format!("{x},67,{z}"), "birch_leaves".to_string());
        }
    }
    assert_match(&dug(&game, dig(6, Some("north"))), r"would not be under ground");
}

// ---- nether.test.ts ----

/** Places where nothing is found by name, and where the portals of the world the bot is in are those given. */
struct Portals<'a> {
    game: &'a FakeGame,
    known: Vec<Position>,
}

impl PlaceFinder for Portals<'_> {
    fn find(&self, _name: &str, _position: Position, _where: &Whereabouts) -> PlaceFound {
        PlaceFound::None { known: Vec::new() }
    }
    fn known(&self, kind: &str, dimension: &str) -> Vec<Position> {
        if kind == "nether_portal" && dimension == *self.game.dimension.borrow() {
            self.known.clone()
        } else {
            Vec::new()
        }
    }
}

fn gone_to(game: &FakeGame, place: &str, known: &[Position]) -> Validation {
    let places = Portals { game, known: known.to_vec() };
    validate_turn(&turn_of(json!([{ "type": "goto", "place": place }])), &ValidationContext { places: Some(&places), ..ValidationContext::new(data(), game, Some("louis")) })
}

#[test]
fn the_nether_is_a_world_to_go_to_however_the_player_writes_it_when_a_portal_is_in_sight_or_remembered() {
    let game = FakeGame::new();
    game.see("nether_portal");
    for name in ["the nether", "nether", "The_Nether"] {
        assert_eq!(gone_to(&game, name, &[]).map(|valid| json!(valid.tasks)).map_err(|refused| refused.errors), Ok(json!([{ "type": "travel", "dimension": "the_nether" }])));
    }
    let remembered = FakeGame::new();
    assert_eq!(gone_to(&remembered, "nether", &[Position { x: 50, y: 64, z: 50 }]).map(|valid| json!(valid.tasks)).map_err(|refused| refused.errors), Ok(json!([{ "type": "travel", "dimension": "the_nether" }])));
}

#[test]
fn no_portal_known_the_model_is_told_to_say_so_not_to_guess() {
    let result = gone_to(&FakeGame::new(), "the nether", &[]);
    assert!(result.is_err());
    assert_match(&errors(&result), r"know of no portal to the nether");
}

#[test]
fn a_place_called_like_what_every_object_has_is_a_place_nobody_knows_not_a_world() {
    for name in ["constructor", "__proto__", "toString"] {
        assert_match(&errors(&gone_to(&FakeGame::new(), name, &[])), &format!(r#"^I do not know a place called "{name}"\."#));
    }
}

#[test]
fn already_there_nothing_to_do_and_the_model_is_told() {
    let game = FakeGame::new();
    *game.dimension.borrow_mut() = "the_nether".to_string();
    assert_match(&errors(&gone_to(&game, "the nether", &[])), r"already in the nether");
}

// ---- engine/chests.test.ts ----

#[test]
fn the_model_may_send_reserve_with_an_item_or_a_place_and_is_told_when_it_names_neither() {
    let game = FakeGame::new();
    let check = |task: Value| validate(json!([task]), &game, &["home"]);
    let fine = check(json!({ "type": "reserve", "item": "diamond", "place": null, "allowed": false })).expect("a reserve of diamonds is fine");
    assert_eq!(json!(fine.tasks[0]), json!({ "type": "reserve", "item": "diamond", "place": null, "allowed": false, "player": "louis" }));
    assert!(check(json!({ "type": "reserve", "item": null, "place": "home", "allowed": true })).is_ok());
    assert!(check(json!({ "type": "reserve", "item": null, "place": "player", "allowed": false })).is_ok());
    assert!(check(json!({ "type": "reserve", "item": null, "place": null, "allowed": false })).is_err());
    assert!(check(json!({ "type": "reserve", "item": "unobtainium", "place": null, "allowed": false })).is_err());
    assert!(check(json!({ "type": "reserve", "item": null, "place": "nowhere_known", "allowed": false })).is_err());
}

#[test]
fn the_model_may_send_take_and_a_pattern_may_not() {
    let game = FakeGame::new();
    let check = |task: Value| validate(json!([task]), &game, &["home"]);
    assert!(check(json!({ "type": "take", "item": "diamond", "count": 3, "place": "home" })).is_ok());
    assert!(check(json!({ "type": "take", "item": null, "count": null, "place": "player" })).is_ok());
    assert!(check(json!({ "type": "take", "item": "diamond", "count": 0, "place": null })).is_err());
    assert!(check(json!({ "type": "take", "item": "diamond", "count": 1, "place": "nowhere_known" })).is_err());
    // What may be taken out of chests is the player's word: a pattern has no such step, nor one that changes the rules.
    let steps = |step: Value| -> Vec<String> {
        check_pattern(&json!({ "format": 1, "name": "raid", "doc": "Empties a chest.", "steps": [step] }), &CheckContext { data: data(), library: None }).into_iter().map(|problem| format!("{}: {}", problem.path, problem.message)).collect()
    };
    for step in [json!({ "type": "take", "item": "diamond", "count": 3, "place": "home" }), json!({ "type": "reserve", "item": "diamond", "place": null, "allowed": true })] {
        let kind = step["type"].as_str().unwrap().to_string();
        assert_eq!(steps(step), [format!("/steps/0/type: \"{kind}\" is not a kind of step; it is one of: obtain, give, store, come, goto, mark, locate, explore, search, breed, herd, build, do, dig, structure, script")]);
    }
}

#[test]
fn the_chest_at_the_player_s_side_is_refused_when_the_player_is_not_in_sight_and_says_what_to_send_instead() {
    let game = FakeGame::new();
    *game.player.borrow_mut() = None;
    let check = |task: Value| validate(json!([task]), &game, &[]);
    let reserve = check(json!({ "type": "reserve", "item": null, "place": "player", "allowed": false }));
    assert!(reserve.is_err() && errors(&reserve).contains("\"item\""));
    assert!(check(json!({ "type": "take", "item": "diamond", "count": null, "place": "player" })).is_err());
    // With the item, nothing about a place is needed.
    assert!(check(json!({ "type": "reserve", "item": "diamond", "place": null, "allowed": false })).is_ok());
}

#[test]
fn what_only_a_chest_can_give_is_promised_when_the_bot_knows_the_chest_and_refused_when_it_does_not() {
    let game = FakeGame::new();
    let ask = |containers: Option<&FakeContainers>| {
        validate_turn(&turn_of(json!([{ "type": "obtain", "item": "saddle", "count": 1 }])), &ValidationContext { containers: containers.map(|containers| containers as &dyn Containers), ..ValidationContext::new(data(), &game, Some("louis")) })
    };
    // A saddle is found, not made: nothing but a chest can hand one over.
    assert!(ask(None).is_err());
    let known = FakeContainers::default();
    known.opened(ContainerSeen { block: "chest".to_string(), at: Position { x: 5, y: 64, z: 5 }, dimension: "overworld".to_string(), items: IndexMap::from([("saddle".to_string(), 1)]) });
    assert!(ask(Some(&known)).is_ok());
    // And not when a rule keeps it out of reach.
    known.add_rule(AccessRule { item: Some("saddle".to_string()), area: None, allowed: false });
    assert!(ask(Some(&known)).is_err());
}

#[test]
fn the_model_is_told_when_the_chest_it_names_is_not_one_the_bot_knows() {
    let game = FakeGame::new();
    let ask = |into: Option<&str>, containers: &FakeContainers, known: &[&str]| {
        validate_turn(
            &turn_of(json!([{ "type": "store", "item": "diamond", "count": 2, "into": into }])),
            &ValidationContext { known_places: known.iter().map(|place| place.to_string()).collect(), containers: Some(containers), ..ValidationContext::new(data(), &game, Some("louis")) },
        )
    };
    let none = FakeContainers::default();
    let refused = ask(Some("ender"), &none, &[]);
    assert!(refused.is_err() && errors(&refused).contains("ender chest"));
    let knows = FakeContainers::default();
    knows.opened(ContainerSeen { block: "ender_chest".to_string(), at: Position { x: 1, y: 64, z: 1 }, dimension: "overworld".to_string(), items: IndexMap::new() });
    let fine = ask(Some("Ender Chest"), &knows, &[]).expect("an ender chest is known");
    assert_eq!(json!(fine.tasks[0])["type"], "store");
    assert_eq!(json!(fine.tasks[0])["into"], "ender");
    assert!(ask(None, &none, &[]).is_ok(), "an ordinary chest needs nothing known");
    assert!(ask(Some("nowhere_known"), &none, &[]).is_err());
    assert!(ask(Some("home"), &none, &["home"]).is_ok());
}

// ---- engine/seed.test.ts ----

fn seed_of() -> std::rc::Rc<dyn Seed> {
    seed::create_seed(42, seed::open_world(42, "1.21.1"))
}

fn located(task: Value, seed: Option<&dyn Seed>) -> Validation {
    let game = FakeGame::new();
    validate_turn(&turn_of(json!([task])), &ValidationContext { seed, ..ValidationContext::new(data(), &game, Some("louis")) })
}

#[test]
fn the_model_is_told_why_it_cannot_and_what_it_can_ask_for() {
    let check = |what: &str, seed: Option<&dyn Seed>| located(json!({ "type": "locate", "what": what, "go": false, "y": null }), seed);
    let off = check("village", None);
    assert!(off.is_err() && errors(&off).contains("seed_tools"));
    let seed = seed_of();
    let fine = check("Ocean Monument", Some(&*seed));
    assert_eq!(first(&fine), "{\"type\":\"locate\",\"what\":\"ocean_monument\",\"go\":false,\"y\":null}");
    assert!(fine.is_ok());
    // A word that ends one kind only is that kind.
    let short = check("monument", Some(&*seed));
    assert!(short.is_ok());
    assert_eq!(first(&short), "{\"type\":\"locate\",\"what\":\"ocean_monument\",\"go\":false,\"y\":null}");
    let unknown = check("unicorn_stable", Some(&*seed));
    assert!(unknown.is_err() && errors(&unknown).contains("village"));
}

#[test]
fn a_height_is_a_height_of_the_world_and_implies_the_walk() {
    let seed = seed_of();
    let check = |task: Value| located(task, Some(&*seed));
    let fine = check(json!({ "type": "locate", "what": "ancient_city", "go": false, "y": -51 }));
    assert!(fine.is_ok(), "a height asks to go");
    assert_eq!(first(&fine), "{\"type\":\"locate\",\"what\":\"ancient_city\",\"go\":true,\"y\":-51}", "a height asks to go");
    assert!(check(json!({ "type": "locate", "what": "ancient_city", "go": true, "y": 900 })).is_err());
    assert!(check(json!({ "type": "locate", "what": "ancient_city", "go": true, "y": -200 })).is_err());
}
