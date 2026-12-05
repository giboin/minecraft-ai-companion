// What to do about the monsters around: one decision, made here and nowhere else, from what
// the bot is and what it faces. No LLM, no game: a situation in, a response out, with the
// reason, so that it can be tested, logged and argued with.
//
//   fight     armed, in good health, and not outnumbered
//   retreat   something not to be stood next to is close: distance first
//   withdraw  where digging in is no cover (the nether): leave by the portal, when one is known
//   shelter   hurt, bare-handed or outnumbered: dig in, close the hole, wait; decided while
//             they are still on their way, since digging in takes a few seconds
//   cover     what shoots fire is about and the bot is not proof against it: behind a block, striking what comes round
//   nothing   nothing close enough to matter
//
// Running away is not on the list: on foot, at night, it only leads to the next monster.
// It is what is left when there is no way to dig in.
use indexmap::IndexSet;

use crate::js;
use crate::threats::{menace_of, Manner, Menace};

/** One of the threats of a situation: what it is and how far. */
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Foe {
    pub kind: String,
    pub distance: f64,
    /** A neutral mob that has been provoked: it is then a melee enemy like any other. */
    pub angry: bool,
}

impl Foe {
    pub fn new(kind: &str, distance: f64) -> Self {
        Foe { kind: kind.to_string(), distance, angry: false }
    }

    pub fn angry(kind: &str, distance: f64) -> Self {
        Foe { kind: kind.to_string(), distance, angry: true }
    }
}

/** What a threat is to be taken for: a neutral one that turned angry hits like an ordinary monster. */
fn menace_of_threat(threat: &Foe) -> Menace {
    let menace = menace_of(&threat.kind);
    if menace.manner == Manner::LeaveAlone && threat.angry {
        Menace { manner: Manner::Melee, ..menace }
    } else {
        menace
    }
}

/**
 * What the bot is and what it faces. The fields TypeScript leaves optional are here what their
 * absence meant there: no armor named, the overworld (`None`), no portal, and `false` three times.
 */
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Situation {
    pub health: i64,
    /** Pieces of armor worn, 0 to 4. */
    pub armor: i64,
    /** Damage of the best weapon carried; 1 with bare hands. */
    pub weapon: f64,
    pub threats: Vec<Foe>,
    /** What armor is worn, by name. */
    pub worn: Vec<String>,
    /** The world the bot is in; left out for the overworld. */
    pub world: Option<String>,
    /** How far the nearest portal known in this world is, null when none is. */
    pub portal: Option<f64>,
    /** The effect of fire resistance is on: fire is no harm, and the shooters of it are fought like any other. */
    pub fireproof: bool,
    /** A cell hidden from the shooters of fire is near. Only asked when there are some. */
    pub cover: bool,
    /** A wall near enough to dig into, where something three blocks tall cannot follow. Only asked when one is angry. */
    pub niche: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Response {
    Nothing,
    Fight {
        within: f64,
        why: String,
    },
    Retreat {
        distance: f64,
        why: String,
    },
    Shelter {
        why: String,
        /** Hiding from something too tall to follow into a gap two blocks high, not from a crowd. */
        tall: bool,
    },
    Withdraw {
        why: String,
    },
    Cover {
        why: String,
    },
}

impl Response {
    /** The `do` of TypeScript: "nothing", "fight", "retreat", "shelter", "withdraw" or "cover". */
    pub fn name(&self) -> &'static str {
        match self {
            Response::Nothing => "nothing",
            Response::Fight { .. } => "fight",
            Response::Retreat { .. } => "retreat",
            Response::Shelter { .. } => "shelter",
            Response::Withdraw { .. } => "withdraw",
            Response::Cover { .. } => "cover",
        }
    }

    /** The reason, which every response but "nothing" has. */
    pub fn why(&self) -> Option<&str> {
        match self {
            Response::Nothing => None,
            Response::Fight { why, .. } | Response::Retreat { why, .. } | Response::Shelter { why, .. } | Response::Withdraw { why } | Response::Cover { why } => Some(why),
        }
    }
}

