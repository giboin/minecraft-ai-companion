// ---- standing goals ----------------------------------------------------------
//
// Kept true whatever the bot is doing, the first one first: breath, then the monsters (which have
// a decision of their own, defense.rs), then hunger; and with nothing pressing, arms and armor.
use vocab::armor::next_piece;
use vocab::defense::{respond, Foe, Response, Situation, ALERT, ARMED, HORIZON};
use vocab::light::DARK;
use vocab::threats::menace_of;
use vocab::{ExecutorEvent, FireResistance, SkillOutcome};

use super::{DugIn, Engine, Run, Urgent, STEP_PAUSE_MS};
use crate::model::{dist, has, holds, holds_atom, Atom, Condition, Op, Pos, State};
use crate::planner::plan;

/** Running out of breath: nothing else matters until the head is out of the water. */
/** The bar is measured with the way up already taken off (`bricks/breath.ts`), so what is left is only a margin. */
pub(super) const BREATH: Atom = Atom::Breath { min: 6 };
/** Hungry: eat, and go and find food when the bags are empty. */
pub(super) const HUNGER: Atom = Atom::Fed { min: 14 };
/** Making a weapon on the spot: the steps that do not take the bot anywhere. */
const AT_HAND: [Op; 3] = [Op::Craft, Op::Put, Op::Collect];
/** How far monsters are heard from, seen or not. */
const HEARING: f64 = 16.0;
/** How far to run when there is no digging in. */
const FLIGHT: f64 = 16.0;
/** Dug in: how often the bot listens, the least it stays, and how long it waits by day before coming out unarmed. */
const SHELTER_TICK_MS: u64 = 1000;
const MIN_SHELTER_TICKS: i64 = 3;
/** Health under which the bot stops striking from its wall and waits to mend: an enderman hits for seven. */
const STRIKE_FROM_COVER_DOWN_TO: i64 = 12;
const MAX_SHELTER_TICKS_BY_DAY: i64 = 120;
const ARMING_PAUSE_MS: f64 = 20_000.0;
/** How many monsters an armed bot comes out of its hole to. */
const TAKEN_ON: i64 = 2;
/** How close a monster has to be to be inside the shelter with the bot. */
const INSIDE_REACH: f64 = 3.0;
/** How many checks in a row few enough monsters must be heard before an armed bot comes out to them. */
const STEADY_TICKS: i64 = 8;
/** How often a fight in progress is looked at again. */
const FIGHT_WATCH_MS: u64 = 400;
/** A rule of the trade: digging in the dark with torches in the bags, the bot lights its way. */
pub(super) const LIT: Atom = Atom::Lit { min: DARK };
/** After this many attempts in a row that did not restore safety, the task goes on for a while. */
const MAX_STRUGGLES: i64 = 4;
/** How long a search for cover from fire is believed. */
const COVER_MEMORY_MS: f64 = 1500.0;
const STRUGGLE_COOLDOWN_MS: f64 = 15_000.0;

/** What is watched besides monsters, which have a decision of their own (defense.rs). */
fn vitals() -> [Condition; 2] {
    [Condition::Atom(BREATH), Condition::Atom(HUNGER)]
}

fn is_armor(item: &str) -> bool {
    ["_helmet", "_chestplate", "_leggings", "_boots"].iter().any(|piece| item.ends_with(piece))
}

