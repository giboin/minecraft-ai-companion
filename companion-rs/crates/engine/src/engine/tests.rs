// `engine.test.ts`, test for test ("a station is never put down where the work wants the ground
// open" asks nothing of the engine: it is with `spots.rs`).
use std::rc::Rc;

use serde_json::{json, Value};
use vocab::room::Facing;
use vocab::{ExecutorEvent, Position, Stance, Task, TaskBlockReason, TaskReport, Threat, WorldView};

use std::cell::RefCell;

use super::harness::{local, setup, setup_with, wait, Setup, SetupOptions};
use super::SubmitMode;
use crate::fake_game::{FakeGame, FakePlayer};

pub(crate) fn task(written: Value) -> Task {
    serde_json::from_value(written).expect("a task")
}

pub(crate) fn obtain(item: &str, count: i64) -> Task {
    task(json!({ "type": "obtain", "items": [item], "count": count }))
}

/** `await executor.submit('replace', tasks); await executor.settled()`. */
pub(crate) async fn run(setup: &Setup, tasks: Vec<Task>) {
    setup.executor.submit(SubmitMode::Replace, tasks).await;
    setup.executor.settled().await;
}

pub(crate) fn calls(game: &FakeGame) -> Vec<String> {
    game.calls.borrow().clone()
}

pub(crate) fn called(game: &FakeGame, name: &str) -> usize {
    game.calls.borrow().iter().filter(|call| *call == name).count()
}

pub(crate) fn has_called(game: &FakeGame, name: &str) -> bool {
    called(game, name) > 0
}

/** `game.inv[item] = count`. */
pub(crate) fn carry(game: &FakeGame, item: &str, count: i64) {
    game.inv.borrow_mut().insert(item.to_string(), count);
}

/** `[...game.placed.values()].filter(block => block === name).length`. */
pub(crate) fn placed(game: &FakeGame, block: &str) -> usize {
    game.placed.borrow().values().filter(|placed| *placed == block).count()
}

pub(crate) fn inventory(game: &FakeGame) -> Value {
    json!(*game.inv.borrow())
}

fn sorted(keys: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut keys: Vec<String> = keys.into_iter().collect();
    keys.sort();
    keys
}

fn at(x: i64, y: i64, z: i64) -> Position {
    Position { x, y, z }
}

fn tick() -> impl std::future::Future<Output = ()> {
    wait(5)
}

