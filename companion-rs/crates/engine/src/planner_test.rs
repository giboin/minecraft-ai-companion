// The planner on the real game data, with states written by hand: no world, no gesture.
use std::rc::Rc;

use indexmap::IndexMap;
use once_cell::sync::Lazy;
use vocab::game_data::DumpedGameData;

use crate::actions::{describe_action, keep_course, water_first};
use crate::fake_game::data;
use crate::knowledge::knowledge_of;
use crate::model::{all, has, Action, Age, Atom, BlockUse, Change, ChangedCell, Condition, Herd, Knowledge, PlayerSight, Pos, Recipient, State, Threat, UsedOn, AIR};
use crate::planner::{plan, PlanResult};

fn know() -> Rc<Knowledge> {
    knowledge_of(data())
}

fn at(x: i64, z: i64) -> Pos {
    Pos { x, y: 64, z }
}
fn at_y(x: i64, z: i64, y: i64) -> Pos {
    Pos { x, y, z }
}
fn cell_key(p: Pos) -> String {
    format!("{},{},{}", p.x, p.y, p.z)
}

fn state() -> State {
    State {
        at: at(0, 0),
        health: 20,
        air: 20,
        food: 20,
        light: 15,
        inventory: IndexMap::new(),
        cells: IndexMap::new(),
        bright: IndexMap::new(),
        visible: IndexMap::new(),
        stations: Vec::new(),
        placed: Vec::new(),
        threats: Vec::new(),
        players: IndexMap::new(),
        chest: false,
        stocks: Vec::new(),
        depots: Vec::new(),
        ledger: IndexMap::new(),
        last_resort: false,
        assumed: Vec::new(),
        herds: IndexMap::new(),
        animals: IndexMap::new(),
        wanted: IndexMap::new(),
        far: false,
        dimension: "overworld".to_string(),
        portals: Vec::new(),
    }
}

/** An inventory, or any other count by name. */
fn inv(items: &[(&str, i64)]) -> IndexMap<String, i64> {
    items.iter().map(|(item, n)| (item.to_string(), *n)).collect()
}
/** What is in sight, with how far. */
fn sight(kinds: &[(&str, f64)]) -> IndexMap<String, f64> {
    kinds.iter().map(|(kind, away)| (kind.to_string(), *away)).collect()
}
fn cells(list: &[(Pos, &str)]) -> IndexMap<String, String> {
    list.iter().map(|(p, block)| (cell_key(*p), block.to_string())).collect()
}
fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|name| name.to_string()).collect()
}
/** A state with these bags and this in sight. */
fn with(inventory: &[(&str, i64)], visible: &[(&str, f64)]) -> State {
    State { inventory: inv(inventory), visible: sight(visible), ..state() }
}

fn steps_with(goal: impl Into<Condition>, from: &State, knowledge: &Knowledge) -> Vec<String> {
    let result = plan(&goal.into(), from, knowledge);
    assert!(result.ok(), "no plan: {}", serde_json::to_string(&result.stuck()).unwrap_or_default());
    result.actions().iter().map(|action| describe_action(action, knowledge)).collect()
}

fn steps(goal: impl Into<Condition>, from: &State) -> Vec<String> {
    steps_with(goal, from, &know())
}

fn block(p: Pos, name: &str) -> Atom {
    Atom::Block { at: p, blocks: vec![name.to_string()] }
}
fn ground(list: &[Pos]) -> IndexMap<String, String> {
    list.iter().map(|p| (cell_key(Pos { y: p.y - 1, ..*p }), "stone".to_string())).collect()
}
fn clear(within: f64) -> Atom {
    Atom::Clear { within }
}

#[test]
fn stone_pickaxe_from_nothing_one_trip_to_the_trees_the_planks_counted_for_everything_they_go_into() {
    assert_eq!(
        steps(has(&["stone_pickaxe"], 1), &with(&[], &[("oak_log", 5.0), ("stone", 5.0)])),
        [
            "mine oak_log x3",
            "craft oak_planks x3",
            "craft stick x1",
            "craft crafting_table x1",
            "place crafting_table",
            "craft wooden_pickaxe x1",
            // The table goes along to the stone: it is part of what a miner carries.
            "take back crafting_table",
            "mine cobblestone x3",
            "place crafting_table",
            "craft stone_pickaxe x1",
        ]
    );
}