/** Past this, a monster is not yet the bot's business. */
pub const ALERT: f64 = 12.0;
/**
 * Further off, monsters still count when there are too many of them, or the bot is bare-handed:
 * digging in takes a few seconds, and a zombie walks that far in about as long.
 */
pub const HORIZON: f64 = 18.0;
/** Within this, it is. */
pub const CLOSE: f64 = 6.0;
/** How far to stay from what blows up. */
const BLAST: f64 = 7.0;
/** Below this health, any monster in the neighbourhood is one too many. */
pub const HURT: i64 = 8;
/** The least a weapon does: a wooden sword. Bare hands and tools do not count. */
pub const ARMED: f64 = 4.0;
const FIGHT_REACH: f64 = 8.0;
/** A burning shooter this close is struck rather than hidden from. */
pub const FIERY_STRIKE: f64 = 4.0;

/** `Math.max(FIGHT_REACH, ...threats.map(threat => Math.ceil(threat.distance) + 1))`. */
fn reach_of<'a>(threats: impl IntoIterator<Item = &'a Foe>) -> f64 {
    threats.into_iter().fold(FIGHT_REACH, |reach, threat| reach.max(threat.distance.ceil() + 1.0))
}

/**
 * Out of what cannot be fought: dig in, or where that is no cover leave by a portal, or run. Digging
 * in in the nether is a trap: netherrack keeps a fire going for ever, a ghast's fireball lights it,
 * and the bot burns in its hole.
 */
fn hide(situation: &Situation, why: String, shooters: &[&Foe]) -> Response {
    if situation.world.as_deref() != Some("the_nether") {
        return Response::Shelter { why, tall: false };
    }
    if situation.portal.is_some() {
        return Response::Withdraw { why };
    }
    // No portal to leave by: running from what shoots only gives it a back to shoot at (two blazes killed a bot that
    // ran, seen in play), and there is no hole to dig. Armed, the bot goes for them, as a player would.
    if !shooters.is_empty() && situation.weapon >= ARMED {
        return Response::Fight { within: reach_of(shooters.iter().copied()), why: format!("{why}, and nowhere to hide from what shoots: strike") };
    }
    Response::Retreat { distance: BLAST + 9.0, why }
}

fn shoots(threat: &Foe) -> bool {
    menace_of(&threat.kind).manner == Manner::Ranged
}