#[tokio::test(flavor = "current_thread")]
async fn stone_pickaxe_from_nothing_trees_out_of_sight() {
    local(async {
        let s = setup();
        s.game.hidden.borrow_mut().insert("oak_log".to_string(), 2);
        s.game.see("stone");
        run(&s, vec![obtain("stone_pickaxe", 1)]).await;
        assert_eq!(s.game.count("stone_pickaxe"), 1);
        assert_eq!(s.game.hops.get(), 2);
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(s.events.borrow().last(), Some(&ExecutorEvent::QueueEmpty));
        assert_eq!(
            calls(&s.game).into_iter().filter(|call| call != "explore").collect::<Vec<_>>(),
            [
                "mine oak_log",
                "craft oak_planks",
                "craft stick",
                "craft crafting_table",
                // The table is put down, used, and taken along when the bot leaves for the stone.
                "build",
                "craft wooden_pickaxe",
                "collect crafting_table",
                "mine cobblestone",
                "build",
                "craft stone_pickaxe",
                "collect crafting_table",
            ]
        );
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_gesture_interrupted_by_a_reflex_is_replayed() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.see("stone");
        s.game.interrupt_once.borrow_mut().insert("mine cobblestone".to_string());
        run(&s, vec![obtain("stone_pickaxe", 1)]).await;
        assert_eq!(s.game.count("stone_pickaxe"), 1);
        assert_eq!(called(&s.game, "mine cobblestone"), 2);
        assert!(s.events.borrow().iter().any(|event| matches!(event, ExecutorEvent::Interrupted { .. })));
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn gives_up_when_the_resource_is_nowhere_to_be_found() {
    local(async {
        let s = setup();
        run(&s, vec![obtain("oak_log", 3)]).await;
        let reports = s.reports();
        assert!(matches!(reports.first(), Some(TaskReport::Blocked { reason: TaskBlockReason::NotFound, subject, .. }) if subject == "oak_log"));
        assert_eq!(s.game.hops.get(), 12);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_step_that_keeps_failing_blocks_the_task_and_drops_what_depended_on_it() {
    local(async {
        let s = setup();
        carry(&s.game, "oak_log", 1);
        s.game.broken.borrow_mut().insert("craft oak_planks".to_string());
        run(&s, vec![obtain("oak_planks", 4), task(json!({ "type": "give", "items": ["oak_planks"], "count": null, "player": "louis" }))]).await;
        let finished = s.events.borrow().iter().find(|event| matches!(event, ExecutorEvent::TaskFinished { .. })).cloned();
        let Some(ExecutorEvent::TaskFinished { report: TaskReport::Blocked { reason, .. }, dropped }) = finished else { panic!("a blocked task: {finished:?}") };
        assert_eq!(reason, TaskBlockReason::StepFailed);
        assert_eq!(dropped.len(), 1);
        assert_eq!(calls(&s.game).len(), 3);
        assert!(s.executor.state().queue.is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn unsupported_item_is_refused_without_a_gesture() {
    local(async {
        let s = setup();
        run(&s, vec![obtain("ender_pearl", 1)]).await;
        assert_eq!(s.reasons(), ["unsupported"]);
        assert!(calls(&s.game).is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn obtain_then_give() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        run(&s, vec![obtain("oak_log", 5), task(json!({ "type": "give", "items": ["oak_log"], "count": 5, "player": "louis" }))]).await;
        assert_eq!(s.game.given.borrow().get("oak_log"), Some(&5));
        assert_eq!(s.game.inv.borrow().get("oak_log"), None);
        assert_eq!(s.outcomes(), ["done", "done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn give_all_empties_the_inventory() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("oak_log", 7), ("stick", 2), ("wooden_pickaxe", 1)]);
        run(&s, vec![task(json!({ "type": "give", "items": "all", "count": null, "player": "louis" }))]).await;
        assert_eq!(inventory(&s.game), json!({}));
        assert_eq!(json!(*s.game.given.borrow()), json!({ "oak_log": 7, "stick": 2, "wooden_pickaxe": 1 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn give_to_an_absent_player_store_without_a_chest_give_nothing() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("oak_log", 2)]);
        run(&s, vec![task(json!({ "type": "give", "items": ["oak_log"], "count": null, "player": "nobody" }))]).await;
        run(&s, vec![task(json!({ "type": "store", "items": "all", "count": null, "into": null, "player": null }))]).await;
        run(&s, vec![task(json!({ "type": "give", "items": ["stick"], "count": null, "player": "louis" }))]).await;
        assert_eq!(s.reasons(), ["player_not_found", "no_chest", "nothing_to_give"]);
        assert_eq!(s.game.count("oak_log"), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_player_called_like_what_every_object_has_is_a_player_like_any_other_given_to_when_there_not_found_when_not() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("oak_log", 2)]);
        run(&s, vec![task(json!({ "type": "give", "items": ["oak_log"], "count": 1, "player": "constructor" }))]).await;
        *s.game.player.borrow_mut() = Some(FakePlayer { name: "constructor".to_string(), distance: 30.0 });
        run(&s, vec![task(json!({ "type": "give", "items": ["oak_log"], "count": 1, "player": "constructor" }))]).await;
        assert_eq!(s.reasons(), ["player_not_found", "done"]);
        assert_eq!(json!(*s.game.given.borrow()), json!({ "oak_log": 1 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_toss_the_player_did_not_catch_is_not_reported_as_given() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        s.game.player_catches.set(false);
        run(&s, vec![task(json!({ "type": "give", "items": ["stone_pickaxe"], "count": 1, "player": "louis" }))]).await;
        assert_eq!(s.reasons(), ["not_received"]);
        assert_eq!(calls(&s.game).len(), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn hunting_explores_until_an_animal_shows_up_then_gives_the_meat() {
    local(async {
        let s = setup();
        s.game.hidden_mobs.borrow_mut().insert("sheep".to_string(), 3);
        let meat = json!(["beef", "porkchop", "mutton", "chicken", "rabbit"]);
        run(&s, vec![task(json!({ "type": "obtain", "items": meat, "count": 4 })), task(json!({ "type": "give", "items": meat, "count": null, "player": "louis" }))]).await;
        assert_eq!(s.game.hops.get(), 3);
        assert_eq!(json!(*s.game.given.borrow()), json!({ "mutton": 4 }));
        assert_eq!(s.outcomes(), ["done", "done"]);
    })
    .await;
}

fn room() -> Value {
    json!({ "width": 3, "length": 4, "height": 2, "depth": 2 })
}

fn dig(spec: Value) -> Task {
    task(json!({ "type": "dig", "room": spec, "where": { "kind": "here" }, "direction": null, "site": null }))
}

#[tokio::test(flavor = "current_thread")]
async fn digging_a_room_gets_a_pickaxe_first_then_digs_in_rounds_until_nothing_is_left() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.see("stone");
        s.game.dig_per_gesture.set(10);
        run(&s, vec![dig(room())]).await;
        assert_eq!(s.game.count("stone_pickaxe"), 1);
        assert_eq!(s.game.dug.borrow().len(), 2 * 4 + 3 * 4 * 2);
        // Four rounds of digging, and the crafting table put down twice (wooden pickaxe, then stone).
        assert_eq!(called(&s.game, "build"), 6);
        assert_eq!(s.outcomes(), ["done"]);
        assert!(s.events.borrow().contains(&ExecutorEvent::Digging { remaining: 32 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn the_dig_site_is_fixed_when_the_task_starts_and_survives_a_restart() {
    local(async {
        let first = setup();
        first.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        first.game.here.set(at(7, 70, -3));
        first.game.way.set(Facing::West);
        first.game.dig_per_gesture.set(5);
        first.game.broken.borrow_mut().insert("build".to_string());
        first.executor.submit(SubmitMode::Replace, vec![dig(room())]).await;
        // The site is saved as soon as the task starts, before any block is touched.
        let mut saved = first.saved();
        for _ in 0..20 {
            if json!(saved.queue.first())["site"] != Value::Null {
                break;
            }
            tokio::task::yield_now().await;
            saved = first.saved();
        }
        first.executor.submit(SubmitMode::Replace, vec![]).await;
        assert_eq!(json!(saved.queue), json!([{ "type": "dig", "room": room(), "where": { "kind": "here" }, "direction": null, "site": { "origin": { "x": 7, "y": 70, "z": -3 }, "facing": "west" } }]));

        // The bot restarts somewhere else: it still digs the room it started.
        let second = setup();
        second.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        second.game.here.set(at(50, 64, 50));
        second.executor.restore(saved);
        second.executor.settled().await;
        assert!(second.game.dug.borrow().contains("6,71,-3") && !second.game.dug.borrow().contains("50,65,49"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_room_can_be_dug_where_the_player_stands_in_a_given_direction() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        s.game.way.set(Facing::North);
        run(&s, vec![task(json!({ "type": "dig", "room": { "width": 1, "length": 2, "height": 2, "depth": 0 }, "where": { "kind": "player", "player": "louis" }, "direction": "east", "site": null }))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(s.game.here.get(), s.game.player_at.get());
        // From the player's spot (30, 64, 30), two blocks towards the east, two high.
        assert_eq!(sorted(s.game.dug.borrow().iter().cloned()), ["31,64,30", "31,65,30", "32,64,30", "32,65,30"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_room_next_to_the_nearest_tree_and_the_cases_where_the_spot_cannot_be_found() {
    local(async {
        let s = setup();
        carry(&s.game, "stone_pickaxe", 1);
        s.game.see("spruce_log");
        let small = json!({ "width": 1, "length": 1, "height": 2, "depth": 0 });
        run(&s, vec![task(json!({ "type": "dig", "room": small, "where": { "kind": "block", "blocks": ["spruce_log"] }, "direction": null, "site": null }))]).await;
        assert_eq!(s.game.here.get(), s.game.nearest_block_at.get());
        for r#where in [json!({ "kind": "block", "blocks": ["cherry_log"] }), json!({ "kind": "player", "player": "nobody" }), json!({ "kind": "place", "place": "nowhere" })] {
            run(&s, vec![task(json!({ "type": "dig", "room": small, "where": r#where, "direction": null, "site": null }))]).await;
        }
        assert_eq!(s.reasons(), ["done", "not_found", "player_not_found", "unknown_place"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn filling_puts_back_exactly_what_was_dug_standing_on_the_way_out() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("cobblestone", 64), ("dirt", 10)]);
        run(&s, vec![dig(room())]).await;
        let dug_count = s.game.dug.borrow().len();
        assert_eq!(s.rooms.records.borrow().last().map(|record| record.dug.len()), Some(dug_count));
        run(&s, vec![task(json!({ "type": "fill", "materials": null }))]).await;
        assert_eq!(s.outcomes(), ["done", "done"]);
        assert_eq!(s.game.dug.borrow().len(), 0);
        assert_eq!(s.game.count("cobblestone") + s.game.count("dirt"), 74 - dug_count as i64);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn filling_without_enough_blocks_says_how_many_are_missing_unless_a_material_was_asked_for() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("dirt", 5)]);
        s.game.see("stone");
        run(&s, vec![dig(room())]).await;
        run(&s, vec![task(json!({ "type": "fill", "materials": null }))]).await;
        let missing = (s.game.dug.borrow().len() - 5).to_string();
        assert!(matches!(s.reports().last(), Some(TaskReport::Blocked { reason: TaskBlockReason::MissingBlocks, subject, .. }) if *subject == missing));

        run(&s, vec![task(json!({ "type": "fill", "materials": ["cobblestone"] }))]).await;
        assert_eq!(s.outcomes().last(), Some(&"done"));
        assert_eq!(s.game.dug.borrow().len(), 0);
        assert!(has_called(&s.game, "mine cobblestone"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn filling_before_any_room_was_dug_is_refused() {
    local(async {
        let s = setup();
        run(&s, vec![task(json!({ "type": "fill", "materials": null }))]).await;
        assert_eq!(s.reasons(), ["no_room"]);
    })
    .await;
}

pub(crate) fn build_at(shape: Value, block: Option<&str>, r#where: Value) -> Task {
    task(json!({ "type": "build", "shape": shape, "block": block, "where": r#where, "direction": null, "cells": null }))
}

pub(crate) fn build(shape: Value, block: Option<&str>) -> Task {
    build_at(shape, block, json!({ "kind": "here" }))
}

fn light() -> Task {
    build(json!({ "kind": "space", "mode": "light" }), Some("torch"))
}

/** A cave 5 wide, 14 long and 3 high, its floor at y 40: what the bot perceives around it. */
fn cave(game: &FakeGame) {
    let mut space = Vec::new();
    for x in 0..5 {
        for z in 0..14 {
            for y in 40..43 {
                space.push(at(x, y, z));
            }
        }
    }
    *game.perceived.borrow_mut() = Some(space);
    game.here.set(at(2, 40, 2));
}

#[tokio::test(flavor = "current_thread")]
async fn lighting_looks_at_the_space_the_bot_stands_in_torches_where_it_is_dark_none_once_it_is_lit() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("crafting_table", 1), ("coal", 1), ("stick", 3)]);
        cave(&s.game);
        // No room was dug: what is lit is what the bot sees, whatever made the space.
        run(&s, vec![light()]).await;
        assert_eq!(s.outcomes(), ["done"]);
        let first = placed(&s.game, "torch");
        assert!(first > 0 && first <= 3, "{first} torches for 70 blocks of floor");
        let floor: Vec<Position> = s.game.perceived.borrow().clone().unwrap_or_default().into_iter().filter(|cell| cell.y == 40).collect();
        assert!(floor.iter().all(|cell| s.game.light_at(*cell).is_some_and(|light| light >= 8)));
        // Asked again, the space is already lit: nothing more is put down.
        run(&s, vec![light()]).await;
        assert_eq!(s.outcomes(), ["done", "done"]);
        assert_eq!(placed(&s.game, "torch"), first);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_space_lit_by_the_sky_needs_no_torch_and_no_space_in_sight_is_said_as_such() {
    local(async {
        let s = setup();
        cave(&s.game);
        s.game.ambient.set(15);
        run(&s, vec![light()]).await;
        assert_eq!(placed(&s.game, "torch"), 0);
        *s.game.perceived.borrow_mut() = Some(Vec::new());
        run(&s, vec![light()]).await;
        assert_eq!(s.reasons().last(), Some(&"no_space"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn building_a_wall_fetches_the_missing_blocks_then_places_them_all() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("wooden_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("cobblestone", 4)]);
        s.game.see("stone");
        s.game.ground_level.set(Some(64));
        run(&s, vec![build(json!({ "kind": "wall", "width": 5, "height": 3 }), Some("cobblestone"))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(s.game.placed.borrow().len(), 15);
        assert!(s.game.placed.borrow().values().all(|block| block == "cobblestone"));
        assert!(has_called(&s.game, "mine cobblestone"));
        assert!(s.events.borrow().contains(&ExecutorEvent::Building { remaining: 15 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_hole_is_dug_with_a_pickaxe_and_a_build_is_laid_out_once_and_survives_a_restart() {
    local(async {
        let first = setup();
        first.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        first.game.here.set(at(3, 70, 3));
        first.game.way.set(Facing::East);
        first.game.broken.borrow_mut().insert("build".to_string());
        first.executor.submit(SubmitMode::Replace, vec![build(json!({ "kind": "hole", "width": 1, "length": 2, "depth": 2 }), Some("air"))]).await;
        // The layout is saved as soon as the task starts, before any block is touched.
        let mut saved = first.saved();
        for _ in 0..20 {
            if json!(saved.queue.first())["cells"] != Value::Null {
                break;
            }
            tokio::task::yield_now().await;
            saved = first.saved();
        }
        first.executor.submit(SubmitMode::Replace, vec![]).await;
        let laid_out = json!(saved.queue.first());
        assert!(laid_out["type"] == "build" && laid_out["cells"].as_array().map(Vec::len) == Some(4));

        let second = setup();
        second.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        second.game.here.set(at(90, 64, 90));
        second.executor.restore(saved);
        second.executor.settled().await;
        assert_eq!(sorted(second.game.dug.borrow().iter().cloned()), ["4,68,3", "4,69,3", "5,68,3", "5,69,3"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn lighting_and_filling_a_space_the_bot_perceives_without_having_dug_it() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("torch", 5), ("dirt", 30)]);
        s.game.here.set(at(1, 40, 1));
        let mut cave = Vec::new();
        for x in 0..3 {
            for z in 0..4 {
                for y in 40..42 {
                    cave.push(at(x, y, z));
                }
            }
        }
        for cell in &cave {
            s.game.dug.borrow_mut().insert(format!("{},{},{}", cell.x, cell.y, cell.z));
        }
        *s.game.perceived.borrow_mut() = Some(cave.clone());

        run(&s, vec![light()]).await;
        assert_eq!(json!(*s.game.placed.borrow()), json!({ "1,40,1": "torch" }));

        run(&s, vec![build(json!({ "kind": "space", "mode": "fill" }), None)]).await;
        assert_eq!(s.outcomes(), ["done", "done"]);
        // Everything is dirt now, except the two blocks the bot stands in.
        let dirt = placed(&s.game, "dirt");
        assert_eq!(dirt, cave.len() - 2);
        assert_eq!(s.game.count("dirt"), 30 - dirt as i64);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn in_the_open_there_is_no_space_to_light_even_with_a_room_dug_elsewhere_filling_falls_back_on_that_room() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("torch", 3)]);
        run(&s, vec![light()]).await;
        assert_eq!(s.reasons(), ["no_space"]);

        run(&s, vec![dig(room()), light()]).await;
        assert_eq!(s.reasons().last(), Some(&"no_space"));

        *s.game.perceived.borrow_mut() = None;
        s.game.here.set(at(500, 64, 500));
        run(&s, vec![build(json!({ "kind": "space", "mode": "fill" }), Some("dirt"))]).await;
        assert_eq!(s.reasons().last(), Some(&"too_big"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn boxes_anchored_on_the_last_room_are_counted_from_its_near_left_floor_corner() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("torch", 2)]);
        run(
            &s,
            vec![
                dig(json!({ "width": 3, "length": 4, "height": 2, "depth": 0 })),
                build_at(json!({ "kind": "boxes", "boxes": [{ "block": "torch", "from": [0, 0, 0], "to": [0, 0, 0] }, { "block": "torch", "from": [2, 0, 3], "to": [2, 0, 3] }] }), Some("air"), json!({ "kind": "room" })),
            ],
        )
        .await;
        // Dug from (0,64,0) facing north: the room spans x -1..1, z -1..-4.
        assert_eq!(sorted(s.game.placed.borrow().keys().cloned()), ["-1,64,-1", "1,64,-4"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn lava_in_the_way_stops_the_digging() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        s.game.lava_ahead.set(true);
        run(&s, vec![dig(room())]).await;
        assert_eq!(s.reasons(), ["hazard"]);
        assert_eq!(calls(&s.game).len(), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn store_puts_items_in_the_chest() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("oak_log", 7), ("stick", 2)]);
        *s.game.chest.borrow_mut() = Some(Default::default());
        run(&s, vec![task(json!({ "type": "store", "items": ["oak_log"], "count": 4, "into": null, "player": null }))]).await;
        assert_eq!(json!(*s.game.chest.borrow()), json!({ "oak_log": 4 }));
        assert_eq!(inventory(&s.game), json!({ "oak_log": 3, "stick": 2 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn mark_then_goto_and_an_unknown_place() {
    local(async {
        let s = setup();
        s.game.here.set(at(10, 70, -5));
        run(&s, vec![task(json!({ "type": "mark", "place": "base" }))]).await;
        s.game.here.set(at(200, 64, 200));
        run(&s, vec![task(json!({ "type": "goto", "place": "base" })), task(json!({ "type": "goto", "place": "mine" }))]).await;
        assert_eq!(s.places.at("base"), Some(at(10, 70, -5)));
        assert_eq!(s.game.here.get(), at(10, 70, -5));
        assert!(matches!(s.reports().last(), Some(TaskReport::Blocked { reason: TaskBlockReason::UnknownPlace, subject, .. }) if subject == "mine"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn come_walks_to_the_player() {
    local(async {
        let s = setup();
        run(&s, vec![task(json!({ "type": "come", "player": "louis" }))]).await;
        assert_eq!(s.game.player.borrow().as_ref().map(|player| player.distance), Some(2.0));
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_stance_is_held_when_idle_suspended_by_a_task_then_resumed() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.executor.set_stance(Stance::Guard { player: "louis".to_string() });
        tick().await;
        assert_eq!(calls(&s.game), ["guard"]);
        s.executor.submit(SubmitMode::Append, vec![obtain("oak_log", 2)]).await;
        tick().await;
        assert_eq!(calls(&s.game), ["guard", "mine oak_log", "guard"]);
        s.executor.set_stance(Stance::Free);
        s.executor.settled().await;
        assert_eq!(s.game.count("oak_log"), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_stance_set_just_before_a_replace_does_not_swallow_the_stop_request() {
    local(async {
        let s = setup();
        s.executor.set_stance(Stance::Follow { player: "louis".to_string() });
        // No pause in between: the follow gesture has not started yet when the replace asks it to stop.
        s.executor.submit(SubmitMode::Replace, vec![task(json!({ "type": "come", "player": "louis" }))]).await;
        tick().await;
        // Whether or not the follow had time to start, the task ran and the stance came back after it.
        let made = calls(&s.game);
        assert_eq!(made[made.len() - 2..], ["goToPlayer", "follow"]);
        s.executor.set_stance(Stance::Free);
        s.executor.settled().await;
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn replace_cancels_the_running_task_an_empty_replace_stops_everything() {
    local(async {
        let s = setup();
        s.game.see("stone");
        // No tree anywhere: the first task would explore for a long time.
        s.executor.submit(SubmitMode::Replace, vec![obtain("stone_pickaxe", 1)]).await;
        carry(&s.game, "oak_log", 1);
        run(&s, vec![obtain("oak_planks", 4)]).await;
        assert_eq!(s.game.count("oak_planks"), 4);
        assert_eq!(s.game.inv.borrow().get("stone_pickaxe"), None);
        assert_eq!(s.reports().iter().map(|report| report.task().clone()).collect::<Vec<_>>(), [obtain("oak_planks", 4)]);

        s.executor.submit(SubmitMode::Replace, vec![obtain("stone_pickaxe", 1)]).await;
        run(&s, vec![]).await;
        assert!(s.executor.state().queue.is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn the_queue_is_persisted_and_a_new_executor_resumes_it() {
    local(async {
        let first = setup();
        first.executor.submit(SubmitMode::Replace, vec![obtain("stone_pickaxe", 1)]).await;
        let saved = first.saved();
        assert_eq!(saved.queue, [obtain("stone_pickaxe", 1)]);
        first.executor.submit(SubmitMode::Replace, vec![]).await;

        let second = setup();
        second.game.see("oak_log");
        second.game.see("stone");
        *second.game.inv.borrow_mut() = first.game.inv.borrow().clone();
        carry(&second.game, "oak_planks", 4);
        second.executor.restore(saved);
        second.executor.settled().await;
        assert_eq!(second.game.count("stone_pickaxe"), 1);
    })
    .await;
}

// ---- standing goals: staying alive comes before whatever was asked ----------------------

fn monster(kind: &str, x: i64) -> Threat {
    Threat { id: 1, kind: kind.to_string(), position: at(x, 64, 0), angry: false }
}

fn zombie(x: i64) -> Threat {
    monster("zombie", x)
}

fn menaced(game: &FakeGame, monsters: Vec<Threat>) {
    *game.monsters.borrow_mut() = monsters;
}

#[tokio::test(flavor = "current_thread")]
async fn an_angry_enderman_is_hidden_from_in_a_wall_then_struck_from_there_and_only_then_is_the_way_out_taken() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.set_inv(&[("iron_sword", 1)]);
        s.game.monsters_leave_after.set(1000);
        menaced(&s.game, vec![Threat { angry: true, ..monster("enderman", 9) }]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["niche", "strike", "leaveNiche", "mine oak_log"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn with_no_wall_to_dig_into_an_armed_bot_strikes_an_angry_enderman_first() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.set_inv(&[("iron_sword", 1)]);
        s.game.wall.set(false);
        menaced(&s.game, vec![Threat { angry: true, ..monster("enderman", 9) }]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["fight", "mine oak_log"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_monster_close_by_is_fought_before_the_task_goes_on() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_sword", 1)]);
        s.game.see("oak_log");
        menaced(&s.game, vec![zombie(3)]);
        run(&s, vec![obtain("oak_log", 2)]).await;
        assert_eq!(calls(&s.game), ["fight", "mine oak_log"]);
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_creeper_is_kept_away_from_and_a_weak_bot_digs_in_from_any_monster_around() {
    local(async {
        let creeper = setup();
        creeper.game.see("oak_log");
        menaced(&creeper.game, vec![monster("creeper", 3)]);
        run(&creeper, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&creeper.game), ["flee", "mine oak_log"]);

        let weak = setup();
        weak.game.see("oak_log");
        weak.game.health.set(5);
        menaced(&weak.game, vec![zombie(10)]);
        run(&weak, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&weak.game), ["shelter", "unshelter", "mine oak_log"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_monster_out_of_reach_of_a_healthy_armed_bot_changes_nothing() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.set_inv(&[("stone_sword", 1)]);
        menaced(&s.game, vec![zombie(10)]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["mine oak_log"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_monster_that_cannot_be_dealt_with_does_not_hold_the_task_for_ever() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.set_inv(&[("stone_sword", 1)]);
        menaced(&s.game, vec![zombie(3)]);
        s.game.broken.borrow_mut().insert("fight".to_string());
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(called(&s.game, "fight"), 4);
        assert_eq!(calls(&s.game).last().map(String::as_str), Some("mine oak_log"));
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn with_nothing_to_do_a_monster_still_wakes_the_bot_up_and_no_end_of_queue_is_announced() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_sword", 1)]);
        menaced(&s.game, vec![zombie(3)]);
        wait(1000).await;
        s.executor.settled().await;
        assert_eq!(calls(&s.game), ["fight"]);
        assert!(s.events.borrow().is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn ore_out_of_sight_is_dug_for_not_looked_for_by_walking_around() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 4), ("crafting_table", 1), ("cooked_beef", 3)]);
        s.game.hidden.borrow_mut().insert("iron_ore".to_string(), 3);
        run(&s, vec![obtain("raw_iron", 2)]).await;
        assert_eq!(calls(&s.game), ["tunnel", "tunnel", "tunnel", "mine raw_iron"]);
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn running_out_of_breath_comes_before_anything_else() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.air.set(5);
        s.game.set_inv(&[("stone_sword", 1)]);
        menaced(&s.game, vec![zombie(3)]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["surface", "fight", "mine oak_log"]);
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn going_back_for_dropped_things_is_tried_once_and_failing_does_not_drop_what_was_asked_for() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.broken.borrow_mut().insert("goTo".to_string());
        run(&s, vec![task(json!({ "type": "recover", "at": { "x": 40, "y": 30, "z": -12 } })), obtain("oak_log", 1)]).await;
        assert_eq!(called(&s.game, "goTo"), 1);
        assert_eq!(s.outcomes(), ["blocked", "done"]);
        assert_eq!(s.game.count("oak_log"), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn bare_handed_the_bot_digs_in_from_a_monster_instead_of_fighting_it_and_comes_out_when_it_is_gone() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        menaced(&s.game, vec![zombie(3)]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["shelter", "unshelter", "mine oak_log"]);
        assert!(s.events.borrow().iter().any(|event| matches!(event, ExecutorEvent::Sheltering { .. })));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn bare_handed_at_night_the_bot_stays_dug_in_till_morning_even_when_all_is_quiet() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        menaced(&s.game, vec![zombie(3)]);
        s.game.night.set(true);
        s.executor.submit(SubmitMode::Replace, vec![obtain("oak_log", 1)]).await;
        wait(150).await;
        // The zombie is long gone, and the bot has not moved.
        assert_eq!((calls(&s.game), s.game.monsters.borrow().len()), (vec!["shelter".to_string()], 0));
        s.game.night.set(false);
        s.executor.settled().await;
        assert_eq!(calls(&s.game), ["shelter", "unshelter", "mine oak_log"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn dug_in_the_monsters_are_listened_for_once_per_check() {
    local(async {
        let naps: Rc<RefCell<Vec<u64>>> = Rc::default();
        let noted = naps.clone();
        let s = setup_with(SetupOptions { nap: Some(Rc::new(move |ms| noted.borrow_mut().push(ms))), ..SetupOptions::default() });
        s.game.see("oak_log");
        menaced(&s.game, vec![zombie(3)]);
        s.game.monsters_leave_after.set(6);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["shelter", "unshelter", "mine oak_log"]);
        // Each check but the last, which comes out, is followed by a wait of a second.
        let checks = naps.borrow().iter().filter(|ms| **ms == 1000).count() + 1;
        assert_eq!((checks, s.game.heard.get()), (7, 7));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_cut_a_stance_short_is_not_given_as_the_reason_of_a_later_interruption() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_sword", 1)]);
        s.game.see("oak_log");
        s.executor.set_stance(Stance::Guard { player: "louis".to_string() });
        tick().await;
        // A monster while guarding: the watch cuts the stance, the monster is fought, the stance is taken up again.
        menaced(&s.game, vec![zombie(3)]);
        wait(1000).await;
        assert_eq!(calls(&s.game), ["guard", "fight", "guard"]);
        // Later a gesture is cut by something else (a reflex of the body): no alarm is its reason.
        s.game.interrupt_once.borrow_mut().insert("mine oak_log".to_string());
        s.executor.submit(SubmitMode::Append, vec![obtain("oak_log", 1)]).await;
        tick().await;
        s.executor.set_stance(Stance::Free);
        s.executor.settled().await;
        let interruptions: Vec<Option<String>> = s.events.borrow().iter().filter_map(|event| if let ExecutorEvent::Interrupted { why } = event { Some(why.clone()) } else { None }).collect();
        assert_eq!(interruptions, [None]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn where_there_is_no_digging_in_running_is_what_is_left() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        menaced(&s.game, vec![zombie(3)]);
        s.game.no_shelter.set(true);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["shelter", "flee", "mine oak_log"]);
    })
    .await;
}

fn index_of_call(game: &FakeGame, name: &str) -> Option<usize> {
    game.calls.borrow().iter().position(|call| call == name)
}

#[tokio::test(flavor = "current_thread")]
async fn the_makings_of_a_sword_in_the_bags_it_is_made_on_the_spot_then_the_monster_is_fought() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.set_inv(&[("oak_planks", 4), ("stick", 2), ("crafting_table", 1)]);
        menaced(&s.game, vec![zombie(3)]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        let made = calls(&s.game).join(", ");
        assert!(has_called(&s.game, "craft wooden_sword"), "{made}");
        assert!(index_of_call(&s.game, "fight") > index_of_call(&s.game, "craft wooden_sword"), "{made}");
        assert!(!has_called(&s.game, "shelter"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn outnumbered_even_armed_the_bot_digs_in_armor_lets_it_take_on_more() {
    local(async {
        let horde = || (1..=3).map(|id| Threat { id, kind: "zombie".to_string(), position: at(3, 64, id), angry: false }).collect::<Vec<_>>();
        let bare = setup();
        bare.game.set_inv(&[("stone_sword", 1)]);
        menaced(&bare.game, horde());
        run(&bare, vec![task(json!({ "type": "mark", "place": "here" }))]).await;
        assert_eq!(calls(&bare.game).first().map(String::as_str), Some("shelter"));
        let clad = setup();
        clad.game.set_inv(&[("stone_sword", 1)]);
        *clad.game.wearing.borrow_mut() = ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"].iter().map(|piece| (piece.to_string(), 1)).collect();
        menaced(&clad.game, horde());
        run(&clad, vec![task(json!({ "type": "mark", "place": "here" }))]).await;
        assert_eq!(calls(&clad.game).first().map(String::as_str), Some("fight"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn at_the_first_sign_of_monsters_in_the_neighbourhood_a_weapon_is_made_if_the_makings_are_there() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.set_inv(&[("oak_planks", 4), ("stick", 2), ("crafting_table", 1)]);
        // Too far to be a threat yet, near enough to be heard.
        menaced(&s.game, vec![zombie(14)]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert!(has_called(&s.game, "craft wooden_sword"), "{}", calls(&s.game).join(", "));
        assert!(!has_called(&s.game, "fight") && !has_called(&s.game, "shelter"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn digging_in_the_dark_with_torches_in_the_bags_the_bot_lights_its_way_first() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("torch", 2)]);
        s.game.see("stone");
        s.game.dug.borrow_mut().insert("0,64,0".to_string());
        s.game.dug.borrow_mut().insert("0,65,0".to_string());
        s.game.brightness.set(3);
        run(&s, vec![obtain("cobblestone", 2)]).await;
        assert_eq!(calls(&s.game), ["build", "mine cobblestone"]);
        assert_eq!(s.game.placed.borrow().get("0,64,0").map(String::as_str), Some("torch"));
        assert_eq!(s.game.count("torch"), 1);

        // No torch: nothing to light with, the digging goes on in the dark.
        let without = setup();
        without.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        without.game.see("stone");
        without.game.brightness.set(3);
        run(&without, vec![obtain("cobblestone", 2)]).await;
        assert_eq!(calls(&without.game), ["mine cobblestone"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn armor_put_on_as_soon_as_it_is_made_is_not_made_again() {
    local(async {
        let s = setup();
        s.game.wearing.borrow_mut().insert("iron_helmet".to_string(), 1);
        run(&s, vec![obtain("iron_helmet", 1)]).await;
        assert!(calls(&s.game).is_empty());
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_nether_portal_out_of_two_bricks_an_obsidian_frame_then_a_fire_lit_at_its_foot() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("obsidian", 14), ("flint_and_steel", 1), ("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)]);
        s.game.ground_level.set(Some(64));
        // Two bricks: a frame, then a fire. In an obsidian frame the fire becomes a portal.
        run(&s, vec![build(json!({ "kind": "frame", "width": 4, "height": 5 }), Some("obsidian")), build(json!({ "kind": "single" }), Some("fire"))]).await;
        assert_eq!(s.outcomes(), ["done", "done"]);
        assert_eq!(placed(&s.game, "obsidian"), 14);
        assert_eq!(placed(&s.game, "nether_portal"), 1);
        assert_eq!(calls(&s.game).last().map(String::as_str), Some("use flint_and_steel"));
        assert_eq!(s.game.inv.borrow().get("obsidian"), None);
        // The fire became a portal: that is what is remembered, not the obsidian around it.
        assert_eq!(s.places.noted.borrow().iter().map(|landmark| landmark.kind.clone()).collect::<Vec<_>>(), ["nether_portal"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_hungry_bot_eats_before_going_on_with_its_task() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.hunger.set(6);
        s.game.set_inv(&[("cooked_beef", 2)]);
        run(&s, vec![obtain("oak_log", 1)]).await;
        assert_eq!(calls(&s.game), ["eat cooked_beef", "mine oak_log"]);
        assert_eq!(s.game.count("cooked_beef"), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_wheat_field_earth_brought_in_where_there_is_rock_tilled_around_a_block_of_water_then_sown() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("wooden_hoe", 1), ("wheat_seeds", 24), ("water_bucket", 1), ("dirt", 24)]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![build(json!({ "kind": "floor", "width": 5, "length": 5 }), Some("wheat"))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(placed(&s.game, "farmland"), 24);
        assert_eq!(placed(&s.game, "wheat"), 24);
        assert_eq!(placed(&s.game, "water"), 1);
        assert_eq!(s.game.count("bucket"), 1);
        assert_eq!(s.game.inv.borrow().get("wheat_seeds"), None);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_crafting_table_that_is_both_workbench_and_furniture_is_not_picked_up_and_put_down_for_ever() {
    local(async {
        let s = setup();
        s.game.ground_level.set(Some(64));
        s.game.set_inv(&[("oak_planks", 12), ("stick", 4), ("cobblestone", 11), ("stone_pickaxe", 1)]);
        // One table to craft the furnace on, and one cell of the plan that must hold a table.
        run(&s, vec![build(json!({ "kind": "boxes", "boxes": [{ "block": "crafting_table", "from": [3, 0, 3], "to": [3, 0, 3] }, { "block": "furnace", "from": [4, 0, 3], "to": [4, 0, 3] }] }), Some("air"))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert!(called(&s.game, "collect crafting_table") <= 2, "{}", calls(&s.game).join(", "));
        assert!(placed(&s.game, "furnace") > 0 && placed(&s.game, "crafting_table") > 0);
    })
    .await;
}

fn crossings(game: &FakeGame) -> Vec<String> {
    calls(game).into_iter().filter(|call| call == "cross" || call == "goTo").collect()
}

#[tokio::test(flavor = "current_thread")]
async fn a_portal_in_sight_takes_the_bot_to_the_nether_and_the_way_back_is_remembered() {
    local(async {
        let s = setup();
        s.game.see("nether_portal");
        run(&s, vec![task(json!({ "type": "travel", "dimension": "the_nether" }))]).await;
        assert_eq!(*s.game.dimension.borrow(), "the_nether");
        assert_eq!(crossings(&s.game), ["goTo", "cross"]);
        assert_eq!(s.outcomes(), ["done"]);
        // The portal it used, and the one it came out of: both are places to come back to.
        assert_eq!(s.places.noted.borrow().iter().filter(|entry| entry.kind == "nether_portal").count(), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_portal_remembered_out_of_sight_is_walked_to_first_and_used_again_to_come_back() {
    local(async {
        let s = setup();
        let portal = at(40, 64, 40);
        *s.places.known.borrow_mut() = Some(Rc::new(move |kind, dimension| {
            if kind != "nether_portal" {
                Vec::new()
            } else if dimension == "overworld" {
                vec![portal]
            } else {
                vec![at(5, 64, 5)]
            }
        }));
        run(&s, vec![task(json!({ "type": "travel", "dimension": "the_nether" })), task(json!({ "type": "travel", "dimension": "overworld" }))]).await;
        assert_eq!(*s.game.dimension.borrow(), "overworld");
        assert_eq!(crossings(&s.game), ["goTo", "cross", "goTo", "cross"]);
        assert_eq!(s.outcomes(), ["done", "done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn no_portal_known_nor_in_sight_the_trip_is_blocked_not_guessed() {
    local(async {
        let s = setup();
        run(&s, vec![task(json!({ "type": "travel", "dimension": "the_nether" }))]).await;
        assert_eq!(*s.game.dimension.borrow(), "overworld");
        assert_eq!(s.outcomes().first(), Some(&"blocked"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn the_end_is_not_reached_through_a_portal_of_the_nether() {
    local(async {
        let s = setup();
        s.game.see("nether_portal");
        run(&s, vec![task(json!({ "type": "travel", "dimension": "the_end" }))]).await;
        assert_eq!(*s.game.dimension.borrow(), "overworld");
        assert_eq!(s.outcomes().first(), Some(&"blocked"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn armor_that_is_carried_goes_on_while_the_bot_works_gold_first_in_the_nether() {
    local(async {
        let s = setup();
        *s.game.dimension.borrow_mut() = "the_nether".to_string();
        s.game.set_inv(&[("golden_boots", 1), ("iron_boots", 1), ("iron_helmet", 1), ("cooked_beef", 4)]);
        run(&s, vec![task(json!({ "type": "obtain", "items": ["cooked_beef"], "count": 1 })), task(json!({ "type": "obtain", "items": ["cooked_beef"], "count": 6 }))]).await;
        assert_eq!(calls(&s.game).into_iter().filter(|call| call.starts_with("wear")).collect::<Vec<_>>(), ["wear golden_boots", "wear iron_helmet"]);
        assert_eq!(sorted(s.game.wearing.borrow().keys().cloned()), ["golden_boots", "iron_helmet"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_emerald_is_bought_from_a_villager_with_the_crop_it_pays_for() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("wheat", 45)]);
        s.game.hidden_mobs.borrow_mut().insert("villager".to_string(), 2);
        run(&s, vec![task(json!({ "type": "obtain", "items": ["emerald"], "count": 2 }))]).await;
        assert_eq!(s.game.count("emerald"), 2);
        assert_eq!(s.game.count("wheat"), 5);
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}