#[test]
fn what_is_carried_or_already_standing_is_not_made_again() {
    let from = State { stations: names(&["crafting_table"]), ..with(&[("cobblestone", 3), ("stick", 2)], &[]) };
    assert_eq!(steps(has(&["stone_pickaxe"], 1), &from), ["craft stone_pickaxe x1"]);
    assert_eq!(steps(has(&["stone_pickaxe"], 1), &with(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)], &[])), Vec::<String>::new());
}

#[test]
fn nothing_in_sight_the_plan_starts_by_exploring_and_brings_a_few_logs_back_from_the_trip() {
    let planned = steps(has(&["oak_planks"], 4), &state());
    assert_eq!(planned[0], "explore for oak_log");
    assert_eq!(planned[1..], ["mine oak_log x4", "craft oak_planks x1"]);
}

#[test]
fn any_variant_will_do_and_the_one_in_sight_is_taken() {
    let logs = ["oak_log", "birch_log", "spruce_log"];
    assert_eq!(steps(has(&logs, 5), &with(&[("oak_log", 2)], &[("birch_log", 4.0)])), ["mine birch_log x3"]);
}

#[test]
fn between_two_blocks_in_sight_the_nearer_one_is_mined() {
    let near = steps(has(&["stone_sword"], 1), &with(&[("stick", 3), ("crafting_table", 1), ("wooden_pickaxe", 1)], &[("stone", 6.0), ("deepslate", 230.0)]));
    assert_eq!(near, ["mine cobblestone x2", "place crafting_table", "craft stone_sword x1"]);
}

#[test]
fn between_two_trees_in_sight_the_one_whose_saplings_are_carried_is_felled_it_will_be_sown_back() {
    let forest = [("oak_log", 4.0), ("birch_log", 12.0)];
    let wood = has(&["oak_log", "birch_log"], 4);
    assert_eq!(steps(wood.clone(), &with(&[], &forest)), ["mine oak_log x4"]);
    assert_eq!(steps(wood.clone(), &with(&[("birch_sapling", 1)], &forest)), ["mine birch_log x4"]);
    // Not at any price: a tree far off is left for the one at hand.
    assert_eq!(steps(wood, &with(&[("birch_sapling", 1)], &[("oak_log", 4.0), ("birch_log", 40.0)])), ["mine oak_log x4"]);
    // A dark oak takes four: three of its saplings sow nothing back.
    let dark = has(&["oak_log", "dark_oak_log"], 4);
    assert_eq!(steps(dark.clone(), &with(&[("dark_oak_sapling", 3)], &[("oak_log", 4.0), ("dark_oak_log", 12.0)])), ["mine oak_log x4"]);
    assert_eq!(steps(dark, &with(&[("dark_oak_sapling", 4)], &[("oak_log", 4.0), ("dark_oak_log", 12.0)])), ["mine dark_oak_log x4"]);
}

/** The game data of 26.1.2 (`createGameData('26.1.2')`), dumped by `node body/dump_fixture.ts 26.1.2`. */
static RECENT: Lazy<DumpedGameData> = Lazy::new(|| DumpedGameData::from_json(include_str!("../fixtures/game_data_26.1.2.json")).expect("a dump of the game data"));

#[test]
fn the_tool_made_to_harvest_a_block_is_the_easiest_to_get_not_the_first_of_the_list() {
    // In 26.1 the weakest pickaxe able to mine iron is the copper one, which itself needs a pickaxe.
    let recent = knowledge_of(&*RECENT);
    let planned = steps_with(has(&["raw_iron"], 1), &with(&[("cobblestone", 3), ("stick", 4), ("crafting_table", 1)], &[("iron_ore", 10.0)]), &recent);
    assert_eq!(planned, ["place crafting_table", "craft stone_pickaxe x1", "take back crafting_table", "mine raw_iron x1"]);
}

#[test]
fn carrying_enough_of_something_to_turn_it_into_a_block_and_back_is_not_a_way_to_get_more_of_it() {
    let from = with(&[("raw_iron", 10), ("stone_pickaxe", 1), ("oak_planks", 8), ("stick", 4), ("crafting_table", 1), ("bread", 3)], &[("stone", 1.0)]);
    assert_eq!(steps(has(&["raw_iron"], 14), &from), ["dig for iron_ore", "mine raw_iron x4"]);
}

