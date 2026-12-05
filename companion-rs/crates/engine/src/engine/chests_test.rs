// `engine/chests.test.ts`, test for test, but the five that ask the check of a turn
// (`validate.ts`), which are for the crate that holds it: "the model may send reserve, with an
// item or a place, and is told when it names neither", "the model may send take, and a pattern
// may not", "\"the chest at the player's side\" is refused when the player is not in sight, and
// says what to send instead", "what only a chest can give is promised when the bot knows the
// chest, and refused when it does not" and "the model is told when the chest it names is not one
// the bot knows".
use std::rc::Rc;

use serde_json::{json, Value};
use vocab::{AccessRule, ContainerSeen, Containers, Inventory, Position, Task};

use super::harness::{local, setup_with, Setup, SetupOptions};
use super::tests::{calls, obtain, run, task};
use crate::fake_game::{FakeContainers, FakeGame, Vault};

const HOME: Position = Position { x: 12, y: 64, z: 0 };
const FAR_CHEST: Position = Position { x: 40, y: 64, z: 0 };

fn setup_open(open: bool) -> Setup {
    setup_with(SetupOptions { containers: Some(Rc::new(FakeContainers::new(open))), hooked: true, ..SetupOptions::default() })
}

fn setup() -> Setup {
    setup_open(true)
}

fn items(list: &[(&str, i64)]) -> Inventory {
    list.iter().map(|(item, count)| (item.to_string(), *count)).collect()
}

fn key(at: Position) -> String {
    format!("{},{},{}", at.x, at.y, at.z)
}

fn at(x: i64, y: i64, z: i64) -> Position {
    Position { x, y, z }
}

/** A chest the bot has opened before: it knows what it held (`seen`), and it stands there, holding `real`. */
fn remember_as(setup: &Setup, at: Position, seen: &[(&str, i64)], block: &str, real: &[(&str, i64)]) {
    setup.game.vaults.borrow_mut().insert(key(at), Vault { block: block.to_string(), items: items(real) });
    setup.containers.opened(ContainerSeen { block: block.to_string(), at, dimension: "overworld".to_string(), items: items(seen) });
}

fn remember(setup: &Setup, at: Position, held: &[(&str, i64)]) {
    remember_as(setup, at, held, "chest", held);
}

fn known(setup: &Setup) -> Value {
    json!(setup.containers.containers("overworld").iter().map(|record| record.items.clone()).collect::<Vec<_>>())
}

fn vault(game: &FakeGame, at: &str) -> Value {
    json!(game.vaults.borrow().get(at).map(|vault| vault.items.clone()))
}

fn store(item: &str, count: i64, into: Option<&str>, player: Option<&str>) -> Task {
    task(json!({ "type": "store", "items": [item], "count": count, "into": into, "player": player }))
}

