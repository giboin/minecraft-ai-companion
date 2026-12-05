// What the bot knows of the containers it has opened, and what it may take out of them. Pure:
// where this is kept is memory.ts, and who asks is the engine (perception, operators).
//
// The one thing to read about caution is `may_take`. Nothing is taken from a chest the player
// may want to keep, and what the bot may take is decided here, in one place, not by every caller.
use indexmap::{IndexMap, IndexSet};

use crate::js;
use crate::types::{AccessArea, AccessRule, ContainerRecord, ContainerRef, ContainerSeen, Position};

/** The blocks that hold items and that the bot may put into or take out of. */
pub const CONTAINER_BLOCKS: [&str; 4] = ["chest", "trapped_chest", "barrel", "ender_chest"];
/** Every ender chest opens on the same inventory: the player's own, which here is the bot's. */
pub const ENDER: &str = "ender_chest";
/** Past this many, the containers seen longest ago are forgotten. */
pub const MAX_CONTAINERS: usize = 120;
/** How far around a named place a rule reaches. */
pub const PLACE_RADIUS: i64 = 8;
/** And around a player: "this chest" is the one at their side. */
pub const PLAYER_RADIUS: i64 = 3;

/**
 * Where a container stands: what TypeScript asks of its arguments field by field
 * (`{ dimension, at }`), so that a record, a container just opened and a bare reference all do.
 */
pub trait Standing {
    fn at(&self) -> Position;
    fn dimension(&self) -> &str;
}

/** And what it is (`{ block, at, dimension }`). */
pub trait Container: Standing {
    fn block(&self) -> &str;
}

macro_rules! container {
    ($($name:ident),*) => {$(
        impl Standing for $name {
            fn at(&self) -> Position {
                self.at
            }
            fn dimension(&self) -> &str {
                &self.dimension
            }
        }
        impl Container for $name {
            fn block(&self) -> &str {
                &self.block
            }
        }
    )*};
}
container!(ContainerRef, ContainerRecord, ContainerSeen);

pub fn container_id(dimension: &str, at: Position) -> String {
    format!("{dimension}:{},{},{}", at.x, at.y, at.z)
}
fn cell_key(at: Position) -> String {
    format!("{},{},{}", at.x, at.y, at.z)
}
fn near(a: Position, b: Position) -> f64 {
    js::hypot(&[(a.x - b.x) as f64, (a.y - b.y) as f64, (a.z - b.z) as f64])
}

/** Does the rule speak of this item at this container? */
pub fn covers(rule: &AccessRule, container: &impl Standing, item: &str) -> bool {
    if rule.item.as_deref().is_some_and(|only| only != item) {
        return false;
    }
    match &rule.area {
        None => true,
        Some(area) => area.dimension == container.dimension() && near(area.at, container.at()) <= area.radius as f64,
    }
}

/**
 * May the bot take this item out of this container? What is taken for granted comes from the
 * setting: with the containers open by default everything may be taken, with them closed only
 * what the bot put down itself. An ender chest is the bot's own inventory, whichever the setting.
 * The rules then speak in the order they were given, the latest one that fits winning: "do not
 * touch the diamonds", then "the chest at home is yours" leaves the diamonds of that chest free.
 */
pub fn may_take(rules: &[AccessRule], open_by_default: bool, own: &IndexSet<String>, container: &impl Container, item: &str) -> bool {
    let mut allowed = open_by_default || container.block() == ENDER || own.contains(&cell_key(container.at()));
    for rule in rules {
        if covers(rule, container, item) {
            allowed = rule.allowed;
        }
    }
    allowed
}

/** The two halves of a double chest are two blocks next to each other holding one inventory. */
pub fn other_half(a: &impl Container, b: &impl Container) -> bool {
    a.dimension() == b.dimension() && a.block() == b.block() && (a.block() == "chest" || a.block() == "trapped_chest") && a.at().y == b.at().y && (a.at().x - b.at().x).abs() + (a.at().z - b.at().z).abs() == 1
}

/**
 * The records once a container was opened: it replaces the record of the same block and of its
 * other half, which shows the same inventory and would be counted twice. The oldest records
 * past the cap are dropped.
 */
pub fn with_opened(records: &[ContainerRecord], seen: &ContainerSeen, now: &str) -> Vec<ContainerRecord> {
    let id = container_id(&seen.dimension, seen.at);
    let mut kept: Vec<ContainerRecord> = records.iter().filter(|record| record.id != id && !other_half(*record, seen)).cloned().collect();
    // An ender chest keeps nothing of its own: the inventory is read from where the bot keeps that.
    kept.push(ContainerRecord {
        id,
        block: seen.block.clone(),
        at: seen.at,
        dimension: seen.dimension.clone(),
        items: if seen.block == ENDER { IndexMap::new() } else { seen.items.clone() },
        seen: Some(now.to_string()),
    });
    trim(kept)
}