#[test]
fn going_down_for_ore_takes_a_pickaxe_that_lasts_made_before_the_first_step() {
    let from = with(&[("cobblestone", 3), ("stick", 6), ("crafting_table", 1), ("bread", 3)], &[("stone", 1.0)]);
    // The table put down to make the pickaxe is taken back: it goes down with the bot.
    assert_eq!(steps(has(&["raw_iron"], 1), &from), ["place crafting_table", "craft stone_pickaxe x1", "take back crafting_table", "dig for iron_ore", "mine raw_iron x1"]);
    // Without spare sticks for the next pickaxe, they are made before going down.
    let short = with(&[("stone_pickaxe", 1), ("oak_planks", 6), ("bread", 3)], &[("stone", 1.0)]);
    assert_eq!(steps(has(&["raw_iron"], 1), &short), ["craft stick x1", "craft crafting_table x1", "dig for iron_ore", "mine raw_iron x1"]);
    // Rock itself is reached with whatever pickaxe there is.
    assert_eq!(steps(has(&["cobblestone"], 2), &with(&[("wooden_pickaxe", 1), ("stick", 2), ("crafting_table", 1)], &[])), ["dig for stone", "mine cobblestone x2"]);
    // From nothing, the stone under the grass is preferred to anything fancier.
    assert!(steps(has(&["stone_pickaxe"], 1), &with(&[], &[("oak_log", 3.0)])).contains(&"mine cobblestone x3".to_string()));
}

#[test]
fn iron_ingots_furnace_fuel_and_pickaxe_are_worked_out() {
    let from = with(&[("cobblestone", 11), ("stick", 4), ("crafting_table", 1)], &[("iron_ore", 10.0), ("oak_log", 4.0)]);
    assert_eq!(
        steps(has(&["iron_ingot"], 2), &from),
        [
            "place crafting_table",
            "craft stone_pickaxe x1",
            "take back crafting_table",
            "mine raw_iron x2",
            "mine oak_log x2",
            "place crafting_table",
            "craft furnace x1",
            "place furnace",
            "smelt iron_ingot x2",
        ]
    );
}

#[test]
fn meat_any_animal_in_sight_and_a_sword_only_when_there_is_enough_to_kill() {
    let meat = ["beef", "porkchop", "mutton"];
    assert_eq!(steps(has(&meat, 1), &with(&[], &[("sheep", 0.0)])), ["hunt mutton x1"]);
    let many = steps(has(&meat, 8), &with(&[("oak_planks", 2), ("stick", 1), ("crafting_table", 1)], &[("cow", 0.0)]));
    assert_eq!(many, ["place crafting_table", "craft wooden_sword x1", "hunt beef x8"]);
}

#[test]
fn what_nothing_gives_is_reported_with_the_missing_piece() {
    let result = plan(&has(&["ender_pearl"], 1).into(), &state(), &know());
    assert_eq!(result.stuck(), Some(&has(&["ender_pearl"], 1)));
}