pub fn respond(situation: &Situation) -> Response {
    let calm = |kind: &str| menace_of(kind).calmed_by.is_some_and(|calmed_by| situation.worn.iter().any(|item| item.starts_with(calmed_by)));
    let real: Vec<&Foe> = situation.threats.iter().filter(|threat| menace_of_threat(threat).manner != Manner::LeaveAlone && !calm(&threat.kind)).collect();
    let coming: Vec<&Foe> = real.iter().copied().filter(|threat| threat.distance <= HORIZON).collect();
    let around: Vec<&Foe> = real.iter().copied().filter(|threat| threat.distance <= ALERT).collect();
    if coming.is_empty() {
        return Response::Nothing;
    }

    if let Some(explosive) = around.iter().find(|threat| menace_of_threat(threat).manner == Manner::KeepAway && threat.distance <= BLAST) {
        return Response::Retreat { distance: BLAST + 5.0, why: format!("a {} is {} blocks away", explosive.kind, js::round(explosive.distance)) };
    }

    // What burns the bot is not charged in the open: a player behind a block waits for the blaze to come round. Fire resistance
    // makes it an ordinary fight; no cover to be had, the rules below stand (strike, or run).
    let fiery: Vec<&Foe> = coming.iter().copied().filter(|threat| menace_of_threat(threat).fiery).collect();
    if let (Some(first), false, true) = (fiery.first(), situation.fireproof, situation.cover) {
        // Close enough to strike: out of cover, a blaze next to the bot is the one thing a sword is for.
        if !(situation.weapon >= ARMED && fiery.iter().any(|threat| threat.distance <= FIERY_STRIKE)) {
            return Response::Cover { why: format!("a {} is {} blocks away and burns", first.kind, js::round(first.distance)) };
        }
    }

    // An angry enderman is three blocks tall: a gap two high in a wall, dug as any player would, is out of its reach
    // and not of the sword's. With no wall to hand it is struck first, before it strikes: it hits for seven.
    if let Some(tall) = coming.iter().find(|threat| menace_of_threat(threat).tall) {
        let why = format!("an angry {} is {} blocks away", tall.kind, js::round(tall.distance));
        if situation.world.as_deref() == Some("the_nether") {
            return hide(situation, why, &[]);
        }
        if situation.niche {
            return Response::Shelter { why, tall: true };
        }
        if situation.weapon >= ARMED && situation.health >= HURT {
            return Response::Fight { within: FIGHT_REACH.max(tall.distance.ceil() + 1.0), why: format!("{why}, and no wall to dig into: strike first") };
        }
    }

    // Hurt, what shoots from afar counts from further off than what has to come up and hit.
    let near: Vec<&Foe> = real.iter().copied().filter(|threat| threat.distance <= if menace_of_threat(threat).manner == Manner::Deflect { HORIZON } else { ALERT }).collect();
    if let (true, Some(first)) = (situation.health < HURT, near.first()) {
        let shooters: Vec<&Foe> = near.iter().copied().filter(|threat| shoots(threat)).collect();
        return hide(situation, format!("health is down to {} with a {} around", situation.health, first.kind), &shooters);
    }

    // What the reflex of the body deals with is no business of a fight, a shelter or a flight: only of the one that follows from being hurt.
    let fightable: Vec<&Foe> = coming.iter().copied().filter(|threat| menace_of_threat(threat).manner != Manner::Deflect).collect();
    if fightable.is_empty() {
        return Response::Nothing;
    }
    let names = fightable.iter().map(|threat| threat.kind.as_str()).collect::<IndexSet<_>>().into_iter().collect::<Vec<_>>().join(", ");
    let load = fightable.iter().fold(0.0, |sum, threat| sum + menace_of_threat(threat).weight);
    // An armed bot takes on two ordinary monsters; each piece of armor is worth half a monster more.
    let capacity = if situation.weapon < ARMED { 0.0 } else { 2.0 + situation.armor as f64 / 2.0 };
    // More than can be handled is hidden from as soon as it is on its way: digging in takes a few
    // seconds, which are not there once they have arrived.
    if load > capacity {
        let shooters: Vec<&Foe> = fightable.iter().copied().filter(|threat| shoots(threat)).collect();
        let why = if situation.weapon < ARMED { format!("{names} around and no weapon") } else { format!("{names} around: {load} to take on, {capacity} is what I can handle") };
        return hide(situation, why, &shooters);
    }
    // What can be handled is left alone until it comes within reach; something that shoots is within reach from further off.
    let close: Vec<&Foe> = around.iter().copied().filter(|threat| threat.distance <= if menace_of_threat(threat).manner == Manner::Ranged { ALERT } else { CLOSE }).collect();
    if close.is_empty() {
        return Response::Nothing;
    }
    // The fight looks as far as what set it off: a shooter at ten blocks is no one to be found within eight.
    Response::Fight { within: reach_of(close.iter().copied()), why: format!("{names} within reach, armed") }
}

// The tests of `defense.test.ts` that are about the decision. Those about the old skills
// (`isHostile`), the anger of the neutral mobs, the hands and the path-finder stay in TypeScript
// with what they test; the breaker on deaths is the companion's.
#[cfg(test)]
mod tests {
    use super::*;

    fn fit() -> Situation {
        Situation { health: 20, armor: 0, weapon: 5.0, ..Situation::default() }
    }
    fn at(kind: &str, distance: f64) -> Foe {
        Foe::new(kind, distance)
    }
    fn decide(situation: Situation) -> Response {
        respond(&situation)
    }
    fn facing(threats: &[Foe]) -> Situation {
        Situation { threats: threats.to_vec(), ..fit() }
    }
    fn nether(portal: Option<f64>) -> Situation {
        Situation { world: Some("the_nether".to_string()), portal, ..fit() }
    }