/** A container the bot put down: known, and empty as far as it knows. */
pub fn with_placed(records: &[ContainerRecord], block: &str, at: Position, dimension: &str) -> Vec<ContainerRecord> {
    let id = container_id(dimension, at);
    if records.iter().any(|record| record.id == id) {
        return records.to_vec();
    }
    let mut all = records.to_vec();
    all.push(ContainerRecord { id, block: block.to_string(), at, dimension: dimension.to_string(), items: IndexMap::new(), seen: None });
    trim(all)
}

/** Oldest first out: the ones never opened go before the ones opened, the longest unseen before the rest. */
fn trim(mut records: Vec<ContainerRecord>) -> Vec<ContainerRecord> {
    while records.len() > MAX_CONTAINERS {
        let mut oldest = 0;
        for (index, record) in records.iter().enumerate() {
            if record.seen.as_deref().unwrap_or("") < records[oldest].seen.as_deref().unwrap_or("") {
                oldest = index;
            }
        }
        records.remove(oldest);
    }
    records
}

/** The items of a container as the planner reads them: an ender chest shows the one inventory. */
pub fn items_of<'a>(record: &'a ContainerRecord, ender: &'a IndexMap<String, i64>) -> &'a IndexMap<String, i64> {
    if record.block == ENDER {
        ender
    } else {
        &record.items
    }
}

/** How many kinds of item are listed when a chest is described: the rest is only counted. */
const LISTED: usize = 12;

/** What a chest holds, in a line: the most numerous first, the rest counted. */
pub fn chest_contents(items: &IndexMap<String, i64>) -> String {
    let mut stacks: Vec<(&String, i64)> = items.iter().map(|(item, count)| (item, *count)).filter(|(_, count)| *count > 0).collect();
    stacks.sort_by_key(|stack| std::cmp::Reverse(stack.1));
    if stacks.is_empty() {
        return "empty".to_string();
    }
    let shown = stacks.iter().take(LISTED).map(|(item, count)| format!("{count} {}", item.replace('_', " "))).collect::<Vec<_>>().join(", ");
    if stacks.len() > LISTED {
        format!("{shown} and {} more kinds", stacks.len() - LISTED)
    } else {
        shown
    }
}

