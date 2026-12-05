// The game data, as the Rust side holds it. `minecraft-data` is a Node package: what
// `src/companion/game_data.ts` derives from it (`createGameData`) is written down as plain tables
// by `companion-rs/body/game_data_dump.ts`, sent by the body when it connects, and read here.
// Nothing is worked out again on this side: every answer is the one the TypeScript gave.
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use crate::types::{BlockSource, GameData, ItemName, MobSource, Recipe};

/** The tables as they are written (`GameDataDump` of `body/game_data_dump.ts`). */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameDataDump {
    pub version: String,
    /** Every item, in the order of the game: its stack size. */
    pub items: IndexMap<ItemName, i64>,
    /** Every block, and whether one walks through it. */
    pub blocks: IndexMap<String, bool>,
    pub recipes: IndexMap<ItemName, Vec<Recipe>>,
    pub block_sources: IndexMap<ItemName, Vec<BlockSource>>,
    pub mob_sources: IndexMap<ItemName, Vec<MobSource>>,
    pub smelt_inputs: IndexMap<ItemName, Vec<ItemName>>,
}

/** `GameData` read from a dump: what `createGameData(version)` answers, without the package. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "GameDataDump", into = "GameDataDump")]
pub struct DumpedGameData {
    dump: GameDataDump,
    /** The names of the items, in the order of the game: `itemNames()` hands the same list each time. */
    names: Vec<ItemName>,
}

impl From<GameDataDump> for DumpedGameData {
    fn from(dump: GameDataDump) -> Self {
        let names = dump.items.keys().cloned().collect();
        DumpedGameData { dump, names }
    }
}

impl From<DumpedGameData> for GameDataDump {
    fn from(data: DumpedGameData) -> Self {
        data.dump
    }
}

impl DumpedGameData {
    pub fn from_json(json: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(json)
    }

    pub fn from_value(value: serde_json::Value) -> Result<Self, serde_json::Error> {
        serde_json::from_value(value)
    }

    /** The version of the game the tables are those of. */
    pub fn version(&self) -> &str {
        &self.dump.version
    }

    /** The tables themselves, as they were sent. */
    pub fn dump(&self) -> &GameDataDump {
        &self.dump
    }
}

impl GameData for DumpedGameData {
    fn has_item(&self, name: &str) -> bool {
        self.dump.items.contains_key(name)
    }
    fn item_names(&self) -> &[ItemName] {
        &self.names
    }
    fn stack_size(&self, item: &str) -> i64 {
        self.dump.items.get(item).copied().unwrap_or(64)
    }
    fn is_block(&self, item: &str) -> bool {
        self.dump.blocks.contains_key(item)
    }
    fn is_walk_through(&self, block: &str) -> bool {
        self.dump.blocks.get(block).copied().unwrap_or(false)
    }
    fn recipes(&self, item: &str) -> &[Recipe] {
        self.dump.recipes.get(item).map_or(&[], Vec::as_slice)
    }
    fn block_sources(&self, item: &str) -> &[BlockSource] {
        self.dump.block_sources.get(item).map_or(&[], Vec::as_slice)
    }
    fn mob_sources(&self, item: &str) -> &[MobSource] {
        self.dump.mob_sources.get(item).map_or(&[], Vec::as_slice)
    }
    fn smelt_inputs(&self, item: &str) -> &[ItemName] {
        self.dump.smelt_inputs.get(item).map_or(&[], Vec::as_slice)
    }
}

/**
 * The game data of 1.21.1, for the tests of every crate: what `export const data =
 * createGameData('1.21.1')` is in `fake_game.ts`. Read once from `fixtures/game_data_1.21.1.json`
 * (`node body/dump_fixture.ts` writes it again).
 */