    #[test]
    fn nothing_near_nothing_to_do_a_monster_far_off_is_not_yet_the_business_of_a_healthy_bot() {
        assert_eq!(decide(fit()), Response::Nothing);
        assert_eq!(decide(facing(&[at("zombie", 20.0)])), Response::Nothing);
        assert_eq!(decide(facing(&[at("zombie", 10.0)])), Response::Nothing);
    }

    #[test]
    fn armed_and_in_good_health_one_or_two_ordinary_monsters_are_fought() {
        assert_eq!(decide(facing(&[at("zombie", 3.0)])).name(), "fight");
        assert_eq!(decide(facing(&[at("zombie", 3.0), at("spider", 5.0)])).name(), "fight");
        assert_eq!(decide(facing(&[at("zombie", 3.0)])), Response::Fight { within: 8.0, why: "zombie within reach, armed".to_string() });
    }

    #[test]
    fn bare_handed_or_with_a_tool_for_a_weapon_the_bot_digs_in() {
        let with = |weapon: f64, distance: f64| decide(Situation { weapon, ..facing(&[at("zombie", distance)]) });
        assert_eq!(with(1.0, 3.0), Response::Shelter { why: "zombie around and no weapon".to_string(), tall: false });
        assert_eq!(with(3.0, 3.0).name(), "shelter");
        // And without waiting for it to arrive: digging in takes time.
        assert_eq!(with(1.0, 11.0).name(), "shelter");
        assert_eq!(with(1.0, 16.0).name(), "shelter");
        assert_eq!(with(1.0, 20.0).name(), "nothing");
    }

    #[test]
    fn outnumbered_it_digs_in_each_piece_of_armor_is_worth_half_a_monster() {
        // Three on their way are already too many, before the first one is within reach.
        assert_eq!(decide(facing(&[at("zombie", 14.0), at("zombie", 15.0), at("zombie", 16.0)])).name(), "shelter");
        let three = [at("zombie", 3.0), at("zombie", 4.0), at("zombie", 5.0)];
        assert_eq!(decide(facing(&three)).name(), "shelter");
        assert_eq!(decide(Situation { armor: 1, ..facing(&three) }).name(), "shelter");
        assert_eq!(decide(Situation { armor: 2, ..facing(&three) }).name(), "fight");
        // A vindicator alone is more than two zombies.
        assert_eq!(decide(facing(&[at("vindicator", 3.0)])).name(), "shelter");
        assert_eq!(decide(Situation { armor: 4, ..facing(&[at("vindicator", 3.0)]) }).name(), "fight");
    }

    #[test]
    fn hurt_any_monster_in_the_neighbourhood_sends_it_to_ground_armed_or_not() {
        let hurt = |distance: f64| decide(Situation { health: 5, ..facing(&[at("zombie", distance)]) });
        assert_eq!(hurt(10.0), Response::Shelter { why: "health is down to 5 with a zombie around".to_string(), tall: false });
        assert_eq!(hurt(20.0), Response::Nothing);
        // Armed and hurt, one zombie still far off is not yet a reason to dig in.
        assert_eq!(hurt(15.0), Response::Nothing);
    }

    #[test]
    fn what_blows_up_is_kept_at_a_distance_whatever_the_bot_carries() {
        assert_eq!(decide(facing(&[at("creeper", 4.0)])), Response::Retreat { distance: 12.0, why: "a creeper is 4 blocks away".to_string() });
        assert_eq!(decide(Situation { health: 4, weapon: 1.0, ..facing(&[at("creeper", 6.0), at("zombie", 2.0)]) }).name(), "retreat");
        // Further off, it is one more thing to weigh: too much for a sword alone.
        assert_eq!(decide(facing(&[at("creeper", 9.0)])).name(), "shelter");
    }