impl Engine {
    /** What the bot is and what it faces, for the one decision about monsters (defense.rs). */
    pub(super) fn situation(&self) -> Situation {
        let world = &self.deps.world;
        let here = world.position();
        let carried = world.inventory();
        let worn = world.worn();
        let owned = |item: &str| carried.get(item).copied().unwrap_or(0) + worn.get(item).copied().unwrap_or(0);
        let weapon = self.know.weapons.iter().fold(1, |best, (item, damage)| if owned(item) > 0 { best.max(*damage) } else { best });
        let armor = worn.keys().filter(|item| is_armor(item)).count() as i64;
        let threats: Vec<Foe> = world.threats(HORIZON).into_iter().map(|threat| Foe { distance: dist(threat.position, here), kind: threat.kind, angry: threat.angry }).collect();
        let dimension = world.whereabouts(None).dimension;
        // Only asked when there is something to run from: this is read several times a second.
        let portal = if dimension != "overworld" && !threats.is_empty() { self.nearest_portal() } else { None };
        // Looking for a wall is not free: only when there is something that needs one.
        let niche = threats.iter().any(|threat| threat.angry && menace_of(&threat.kind).tall) && world.niche_near();
        // Fire is the nether's: the effect, and a place to hide from the shooters of it, asked only with one in view.
        let fiery = dimension == "the_nether" && threats.iter().any(|threat| menace_of(&threat.kind).fiery);
        let fireproof = fiery && world.fire_resistance() == FireResistance::Active;
        let cover = fiery && !fireproof && self.cover_near();
        Situation { health: world.vitals().health, armor, weapon: weapon as f64, threats, worn: worn.keys().cloned().collect(), world: Some(dimension), portal: portal.map(|portal| dist(portal, here)), niche, fireproof, cover }
    }

    /** Whether a cell hidden from the shooters of fire is near: a search of the cells around, so it is remembered for a moment. */
    fn cover_near(&self) -> bool {
        if self.now() < self.cover_until.get() {
            return self.cover_found.get();
        }
        self.cover_found.set(self.deps.world.cover_near());
        self.cover_until.set(self.now() + COVER_MEMORY_MS);
        self.cover_found.get()
    }

    /** What is broken right now (a standing goal, a monster), `None` when nothing is. Cheap: it is asked several times a second. */
    pub(super) fn alarm(&self) -> Option<String> {
        if self.dug_in.get().is_some() {
            return Some("dug in".to_string());
        }
        if self.now() < self.calm_until.get() {
            return None;
        }
        let state = self.perceive(&vitals(), true);
        if !holds_atom(&BREATH, &state, &self.know) {
            return Some(format!("breath {}/20", state.air));
        }
        if !holds_atom(&HUNGER, &state, &self.know) {
            return Some(format!("{} {}/20", HUNGER.kind(), state.food));
        }
        let response = respond(&self.situation());
        response.why().map(|why| format!("{}: {why}", response.name()))
    }

    pub(super) fn endangered(&self) -> bool {
        self.alarm().is_some()
    }

    /** Restore the first broken standing goal, one action at a time. */
    pub(super) async fn survive(&self, run: &Run) -> Urgent {
        if !self.endangered() {
            self.struggles.set(0);
            let armed = self.get_armed(run).await;
            return if armed == Urgent::Calm { self.dress(run).await } else { armed };
        }
        // Dug in: nothing else happens until it is time to come out.
        if let Some(dug_in) = self.dug_in.get() {
            return self.wait_it_out(dug_in, run).await;
        }
        let state = self.perceive(&vitals(), true);
        // Breath comes before any monster; hunger after them.
        if !holds_atom(&BREATH, &state, &self.know) {
            return self.mend(&BREATH, &state, run, true).await;
        }
        let response = respond(&self.situation());
        if response != Response::Nothing {
            self.struggles.set(self.struggles.get() + 1);
            if self.struggles.get() > MAX_STRUGGLES {
                return self.give_it_a_rest();
            }
            return self.defend(response, run).await;
        }
        self.mend(&HUNGER, &state, run, false).await
    }

    /** Out of options, or going round in circles: carry on with the task for a while. */
    fn give_it_a_rest(&self) -> Urgent {
        self.struggles.set(0);
        self.calm_until.set(self.now() + STRUGGLE_COOLDOWN_MS);
        Urgent::Calm
    }

