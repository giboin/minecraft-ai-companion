// What attacks the bot, and how each is dealt with. One line per kind of monster; a monster
// that is not listed is taken for an ordinary one that comes up and hits.
//
//   melee        comes up and hits: fought when armed, hidden from otherwise
//   ranged       shoots from afar: running away from it is no use, it is fought or hidden from
//   keep_away    not to be stood next to (it blows up, it poisons): distance first
//   deflect      shoots what can be struck back (a ghast): the reflex of the body deals with it, neither fought nor run from
//                until the bot is hurt
//   leave_alone  harmless until it is hit or looked at: neither fought nor run from
use indexmap::{IndexMap, IndexSet};
use once_cell::sync::Lazy;

use crate::types::literals;

literals! {
    Manner {
        Melee => "melee",
        Ranged => "ranged",
        KeepAway => "keep_away",
        LeaveAlone => "leave_alone",
        Deflect => "deflect",
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Menace {
    pub manner: Manner,
    /** How much of a handful it is, an ordinary zombie being 1: what a fight is weighed with. */
    pub weight: f64,
    /** Left alone by one who wears a piece of armor whose name starts with this (piglins and gold). */
    pub calmed_by: Option<&'static str>,
    /** Its attack sets the bot on fire: worth a place to hide from, and a potion of fire resistance. */
    pub fiery: bool,
    /** Too tall (three blocks) to follow into a gap two blocks high: once angry, the bot hides from it in one, whatever it carries. */
    pub tall: bool,
}

const fn menace(manner: Manner, weight: f64) -> Menace {
    Menace { manner, weight, calmed_by: None, fiery: false, tall: false }
}

const ORDINARY: Menace = menace(Manner::Melee, 1.0);

pub static MENACES: Lazy<IndexMap<&'static str, Menace>> = Lazy::new(|| {
    use Manner::{Deflect, KeepAway, LeaveAlone, Melee, Ranged};
    IndexMap::from([
        ("zombie", ORDINARY),
        ("husk", ORDINARY),
        ("drowned", ORDINARY),
        ("zombie_villager", ORDINARY),
        ("spider", ORDINARY),
        ("slime", ORDINARY),
        ("silverfish", menace(Melee, 0.5)),
        ("cave_spider", menace(Melee, 1.5)),
        ("vindicator", menace(Melee, 2.5)),
        ("wither_skeleton", menace(Melee, 2.5)),
        ("skeleton", menace(Ranged, 1.5)),
        ("stray", menace(Ranged, 1.5)),
        ("bogged", menace(Ranged, 1.5)),
        ("pillager", menace(Ranged, 1.5)),
        ("blaze", Menace { fiery: true, ..menace(Ranged, 2.0) }),
        ("phantom", menace(Ranged, 1.5)),
        ("creeper", menace(KeepAway, 3.0)),
        ("witch", menace(KeepAway, 2.0)),
        ("ravager", menace(KeepAway, 5.0)),
        // Its fireballs are struck back by a reflex of the body (compositions/deflect.ts); no sword reaches it, and running only gives it more time.
        ("ghast", menace(Deflect, 3.0)),
        // The nether's own: hoglins and their zombie kin charge, a brute hits harder than any piglin, magma cubes are slimes that burn.
        ("hoglin", menace(Melee, 2.5)),
        ("zoglin", menace(Melee, 2.5)),
        ("piglin_brute", menace(Melee, 3.0)),
        ("magma_cube", ORDINARY),
        ("warden", menace(KeepAway, 10.0)),
        // Water: a guardian's beam reaches from afar and a drowned has no such reach, so the fight is to be had close or not at all.
        ("guardian", menace(Ranged, 2.0)),
        ("elder_guardian", menace(Ranged, 5.0)),
        // Fangs from the ground and vexes through the walls: not a fight for a sword alone, and no use running.
        ("evoker", menace(KeepAway, 3.0)),
        ("vex", menace(Melee, 1.5)),
        ("illusioner", menace(Ranged, 2.5)),
        ("breeze", menace(Ranged, 2.5)),
        ("endermite", menace(Melee, 0.5)),
        ("shulker", menace(Ranged, 2.0)),
        ("wither", menace(KeepAway, 12.0)),
        ("ender_dragon", menace(KeepAway, 20.0)),
        // Neutral: they only turn on whoever strikes them (or, for an enderman, meets their eyes). The bot never starts it.
        ("enderman", Menace { tall: true, ..menace(LeaveAlone, 3.0) }),
        ("zombified_piglin", menace(LeaveAlone, 2.0)),
        // The game data files it under mobs; it follows a player about and is never an enemy.
        ("allay", menace(LeaveAlone, 0.0)),
        // Neutral only to someone wearing gold, which the bot does not: they charge, and a bastion holds many.
        ("piglin", Menace { calmed_by: Some("golden_"), ..menace(Melee, 1.5) }),
    ])
});

/** The game data files these under animals, but they attack on sight: they count as hostile mobs all the same. */
pub static HOSTILE_ANYWAY: Lazy<IndexSet<&'static str>> = Lazy::new(|| IndexSet::from(["hoglin"]));

pub fn menace_of(kind: &str) -> Menace {
    MENACES.get(kind).copied().unwrap_or(ORDINARY)
}

/** Is this one neither a threat nor a target? What is only angry when it is hit must not be hit first. */
pub fn is_left_alone(kind: &str) -> bool {
    menace_of(kind).manner == Manner::LeaveAlone
}

/** The mobs whose attacks burn: what cover and fire resistance are for. */
pub static FIERY: Lazy<IndexSet<&'static str>> = Lazy::new(|| MENACES.iter().filter(|(_, menace)| menace.fiery).map(|(kind, _)| *kind).collect());

#[cfg(test)]
mod tests {
    use super::*;

    // `threats.ts` has no test file of its own: the table is read through `defense.test.ts`.
    #[test]
    fn the_table_is_that_of_the_typescript() {
        assert_eq!(MENACES.len(), 39);
        assert_eq!(FIERY.iter().copied().collect::<Vec<_>>(), ["blaze"]);
        assert!(HOSTILE_ANYWAY.contains("hoglin"));
        assert!(is_left_alone("enderman") && is_left_alone("allay") && !is_left_alone("zombie") && !is_left_alone("some_new_monster"));
        assert_eq!(menace_of("piglin").calmed_by, Some("golden_"));
    }
}
