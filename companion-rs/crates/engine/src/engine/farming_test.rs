// `farming.test.ts`: what is ripe is harvested, what is growing is left alone and said so, what
// was never sown is said so too. The tests that ask the engine, and with them the plans of the
// fields they lay out (`shapes.ts`) and the names of the crops (`crops.ts`), which the test file
// keeps beside them. What `progress.ts` says of a report is a layer above; the turn
// (`validate.ts`), the rules of the hands and the compositions are not of this crate; the two
// tests of what a goal looks at are with `perception.rs`.
use serde_json::json;
use vocab::crops::{crop_kind, crop_named, Stage};
use vocab::room::Facing;
use vocab::shapes::{shape_cells, Frame, PlannedCell, Shape};
use vocab::{Position, Task, WorldView};

use super::harness::{local, setup, Setup};
use super::tests::{calls, has_called, inventory, obtain, placed, run, task};
use crate::fake_game::FakePlayer;

/** `setup(inventory, visible)` of the TypeScript. */
fn farm(inventory: &[(&str, i64)], visible: &[&str]) -> Setup {
    let s = setup();
    s.game.set_inv(inventory);
    for kind in visible {
        s.game.see(kind);
    }
    s
}

fn search(item: &str, count: i64) -> Task {
    task(json!({ "type": "search", "items": [item], "count": count }))
}

fn plot(block: &str, width: i64, length: i64) -> Task {
    task(json!({ "type": "build", "shape": { "kind": "floor", "width": width, "length": length }, "block": block, "where": { "kind": "here" }, "direction": "north", "cells": null }))
}

/** `shapeCells({ kind: 'floor', width, length }, { origin: { x: 0, y: 64, z: 0 }, facing: 'north' }, block, true)`. */
fn plan(block: &str, width: i64, length: i64) -> Vec<PlannedCell> {
    let frame = Frame { origin: Position { x: 0, y: 64, z: 0 }, facing: Facing::North };
    shape_cells(&Shape::Floor { width, length, dry: false }, &frame, block, true)
}

fn at(cells: &[PlannedCell], x: i64, y: i64, z: i64) -> Option<&PlannedCell> {
    cells.iter().find(|cell| cell.x == x && cell.y == y && cell.z == z)
}

fn block_at(cells: &[PlannedCell], x: i64, y: i64, z: i64) -> Option<&str> {
    at(cells, x, y, z).map(|cell| cell.block.as_str())
}

fn accepts(cells: &[PlannedCell], x: i64, y: i64, z: i64, block: &str) -> bool {
    at(cells, x, y, z).and_then(|cell| cell.accept.as_ref()).is_some_and(|accept| accept.iter().any(|accepted| accepted == block))
}

fn of(cells: &[PlannedCell], block: &str) -> usize {
    cells.iter().filter(|cell| cell.block == block).count()
}

fn named(word: &str) -> Option<&'static str> {
    crop_named(word).map(|crop| crop.block.as_str())
}

/** `[...game.placed.values()]`. */
fn laid(s: &Setup) -> Vec<String> {
    s.game.placed.borrow().values().cloned().collect()
}

fn carried(s: &Setup, item: &str) -> bool {
    s.game.inv.borrow().contains_key(item)
}

#[test]
fn the_table_of_crops_a_kind_names_a_plant_and_its_stage_a_word_names_a_crop() {
    assert_eq!(crop_kind("wheat:ripe").map(|(crop, stage)| (crop.gives.as_str(), stage)), Some(("wheat", Stage::Ripe)));
    assert!(crop_kind("wheat").is_none());
    assert!(crop_kind("stone:ripe").is_none());
    assert_eq!(["carrot", "carrots", "potatoes", "wheat_seeds", "beetroot"].map(named), [Some("carrots"), Some("carrots"), Some("potatoes"), Some("wheat"), Some("beetroots")]);
}