    #[test]
    fn what_shoots_is_dealt_with_from_further_off_than_what_has_to_walk_up() {
        assert_eq!(decide(facing(&[at("skeleton", 10.0)])).name(), "fight");
        assert_eq!(decide(Situation { weapon: 1.0, ..facing(&[at("skeleton", 10.0)]) }).name(), "shelter");
        assert_eq!(decide(facing(&[at("zombie", 10.0)])).name(), "nothing");
    }

    #[test]
    fn what_is_harmless_until_provoked_is_neither_fought_nor_run_from() {
        assert_eq!(decide(Situation { weapon: 1.0, health: 4, ..facing(&[at("enderman", 2.0), at("zombified_piglin", 3.0)]) }), Response::Nothing);
        assert_eq!(menace_of("some_new_monster").manner, Manner::Melee);
    }

    #[test]
    fn the_hostile_mobs_the_table_was_missing_are_weighed_not_taken_for_ordinary_ones() {
        assert_eq!(decide(facing(&[at("evoker", 5.0)])).name(), "retreat");
        assert_eq!(decide(facing(&[at("guardian", 8.0)])).name(), "fight");
        assert_eq!(decide(facing(&[at("elder_guardian", 8.0)])).name(), "shelter");
    }

    #[test]
    fn a_neutral_mob_that_has_struck_is_fought_like_any_other_and_weighed_as_it_is() {
        assert_eq!(decide(facing(&[Foe::angry("zombified_piglin", 2.0)])).name(), "fight");
        assert_eq!(decide(Situation { weapon: 1.0, ..facing(&[Foe::angry("zombified_piglin", 2.0)]) }).name(), "shelter");
        assert_eq!(decide(facing(&[at("zombified_piglin", 2.0)])).name(), "nothing");
    }

    #[test]
    fn the_fight_reaches_as_far_as_the_shooter_that_set_it_off() {
        assert_eq!(decide(facing(&[at("skeleton", 11.0)])), Response::Fight { within: 12.0, why: "skeleton within reach, armed".to_string() });
        assert!(matches!(decide(facing(&[at("zombie", 3.0)])), Response::Fight { within, .. } if within == 8.0));
    }

    #[test]
    fn an_angry_enderman_a_wall_to_dig_into_if_there_is_one_else_struck_first_a_calm_one_is_left_alone() {
        let angry = Foe::angry("enderman", 9.0);
        let one = || facing(std::slice::from_ref(&angry));
        assert_eq!(decide(Situation { niche: true, ..one() }), Response::Shelter { why: "an angry enderman is 9 blocks away".to_string(), tall: true });
        assert_eq!(decide(Situation { niche: true, weapon: 1.0, ..one() }).name(), "shelter");
        assert_eq!(decide(Situation { niche: false, ..one() }), Response::Fight { within: 10.0, why: "an angry enderman is 9 blocks away, and no wall to dig into: strike first".to_string() });
        // Bare-handed, with nothing to strike with: the general rules, which hide.
        assert_eq!(decide(Situation { niche: false, weapon: 1.0, ..one() }).name(), "shelter");
        assert_eq!(decide(facing(&[at("enderman", 3.0)])).name(), "nothing");
        // The nether has no such cover: it is left by the portal, as for anything else.
        assert_eq!(decide(Situation { niche: true, threats: vec![angry.clone()], ..nether(Some(20.0)) }).name(), "withdraw");
    }

