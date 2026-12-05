// `livestock.test.ts`, the tests that ask the engine: breeding, leading animals somewhere.
// (The table is with `vocab::livestock`; what `progress.ts` says of a report, the turn, the
// patterns and the rules of the hands are layers above or beside this crate.)
use serde_json::json;
use vocab::{Position, Task};

use super::harness::{local, setup, Setup};
use super::tests::{calls, run, task};
use crate::fake_game::FakeHerd;

/** `setup(inventory, visible)` of the TypeScript: a pen is known. */
fn farm(inventory: &[(&str, i64)], visible: &[&str]) -> Setup {
    let s = setup();
    s.game.set_inv(inventory);
    for kind in visible {
        s.game.see(kind);
    }
    s.places.put("pen", PEN);
    s
}

const PEN: Position = Position { x: 10, y: 64, z: 10 };

fn breed(mob: &str, pairs: i64) -> Task {
    task(json!({ "type": "breed", "mob": mob, "pairs": pairs }))
}

fn herd(mob: &str, count: i64, place: &str) -> Task {
    task(json!({ "type": "herd", "mob": mob, "count": count, "place": place }))
}

fn animals(s: &Setup, mob: &str, adults: i64, young: i64, led: i64) {
    s.game.herds.borrow_mut().insert(mob.to_string(), FakeHerd { adults, young, led });
}

fn young(s: &Setup, mob: &str) -> i64 {
    s.game.herds.borrow()[mob].young
}

#[tokio::test(flavor = "current_thread")]
async fn two_grown_cows_and_wheat_in_the_bags_they_are_fed_and_there_is_a_calf() {
    local(async {
        let s = farm(&[("wheat", 4)], &[]);
        animals(&s, "cow", 3, 0, 0);
        run(&s, vec![breed("cow", 2)]).await;
        assert_eq!(s.reasons(), ["done"]);
        // Three cows make one pair, whatever was asked.
        assert_eq!((young(&s, "cow"), s.game.count("wheat")), (1, 2));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn breeding_takes_two() {
    local(async {
        let s = farm(&[("wheat", 4)], &[]);
        animals(&s, "cow", 1, 3, 0);
        run(&s, vec![breed("cow", 1)]).await;
        assert_eq!(s.reasons(), ["no_pair"]);
        assert!(calls(&s.game).is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_they_are_fed_with_is_fetched_like_anything_else_wheat_for_the_cows_is_harvested_first() {
    local(async {
        let s = farm(&[], &["wheat:ripe"]);
        animals(&s, "cow", 2, 0, 0);
        run(&s, vec![breed("cow", 1)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(calls(&s.game), ["mine wheat", "breed cow"]);
        assert_eq!(young(&s, "cow"), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn no_food_to_be_had_right_now_the_same_answers_as_for_anything_that_grows_or_is_far_to_seek() {
    local(async {
        let waiting = farm(&[], &["wheat:growing"]);
        animals(&waiting, "cow", 2, 0, 0);
        run(&waiting, vec![breed("cow", 1)]).await;
        assert_eq!(waiting.reasons(), ["not_ready"]);
        let far = farm(&[], &[]);
        animals(&far, "pig", 2, 0, 0);
        run(&far, vec![breed("pig", 1)]).await;
        assert_eq!(far.reasons(), ["scarce"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn animals_that_have_just_bred_will_not_again_nothing_to_do_for_now_said_as_such() {
    local(async {
        let s = farm(&[("wheat", 4)], &[]);
        animals(&s, "sheep", 2, 1, 0);
        s.game.resting.set(true);
        run(&s, vec![breed("sheep", 1)]).await;
        assert_eq!(s.reasons(), ["resting"]);
        assert_eq!(s.game.count("wheat"), 4);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn leading_animals_to_a_place_done_when_they_stand_there() {
    local(async {
        let s = farm(&[("wheat_seeds", 3)], &[]);
        animals(&s, "chicken", 2, 1, 0);
        run(&s, vec![herd("chicken", 2, "pen")]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(calls(&s.game), ["herd chicken"]);
        assert_eq!(s.game.led_to.get(), Some(PEN));
        // Already there: nothing to do.
        s.game.calls.borrow_mut().clear();
        run(&s, vec![herd("chicken", 2, "pen")]).await;
        assert_eq!(s.reasons().last(), Some(&"done"));
        assert!(calls(&s.game).is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn nothing_to_lead_nowhere_to_lead_to_or_animals_that_will_not_come() {
    local(async {
        let none = farm(&[("wheat", 2)], &[]);
        run(&none, vec![herd("cow", 2, "pen")]).await;
        assert_eq!(none.reasons(), ["not_found"]);
        let nowhere = farm(&[("wheat", 2)], &[]);
        animals(&nowhere, "cow", 2, 0, 0);
        run(&nowhere, vec![herd("cow", 2, "barn")]).await;
        assert_eq!(nowhere.reasons(), ["unknown_place"]);
        let stubborn = farm(&[("wheat", 2)], &[]);
        animals(&stubborn, "cow", 2, 0, 0);
        stubborn.game.broken.borrow_mut().insert("herd cow".to_string());
        run(&stubborn, vec![herd("cow", 2, "pen")]).await;
        assert_eq!(stubborn.reasons(), ["step_failed"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_script_waits_on_creatures_being_somewhere() {
    local(async {
        let s = farm(&[], &[]);
        animals(&s, "chicken", 2, 0, 2);
        s.game.led_to.set(Some(PEN));
        let script = |count: i64| task(json!({ "type": "script", "label": "hens in", "ensures": { "kind": "creatures", "mob": "chicken", "place": "pen", "within": 3, "count": count }, "bricks": ["wait 10"] }));
        // Two are there: nothing is played. Three are asked for: the gestures are played, and it still does not hold.
        run(&s, vec![script(2)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert!(calls(&s.game).is_empty());
        run(&s, vec![script(3)]).await;
        assert_eq!(s.reasons().last(), Some(&"step_failed"));
    })
    .await;
}