#[tokio::test(flavor = "current_thread")]
async fn what_was_seen_in_a_chest_is_fetched_when_it_is_needed() {
    local(async {
        let s = setup();
        remember(&s, HOME, &[("oak_planks", 8)]);
        run(&s, vec![obtain("oak_planks", 4)]).await;
        assert_eq!(s.game.count("oak_planks"), 4);
        assert_eq!(calls(&s.game).into_iter().filter(|call| call != "goTo").collect::<Vec<_>>(), ["take oak_planks"]);
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_is_made_of_what_is_in_the_chest_the_planks_come_out_of_it_for_the_sticks() {
    local(async {
        let s = setup();
        remember(&s, HOME, &[("oak_planks", 8)]);
        run(&s, vec![obtain("stick", 4)]).await;
        assert_eq!(s.game.count("stick"), 4);
        assert!(calls(&s.game).contains(&"take oak_planks".to_string()));
        assert!(!calls(&s.game).contains(&"mine oak_log".to_string()));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_item_forbidden_by_a_rule_is_not_taken_and_nothing_else_gives_it() {
    local(async {
        let s = setup();
        remember(&s, HOME, &[("oak_planks", 8)]);
        s.containers.add_rule(AccessRule { item: Some("oak_planks".to_string()), area: None, allowed: false });
        run(&s, vec![obtain("oak_planks", 4)]).await;
        assert!(!calls(&s.game).iter().any(|call| call.starts_with("take")));
        assert_eq!(s.game.inv.borrow().get("oak_planks"), None);
        assert_ne!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn with_the_chests_closed_only_the_ones_the_bot_put_down_are_used() {
    local(async {
        let s = setup_open(false);
        remember(&s, HOME, &[("oak_planks", 8)]);
        remember(&s, at(20, 64, 0), &[("oak_planks", 8)]);
        s.containers.own.borrow_mut().insert("20,64,0".to_string());
        run(&s, vec![obtain("oak_planks", 4)]).await;
        assert_eq!(s.game.count("oak_planks"), 4);
        assert_eq!(s.game.here.get().x, 20, "went to its own chest, not the other one");
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_chest_holding_less_than_was_remembered_is_read_again_not_insisted_on() {
    local(async {
        let s = setup();
        // The player took most of it since: the bot remembers 8, there are 2.
        remember_as(&s, HOME, &[("oak_planks", 8)], "chest", &[("oak_planks", 2)]);
        run(&s, vec![obtain("oak_planks", 4)]).await;
        assert_eq!(s.game.count("oak_planks"), 2);
        assert_eq!(s.containers.containers("overworld").first().and_then(|record| record.items.get("oak_planks").copied()), Some(0), "what the chest holds now is known");
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_chest_that_is_gone_is_forgotten() {
    local(async {
        let s = setup();
        remember(&s, HOME, &[("oak_planks", 8)]);
        s.game.vaults.borrow_mut().shift_remove(&key(HOME));
        run(&s, vec![obtain("oak_planks", 4)]).await;
        assert_eq!(s.containers.containers("overworld").len(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn stored_in_a_chest_remembered_from_before_when_none_is_close() {
    local(async {
        let s = setup();
        remember(&s, FAR_CHEST, &[]);
        s.game.set_inv(&[("oak_log", 4)]);
        run(&s, vec![store("oak_log", 4, None, None)]).await;
        assert_eq!(s.game.inv.borrow().get("oak_log"), None);
        assert_eq!(vault(&s.game, "40,64,0"), json!({ "oak_log": 4 }));
        assert_eq!(known(&s)[0], json!({ "oak_log": 4 }), "and now it knows what is in there");
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn stored_in_an_ender_chest_which_every_other_one_then_shows() {
    local(async {
        let s = setup();
        remember_as(&s, FAR_CHEST, &[], "ender_chest", &[]);
        remember_as(&s, at(90, 64, 0), &[], "ender_chest", &[]);
        s.game.set_inv(&[("diamond", 3)]);
        run(&s, vec![store("diamond", 3, None, None)]).await;
        assert_eq!(json!(*s.containers.ender.borrow()), json!({ "diamond": 3 }));
        assert_eq!(known(&s), json!([{ "diamond": 3 }, { "diamond": 3 }]));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn fetched_from_an_ender_chest_wherever_it_was_filled() {
    local(async {
        let s = setup();
        remember_as(&s, FAR_CHEST, &[("diamond", 3)], "ender_chest", &[("diamond", 3)]);
        *s.containers.ender.borrow_mut() = items(&[("diamond", 3)]);
        run(&s, vec![obtain("diamond", 2)]).await;
        assert_eq!(s.game.count("diamond"), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn no_chest_known_and_none_close_refused_as_before() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("oak_log", 4)]);
        run(&s, vec![store("oak_log", 4, None, None)]).await;
        assert_eq!(s.outcomes(), ["blocked"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_reserve_task_writes_the_rule_an_item_anywhere_or_the_chests_around_a_place() {
    local(async {
        let s = setup();
        s.game.player_at.set(at(5, 64, 5));
        run(
            &s,
            vec![
                task(json!({ "type": "reserve", "item": "diamond", "place": null, "allowed": false, "player": "louis" })),
                task(json!({ "type": "reserve", "item": null, "place": "player", "allowed": false, "player": "louis" })),
            ],
        )
        .await;
        assert_eq!(s.outcomes(), ["done", "done"]);
        let rules = s.containers.rules.borrow();
        assert_eq!(json!(rules[0]), json!({ "item": "diamond", "area": null, "allowed": false }));
        assert_eq!(json!(rules[1].area), json!({ "dimension": "overworld", "at": { "x": 5, "y": 64, "z": 5 }, "radius": 3 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_chest_the_bot_puts_down_is_a_place_to_store_into_from_then_on() {
    local(async {
        let s = setup();
        s.game.set_inv(&[("chest", 1)]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![task(json!({ "type": "build", "shape": { "kind": "single" }, "block": "chest", "where": { "kind": "here" }, "direction": null, "cells": null }))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        let known = s.containers.containers("overworld");
        assert_eq!(known.len(), 1);
        assert_eq!(known[0].block, "chest");
        assert_eq!(known[0].seen, None, "never looked into");
    })
    .await;
}

// ---- a chest the player points at ------------------------------------------------

/** A chest the bot has never seen: it is there in the world, and nowhere in the bot's memory. */
fn unseen(game: &FakeGame, at: Position, held: &[(&str, i64)]) {
    game.vaults.borrow_mut().insert(key(at), Vault { block: "chest".to_string(), items: items(held) });
}

fn take_task(items: Option<&[&str]>, place: Option<&str>, count: Option<i64>) -> Task {
    task(json!({ "type": "take", "items": items, "count": count, "place": place, "player": "louis" }))
}

#[tokio::test(flavor = "current_thread")]
async fn the_player_points_at_a_chest_never_seen_the_bot_takes_what_was_asked_and_tells_what_is_left() {
    local(async {
        let s = setup();
        s.game.player_at.set(at(30, 64, 30));
        unseen(&s.game, at(31, 64, 30), &[("diamond", 5), ("bread", 9)]);
        run(&s, vec![take_task(Some(&["diamond"]), Some("player"), Some(2))]).await;
        assert_eq!(s.game.count("diamond"), 2);
        let events: Vec<String> = s.events.borrow().iter().map(|event| serde_json::to_string(event).expect("written")).collect();
        assert!(events.iter().any(|event| event.contains("chest_opened") && event.contains("\"diamond\":3") && event.contains("\"bread\":9")));
        assert_eq!(known(&s)[0], json!({ "diamond": 3, "bread": 9 }), "known from now on");
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn asked_in_person_the_chest_is_opened_to_the_bot_whatever_the_rules_say() {
    local(async {
        let s = setup_open(false);
        s.containers.add_rule(AccessRule { item: Some("diamond".to_string()), area: None, allowed: false });
        s.game.player_at.set(at(30, 64, 30));
        unseen(&s.game, at(31, 64, 30), &[("diamond", 5)]);
        run(&s, vec![take_task(Some(&["diamond"]), Some("player"), None)]).await;
        assert_eq!(s.game.count("diamond"), 5);
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn looking_only_nothing_is_taken_and_the_chest_is_known_afterwards() {
    local(async {
        let s = setup();
        unseen(&s.game, at(5, 64, 0), &[("oak_log", 40)]);
        run(&s, vec![take_task(None, None, None)]).await;
        assert_eq!(s.game.inv.borrow().get("oak_log"), None);
        assert_eq!(known(&s)[0], json!({ "oak_log": 40 }));
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_the_chest_does_not_hold_is_said_and_what_it_holds_is_known_all_the_same() {
    local(async {
        let s = setup();
        unseen(&s.game, at(5, 64, 0), &[("oak_log", 40)]);
        run(&s, vec![take_task(Some(&["diamond"]), None, None)]).await;
        assert_eq!(s.outcomes(), ["blocked"]);
        assert_eq!(known(&s)[0], json!({ "oak_log": 40 }));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn no_chest_where_the_player_points_refused_not_invented() {
    local(async {
        let s = setup();
        s.game.player_at.set(at(30, 64, 30));
        run(&s, vec![take_task(Some(&["diamond"]), Some("player"), None)]).await;
        assert_eq!(s.outcomes(), ["blocked"]);
    })
    .await;
}

// ---- a chest chosen to store into -------------------------------------------------

fn store_into(into: Option<&str>, item: &str, count: i64) -> Task {
    store(item, count, into, Some("louis"))
}

#[tokio::test(flavor = "current_thread")]
async fn stored_into_the_ender_chest_asked_for_not_into_the_ordinary_chest_that_is_nearer() {
    local(async {
        let s = setup();
        // An ordinary chest right by the bot.
        *s.game.chest.borrow_mut() = Some(Inventory::new());
        remember_as(&s, FAR_CHEST, &[], "ender_chest", &[]);
        s.game.set_inv(&[("diamond", 3)]);
        run(&s, vec![store_into(Some("ender"), "diamond", 3)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(json!(*s.game.chest.borrow()), json!({}), "the chest at hand is left alone");
        assert_eq!(json!(*s.containers.ender.borrow()), json!({ "diamond": 3 }));
        assert_eq!(s.game.inv.borrow().get("diamond"), None);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn no_ender_chest_known_refused_and_the_ordinary_one_is_not_used_instead() {
    local(async {
        let s = setup();
        *s.game.chest.borrow_mut() = Some(Inventory::new());
        s.game.set_inv(&[("diamond", 3)]);
        run(&s, vec![store_into(Some("ender"), "diamond", 3)]).await;
        assert_eq!(s.outcomes(), ["blocked"]);
        assert_eq!(json!(*s.game.chest.borrow()), json!({}));
        assert_eq!(s.game.count("diamond"), 3);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn stored_into_the_chest_nearest_to_a_place_that_was_named() {
    local(async {
        let s = setup();
        s.places.put("home", at(200, 64, 200));
        remember(&s, at(203, 64, 201), &[]);
        remember(&s, at(40, 64, 0), &[]);
        s.game.set_inv(&[("oak_log", 5)]);
        run(&s, vec![store_into(Some("home"), "oak_log", 5)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(vault(&s.game, "203,64,201"), json!({ "oak_log": 5 }));
        assert_eq!(vault(&s.game, "40,64,0"), json!({}));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_ender_chest_in_sight_is_looked_into_by_name_and_is_known_afterwards() {
    local(async {
        let s = setup();
        *s.game.chest.borrow_mut() = Some(Inventory::new());
        s.game.vaults.borrow_mut().insert("4,64,0".to_string(), Vault { block: "ender_chest".to_string(), items: Inventory::new() });
        s.game.vaults.borrow_mut().insert("3,64,0".to_string(), Vault { block: "chest".to_string(), items: items(&[("bread", 2)]) });
        run(&s, vec![task(json!({ "type": "take", "items": null, "count": null, "place": "ender", "player": "louis" }))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        // The ordinary chest, nearer, was not the one opened.
        assert_eq!(s.containers.containers("overworld").iter().map(|record| record.block.clone()).collect::<Vec<_>>(), ["ender_chest"]);
    })
    .await;
}