    /** One step of the plan that makes a vital goal true again. */
    async fn mend(&self, goal: &Atom, state: &State, run: &Run, danger: bool) -> Urgent {
        let planned = plan(&Condition::Atom(goal.clone()), state, &self.know);
        let action = if planned.ok() { planned.actions().first().cloned() } else { None };
        // Only a danger that will not go away is given up on: finding food takes as many steps as it takes.
        let Some(action) = action else { return self.give_it_a_rest() };
        if danger {
            self.struggles.set(self.struggles.get() + 1);
            if self.struggles.get() > MAX_STRUGGLES {
                return self.give_it_a_rest();
            }
        }
        if self.gesture(run, self.perform(&action, std::slice::from_ref(&action), state), true).await.is_none() {
            return Urgent::Cancelled;
        }
        self.pause(STEP_PAUSE_MS).await;
        Urgent::Acted
    }

    /** Armed, strike what is there; bare-handed, run: what is left when the first answer could not be had. */
    async fn fight_or_flee(&self, run: &Run, armed: bool) -> Option<SkillOutcome> {
        let skills = &self.deps.skills;
        self.gesture(run, async { if armed { skills.fight(ALERT).await } else { skills.flee(FLIGHT).await } }, true).await
    }

    /** Carry out what was decided about the monsters around. */
    async fn defend(&self, response: Response, run: &Run) -> Urgent {
        let skills = &self.deps.skills;
        let world = &self.deps.world;
        if response.name() != self.last_response.get() {
            self.last_response.set(response.name());
            println!("[defense] {}: {} (health {})", response.name(), response.why().unwrap_or_default(), world.vitals().health);
        }
        // What burns: a potion of fire resistance first, when one is carried; it turns the rest into an ordinary fight.
        if world.whereabouts(None).dimension == "the_nether" && world.fire_resistance() == FireResistance::Carried && world.threats(HORIZON).iter().any(|threat| menace_of(&threat.kind).fiery) {
            println!("[defense] drinking fire resistance");
            if self.gesture(run, skills.drink_fire_resistance(), true).await.is_none() {
                return Urgent::Cancelled;
            }
            return Urgent::Acted;
        }
        let outcome: Option<SkillOutcome> = match response {
            Response::Nothing => return Urgent::Calm,
            Response::Cover { .. } => {
                let mut outcome = self.gesture(run, skills.take_cover(), true).await;
                if outcome.as_ref().is_some_and(|outcome| outcome.code.is_some()) {
                    // No cover to be had after all: armed, strike what is there; bare-handed, run.
                    let armed = self.situation().weapon >= ARMED;
                    println!("[defense] no cover from the fire, {}", if armed { "fighting" } else { "running" });
                    outcome = self.fight_or_flee(run, armed).await;
                }
                outcome
            }
            Response::Fight { within, .. } => {
                // A fight is not seen through whatever happens: hurt, or with more of them coming, the
                // decision changes, and the blows stop there.
                self.every(FIGHT_WATCH_MS, self.gesture(run, skills.fight(within), true), || {
                    if !matches!(respond(&self.situation()), Response::Fight { .. }) && !world.threats(ALERT).is_empty() {
                        self.cut();
                    }
                })
                .await
            }
            Response::Retreat { distance, .. } => self.gesture(run, skills.flee(distance), true).await,
            Response::Withdraw { why } => {
                let Some(portal) = self.nearest_portal() else { return self.give_it_a_rest() };
                self.emit(ExecutorEvent::Withdrawing { why });
                // Back where the portal leads: the overworld, the only world a portal of the nether goes to from there.
                self.gesture(run, self.cross(portal), true).await
            }
            Response::Shelter { why, tall } => {
                // No weapon, but the makings of one in the bags: a sword now beats a hole in the ground.
                let forged = self.forge(run).await;
                if forged != Urgent::Calm {
                    return forged;
                }
                self.emit(ExecutorEvent::Sheltering { why });
                let mut outcome = self.gesture(run, async { if tall { skills.niche().await } else { skills.shelter().await } }, true).await;
                match &outcome {
                    Some(dug) if !dug.interrupted && dug.code.is_none() => self.dug_in.set(Some(DugIn { ticks: 0, few: 0, tall })),
                    Some(dug) if dug.code.is_some() => {
                        // No digging in here: an armed bot stands and fights, since what is on its heels is not shaken off by running; bare-handed, running is what is left.
                        let armed = self.situation().weapon >= ARMED;
                        println!("[defense] no shelter to be had here, {}", if armed { "fighting" } else { "running" });
                        outcome = self.fight_or_flee(run, armed).await;
                    }
                    _ => {}
                }
                outcome
            }
        };
        if outcome.is_none() {
            return Urgent::Cancelled;
        }
        self.pause(STEP_PAUSE_MS).await;
        Urgent::Acted
    }