/** A rule over the containers near a spot, and/or one item. */
pub fn rule_for(item: Option<&str>, area: Option<AccessArea>, allowed: bool) -> AccessRule {
    AccessRule { item: item.map(str::to_string), area, allowed }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(x: i64, z: i64) -> Position {
        Position { x, y: 64, z }
    }
    fn chest_of(x: i64, z: i64, block: &str) -> ContainerRef {
        ContainerRef { block: block.to_string(), at: at(x, z), dimension: "overworld".to_string() }
    }
    fn chest(x: i64, z: i64) -> ContainerRef {
        chest_of(x, z, "chest")
    }
    fn nothing() -> IndexSet<String> {
        IndexSet::new()
    }
    fn area(radius: i64) -> Option<AccessArea> {
        Some(AccessArea { dimension: "overworld".to_string(), at: at(0, 0), radius })
    }
    fn items(list: &[(&str, i64)]) -> IndexMap<String, i64> {
        list.iter().map(|(item, count)| (item.to_string(), *count)).collect()
    }

    #[test]
    fn open_by_default_everything_may_be_taken_unless_a_rule_says_no() {
        assert!(may_take(&[], true, &nothing(), &chest(0, 0), "diamond"));
        assert!(!may_take(&[rule_for(Some("diamond"), None, false)], true, &nothing(), &chest(0, 0), "diamond"));
        assert!(may_take(&[rule_for(Some("diamond"), None, false)], true, &nothing(), &chest(0, 0), "cobblestone"));
    }

    #[test]
    fn closed_by_default_only_what_the_bot_put_down_and_what_a_rule_opens() {
        assert!(!may_take(&[], false, &nothing(), &chest(0, 0), "cobblestone"));
        assert!(may_take(&[], false, &IndexSet::from(["0,64,0".to_string()]), &chest(0, 0), "cobblestone"));
        let opened = rule_for(None, area(8), true);
        assert!(may_take(std::slice::from_ref(&opened), false, &nothing(), &chest(3, 0), "cobblestone"));
        assert!(!may_take(std::slice::from_ref(&opened), false, &nothing(), &chest(30, 0), "cobblestone"));
    }

    #[test]
    fn an_ender_chest_is_the_bot_s_own_open_whatever_the_setting_but_a_rule_still_speaks() {
        assert!(may_take(&[], false, &nothing(), &chest_of(0, 0, "ender_chest"), "diamond"));
        assert!(!may_take(&[rule_for(Some("diamond"), None, false)], false, &nothing(), &chest_of(0, 0, "ender_chest"), "diamond"));
    }

    #[test]
    fn an_area_is_a_dimension_and_a_radius() {
        let rule = [rule_for(None, area(3), false)];
        assert!(!may_take(&rule, true, &nothing(), &chest(2, 0), "bread"));
        assert!(may_take(&rule, true, &nothing(), &chest(10, 0), "bread"));
        assert!(may_take(&rule, true, &nothing(), &ContainerRef { block: "chest".to_string(), at: at(0, 0), dimension: "the_nether".to_string() }, "bread"));
    }

    #[test]
    fn the_latest_rule_that_fits_wins() {
        let rules = [rule_for(Some("diamond"), None, false), rule_for(None, area(8), true)];
        assert!(may_take(&rules, true, &nothing(), &chest(2, 0), "diamond"), "told later that the chest at home is free");
        assert!(!may_take(&rules, true, &nothing(), &chest(40, 0), "diamond"));
    }

    #[test]
    fn the_two_halves_of_a_double_chest_are_one_container() {
        let seen = |x: i64, held: &[(&str, i64)]| ContainerSeen { block: "chest".to_string(), at: at(x, 0), dimension: "overworld".to_string(), items: items(held) };
        assert!(other_half(&chest(0, 0), &chest(1, 0)));
        assert!(!other_half(&chest(0, 0), &chest(2, 0)));
        assert!(!other_half(&chest_of(0, 0, "barrel"), &chest_of(1, 0, "barrel")));
        let mut records = with_opened(&[], &seen(0, &[("oak_log", 4)]), "a");
        records = with_opened(&records, &seen(1, &[("oak_log", 4)]), "b");
        assert_eq!(records.len(), 1, "counted once, not twice");
        assert_eq!(records[0].id, container_id("overworld", at(1, 0)));
        // The same block opened again is the same record.
        assert_eq!(with_opened(&records, &seen(1, &[("oak_log", 9)]), "c").len(), 1);
    }

    #[test]
    fn an_ender_chest_keeps_nothing_of_its_own_it_reads_the_one_inventory() {
        let records = with_opened(&[], &ContainerSeen { block: "ender_chest".to_string(), at: at(0, 0), dimension: "overworld".to_string(), items: items(&[("diamond", 3)]) }, "a");
        assert_eq!(records[0].items, items(&[]));
        assert_eq!(items_of(&records[0], &items(&[("diamond", 3)])), &items(&[("diamond", 3)]));
    }

    #[test]
    fn a_chest_put_down_is_known_before_it_is_opened_and_not_twice() {
        let once = with_placed(&[], "chest", at(5, 5), "overworld");
        assert_eq!(once[0].seen, None);
        assert_eq!(with_placed(&once, "chest", at(5, 5), "overworld").len(), 1);
    }

    #[test]
    fn the_oldest_are_forgotten_past_the_cap_those_never_opened_first() {
        let mut records: Vec<ContainerRecord> = Vec::new();
        for index in 0..MAX_CONTAINERS as i64 {
            records = with_opened(&records, &ContainerSeen { block: "chest".to_string(), at: at(index * 5, 0), dimension: "overworld".to_string(), items: items(&[]) }, &format!("2026-01-01T00:00:{:02}", index % 60));
        }
        records = with_placed(&records, "chest", at(9999, 0), "overworld");
        assert_eq!(records.len(), MAX_CONTAINERS);
        assert!(!records.iter().any(|record| record.at.x == 9999), "the one never opened went first");
    }

    /** Not in `chests.test.ts`: the line said of a chest, as Node writes it. */
    #[test]
    fn what_a_chest_holds_is_said_the_most_numerous_first() {
        assert_eq!(chest_contents(&items(&[])), "empty");
        assert_eq!(chest_contents(&items(&[("oak_log", 4), ("air", 0), ("iron_ingot", 9), ("raw_iron", 4)])), "9 iron ingot, 4 oak log, 4 raw iron");
        let many: Vec<(String, i64)> = (0..14).map(|index| (format!("item_{index}"), 1)).collect();
        let many: IndexMap<String, i64> = many.into_iter().collect();
        assert!(chest_contents(&many).ends_with("1 item 11 and 2 more kinds"));
    }
}