#[test]
fn building_materials_first_and_in_one_go_what_is_in_the_way_dug_out_bottom_layer_before_the_top() {
    let low = at(1, 2);
    let high = at_y(1, 2, 65);
    let taken = at(3, 2);
    let mut around = ground(&[low, taken]);
    around.insert(cell_key(taken), "dirt".to_string());
    let from = State { cells: around, ..with(&[("cobblestone", 1), ("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)], &[("stone", 4.0)]) };
    // Asked top first: the block with nothing under it waits for the one below.
    let planned = plan(&all(vec![block(high, "cobblestone").into(), block(low, "cobblestone").into(), block(taken, "cobblestone").into()]), &from, &know());
    assert!(planned.ok());
    let told: Vec<String> = planned
        .actions()
        .iter()
        .map(|action| match action {
            Action::Place { at, .. } | Action::Dig { at } => format!("{} {},{}", action.op(), at.x, at.y),
            other => describe_action(other, &know()),
        })
        .collect();
    assert_eq!(told, ["mine cobblestone x2", "place 1,64", "dig 3,64", "place 3,64", "place 1,65"]);
}

#[test]
fn a_block_in_mid_air_that_never_gets_a_neighbour_is_reported() {
    let result = plan(&block(at_y(1, 2, 70), "cobblestone").into(), &with(&[("cobblestone", 1)], &[]), &know());
    assert_eq!(result.stuck(), Some(&Atom::Support { cell: at_y(1, 2, 70) }));
}

#[test]
fn over_a_drop_a_set_of_blocks_with_nothing_to_rest_on_is_shored_up_from_the_ground() {
    // Two blocks side by side, two levels above the ground: neither can wait for the other.
    let (a, b) = (at_y(1, 2, 66), at_y(2, 2, 66));
    let from = State { cells: cells(&[(at_y(1, 2, 63), "stone")]), ..with(&[("cobblestone", 2), ("dirt", 3)], &[]) };
    let result = plan(&all(vec![block(a, "cobblestone").into(), block(b, "cobblestone").into()]), &from, &know());
    assert!(result.ok());
    let told: Vec<String> = result
        .actions()
        .iter()
        .map(|action| match action {
            Action::Place { block, at } => format!("{block} {},{}", at.x, at.y),
            other => other.op().to_string(),
        })
        .collect();
    assert_eq!(told, ["dirt 1,64", "dirt 1,65", "cobblestone 1,66", "cobblestone 2,66"]);
}

#[test]
fn filling_the_cell_the_bot_stands_in_it_steps_out_first_unless_it_is_a_torch() {
    let here = at(0, 0);
    let around = ground(&[here, at(1, 0), at(-1, 0), at(0, 1), at(0, -1)]);
    assert_eq!(steps(block(here, "cobblestone"), &State { cells: around.clone(), ..with(&[("cobblestone", 1)], &[]) }), ["move", "place cobblestone"]);
    // Not onto water or into a hole: the bot would sink there, and stand in the way all the same.
    let mut pond = ground(&[here, at(1, 0)]);
    pond.insert(cell_key(at_y(1, 0, 63)), "water".to_string());
    assert!(!plan(&block(here, "cobblestone").into(), &State { cells: pond, ..with(&[("cobblestone", 1)], &[]) }, &know()).ok());
    assert_eq!(steps(block(here, "torch"), &State { cells: around.clone(), ..with(&[("torch", 1)], &[]) }), ["place torch"]);
    // Nor a seed: sowing at one's feet takes a jump, and the landing tramples the tilled earth.
    let mut field = around;
    field.insert(cell_key(Pos { y: 63, ..here }), "farmland".to_string());
    assert_eq!(steps(block(here, "wheat"), &State { cells: field, ..with(&[("wheat_seeds", 1)], &[]) }), ["move", "place wheat"]);
}

#[test]
fn walled_in_by_its_own_work_everything_else_is_still_planned() {
    let here = at(0, 0);
    let beside = at(1, 0);
    // Rock on every side but one: once that one is filled there is nowhere to step out to, not
    // even up onto it, the rock closing over it.
    let walls = [at(-1, 0), at(0, 1), at(0, -1), at_y(-1, 0, 65), at_y(0, 1, 65), at_y(0, -1, 65), at_y(1, 0, 66)];
    let mut around = ground(&[here, beside]);
    around.extend(walls.iter().map(|p| (cell_key(*p), "stone".to_string())));
    let from = State { cells: around, ..with(&[("cobblestone", 2)], &[]) };
    let result = plan(&all(vec![block(beside, "cobblestone").into(), block(here, "cobblestone").into()]), &from, &know());
    assert!(matches!(result, PlanResult::Stuck { stuck: Atom::Off { .. }, .. }));
    assert_eq!(result.actions().iter().map(|action| describe_action(action, &know())).collect::<Vec<_>>(), ["place cobblestone"]);
}

#[test]
fn digging_rock_asks_for_a_pickaxe_that_lasts() {
    let rock = at(1, 0);
    let from = State { cells: cells(&[(rock, "stone")]), ..with(&[("wooden_pickaxe", 1), ("cobblestone", 3), ("stick", 4), ("crafting_table", 1)], &[]) };
    assert_eq!(steps(Atom::Block { at: rock, blocks: names(&[AIR]) }, &from), ["place crafting_table", "craft stone_pickaxe x1", "take back crafting_table", "dig"]);
}

#[test]
fn a_monster_close_by_is_fought_a_creeper_is_fled_and_a_weak_bot_gets_away() {
    let zombie = State { threats: vec![Threat { id: 1, kind: "zombie".to_string(), at: at(3, 0) }], ..state() };
    // Armed: fight. The makings of a sword at hand: make it, then fight. Bare hands: run.
    assert_eq!(steps(clear(6.0), &State { inventory: inv(&[("stone_sword", 1)]), ..zombie.clone() }), ["fight"]);
    assert_eq!(steps(clear(6.0), &State { inventory: inv(&[("cobblestone", 2), ("stick", 1), ("crafting_table", 1)]), ..zombie.clone() }), ["place crafting_table", "craft stone_sword x1", "fight"]);
    assert_eq!(steps(clear(6.0), &zombie), ["flee"]);
    let creeper = State { threats: vec![Threat { id: 1, kind: "creeper".to_string(), at: at(3, 0) }], ..state() };
    assert_eq!(steps(clear(6.0), &State { inventory: inv(&[("stone_sword", 1)]), ..creeper }), ["flee"]);
    assert_eq!(steps(Atom::Safe { health: 8, within: 12.0 }, &State { health: 5, ..zombie.clone() }), ["flee"]);
    assert_eq!(steps(Atom::Safe { health: 8, within: 12.0 }, &zombie), Vec::<String>::new());
    assert_eq!(steps(Atom::Breath { min: 10 }, &State { air: 4, ..state() }), ["surface"]);
}

#[test]
fn giving_only_to_a_player_who_is_there_and_what_is_missing_is_obtained_first() {
    let give = Atom::Delivered { key: "e1".to_string(), to: Recipient::Player("louis".to_string()), item: "stick".to_string(), count: 4 };
    let absent = plan(&give.clone().into(), &with(&[("stick", 4)], &[]), &know());
    assert!(matches!(absent, PlanResult::Stuck { stuck: Atom::Delivered { .. }, .. }));
    let present = State { players: [("louis".to_string(), PlayerSight { at: Some(at(3, 3)), distance: 4.0 })].into_iter().collect(), ..with(&[("oak_planks", 2)], &[]) };
    assert_eq!(steps(give, &present), ["craft stick x1", "give stick x4"]);
}

#[test]
fn obsidian_is_made_not_found_a_bucket_of_water_poured_over_lava_then_a_diamond_pickaxe() {
    let kit = [("diamond_pickaxe", 1), ("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("bread", 3)];
    let ready = with(&[&kit[..], &[("bucket", 1)]].concat(), &[("water", 10.0), ("lava", 6.0)]);
    assert_eq!(steps(has(&["obsidian"], 4), &ready), ["use bucket on water", "use water_bucket on lava", "mine obsidian x4"]);
    // Lava out of sight is dug for at the bottom of the world, never looked for by walking around.
    let no_lava = steps(has(&["obsidian"], 1), &with(&[&kit[..], &[("water_bucket", 1)]].concat(), &[]));
    assert_eq!(no_lava, ["dig for lava", "use water_bucket on lava", "mine obsidian x1"]);
}

#[test]
fn ore_in_sight_is_mined_with_the_pickaxe_in_hand_no_trip_up_for_the_sticks_of_a_pickaxe_the_rock_cannot_make() {
    let deep = State { at: at_y(0, 0, -50), ..with(&[("iron_pickaxe", 1), ("bread", 3)], &[("deepslate_diamond_ore", 3.0), ("deepslate", 1.0)]) };
    assert_eq!(steps(has(&["diamond"], 2), &deep), ["mine diamond x2"]);
}

#[test]
fn going_down_takes_a_stone_pickaxe_for_the_rock_even_with_a_better_one_in_the_bags() {
    let kit = [("iron_pickaxe", 1), ("stick", 4), ("crafting_table", 1), ("bread", 3), ("cobblestone", 10)];
    assert_eq!(steps(has(&["raw_gold"], 1), &with(&kit, &[])), ["place crafting_table", "craft stone_pickaxe x1", "take back crafting_table", "dig for gold_ore", "mine raw_gold x1"]);
}

#[test]
fn flint_comes_from_gravel_and_lights_a_portal_once_its_frame_stands() {
    assert_eq!(steps(has(&["flint"], 1), &with(&[], &[("gravel", 3.0)])), ["mine flint x1"]);
    let heart = at(0, 1);
    let frame = with(&[("flint_and_steel", 1)], &[]);
    assert_eq!(steps(Atom::Block { at: heart, blocks: names(&["nether_portal"]) }, &frame), ["use flint_and_steel"]);
}

#[test]
fn hunger_eat_what_is_carried_hunt_when_the_bags_are_empty_and_take_meals_along_before_going_down() {
    assert_eq!(steps(Atom::Fed { min: 14 }, &State { food: 5, ..with(&[("cooked_beef", 4)], &[]) }), ["eat cooked_beef"]);
    assert_eq!(steps(Atom::Fed { min: 14 }, &State { food: 12, ..with(&[], &[("cow", 0.0)]) }), ["hunt beef x1", "eat beef"]);
    let miner = with(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1)], &[("sheep", 0.0)]);
    assert_eq!(steps(has(&["raw_iron"], 1), &miner), ["hunt mutton x3", "dig for iron_ore", "mine raw_iron x1"]);
    // Two meals short of one: cooking them leaves two all the same, the third is hunted.
    let short = with(&[("stone_pickaxe", 1), ("stick", 2), ("crafting_table", 1), ("furnace", 1), ("coal", 4), ("torch", 64), ("rabbit", 2)], &[]);
    assert_eq!(steps(has(&["raw_iron"], 1), &short), ["explore for rabbit", "hunt rabbit x1", "dig for iron_ore", "mine raw_iron x1"]);
}

#[test]
fn a_hurt_bot_eats_until_it_can_heal_even_when_it_is_not_hungry_yet() {
    let fed = Atom::Fed { min: 14 };
    assert_eq!(steps(fed.clone(), &State { food: 16, health: 20, ..with(&[("bread", 2)], &[]) }), Vec::<String>::new());
    assert_eq!(steps(fed, &State { food: 16, health: 6, ..with(&[("bread", 2)], &[]) }), ["eat bread"]);
}

#[test]
fn wool_for_a_bed_any_colour_will_do_and_with_shears_in_hand_the_sheep_are_shorn_rather_than_killed() {
    let beds = ["white_bed", "gray_bed"];
    let kit = [("oak_planks", 3), ("crafting_table", 1)];
    // Three grey wool in the bags make a grey bed; with only two, white is what is hunted for,
    // never the rarer colour.
    assert_eq!(steps(has(&beds, 1), &with(&[&kit[..], &[("gray_wool", 3)]].concat(), &[])), ["place crafting_table", "craft gray_bed x1"]);
    assert_eq!(steps(has(&beds, 1), &with(&[&kit[..], &[("gray_wool", 2), ("wooden_sword", 1)]].concat(), &[("sheep", 0.0)])), ["hunt white_wool x3", "place crafting_table", "craft white_bed x1"]);
    assert_eq!(steps(has(&beds, 1), &with(&[&kit[..], &[("shears", 1)]].concat(), &[("sheep", 0.0)])), ["use shears on sheep", "place crafting_table", "craft white_bed x1"]);
    // Four pieces of string make a wool too.
    assert_eq!(steps(has(&["white_wool"], 1), &with(&[("string", 4)], &[])), ["craft white_wool x1"]);
}

#[test]
fn milk_a_bucket_used_on_a_cow_used_up_each_time() {
    assert_eq!(steps(has(&["milk_bucket"], 2), &with(&[("bucket", 2)], &[("cow", 0.0)])), ["use bucket on cow"]);
    // One bucket short: the second is made of iron first.
    assert_eq!(steps(has(&["milk_bucket"], 2), &with(&[("bucket", 1), ("iron_ingot", 3), ("crafting_table", 1)], &[("cow", 0.0)])), ["place crafting_table", "craft bucket x1", "use bucket on cow"]);
}

#[test]
fn one_brick_many_uses_what_an_item_does_to_a_block_is_a_line_of_knowledge_not_code() {
    let here = at_y(2, 0, 63);
    // A hoe on earth; on rock, earth is brought in first.
    assert_eq!(steps(block(here, "farmland"), &State { cells: cells(&[(here, "grass_block")]), ..with(&[("wooden_hoe", 1)], &[]) }), ["use wooden_hoe"]);
    // Wheat is put down with seeds, on tilled earth.
    let sown = steps(block(at(2, 0), "wheat"), &State { cells: cells(&[(here, "dirt")]), ..with(&[("wooden_hoe", 1), ("wheat_seeds", 1)], &[]) });
    assert_eq!(sown, ["use wooden_hoe", "place wheat"]);
    // Earth under a block of grass is not tilled: the block on top goes first.
    let buried = State { cells: cells(&[(here, "dirt"), (at(2, 0), "grass_block")]), ..with(&[("wooden_hoe", 1), ("wheat_seeds", 1)], &[]) };
    assert_eq!(steps(block(at(2, 0), "wheat"), &buried)[..1], ["dig"]);
    // A new line in the table is a new capability: nothing else changes.
    let mut more = (*know()).clone();
    more.uses.push(BlockUse {
        tools: names(&["bone_meal"]),
        on: UsedOn::Blocks(names(&["dirt"])),
        change: Some(Change { cell: ChangedCell::Above, into: names(&["short_grass"]) }),
        takes: inv(&[("bone_meal", 1)]),
        gives: IndexMap::new(),
        reveals: None,
        left_to_run: false,
        open: false,
        lasts_near: None,
    });
    assert_eq!(steps_with(block(at(2, 0), "short_grass"), &State { cells: cells(&[(here, "dirt")]), ..with(&[("bone_meal", 1)], &[]) }, &more), ["use bone_meal"]);
}

#[test]
fn tilled_earth_with_no_water_planned_near_it_is_only_made_with_the_seed_in_the_bags_so_that_it_is_sown_at_once() {
    let earth = at_y(2, 0, 63);
    let plant = at(2, 0);
    let goal = all(vec![block(earth, "farmland").into(), block(plant, "wheat").into()]);
    let wanted: IndexMap<String, Vec<String>> = [(cell_key(earth), names(&["farmland"])), (cell_key(plant), names(&["wheat"]))].into_iter().collect();
    // No seed yet: the grass it comes from is gone after before the hoe touches the earth.
    let order = steps(goal, &State { cells: cells(&[(earth, "dirt")]), wanted, ..with(&[("wooden_hoe", 1)], &[("short_grass", 3.0)]) });
    let place_of = |step: &str| order.iter().position(|found| found == step);
    assert!(place_of("mine wheat_seeds x1").is_some() && place_of("mine wheat_seeds x1") < place_of("use wooden_hoe"), "{}", order.join(" > "));
    assert_eq!(order.last().map(String::as_str), Some("place wheat"));
}

#[test]
fn down_the_hole_it_has_to_fill_a_step_up_onto_the_ground_around_then_the_block() {
    let hole = at_y(0, 0, 63);
    let mut around = cells(&[(Pos { y: 62, ..hole }, "stone")]);
    // Farmland all around at the level of the hole, air above it.
    for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
        around.insert(cell_key(at_y(dx, dz, 63)), "farmland".to_string());
    }
    let from = State { at: hole, cells: around, ..with(&[("dirt", 1)], &[]) };
    assert_eq!(steps(block(hole, "dirt"), &from), ["move", "place dirt"]);
}

#[test]
fn sugar_cane_waits_for_the_water_beside_its_ground_whatever_else_comes_first() {
    let ops = |actions: Vec<Action>| actions.iter().map(|action| action.op().as_str()).collect::<Vec<_>>();
    let cane = Action::Place { block: "sugar_cane".to_string(), at: at(0, 0) };
    let dig = Action::Dig { at: at_y(1, 0, 63) };
    let dry = water_first(&[cane.clone(), dig.clone()], &know(), &|_| Some("dirt".to_string()));
    assert_eq!(ops(dry), ["dig", "place"]);
    // Water beside the ground under it: it goes in at once.
    let wet = water_first(&[cane, dig.clone()], &know(), &|p| Some(if p.x == 1 && p.y == 63 { "water" } else { "dirt" }.to_string()));
    assert_eq!(ops(wet), ["place", "dig"]);
    // Wheat does not wait.
    let wheat = Action::Place { block: "wheat".to_string(), at: at(0, 0) };
    assert_eq!(ops(water_first(&[wheat, dig], &know(), &|_| Some("dirt".to_string()))), ["place", "dig"]);
}

#[test]
fn tilled_earth_only_lasts_near_water_when_the_goal_puts_water_within_reach_it_is_poured_before_any_tilling() {
    let earth = at_y(2, 0, 63);
    let pool = at_y(0, 0, 63);
    let goal = all(vec![block(earth, "farmland").into(), block(pool, "water").into()]);
    let plot = State {
        cells: cells(&[(earth, "dirt"), (pool, "dirt")]),
        wanted: [(cell_key(earth), names(&["farmland"])), (cell_key(pool), names(&["water"]))].into_iter().collect(),
        ..with(&[("wooden_hoe", 1), ("water_bucket", 1)], &[])
    };
    let order = steps(goal, &plot);
    let place_of = |step: &str| order.iter().position(|found| found == step);
    assert!(place_of("use water_bucket").is_some() && place_of("use water_bucket") < place_of("use wooden_hoe"), "{}", order.join(" > "));
    // No water anywhere in the goal: tilled at once, nothing to wait for.
    let dry = State { cells: cells(&[(earth, "dirt")]), wanted: [(cell_key(earth), names(&["farmland"]))].into_iter().collect(), ..with(&[("wooden_hoe", 1)], &[]) };
    assert_eq!(steps(block(earth, "farmland"), &dry), ["use wooden_hoe"]);
}

#[test]
fn animals_at_a_spot_grown_ones_in_sight_are_led_there_the_rest_are_bred_from_them_or_looked_for_first() {
    let pen = at(10, 10);
    let creatures = |count: i64, of: Option<Age>| Atom::Creatures { mob: "sheep".to_string(), at: pen, within: 4.0, count, of };
    let goal = creatures(4, None);
    let wheat = [("wheat", 8)];
    let herd_at_pen = |adults: i64, young: i64| -> IndexMap<String, Herd> { [(format!("sheep@{}", cell_key(pen)), Herd { adults, young })].into_iter().collect() };
    // Enough of them around: led there, nothing else.
    assert_eq!(steps(goal.clone(), &State { animals: inv(&[("sheep", 5)]), ..with(&wheat, &[("sheep", 5.0)]) }), ["herd sheep x4"]);
    // Two around: both led there, then bred, one pair at a time (the game makes a pair rest in between).
    assert_eq!(steps(goal.clone(), &State { animals: inv(&[("sheep", 2)]), ..with(&wheat, &[("sheep", 5.0)]) }), ["herd sheep x2", "move", "breed sheep x1", "breed sheep x1"]);
    // None in sight: looked for.
    assert_eq!(steps(goal.clone(), &with(&wheat, &[])), ["explore for sheep", "herd sheep x4"]);
    // What they follow is fetched first, like anything else.
    assert_eq!(steps(goal.clone(), &with(&[], &[("wheat:ripe", 3.0)]))[..1], ["mine wheat x1"]);
    // Already there: nothing to do. Grown ones asked for are never bred.
    assert_eq!(steps(goal.clone(), &State { herds: herd_at_pen(2, 2), ..state() }), Vec::<String>::new());
    // Young ones wanted: only breeding makes them, however many grown ones could be led there.
    let lamb = creatures(1, Some(Age::Young));
    let penned = State { animals: inv(&[("sheep", 6)]), herds: herd_at_pen(3, 0), at: pen, ..with(&wheat, &[("sheep", 5.0)]) };
    assert_eq!(steps(lamb, &penned), ["breed sheep x1"]);
    let grown = creatures(4, Some(Age::Grown));
    assert!(!steps(grown, &State { animals: inv(&[("sheep", 5)]), ..with(&wheat, &[("sheep", 5.0)]) }).iter().any(|step| step.starts_with("breed")));
}

#[test]
fn the_course_already_taken_is_kept_a_table_put_down_is_used_not_taken_back_to_be_put_down_again() {
    let know = know();
    let sword = know.recipes.iter().position(|recipe| recipe.item == "stone_sword" && recipe.ingredients.contains_key("cobblestone")).expect("a recipe");
    let put = Action::Put { block: "crafting_table".to_string() };
    let collect = Action::Collect { block: "crafting_table".to_string() };
    let craft = Action::Craft { recipe: sword, times: 1 };
    let hunt = Action::Hunt { mob: "pig".to_string(), item: "porkchop".to_string(), count: 3, weapon: Some("stone_sword".to_string()) };
    // The table was just put down for the sword; planned afresh, the same work comes out in another order.
    let course = [put.clone(), craft.clone(), collect.clone(), hunt.clone()];
    let fresh = [collect.clone(), put.clone(), craft.clone(), hunt.clone()];
    let s = State { stations: names(&["crafting_table"]), placed: names(&["crafting_table"]), ..with(&[("cobblestone", 2), ("stick", 1)], &[]) };
    assert_eq!(keep_course(&course[1..], &fresh, &s, &know)[0], craft);
    // What can no longer be done is passed over: no table to take back when none stands there.
    let away = with(&[("cobblestone", 2), ("stick", 1)], &[]);
    assert_ne!(keep_course(&[collect.clone(), hunt.clone()], &[hunt.clone(), collect], &away, &know)[0], Action::Collect { block: "crafting_table".to_string() });
    // Nothing of the course left in the fresh plan: the fresh order is taken up.
    assert_eq!(keep_course(&[Action::Explore { what: names(&["oak_log"]), key: None }], &fresh, &s, &know), fresh);
    // The next step of the course cannot be done just now: a walk about further down it does not jump the queue.
    let water = Action::Explore { what: names(&["water"]), key: None };
    let not_yet = keep_course(&[hunt.clone(), water.clone()], &[put.clone(), hunt.clone(), water], &away, &know);
    assert_eq!(not_yet[0], put);
    // A step of the course gone from the fresh plan (the rabbit came in sight): the furnace further
    // down is not put down ahead of a hunt that would pack it up again at once.
    let furnace = Action::Put { block: "furnace".to_string() };
    let with_furnace = with(&[("furnace", 1)], &[]);
    let fresher = [hunt.clone(), furnace.clone()];
    assert_eq!(keep_course(&[Action::Explore { what: names(&["rabbit"]), key: None }, furnace, hunt], &fresher, &with_furnace, &know), fresher);
}

#[test]
fn an_emerald_is_bought_with_what_a_villager_pays_for_the_crop_in_the_bags_is_traded_the_villager_in_sight() {
    assert_eq!(steps(has(&["emerald"], 2), &with(&[("wheat", 40)], &[("villager", 0.0)])), ["trade wheat with a villager"]);
}