    #[test]
    fn a_ghast_is_left_to_the_reflex_that_strikes_its_fireballs_back_until_the_bot_is_hurt_then_leaving_beats_digging_in_in_the_nether() {
        let ghast = vec![at("ghast", 15.0)];
        assert_eq!(decide(facing(&ghast)), Response::Nothing);
        assert_eq!(decide(Situation { threats: ghast.clone(), ..nether(Some(30.0)) }), Response::Nothing);
        // Hurt: out through a portal when one is known, else running; never into a hole that burns.
        assert_eq!(decide(Situation { threats: ghast.clone(), health: 5, ..nether(Some(30.0)) }).name(), "withdraw");
        assert_eq!(decide(Situation { threats: ghast.clone(), health: 5, ..nether(None) }).name(), "retreat");
        assert_eq!(decide(Situation { health: 5, ..facing(&ghast) }).name(), "shelter");
        // Next to something else, that is what is weighed.
        assert_eq!(decide(Situation { threats: vec![at("hoglin", 5.0), at("hoglin", 6.0), at("ghast", 15.0)], ..nether(Some(12.0)) }).name(), "withdraw");
    }

    #[test]
    fn a_piglin_is_a_threat_to_one_who_wears_no_gold_and_none_to_one_who_does() {
        let golden = vec!["golden_boots".to_string()];
        assert_eq!(decide(facing(&[at("piglin", 3.0)])).name(), "fight");
        assert_eq!(decide(Situation { worn: golden.clone(), ..facing(&[at("piglin", 3.0)]) }).name(), "nothing");
        // The brute does not care for gold.
        assert_ne!(decide(Situation { worn: golden, ..facing(&[at("piglin_brute", 3.0)]) }).name(), "nothing");
    }

    #[test]
    fn in_the_nether_with_no_portal_known_armed_shooters_are_struck_rather_than_run_from_bare_handed_the_retreat_stands() {
        let blazes = vec![at("blaze", 8.0), at("blaze", 10.0)];
        let armed = decide(Situation { weapon: 6.0, threats: blazes.clone(), ..nether(None) });
        assert_eq!(armed.name(), "fight");
        assert_eq!(decide(Situation { weapon: 1.0, threats: blazes.clone(), ..nether(None) }).name(), "retreat");
        assert_eq!(decide(Situation { weapon: 6.0, threats: blazes, ..nether(Some(20.0)) }).name(), "withdraw");
        // Not a ghast (the reflex's business) nor melee mobs: those keep their retreat.
        assert_eq!(decide(Situation { weapon: 6.0, threats: vec![at("hoglin", 5.0), at("hoglin", 6.0), at("hoglin", 7.0)], ..nether(None) }).name(), "retreat");
    }

    #[test]
    fn a_blaze_hidden_from_when_there_is_cover_and_no_fire_resistance_struck_when_it_is_close_fought_like_any_mob_when_fireproof() {
        let base = || Situation { weapon: 6.0, threats: vec![at("blaze", 10.0)], ..nether(None) };
        assert_eq!(decide(Situation { cover: true, ..base() }).name(), "cover");
        // Next to the bot, the sword is what is for.
        assert_eq!(decide(Situation { cover: true, threats: vec![at("blaze", 3.0)], ..base() }).name(), "fight");
        // Fireproof: the cover is not asked for.
        assert_eq!(decide(Situation { cover: true, fireproof: true, ..base() }).name(), "fight");
        // No cover to be had: the earlier rules stand.
        assert_eq!(decide(Situation { cover: false, ..base() }).name(), "fight");
        assert_eq!(decide(Situation { cover: false, weapon: 1.0, ..base() }).name(), "retreat");
    }

    /** Not in `defense.test.ts`: the sentences that carry numbers, as Node writes them. */
    #[test]
    fn the_numbers_of_a_reason_are_written_as_javascript_writes_them() {
        let crowd = decide(Situation { armor: 1, ..facing(&[at("zombie", 3.0), at("skeleton", 4.5), at("zombie", 5.0)]) });
        assert_eq!(crowd.why(), Some("zombie, skeleton around: 3.5 to take on, 2.5 is what I can handle"));
        assert_eq!(decide(facing(&[at("creeper", 4.5)])).why(), Some("a creeper is 5 blocks away"));
        assert_eq!(decide(facing(&[at("zombie", 3.0), at("zombie", 4.0), at("zombie", 5.0)])).why(), Some("zombie around: 3 to take on, 2 is what I can handle"));
    }
}
