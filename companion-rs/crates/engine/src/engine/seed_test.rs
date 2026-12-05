// `engine/seed.test.ts`, test for test, but the two that ask the check of a turn (`validate.ts`):
// "the model is told why it cannot, and what it can ask for" and "a height is a height of the
// world, and implies the walk" are for the crate that holds it.
use std::rc::Rc;

use indexmap::IndexSet;
use seed::{create_seed, open_world, Structures};
use serde_json::json;
use vocab::js;
use vocab::scarce::SCARCE;
use vocab::{Column, ExecutorEvent, HeadingSource, Position, Seed, SeedSpot, Task};

use super::harness::{local, setup_with, Setup, SetupOptions};
use super::tests::{calls, called, has_called, run, task};
use crate::fake_game::FakeGame;

fn tools() -> Rc<dyn Structures> {
    open_world(42, "1.21.1").expect("the world of 1.21.1")
}

fn seed_of() -> Rc<dyn Seed> {
    create_seed(42, Some(tools()))
}

fn setup(seed: Option<Rc<dyn Seed>>) -> Setup {
    setup_with(SetupOptions { seed, ..SetupOptions::default() })
}

fn locate(what: &str, go: bool, y: Option<i64>) -> Task {
    task(json!({ "type": "locate", "what": what, "go": go, "y": y }))
}

fn located(setup: &Setup) -> Option<SeedSpot> {
    setup.events.borrow().iter().find_map(|event| if let ExecutorEvent::Located { spot } = event { Some(spot.clone()) } else { None })
}

/** The first heading told: what, how far, and how it was found. */
fn heading(setup: &Setup) -> Option<(String, i64, HeadingSource)> {
    setup.events.borrow().iter().find_map(|event| if let ExecutorEvent::Heading { what, away, source, .. } = event { Some((what.clone(), *away, *source)) } else { None })
}

fn at(x: i64, y: i64, z: i64) -> Position {
    Position { x, y, z }
}

fn walked(game: &FakeGame) -> bool {
    game.calls.borrow().iter().any(|call| call.starts_with("goTo"))
}

