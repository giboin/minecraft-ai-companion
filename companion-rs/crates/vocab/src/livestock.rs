// The animals that are kept: what each is fed to breed. One line per animal. Breeding,
// leading them somewhere, and the rule that spares the ones kept in a pen all read this table.
use once_cell::sync::Lazy;
use regex::Regex;

use crate::js;
use crate::types::{ItemName, MobName};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Livestock {
    pub mob: MobName,
    /** What makes two adults breed, and what they follow when it is held; the first is what the bot goes and gets. */
    pub food: Vec<ItemName>,
}

pub static LIVESTOCK: Lazy<Vec<Livestock>> = Lazy::new(|| {
    let table: [(&str, &[&str]); 6] = [
        ("cow", &["wheat"]),
        ("mooshroom", &["wheat"]),
        ("sheep", &["wheat"]),
        ("chicken", &["wheat_seeds", "beetroot_seeds", "melon_seeds", "pumpkin_seeds"]),
        ("pig", &["carrot", "potato", "beetroot"]),
        ("rabbit", &["carrot", "dandelion"]),
    ];
    table.into_iter().map(|(mob, food)| Livestock { mob: mob.to_string(), food: food.iter().map(|item| item.to_string()).collect() }).collect()
});

/** The animal a word designates: "cow", "cows", "chickens". */
pub fn livestock_named(name: &str) -> Option<&'static Livestock> {
    let word = js::one_word(name);
    LIVESTOCK.iter().find(|animal| animal.mob == word || format!("{}s", animal.mob) == word).or_else(|| if word == "sheeps" { LIVESTOCK.iter().find(|animal| animal.mob == "sheep") } else { None })
}

/** The kinds whose name is the same for one and for several. */
const SAME_FOR_SEVERAL: [&str; 1] = ["sheep"];

/** Several of a kind, as they are called in what is said of them: "cows", and "sheep" for sheep. */
pub fn several(mob: &str) -> String {
    if SAME_FOR_SEVERAL.contains(&mob) {
        mob.to_string()
    } else {
        format!("{mob}s")
    }
}

/** How many adults of a kind are left alone in a pen, whatever is asked for: enough to breed again. */
pub const BREEDERS_KEPT: i64 = 2;
/** What makes a pen: an animal with one of these within a few blocks of it is kept, not wild. */
pub static PEN_BLOCK: Lazy<Regex> = Lazy::new(|| Regex::new(r"_fence$|_fence_gate$|_wall$").expect("a pattern"));
pub const PEN_REACH: i64 = 6;

#[cfg(test)]
mod tests {
    use super::*;

    // The one test of `livestock.test.ts` that needs neither the fake game nor the engine.
    #[test]
    fn the_table_an_animal_by_its_name_singular_or_plural() {
        let mobs: Vec<Option<&str>> = ["cow", "cows", "Chickens", "sheep", "pig"].into_iter().map(|word| livestock_named(word).map(|animal| animal.mob.as_str())).collect();
        assert_eq!(mobs, [Some("cow"), Some("cow"), Some("chicken"), Some("sheep"), Some("pig")]);
        assert_eq!(livestock_named("zombie"), None);
    }

    #[test]
    fn several_of_a_kind_cows_and_sheep_for_sheep() {
        assert_eq!(["cow", "sheep", "chicken"].map(several), ["cows", "sheep", "chickens"]);
    }
}