#[tokio::test(flavor = "current_thread")]
async fn ripe_wheat_in_sight_it_is_harvested_and_bread_is_made_of_it() {
    local(async {
        let s = farm(&[("crafting_table", 1)], &["wheat:ripe"]);
        run(&s, vec![obtain("bread", 2)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(s.game.count("bread"), 2);
        assert!(has_called(&s.game, "mine wheat"), "{}", calls(&s.game).join(", "));
        // Nobody went walking about for it.
        assert_eq!(s.game.hops.get(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn sown_and_still_growing_nothing_to_do_for_now_and_it_is_said_as_such() {
    local(async {
        let s = farm(&[], &["wheat:growing"]);
        run(&s, vec![obtain("wheat", 3), obtain("oak_log", 1)]).await;
        assert_eq!(s.reasons(), ["not_ready"]);
        assert_eq!(s.game.hops.get(), 0);
        assert!(calls(&s.game).is_empty());
        assert_eq!(s.reports().len(), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn never_sown_said_so_without_wandering_off_to_look_for_a_field() {
    local(async {
        let s = farm(&[], &[]);
        run(&s, vec![obtain("bread", 1)]).await;
        assert_eq!(s.reasons(), ["not_sown"]);
        assert_eq!(s.game.hops.get(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_grows_is_not_a_way_to_anything_else_food_for_a_trip_underground_still_comes_from_hunting() {
    local(async {
        let s = farm(&[("stone_pickaxe", 1), ("crafting_table", 1), ("furnace", 1), ("coal", 4), ("stick", 4)], &["iron_ore", "stone"]);
        s.game.mobs.borrow_mut().insert("cow".to_string());
        run(&s, vec![obtain("iron_pickaxe", 1)]).await;
        assert!(!has_called(&s.game, "mine wheat"));
        assert_eq!(s.game.count("iron_pickaxe"), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_first_carrot_is_far_to_seek_said_so_with_where_it_comes_from_and_nobody_wanders_off_unasked() {
    local(async {
        let s = farm(&[], &[]);
        s.game.hidden.borrow_mut().insert("carrots:ripe".to_string(), 3);
        run(&s, vec![obtain("carrot", 4)]).await;
        assert_eq!(s.reasons(), ["scarce"]);
        assert_eq!(s.game.hops.get(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_search_that_was_agreed_to_goes_far_and_harvests_what_it_finds() {
    local(async {
        let s = farm(&[], &[]);
        // Further than an ordinary look around ever goes.
        s.game.hidden.borrow_mut().insert("carrots:ripe".to_string(), 20);
        run(&s, vec![search("carrot", 4)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(s.game.hops.get(), 20);
        assert_eq!(s.game.count("carrot"), 4);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_search_comes_back_empty_handed_after_a_long_while_not_for_ever() {
    local(async {
        let s = farm(&[], &[]);
        run(&s, vec![search("carrot", 4)]).await;
        assert_eq!(s.reasons(), ["not_found"]);
        assert_eq!(s.game.hops.get(), 60);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn with_a_carrot_in_the_bags_there_is_nothing_to_search_for_it_is_sown() {
    local(async {
        let s = farm(&[("carrot", 1)], &[]);
        run(&s, vec![obtain("carrot", 8)]).await;
        assert_eq!(s.reasons(), ["not_sown"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn the_same_goes_for_a_creature_a_slime_ball_is_far_to_seek_and_found_by_a_search() {
    local(async {
        let asked = farm(&[("wooden_sword", 1)], &[]);
        asked.game.hidden_mobs.borrow_mut().insert("slime".to_string(), 2);
        run(&asked, vec![obtain("slime_ball", 1)]).await;
        assert_eq!(asked.reasons(), ["scarce"]);
        assert_eq!(asked.game.hops.get(), 0);

        let agreed = farm(&[("wooden_sword", 1)], &[]);
        agreed.game.hidden_mobs.borrow_mut().insert("slime".to_string(), 15);
        run(&agreed, vec![search("slime_ball", 1)]).await;
        assert_eq!(agreed.reasons(), ["done"]);
        assert_eq!(agreed.game.count("slime_ball"), 1);
        // And something made of it says what is missing behind it.
        let made = farm(&[("wooden_sword", 1), ("crafting_table", 1)], &[]);
        run(&made, vec![obtain("slime_block", 1)]).await;
        assert_eq!(made.reasons(), ["scarce"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_lies_where_the_bot_cannot_go_is_said_to_be_out_of_reach_search_or_not() {
    local(async {
        let s = farm(&[], &[]);
        run(&s, vec![obtain("nether_wart", 1)]).await;
        assert_eq!(s.reasons(), ["beyond"]);
        assert_eq!(s.game.hops.get(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn in_the_nether_what_only_the_nether_holds_is_a_long_search_like_any_other_and_what_is_of_the_overworld_is_out_of_reach() {
    local(async {
        let s = farm(&[], &[]);
        *s.game.dimension.borrow_mut() = "the_nether".to_string();
        run(&s, vec![obtain("nether_wart", 1)]).await;
        assert_eq!(s.reasons(), ["scarce"]);
        assert_eq!(s.game.hops.get(), 0);
        run(&s, vec![obtain("carrot", 1)]).await;
        assert_eq!(s.reasons(), ["scarce", "beyond"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn wild_sugar_cane_is_looked_for_by_walking_around_like_anything_found_in_the_open() {
    local(async {
        let s = farm(&[], &[]);
        s.game.hidden.borrow_mut().insert("sugar_cane:ripe".to_string(), 2);
        run(&s, vec![obtain("sugar_cane", 3)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(s.game.hops.get(), 2);
        assert_eq!(s.game.count("sugar_cane"), 3);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn giving_everything_away_keeps_enough_seed_to_sow_again_asking_for_the_seed_by_name_gives_it_all() {
    local(async {
        let louis = || Some(FakePlayer { name: "louis".to_string(), distance: 2.0 });
        let all = farm(&[("wheat_seeds", 20), ("carrot", 5), ("cobblestone", 10)], &[]);
        *all.game.player.borrow_mut() = louis();
        run(&all, vec![task(json!({ "type": "give", "items": "all", "count": null, "player": "louis" }))]).await;
        assert_eq!(inventory(&all.game), json!({ "wheat_seeds": 8, "carrot": 5 }));

        let named = farm(&[("wheat_seeds", 20)], &[]);
        *named.game.player.borrow_mut() = louis();
        run(&named, vec![task(json!({ "type": "give", "items": ["wheat_seeds"], "count": null, "player": "louis" }))]).await;
        assert_eq!(inventory(&named.game), json!({}));
    })
    .await;
}

#[test]
fn the_plan_of_a_plantation_of_sugar_cane_a_channel_every_third_column_a_row_on_either_side() {
    let cells = plan("sugar_cane", 4, 9);
    // Four wide, centred: x -1..2. The second column (x 0) is the channel.
    assert_eq!(block_at(&cells, 0, 63, -1), Some("water"));
    // Water runs eight blocks: the channel is only dug, until it needs more.
    assert_eq!([2, 3, 8].map(|along| block_at(&cells, 0, 63, -along)), [Some("air"), Some("air"), Some("air")]);
    assert_eq!(block_at(&cells, 0, 63, -9), Some("water"));
    assert!(at(&cells, 0, 64, -1).is_none());
    // Cane on either side, on ground that may stay what it is.
    assert_eq!(block_at(&cells, -1, 64, -1), Some("sugar_cane"));
    assert_eq!(block_at(&cells, 1, 64, -1), Some("sugar_cane"));
    assert_eq!(block_at(&cells, 2, 64, -1), Some("sugar_cane"));
    assert_eq!(block_at(&cells, -1, 63, -1), Some("dirt"));
    assert!(accepts(&cells, -1, 63, -1, "sand") && accepts(&cells, -1, 63, -1, "grass_block"));
    assert_eq!(of(&cells, "sugar_cane"), 27);
    // One column asked for: two are taken, there is no cane without water beside it.
    let narrow = plan("sugar_cane", 1, 3);
    assert_eq!((of(&narrow, "sugar_cane"), of(&narrow, "water")), (3, 1));
}

#[tokio::test(flavor = "current_thread")]
async fn a_plantation_of_sugar_cane_the_channel_is_dug_and_filled_earth_is_brought_in_over_rock_the_cane_is_planted() {
    local(async {
        // (A pickaxe to dig the channel in rock, and what the engine likes to have at hand to make a spare.)
        let s = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("dirt", 8), ("sugar_cane", 8), ("water_bucket", 1)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("sugar_cane", 3, 4)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(placed(&s.game, "sugar_cane"), 8);
        assert_eq!(placed(&s.game, "water"), 1);
        assert_eq!(placed(&s.game, "dirt"), 8);
        assert!(!carried(&s, "sugar_cane"));
        assert_eq!(s.game.count("bucket"), 1);
        // The rest of the channel was dug out for the water to run down.
        assert_eq!(s.game.block_at(Position { x: 0, y: 63, z: -3 }).as_deref(), Some("air"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_bed_of_nether_wart_soul_sand_under_every_plant_no_water() {
    local(async {
        let s = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("soul_sand", 6), ("nether_wart", 6)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("nether_wart", 3, 2)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!([placed(&s.game, "soul_sand"), placed(&s.game, "nether_wart"), placed(&s.game, "water")], [6, 6, 0]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn no_soul_sand_no_wart_both_come_from_the_nether_and_that_is_what_is_said() {
    local(async {
        let short = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("nether_wart", 6)], &[]);
        short.game.ground_level.set(Some(64));
        run(&short, vec![plot("nether_wart", 3, 2)]).await;
        assert_eq!(short.reasons(), ["beyond"]);
        assert_eq!(short.game.hops.get(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn ripe_sugar_cane_nearby_is_cut_with_none_planted_and_none_growing_wild_it_is_looked_for_on_foot() {
    local(async {
        let near = farm(&[], &["sugar_cane:ripe"]);
        run(&near, vec![obtain("sugar_cane", 4)]).await;
        assert_eq!(near.reasons(), ["done"]);
        assert_eq!(near.game.hops.get(), 0);
        // Planted but not grown yet: nothing to do for now.
        let young = farm(&[], &["sugar_cane:growing"]);
        run(&young, vec![obtain("paper", 3)]).await;
        assert_eq!(young.reasons(), ["not_ready"]);
    })
    .await;
}

// ---- stems: the fruit grows beside the plant, as a block of its own ----------------------

#[test]
fn melons_and_pumpkins_are_grown_under_their_plural_name_the_fruit_alone_stays_a_block_to_build_with() {
    assert_eq!(["melons", "melon_seeds", "melon_slice", "pumpkins", "Pumpkin Seeds"].map(named), [Some("melon_stem"), Some("melon_stem"), Some("melon_stem"), Some("pumpkin_stem"), Some("pumpkin_stem")]);
    assert_eq!(["melon", "pumpkin"].map(named), [None, None]);
}

#[test]
fn no_word_at_all_names_no_crop() {
    assert_eq!(["", "   "].map(named), [None, None]);
}

#[test]
fn the_plan_of_a_field_of_pumpkins_a_row_of_stems_a_bare_row_for_the_fruit_water_in_the_middle() {
    let cells = plan("pumpkin_stem", 5, 3);
    // Five wide, centred: x -2..2. Stems on x -2, 0 and 2, the water in place of the middle one.
    assert_eq!([-2, 0, 2].map(|x| block_at(&cells, x, 64, -1)), [Some("pumpkin_stem"), Some("pumpkin_stem"), Some("pumpkin_stem")]);
    assert_eq!(block_at(&cells, 0, 63, -2), Some("water"));
    assert_eq!(of(&cells, "pumpkin_stem"), 8);
    assert_eq!(of(&cells, "farmland"), 8);
    // Between them, ground that may stay what it is, and nothing standing on it but a fruit.
    assert_eq!(block_at(&cells, -1, 63, -1), Some("dirt"));
    assert!(accepts(&cells, -1, 63, -1, "grass_block"));
    assert_eq!(at(&cells, -1, 64, -1).and_then(|cell| cell.accept.clone()), Some(vec!["air".to_string(), "pumpkin".to_string()]));
}

#[tokio::test(flavor = "current_thread")]
async fn a_field_of_melons_is_tilled_watered_and_sown_every_other_row_left_bare() {
    local(async {
        let s = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("dirt", 14), ("wooden_hoe", 1), ("melon_seeds", 8), ("water_bucket", 1)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("melon_stem", 5, 3)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!([placed(&s.game, "melon_stem"), placed(&s.game, "water")], [8, 1]);
        assert!(!carried(&s, "melon_seeds"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_melon_in_sight_is_taken_like_any_block_stems_without_fruit_are_waited_for_with_neither_melons_are_far_to_seek() {
    local(async {
        let near = farm(&[], &["melon"]);
        run(&near, vec![obtain("melon_slice", 1)]).await;
        assert_eq!(near.reasons(), ["done"]);
        assert!(has_called(&near.game, "mine melon_slice"), "{}", calls(&near.game).join(", "));
        let young = farm(&[], &["melon_stem:growing"]);
        run(&young, vec![obtain("melon_slice", 1)]).await;
        assert_eq!(young.reasons(), ["not_ready"]);
        assert_eq!(young.game.hops.get(), 0);
        let none = farm(&[], &[]);
        run(&none, vec![obtain("melon_slice", 1)]).await;
        assert_eq!(none.reasons(), ["scarce"]);
        assert_eq!(none.game.hops.get(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn pumpkins_lie_about_in_the_open_looked_for_on_foot_unless_stems_are_growing_right_here() {
    local(async {
        let wild = farm(&[], &[]);
        wild.game.hidden.borrow_mut().insert("pumpkin".to_string(), 2);
        run(&wild, vec![obtain("pumpkin", 1)]).await;
        assert_eq!(wild.reasons(), ["done"]);
        assert!(wild.game.hops.get() > 0);
        let young = farm(&[], &["pumpkin_stem:growing"]);
        run(&young, vec![obtain("pumpkin", 1)]).await;
        assert_eq!(young.reasons(), ["not_ready"]);
        assert_eq!(young.game.hops.get(), 0);
    })
    .await;
}

// ---- cocoa: it hangs on the side of a jungle log ------------------------------------------

#[test]
fn the_plan_of_a_cocoa_plantation_a_post_of_jungle_log_two_blocks_tall_a_pod_on_each_of_its_sides() {
    let cells = plan("cocoa", 3, 3);
    // Three wide, centred: x -1..1, z -1..-3. The post stands in the middle.
    assert_eq!([block_at(&cells, 0, 64, -2), block_at(&cells, 0, 65, -2)], [Some("jungle_log"), Some("jungle_log")]);
    assert!(accepts(&cells, 0, 64, -2, "stripped_jungle_log"));
    assert_eq!([block_at(&cells, -1, 64, -2), block_at(&cells, 1, 65, -2), block_at(&cells, 0, 64, -1), block_at(&cells, 0, 65, -3)], [Some("cocoa"); 4]);
    assert_eq!(of(&cells, "cocoa"), 8);
    // The corners stay free to walk round it.
    assert!(at(&cells, -1, 64, -1).is_none());
}

#[tokio::test(flavor = "current_thread")]
async fn a_cocoa_plantation_the_post_goes_up_first_then_the_beans_against_it() {
    local(async {
        let s = farm(&[("jungle_log", 2), ("cocoa_beans", 8)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("cocoa", 3, 3)]).await;
        assert_eq!(s.reasons(), ["done"]);
        let laid = laid(&s);
        assert_eq!([placed(&s.game, "jungle_log"), placed(&s.game, "cocoa")], [2, 8]);
        // No pod was asked for before the log it hangs on.
        assert!(laid.iter().position(|block| block == "jungle_log") < laid.iter().position(|block| block == "cocoa"), "{}", laid.join(", "));
        assert!(!carried(&s, "cocoa_beans"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn ripe_cocoa_is_harvested_with_beans_in_the_bags_and_none_growing_a_plantation_is_what_is_missing() {
    local(async {
        let ripe = farm(&[], &["cocoa:ripe"]);
        run(&ripe, vec![obtain("cocoa_beans", 2)]).await;
        assert_eq!(ripe.reasons(), ["done"]);
        let young = farm(&[], &["cocoa:growing"]);
        run(&young, vec![obtain("cocoa_beans", 2)]).await;
        assert_eq!(young.reasons(), ["not_ready"]);
    })
    .await;
}

// ---- bamboo, cactus, sweet berries: lines of the table --------------------------------------

#[test]
fn a_cactus_stands_alone_a_field_of_it_is_a_checkerboard_on_sand() {
    let cells = plan("cactus", 3, 3);
    let cacti: Vec<&PlannedCell> = cells.iter().filter(|cell| cell.block == "cactus").collect();
    assert_eq!(cacti.len(), 5);
    // No two side by side.
    assert!(cacti.iter().all(|a| !cacti.iter().any(|b| (a.x - b.x).abs() + (a.z - b.z).abs() == 1)));
    assert_eq!(of(&cells, "sand"), 5);
}

#[tokio::test(flavor = "current_thread")]
async fn bamboo_is_planted_as_a_shoot_and_a_shoot_in_the_cell_is_as_good_as_the_plant() {
    local(async {
        let cells = plan("bamboo", 2, 2);
        assert_eq!(cells.iter().find(|cell| cell.block == "bamboo").and_then(|cell| cell.accept.clone()), Some(vec!["bamboo".to_string(), "bamboo_sapling".to_string()]));
        let s = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("dirt", 4), ("bamboo", 4)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("bamboo", 2, 2)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(placed(&s.game, "bamboo"), 4);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn fields_of_cactus_and_of_sweet_berries_are_laid_out_and_sown_what_is_ripe_is_taken_what_is_growing_waited_for() {
    local(async {
        let sand = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("sand", 5), ("cactus", 5)], &[]);
        sand.game.ground_level.set(Some(64));
        run(&sand, vec![plot("cactus", 3, 3)]).await;
        assert_eq!(sand.reasons(), ["done"]);
        let bushes = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("dirt", 4), ("sweet_berries", 4)], &[]);
        bushes.game.ground_level.set(Some(64));
        run(&bushes, vec![plot("sweet_berry_bush", 2, 2)]).await;
        assert_eq!(bushes.reasons(), ["done"]);
        assert_eq!(named("sweet berries"), Some("sweet_berry_bush"));
        for (kind, item) in [("cactus", "cactus"), ("bamboo", "bamboo"), ("sweet_berry_bush", "sweet_berries")] {
            let ripe = farm(&[], &[&format!("{kind}:ripe")]);
            run(&ripe, vec![obtain(item, 2)]).await;
            assert_eq!(ripe.reasons(), ["done"], "{kind}");
            let young = farm(&[], &[&format!("{kind}:growing")]);
            run(&young, vec![obtain(item, 2)]).await;
            assert_eq!(young.reasons(), ["not_ready"], "{kind}");
            assert_eq!(young.game.hops.get(), 0, "{kind}");
        }
    })
    .await;
}

// ---- trees: a sapling is planted, the tree it becomes is felled like any other ---------------

#[tokio::test(flavor = "current_thread")]
async fn a_plantation_of_saplings_one_every_third_cell_each_way_on_earth_sapling_names_any_of_them() {
    local(async {
        let cells = plan("birch_sapling", 7, 4);
        assert_eq!(of(&cells, "birch_sapling"), 6);
        assert_eq!(of(&cells, "dirt"), 6);
        let s = farm(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("dirt", 6), ("birch_sapling", 6)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("birch_sapling", 7, 4)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert_eq!(placed(&s.game, "birch_sapling"), 6);
        // A log is still a log: naming it plants nothing.
        assert_eq!(named("oak_log"), None);
        assert_eq!(named("oak sapling"), Some("oak_sapling"));
    })
    .await;
}

// The plantation of whole squares, of "a dark oak only grows from four saplings": the foot of
// four sown back is `feetOf`, a composition.
#[test]
fn a_dark_oak_only_grows_from_four_saplings_a_plantation_of_whole_squares() {
    let saplings = |width: i64, length: i64| of(&plan("dark_oak_sapling", width, length), "dark_oak_sapling");
    // Two squares side by side with three cells between them; the eighth column would start a third one and cannot finish it.
    assert_eq!(saplings(8, 2), 8);
    assert_eq!(saplings(7, 3), 8);
    assert_eq!(saplings(1, 5), 0);
}

#[tokio::test(flavor = "current_thread")]
async fn trees_felled_to_be_sown_back_trees_are_counted_each_one_sown_back_from_the_leaves_before_the_next() {
    local(async {
        let plain = farm(&[], &["oak_log"]);
        run(&plain, vec![obtain("oak_log", 2)]).await;
        assert_eq!(plain.reasons(), ["done"]);
        assert!(plain.game.placed.borrow().is_empty());
        let sown = farm(&[], &["oak_log", "oak_leaves"]);
        sown.game.ground_level.set(Some(64));
        sown.game.placed.borrow_mut().insert("3,63,3".to_string(), "dirt".to_string());
        run(&sown, vec![task(json!({ "type": "obtain", "items": ["oak_log"], "count": 2, "trees": 2 }))]).await;
        assert_eq!(sown.reasons(), ["done"]);
        // The tree, then its sapling out of the leaves and back at its foot, and only then the next tree.
        assert_eq!(calls(&sown.game), ["mine oak_log", "mine oak_sapling", "build", "mine oak_log"]);
        assert_eq!(sown.game.block_at(sown.game.stump.get()).as_deref(), Some("oak_sapling"));
        // Two trees, whatever logs they gave: five each here, where a count of logs would have stopped at one tree.
        assert_eq!(sown.game.count("oak_log"), 10);
        // The report is of the task as it was asked: no stump is left in it.
        let reported: Vec<serde_json::Value> = sown.reports().iter().map(|report| serde_json::to_value(report.task()).expect("a task")).collect();
        assert_eq!(reported.len(), 1);
        assert_eq!((reported[0]["trees"].clone(), reported[0].get("stumps")), (json!(2), None));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_sapling_is_looked_for_in_the_leaves_of_its_tree() {
    local(async {
        let s = farm(&[], &["oak_leaves"]);
        run(&s, vec![obtain("oak_sapling", 1)]).await;
        assert_eq!(s.reasons(), ["done"]);
        assert!(has_called(&s.game, "mine oak_sapling"), "{}", calls(&s.game).join(", "));
    })
    .await;
}

// ---- mushrooms: out of the light, taken as they are -----------------------------------------

#[tokio::test(flavor = "current_thread")]
async fn mushrooms_are_planted_with_gaps_on_the_ground_as_it_is_in_daylight_it_is_said_to_be_too_bright() {
    local(async {
        let cells = plan("brown_mushroom", 5, 5);
        assert_eq!((cells.len(), cells.iter().all(|cell| cell.block == "brown_mushroom")), (4, true));
        // The fake game is dark until told otherwise: a cave.
        let cave = farm(&[("brown_mushroom", 4)], &[]);
        cave.game.ground_level.set(Some(64));
        run(&cave, vec![plot("brown_mushroom", 5, 5)]).await;
        assert_eq!(cave.reasons(), ["done"]);
        assert_eq!(placed(&cave.game, "brown_mushroom"), 4);
        let day = farm(&[("brown_mushroom", 4)], &[]);
        day.game.ground_level.set(Some(64));
        day.game.ambient.set(15);
        run(&day, vec![plot("brown_mushroom", 5, 5)]).await;
        assert_eq!(day.reasons(), ["too_bright"]);
        assert!(day.game.placed.borrow().is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_mushroom_in_sight_is_picked_none_around_they_are_looked_for_on_foot() {
    local(async {
        let near = farm(&[], &["red_mushroom:ripe"]);
        run(&near, vec![obtain("red_mushroom", 2)]).await;
        assert_eq!(near.reasons(), ["done"]);
        let far = farm(&[], &[]);
        far.game.hidden.borrow_mut().insert("red_mushroom:ripe".to_string(), 2);
        run(&far, vec![obtain("red_mushroom", 1)]).await;
        assert_eq!(far.reasons(), ["done"]);
        assert!(far.game.hops.get() > 0);
    })
    .await;
}

// ---- glow berries: a vine under a beam, picked by hand ---------------------------------------

#[tokio::test(flavor = "current_thread")]
async fn a_trellis_of_glow_berries_a_post_a_beam_two_blocks_up_a_vine_under_each_block_of_it() {
    local(async {
        let cells = plan("cave_vines", 3, 4);
        // Three wide, centred: the beam runs down the middle column, z -1..-4, at y 66.
        assert_eq!([block_at(&cells, 0, 64, -1), block_at(&cells, 0, 65, -1), block_at(&cells, 0, 66, -1), block_at(&cells, 0, 66, -4)], [Some("cobblestone"); 4]);
        assert_eq!([block_at(&cells, 0, 65, -2), block_at(&cells, 0, 65, -4)], [Some("cave_vines"); 2]);
        assert_eq!(at(&cells, 0, 65, -2).and_then(|cell| cell.accept.clone()), Some(vec!["cave_vines".to_string(), "cave_vines_plant".to_string()]));
        assert_eq!(of(&cells, "cave_vines"), 3);
        assert_eq!(named("glow berries"), Some("cave_vines"));
        let s = farm(&[("cobblestone", 6), ("glow_berries", 3)], &[]);
        s.game.ground_level.set(Some(64));
        run(&s, vec![plot("cave_vines", 3, 4)]).await;
        assert_eq!(s.reasons(), ["done"]);
        let laid = laid(&s);
        assert_eq!([placed(&s.game, "cobblestone"), placed(&s.game, "cave_vines")], [6, 3]);
        // The beam was up before anything was hung under it.
        let first = |block: &str| laid.iter().position(|name| name == block);
        let last = |block: &str| laid.iter().rposition(|name| name == block);
        assert!(last("cobblestone") < last("cave_vines") && first("cobblestone") < first("cave_vines"), "{}", laid.join(", "));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_vine_bearing_berries_is_picked_one_that_bears_none_yet_is_waited_for_none_planted_they_are_far_to_seek() {
    local(async {
        let ripe = farm(&[], &["cave_vines:ripe"]);
        run(&ripe, vec![obtain("glow_berries", 2)]).await;
        assert_eq!(ripe.reasons(), ["done"]);
        let young = farm(&[], &["cave_vines:growing"]);
        run(&young, vec![obtain("glow_berries", 2)]).await;
        assert_eq!(young.reasons(), ["not_ready"]);
        let none = farm(&[], &[]);
        run(&none, vec![obtain("glow_berries", 2)]).await;
        assert_eq!(none.reasons(), ["scarce"]);
    })
    .await;
}
