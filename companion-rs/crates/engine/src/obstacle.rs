// When a plan cannot be made, why: not everything that is missing is missing the same way.
// What grows may be on its way; what is scarce lies far off, or out of reach altogether. The
// engine reports it once the task is on, the turn check before anything is promised: both
// ask here, so the player hears the same thing either way.
use indexmap::IndexSet;
use vocab::crops::{crop_seen_as, kind_of, Crop, Stage, CROPS};
use vocab::scarce::{scarce_kind, why_beyond, Scarce};
use vocab::WorldView;

use crate::knowledge::index_of;
use crate::model::{Atom, Knowledge};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Obstacle {
    /** Sown and still growing: nothing to do for now. */
    NotReady { crop: &'static Crop },
    /** Grows in a field, and none was sown here. */
    NotSown { crop: &'static Crop },
    /** Only found far from here: a long search, to be agreed to first. */
    Scarce { rare: &'static Scarce },
    /** Only found where the bot is not, or cannot go yet: `why` says what stands in the way. */
    Beyond { rare: &'static Scarce, why: String },
}

/** The kinds of blocks and creatures an item comes from. */
fn sources_of(item: &str, know: &Knowledge) -> Vec<String> {
    let index = index_of(know);
    index.drops.get(item).into_iter().flatten().map(|drop| drop.block.clone()).chain(index.hunted.get(item).into_iter().flatten().cloned()).collect()
}

/** How many recipes deep what an item is made of is followed. */
const DEPTH: usize = 4;

/** The names given, then everything they are made of, nearest first: what a stuck plan may have been stuck on. */
fn made_of(names: &[String], know: &Knowledge) -> Vec<String> {
    let index = index_of(know);
    let mut seen: IndexSet<String> = names.iter().cloned().collect();
    let mut layer: Vec<String> = names.to_vec();
    let mut depth = 0;
    while depth < DEPTH && !layer.is_empty() {
        let mut next: Vec<String> = Vec::new();
        for name in &layer {
            let made = index.recipes.get(name).into_iter().flatten().flat_map(|recipe| know.recipes.get(*recipe).into_iter().flat_map(|recipe| recipe.ingredients.keys()));
            let smelted = know.smelting.get(name).into_iter().flatten();
            for part in made.chain(smelted) {
                if seen.contains(part) {
                    continue;
                }
                seen.insert(part.clone());
                next.push(part.clone());
            }
        }
        layer = next;
        depth += 1;
    }
    seen.into_iter().collect()
}

/**
 * The rarity behind a name: a scarce kind, an item that only scarce kinds give, or
 * something made of one. Only asked of a plan that is already stuck.
 */
pub fn scarce_behind(names: &[String], know: &Knowledge) -> Option<&'static Scarce> {
    // What can also be made (a gold nugget from an ingot) is a weaker answer than something nothing makes (ancient debris):
    // the first is only missing when its makings are, the second is what a plan stuck on the way to it lacks.
    let mut made_too: Option<&'static Scarce> = None;
    for name in made_of(names, know) {
        if let Some(direct) = scarce_kind(&name) {
            return Some(direct);
        }
        let rares: Vec<Option<&'static Scarce>> = sources_of(&name, know).iter().map(|kind| scarce_kind(kind)).collect();
        if rares.is_empty() || !rares.iter().all(Option::is_some) {
            continue;
        }
        if index_of(know).recipes.get(&name).is_none_or(Vec::is_empty) {
            return rares[0];
        }
        made_too = made_too.or(rares[0]);
    }
    made_too
}

/** The crop behind a name: the one a kind names, the one that gives the item, or the one something is made of. */
fn crop_behind(names: &[String], know: &Knowledge) -> Option<&'static Crop> {
    made_of(names, know).iter().find_map(|name| crop_seen_as(name).or_else(|| CROPS.iter().find(|candidate| candidate.gives == *name)))
}

/** What stands between the bot and the thing a stuck plan was after, when it is one of the above; `None` otherwise. */
pub fn obstacle_to(stuck: &Atom, world: &dyn WorldView, know: &Knowledge) -> Option<Obstacle> {
    let names: &[String] = match stuck {
        Atom::Has { items, .. } => items,
        Atom::Sees { what } => what,
        _ => &[],
    };
    let crop = crop_behind(names, know);
    if let Some(crop) = crop {
        if world.surroundings().nearby_blocks.has(&kind_of(crop, Stage::Growing)) {
            return Some(Obstacle::NotReady { crop });
        }
    }
    // With some of it in the bags there is no need to go and find any: it is sown.
    let seeded = crop.is_some_and(|crop| crop.plot.is_some() && world.inventory().get(&crop.seed).copied().unwrap_or(0) > 0);
    if let Some(rare) = scarce_behind(names, know).filter(|_| !seeded) {
        return Some(match why_beyond(rare, &world.whereabouts(None).dimension) {
            None => Obstacle::Scarce { rare },
            Some(why) => Obstacle::Beyond { rare, why },
        });
    }
    crop.map(|crop| Obstacle::NotSown { crop })
}