#[tokio::test(flavor = "current_thread")]
async fn the_nearest_village_is_told_and_nothing_is_made_up_of_its_height() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(100, 70, -100));
        run(&s, vec![locate("village", false, None)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        let spot = located(&s).expect("located");
        assert_eq!(spot.kind, "village");
        assert_eq!(spot.dimension, "overworld");
        // No walk, and no place: where the ground is up there nobody knows, so nothing is remembered of it yet.
        assert!(!walked(&s.game));
        assert_eq!(s.places.spots.borrow().len(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_place_the_player_named_village_is_never_overwritten() {
    local(async {
        let s = setup(Some(seed_of()));
        s.places.put("village", at(1, 64, 1));
        run(&s, vec![locate("village", true, None)]).await;
        assert_eq!(s.places.at("village"), Some(at(1, 64, 1)));
        assert!(s.places.at("nearest_village").is_some());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_fortress_is_told_in_the_coordinates_of_the_nether() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(800, 64, 800));
        run(&s, vec![locate("nether_fortress", false, None)]).await;
        let spot = located(&s).expect("located");
        assert_eq!(spot.dimension, "the_nether");
        assert!(js::hypot(&[(spot.x - 100) as f64, (spot.z - 100) as f64]) <= 800.0, "around one eighth of where the bot is");
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn slime_chunks_need_no_structure_rules() {
    local(async {
        let s = setup(Some(create_seed(42, None)));
        run(&s, vec![locate("slime_chunk", false, None)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert!(located(&s).is_some());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn without_the_seed_tools_nothing_is_found() {
    local(async {
        let s = setup(None);
        run(&s, vec![locate("village", false, None)]).await;
        assert_eq!(s.outcomes(), ["blocked"]);
        assert!(located(&s).is_none());
    })
    .await;
}

fn village() -> SeedSpot {
    seed_of().locate("village", Column { x: 100, z: -100 }, 6000.0, None).expect("a village")
}

fn horizontally(game: &FakeGame, x: i64, z: i64) -> f64 {
    let here = game.here.get();
    js::hypot(&[(here.x - x) as f64, (here.z - z) as f64])
}

#[tokio::test(flavor = "current_thread")]
async fn asked_to_go_there_the_bot_walks_to_the_column_whatever_the_height_and_remembers_the_place_on_arrival() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(100, 70, -100));
        run(&s, vec![locate("village", true, None)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        // The walk is to a column: no height is ever given to it, so none can be the wrong one.
        assert!(has_called(&s.game, "goToColumn"));
        assert!(!has_called(&s.game, "goTo"));
        let village = village();
        assert!(horizontally(&s.game, village.x, village.z) <= 6.0, "stands at the village");
        assert_eq!(s.places.at("nearest_village"), Some(s.game.here.get()));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_long_way_is_walked_in_legs_as_far_as_the_world_is_loaded_each_time() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(100, 70, -100));
        s.game.column_leg.set(150.0);
        run(&s, vec![locate("village", true, None)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert!(called(&s.game, "goToColumn") > 1, "several legs");
        let village = village();
        assert!(horizontally(&s.game, village.x, village.z) <= 6.0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn legs_that_gain_nothing_end_the_walk_as_unreachable_and_no_place_is_made_up() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(100, 70, -100));
        s.game.column_leg.set(0.0);
        run(&s, vec![locate("village", true, None)]).await;
        assert_eq!(s.outcomes(), ["blocked"]);
        assert_eq!(called(&s.game, "goToColumn"), 3, "three legs, then given up");
        assert_eq!(s.places.spots.borrow().len(), 0);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_structure_of_another_dimension_is_told_of_not_walked_to() {
    local(async {
        let s = setup(Some(seed_of()));
        run(&s, vec![locate("nether_fortress", true, None)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert!(!has_called(&s.game, "goToColumn"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn given_a_height_the_bot_goes_down_to_it_once_in_the_column_what_lies_underground_is_entered_that_way() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(100, 70, -100));
        run(&s, vec![locate("stronghold", true, Some(-30))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        // First the column, whatever the height there is; then, from the column, the height asked for.
        let walks: Vec<String> = calls(&s.game).into_iter().filter(|call| call == "goToColumn" || call == "goTo").collect();
        assert_eq!((walks.first().map(String::as_str), walks.last().map(String::as_str)), (Some("goToColumn"), Some("goTo")));
        assert_eq!(s.game.here.get().y, -30);
        let stronghold = seed_of().locate("stronghold", Column { x: 100, z: -100 }, 6000.0, None).expect("a stronghold");
        assert!(horizontally(&s.game, stronghold.x, stronghold.z) <= 8.0);
        assert_eq!(s.places.at("nearest_stronghold"), Some(s.game.here.get()), "the place is where the bot ended, at its real height");
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn without_a_height_the_bot_stays_on_the_ground() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.here.set(at(100, 70, -100));
        run(&s, vec![locate("stronghold", true, None)]).await;
        assert_eq!(s.game.here.get().y, 70);
        assert!(!has_called(&s.game, "goTo"));
    })
    .await;
}

fn dungeon_seed() -> Rc<dyn Seed> {
    create_seed(889631183908453648, Some(open_world(889631183908453648, "26.1").expect("the world of 26.1")))
}

#[tokio::test(flavor = "current_thread")]
async fn a_dungeon_comes_with_its_depth_and_the_words_that_it_is_an_estimate_going_there_stays_on_the_ground_unless_asked_to_go_down() {
    local(async {
        let s = setup(Some(dungeon_seed()));
        s.game.here.set(at(663, 70, 1100));
        run(&s, vec![locate("dungeon", true, None)]).await;
        assert_eq!(s.outcomes(), ["done"]);
        let spot = located(&s).expect("located");
        assert_eq!((spot.x, spot.y, spot.z), (661, Some(-46), 1102));
        assert!(spot.estimate.is_some_and(|estimate| !estimate.is_empty()), "told as not certain");
        // The seed knows how deep it is, but digging down is not done on a guess: only a height asked for is gone down to.
        assert_eq!(s.game.here.get().y, 70);
        assert!(!has_called(&s.game, "goTo"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn given_its_height_the_bot_goes_down_to_the_dungeon() {
    local(async {
        let s = setup(Some(dungeon_seed()));
        s.game.here.set(at(663, 70, 1100));
        run(&s, vec![locate("dungeon", true, Some(-46))]).await;
        assert_eq!(s.outcomes(), ["done"]);
        assert_eq!(s.game.here.get().y, -46);
    })
    .await;
}

#[test]
fn what_is_certain_is_not_marked_an_estimate() {
    let village = dungeon_seed().locate("village", Column { x: 0, z: 0 }, 6000.0, None).expect("a village");
    assert_eq!(village.estimate, None);
    assert_eq!(village.y, None);
}

// ---- a far search heads for where what it looks for lives ----

fn search_for(items: &[&str]) -> Task {
    task(json!({ "type": "search", "items": items, "count": 1 }))
}

#[tokio::test(flavor = "current_thread")]
async fn with_the_seed_a_search_for_a_slime_goes_to_the_nearest_slime_chunk_and_down_under_it() {
    local(async {
        let seed = seed_of();
        let s = setup(Some(seed.clone()));
        s.game.set_inv(&[("wooden_sword", 1)]);
        s.game.hidden_mobs.borrow_mut().insert("slime".to_string(), 3);
        let chunk = seed.locate("slime_chunk", Column { x: 0, z: 0 }, 3000.0, None).expect("a slime chunk within 3000 blocks of the origin");
        run(&s, vec![search_for(&["slime_ball"])]).await;
        // A chunk at the bot's feet is no heading; else it is told how far it is.
        if chunk.away > 60 {
            let (what, away, source) = heading(&s).expect("a heading");
            assert_eq!(what, "slime_chunk");
            assert_eq!(source, HeadingSource::Seed);
            assert_eq!(away, chunk.away);
            assert!(has_called(&s.game, "goToColumn"));
            assert!(horizontally(&s.game, chunk.x, chunk.z) <= 20.0);
            assert!(s.game.here.get().y <= 30, "went down to the slimes' height, stands at {}", s.game.here.get().y);
        }
        assert_eq!(s.outcomes(), ["done"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn with_the_seed_a_search_for_a_carrot_heads_for_the_nearest_village() {
    local(async {
        let s = setup(Some(seed_of()));
        s.game.hidden.borrow_mut().insert("carrots:ripe".to_string(), 3);
        run(&s, vec![search_for(&["carrot"])]).await;
        assert_eq!(heading(&s).map(|(what, _, _)| what).as_deref(), Some("village"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn without_the_seed_a_search_heads_for_a_biome_the_loaded_land_shows_and_only_then() {
    local(async {
        let s = setup(None);
        s.game.hidden.borrow_mut().insert("melon".to_string(), 3);
        run(&s, vec![search_for(&["melon_slice"])]).await;
        // Nothing loaded shows a jungle: the blind spiral, no heading.
        assert!(heading(&s).is_none());
        assert!(s.game.hops.get() >= 3);
        assert_eq!(s.outcomes(), ["done"]);

        let loaded = setup(None);
        loaded.game.hidden.borrow_mut().insert("melon".to_string(), 3);
        *loaded.game.biomes.borrow_mut() = vec![("sparse_jungle".to_string(), at(300, 70, 0))];
        run(&loaded, vec![search_for(&["melon_slice"])]).await;
        assert_eq!(heading(&loaded).map(|(_, _, source)| source), Some(HeadingSource::Chunks));
        assert!(has_called(&loaded.game, "goToColumn"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_biome_that_is_already_around_the_bot_is_no_heading_the_search_starts_where_it_stands() {
    local(async {
        let s = setup(None);
        s.game.hidden.borrow_mut().insert("melon".to_string(), 3);
        *s.game.biome.borrow_mut() = Some("jungle".to_string());
        run(&s, vec![search_for(&["melon_slice"])]).await;
        assert!(heading(&s).is_none());
    })
    .await;
}

fn words(list: &[&str]) -> Vec<String> {
    list.iter().map(|word| word.to_string()).collect()
}

#[test]
fn the_nearest_biome_of_the_seed_is_one_at_the_spot_it_gives() {
    let tools = tools();
    let seed = create_seed(42, Some(tools.clone()));
    for word in ["swamp", "jungle", "desert"] {
        let spot = seed.biome(&words(&[word]), Column { x: 0, z: 0 }, 3000.0, None).unwrap_or_else(|| panic!("{word}"));
        assert!(spot.kind.contains(word), "{}", spot.kind);
        assert!([64, 140].iter().any(|y| tools.biome_at(spot.x as f64, *y, spot.z as f64, "overworld").is_some_and(|name| name.contains(word))));
    }
    // A radius too small for any: none, not a far one.
    assert_eq!(seed.biome(&words(&["mushroom"]), Column { x: 0, z: 0 }, 100.0, None), None);
}

#[test]
fn every_biome_word_of_a_habitat_is_part_of_the_name_of_some_biome_of_the_game() {
    let tools = tools();
    // Every biome the library knows, found by sampling a wide grid of the world: a word that matches none is a typo.
    let mut names: IndexSet<String> = IndexSet::new();
    for x in (-6000..=6000).step_by(250) {
        for z in (-6000..=6000).step_by(250) {
            for y in [64, 140] {
                names.insert(tools.biome_at(x as f64, y, z as f64, "overworld").unwrap_or_default());
            }
        }
    }
    let mut nether: IndexSet<String> = IndexSet::new();
    for x in (-3000..=3000).step_by(100) {
        for z in (-3000..=3000).step_by(100) {
            nether.insert(tools.biome_at(x as f64, 64, z as f64, "the_nether").unwrap_or_default());
        }
    }
    let seen = |names: &IndexSet<String>| names.iter().cloned().collect::<Vec<_>>().join(", ");
    for rare in SCARCE.iter() {
        let Some(habitat) = &rare.habitat else { continue };
        for word in habitat.biomes.iter().flatten() {
            if rare.world.as_deref() == Some("the_nether") {
                assert!(nether.iter().any(|name| name.contains(word.as_str())), "{}: no biome of the Nether called like \"{word}\" (saw {})", rare.kind, seen(&nether));
                continue;
            }
            // Old names (mountains, extreme_hills) are for versions before 1.18: they match nothing in the newer ones, and are there on purpose.
            if ["mountains", "extreme_hills"].contains(&word.as_str()) {
                continue;
            }
            assert!(names.iter().any(|name| name.contains(word.as_str())), "{}: no biome called like \"{word}\" (saw {})", rare.kind, seen(&names));
        }
        if let Some(structure) = &habitat.structure {
            assert!(create_seed(42, Some(tools.clone())).kinds().contains(structure), "{}: no structure \"{structure}\"", rare.kind);
        }
    }
}

#[test]
fn the_nether_has_biomes_of_its_own_read_at_its_own_coordinates_and_a_nether_block_lives_in_one_of_them() {
    let tools = tools();
    let seed = create_seed(42, Some(tools.clone()));
    for word in ["crimson", "warped", "soul_sand", "basalt"] {
        let spot = seed.biome(&words(&[word]), Column { x: 0, z: 0 }, 3000.0, Some("the_nether")).unwrap_or_else(|| panic!("{word}"));
        assert_eq!(spot.dimension, "the_nether");
        assert!(tools.biome_at(spot.x as f64, 64, spot.z as f64, "the_nether").is_some_and(|name| name.contains(word)), "{}", spot.kind);
    }
    // The overworld has none of them.
    assert_eq!(seed.biome(&words(&["crimson"]), Column { x: 0, z: 0 }, 500.0, None), None);
    let rare = SCARCE.iter().find(|entry| entry.kind == "crimson_nylium").expect("crimson nylium is scarce");
    assert_eq!(rare.habitat.as_ref().and_then(|habitat| habitat.biomes.clone()), Some(words(&["crimson"])));
}