    /**
     * Walk into a portal, and remember it on both sides: the one the bot used here, and the one it came out of there, so that the way back is known.
     */
    pub(super) async fn cross(&self, portal: Pos) -> SkillOutcome {
        let (world, places, skills) = (&self.deps.world, &self.deps.places, &self.deps.skills);
        let from = world.whereabouts(None).dimension;
        places.note("nether_portal", portal, &world.whereabouts(Some(portal)), None);
        let outcome = skills.cross(portal).await;
        let there = world.whereabouts(None);
        if there.dimension != from {
            if let Some(arrival) = world.nearest_block(&["nether_portal".to_string()]) {
                places.note("nether_portal", arrival, &world.whereabouts(Some(arrival)), None);
            }
        }
        outcome
    }

    /**
     * Make a weapon out of what is carried, one step at a time, when nothing but crafting
     * stands between the bot and one. `Calm` when there is nothing of the kind to do.
     */
    async fn forge(&self, run: &Run) -> Urgent {
        let weapons: Vec<&String> = self.know.weapons.keys().collect();
        let armed = Condition::Atom(has(&weapons, 1));
        let state = self.perceive(std::slice::from_ref(&armed), true);
        if holds(&armed, &state, &self.know) {
            return Urgent::Calm;
        }
        let planned = plan(&armed, &state, &self.know);
        // Going for wood with monsters about is how one dies: only what is made on the spot.
        if !planned.ok() || planned.actions().iter().any(|action| !AT_HAND.contains(&action.op())) {
            return Urgent::Calm;
        }
        let Some(first) = planned.actions().first() else { return Urgent::Calm };
        if self.gesture(run, self.perform(first, planned.actions(), &state), true).await.is_none() {
            return Urgent::Cancelled;
        }
        self.pause(STEP_PAUSE_MS).await;
        Urgent::Acted
    }

    /** With nothing pressing: put on the armor that is carried, one piece at a time (armor.rs). */
    pub(super) async fn dress(&self, run: &Run) -> Urgent {
        if self.now() < self.next_dressing.get() {
            return Urgent::Calm;
        }
        let (world, skills) = (&self.deps.world, &self.deps.skills);
        let nether = || world.whereabouts(None).dimension == "the_nether";
        let Some(piece) = next_piece(&world.inventory(), &world.worn(), nether()) else {
            self.next_dressing.set(self.now() + ARMING_PAUSE_MS);
            return Urgent::Calm;
        };
        if self.gesture(run, skills.wear(&piece.item, piece.slot), true).await.is_none() {
            return Urgent::Cancelled;
        }
        // A piece that did not go on is not tried again at once.
        if next_piece(&world.inventory(), &world.worn(), nether()).is_some_and(|next| next.item == piece.item) {
            self.next_dressing.set(self.now() + ARMING_PAUSE_MS);
        }
        self.pause(STEP_PAUSE_MS).await;
        Urgent::Acted
    }