#[cfg(feature = "fixture")]
pub fn fixture() -> &'static DumpedGameData {
    use once_cell::sync::Lazy;
    static FIXTURE: Lazy<DumpedGameData> = Lazy::new(|| DumpedGameData::from_json(include_str!("../../../fixtures/game_data_1.21.1.json")).expect("the fixture is a dump of the game data"));
    &FIXTURE
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn small() -> DumpedGameData {
        DumpedGameData::from_value(json!({
            "version": "test",
            "items": { "stick": 64, "oak_planks": 64, "ender_pearl": 16, "torch": 64, "iron_ingot": 64 },
            "blocks": { "oak_planks": false, "torch": true },
            "recipes": { "stick": [{ "result": "stick", "resultCount": 4, "ingredients": { "oak_planks": 2 }, "needsTable": false }] },
            "blockSources": { "oak_planks": [{ "block": "oak_planks", "tools": [], "yield": 1 }] },
            "mobSources": { "ender_pearl": [{ "mob": "cow", "yield": 1 }] },
            "smeltInputs": { "iron_ingot": ["raw_iron"] }
        }))
        .expect("a dump")
    }

    #[test]
    fn a_dump_answers_as_the_tables_say() {
        let data = small();
        assert_eq!(data.version(), "test");
        assert_eq!(data.item_names(), ["stick", "oak_planks", "ender_pearl", "torch", "iron_ingot"]);
        assert!(data.has_item("stick"));
        assert_eq!(data.stack_size("ender_pearl"), 16);
        assert!(data.is_block("torch") && !data.is_block("stick"));
        assert!(data.is_walk_through("torch") && !data.is_walk_through("oak_planks"));
        assert_eq!(data.recipes("stick")[0].result_count, 4);
        assert_eq!(data.block_sources("oak_planks")[0].block, "oak_planks");
        assert_eq!(data.mob_sources("ender_pearl")[0].mob, "cow");
        assert_eq!(data.smelt_inputs("iron_ingot"), ["raw_iron"]);
    }

    #[test]
    fn what_the_data_does_not_know_gets_the_answers_of_create_game_data() {
        let data = small();
        assert!(!data.has_item("nothing"));
        assert_eq!(data.stack_size("nothing"), 64);
        assert!(!data.is_block("nothing"));
        assert!(!data.is_walk_through("nothing"));
        assert!(data.recipes("nothing").is_empty());
        assert!(data.block_sources("nothing").is_empty());
        assert!(data.mob_sources("nothing").is_empty());
        assert!(data.smelt_inputs("nothing").is_empty());
    }

    #[test]
    fn a_dump_is_written_back_as_it_was_read() {
        let data = small();
        let written = serde_json::to_string(&data).expect("written");
        assert_eq!(DumpedGameData::from_json(&written).expect("read"), data);
    }

    /** The answers below were read off `createGameData('1.21.1')`, run in Node. */
    #[cfg(feature = "fixture")]
    #[test]
    fn the_fixture_answers_as_the_typescript_does() {
        let data = fixture();
        assert_eq!(data.version(), "1.21.1");
        assert_eq!(data.item_names().len(), ITEMS);
        assert_eq!(&data.item_names()[..3], ["air", "stone", "granite"]);
        assert_eq!(data.stack_size("ender_pearl"), 16);
        assert_eq!(data.stack_size("iron_pickaxe"), 1);
        assert_eq!(data.stack_size("no_such_item"), 64);
        assert!(data.is_block("oak_log") && !data.is_block("stick"));
        assert!(data.is_block("wheat") && data.is_walk_through("wheat"));
        assert!(data.is_walk_through("torch") && !data.is_walk_through("stone") && !data.is_walk_through("no_such_block"));
        let stick = serde_json::to_value(data.recipes("stick")).expect("written");
        assert_eq!(stick, serde_json::from_str::<serde_json::Value>(STICK).expect("json"));
        let cobblestone = serde_json::to_value(data.block_sources("cobblestone")).expect("written");
        assert_eq!(cobblestone, serde_json::from_str::<serde_json::Value>(COBBLESTONE).expect("json"));
        assert_eq!(serde_json::to_value(data.mob_sources("beef")).expect("written"), json!([{ "mob": "cow", "yield": 1 }, { "mob": "mooshroom", "yield": 1 }]));
        assert_eq!(data.smelt_inputs("glass"), ["sand", "red_sand"]);
        assert!(data.smelt_inputs("stick").is_empty());
        assert!(data.recipes("diamond_ore").is_empty());
    }

    #[cfg(feature = "fixture")]
    const ITEMS: usize = 1333;
    #[cfg(feature = "fixture")]
    const STICK: &str = r#"[{"result":"stick","resultCount":1,"ingredients":{"bamboo":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"cherry_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"bamboo_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"mangrove_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"warped_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"crimson_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"dark_oak_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"acacia_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"jungle_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"birch_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"spruce_planks":2},"needsTable":false},{"result":"stick","resultCount":4,"ingredients":{"oak_planks":2},"needsTable":false}]"#;
    #[cfg(feature = "fixture")]
    const COBBLESTONE: &str = r#"[{"block":"stone","tools":["wooden_pickaxe","stone_pickaxe","golden_pickaxe","iron_pickaxe","diamond_pickaxe","netherite_pickaxe"],"yield":1},{"block":"cobblestone","tools":["wooden_pickaxe","stone_pickaxe","golden_pickaxe","iron_pickaxe","diamond_pickaxe","netherite_pickaxe"],"yield":1}]"#;
}