    /** With nothing pressing: at night, or with monsters in the neighbourhood, be armed before they come. */
    async fn get_armed(&self, run: &Run) -> Urgent {
        if self.now() < self.next_arming.get() {
            return Urgent::Calm;
        }
        let world = &self.deps.world;
        if !world.vitals().night && world.hostiles(HEARING) == 0 {
            self.next_arming.set(self.now() + ARMING_PAUSE_MS);
            return Urgent::Calm;
        }
        let forged = self.forge(run).await;
        if forged == Urgent::Calm {
            self.next_arming.set(self.now() + ARMING_PAUSE_MS);
        } else if forged == Urgent::Acted {
            println!("[defense] getting armed before they come");
        }
        forged
    }

    /**
     * Dug in, wait: until no monster is heard, for one who is armed or by day; until morning
     * otherwise. Then open the hole and climb out.
     */
    async fn wait_it_out(&self, mut dug_in: DugIn, run: &Run) -> Urgent {
        let (world, skills) = (&self.deps.world, &self.deps.skills);
        if run.get() {
            return Urgent::Cancelled;
        }
        dug_in.ticks += 1;
        let heard = world.hostiles(HEARING);
        let quiet = heard == 0;
        let day = !world.vitals().night;
        let armed = self.situation().weapon >= ARMED;
        // Quiet is enough for one who can fight, or by day; bare-handed at night it only lasts until
        // the next monster, so the bot stays put till morning. Armed, it also comes out to no more
        // than it can take on. And nobody waits for ever: by day, after long enough, out it comes.
        // A count heard through the ground comes and goes: few enough has to last before it is believed.
        // An angry enderman is not one to take on, however few: it is waited out.
        dug_in.few = if armed && !dug_in.tall && heard <= TAKEN_ON { dug_in.few + 1 } else { 0 };
        self.dug_in.set(Some(dug_in));
        let leave = dug_in.ticks >= MIN_SHELTER_TICKS && ((quiet && (armed || day)) || dug_in.few >= STEADY_TICKS || (day && dug_in.ticks >= MAX_SHELTER_TICKS_BY_DAY));
        // Hunted by something too tall to come in, and armed: not for ever in a wall. What stands at the mouth is
        // struck, a sword reaching it where it cannot reach the bot; hurt, the bot waits and mends.
        if dug_in.tall && armed && heard > 0 && world.vitals().health >= STRIKE_FROM_COVER_DOWN_TO {
            let outcome = self.gesture(run, skills.strike(STRIKE_FROM_COVER_DOWN_TO as f64), true).await;
            return if outcome.is_some() { Urgent::Acted } else { Urgent::Cancelled };
        }
        // Something got in before the hole was closed: armed, it is struck where it stands, in the shaft.
        let inside = world.threats(INSIDE_REACH).len();
        if inside > 0 && armed {
            println!("[defense] something got into the shelter: striking it");
            // From where it stands: a fight walks, and the way out of the hole leads to what is too tall to be reasoned with.
            let outcome = self.gesture(run, async { if dug_in.tall { skills.strike(STRIKE_FROM_COVER_DOWN_TO as f64).await } else { skills.fight(INSIDE_REACH).await } }, true).await;
            return if outcome.is_some() { Urgent::Acted } else { Urgent::Cancelled };
        }
        if !leave {
            if dug_in.ticks % 5 == 1 {
                println!("[defense] dug in: health {}, {heard} monster(s) heard, {}", world.vitals().health, if day { "day" } else { "night" });
            }
            self.pause(SHELTER_TICK_MS).await;
            return Urgent::Acted;
        }
        println!("[defense] coming out after {} checks: {}", dug_in.ticks, if quiet { "all quiet".to_string() } else { format!("{heard} monster(s) left") });
        if self.gesture(run, async { if dug_in.tall { skills.leave_niche().await } else { skills.unshelter().await } }, true).await.is_none() {
            return Urgent::Cancelled;
        }
        self.dug_in.set(None);
        self.last_response.set("");
        self.emit(ExecutorEvent::Resumed);
        self.pause(STEP_PAUSE_MS).await;
        Urgent::Acted
    }
}
