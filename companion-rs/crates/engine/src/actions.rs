// What an action is, said in words: its key between two attempts, how it reads in a plan, what
// the player hears it was after, and what to look for while exploring for it. Plus what the
// engine does with a plan before its first action: keep to the course taken, and the orderings left.
use indexmap::IndexSet;
use vocab::{ExploreKind, StepInfo, StepKind};

use crate::knowledge::index_of;
use crate::model::{count, holds, neighbours, Action, Condition, Knowledge, Op, Pos, State, Target, UsedOn};
use crate::operators::{operator_of, LEFT_BY_SOMEONE};
use crate::perception::relevant_kinds;

/** Two actions with the same key are the same attempt, whatever the quantities. */
pub fn action_key(action: &Action) -> String {
    match action {
        Action::Craft { recipe, .. } => format!("craft:{recipe}"),
        Action::Mine { item, .. } | Action::Hunt { item, .. } => format!("{}:{item}", action.op()),
        Action::Smelt { output, .. } => format!("smelt:{output}"),
        Action::Give { item, .. } | Action::Store { item, .. } | Action::Take { item, .. } => format!("{}:{item}", action.op()),
        Action::Place { .. } | Action::Dig { .. } => "cells".to_string(),
        Action::Use { r#use, at: None } => format!("use:{use}"),
        Action::Use { .. } => "cells".to_string(),
        _ => action.op().as_str().to_string(),
    }
}

/** What is done where the bot stands: the stations put down around it stay put for it. */
pub const STAYS_PUT: &[Op] = &[Op::Craft, Op::Smelt, Op::Put, Op::Collect];

/**
 * What only takes with water right beside its ground (sugar cane) waits for that water: the
 * channel is dug and filled by other actions of the plan, and water reaches its far end by
 * running down it. Until then such a sowing goes after everything else. `block_at` reads the
 * world: running water is not a state the planner keeps.
 */
pub fn water_first(actions: &[Action], know: &Knowledge, block_at: &dyn Fn(Pos) -> Option<String>) -> Vec<Action> {
    let waiting = |action: &Action| -> bool {
        let Action::Place { block, at } = action else { return false };
        if !know.wet_beside.contains(block) {
            return false;
        }
        let ground = Pos { y: at.y - 1, ..*at };
        !neighbours(ground).iter().any(|p| p.y == ground.y && block_at(*p).as_deref() == Some("water"))
    };
    if !actions.first().is_some_and(waiting) {
        return actions.to_vec();
    }
    actions.iter().filter(|action| !waiting(action)).chain(actions.iter().filter(|action| waiting(action))).cloned().collect()
}

/** An action without its quantities: the same step of a plan, however much of it is left. */
fn step_identity(action: &Action) -> Action {
    let mut identity = action.clone();
    match &mut identity {
        Action::Craft { times, .. } | Action::Consume { times, .. } => *times = 0,
        Action::Mine { count, .. } | Action::Hunt { count, .. } | Action::Give { count, .. } | Action::Store { count, .. } | Action::Take { count, .. } | Action::UseOnEntity { count, .. } => *count = 0,
        Action::Smelt { count, fuel_count, .. } => {
            *count = 0;
            *fuel_count = 0;
        }
        Action::Herd { count, total, .. } => {
            *count = 0;
            *total = 0;
        }
        Action::Breed { pairs, .. } => *pairs = 0,
        _ => {}
    }
    identity
}

/** Can the action be done now: what it requires holds and what it uses up is in the bags. */
pub fn ready(action: &Action, s: &State, know: &Knowledge) -> bool {
    let needs = operator_of(action).needs(action, s, know);
    needs.requires.iter().all(|condition| holds(condition, s, know)) && needs.consumes.iter().all(|(item, n)| count(s, item) >= *n)
}

/**
 * Keep to the course already taken. The plan made afresh after each gesture says what is still to
 * do; the order is the one the bot started on: the next step of that earlier plan that is still
 * in the fresh one comes first when it can be done now. Without that, two plans that cost the same
 * take turns, and each gesture undoes the one before (a table put down, taken back, put down).
 * When that next step cannot be done yet, the fresh order is taken up: looking further down the
 * course would pull ahead a step that is always ready (a walk about for water) over the one
 * that was next (the diamonds in sight), and send the bot away from it.
 */
pub fn keep_course(course: &[Action], fresh: &[Action], s: &State, know: &Knowledge) -> Vec<Action> {
    for step in course {
        let identity = step_identity(step);
        let Some(found) = fresh.iter().position(|action| step_identity(action) == identity) else { continue };
        let matched = &fresh[found];
        if !ready(matched, s, know) || found == 0 {
            return fresh.to_vec();
        }
        let reordered: Vec<Action> = std::iter::once(matched).chain(fresh.iter().enumerate().filter(|(index, _)| *index != found).map(|(_, action)| action)).cloned().collect();
        // A station put down just before the bot walks off is packed up at once: not pulled ahead for that.
        if matched.op() == Op::Put && reordered.get(1).is_some_and(|next| !STAYS_PUT.contains(&next.op())) {
            return fresh.to_vec();
        }
        return reordered;
    }
    fresh.to_vec()
}

/**
 * A station taken back only to be put down again before the bot goes anywhere stays where it
 * is. The plan is right on paper (the table is counted in the bags, then used), but carried
 * out one action at a time it would pick the table up and put it down for ever. Once a course is
 * taken, `keep_course` holds it; this covers the first plan of a task. The planner itself should see
 * that taking the table early breaks a step that needs it standing (a threat to a causal link):
 * until it does, this stays, and it is the only reordering of that kind left with `water_first`.
 */
pub fn without_churn(actions: &[Action]) -> Vec<Action> {
    let mut plan = actions.to_vec();
    loop {
        let Some(Action::Collect { block: first }) = plan.first() else { return plan };
        let again = plan.iter().enumerate().position(|(index, action)| index > 0 && matches!(action, Action::Put { block } if block == first));
        let Some(again) = again else { return plan };
        if !plan[1..again].iter().all(|action| STAYS_PUT.contains(&action.op())) {
            return plan;
        }
        plan.remove(again);
        plan.remove(0);
    }
}

pub fn describe_action(action: &Action, know: &Knowledge) -> String {
    match action {
        Action::Craft { recipe, times } => format!("craft {} x{times}", know.recipes.get(*recipe).map_or("?", |recipe| recipe.item.as_str())),
        Action::Mine { item, count, .. } => format!("mine {item} x{count}"),
        Action::Smelt { output, count, .. } => format!("smelt {output} x{count}"),
        Action::Hunt { item, count, .. } => format!("hunt {item} x{count}"),
        Action::Explore { what, .. } => match what.first() {
            Some(first) => format!("explore for {first}"),
            None => "explore".to_string(),
        },
        Action::Prospect { what, .. } => format!("dig for {}", what.first().map_or("ore", String::as_str)),
        Action::Place { block, .. } | Action::Put { block } => format!("place {block}"),
        Action::Collect { block } => format!("take back {block}"),
        Action::Use { r#use, at } => {
            let entry = know.uses.get(*r#use);
            let tool = entry.and_then(|entry| entry.tools.first()).map_or("?", String::as_str);
            match (at, entry.map(|entry| &entry.on)) {
                (None, Some(UsedOn::Blocks(on))) => format!("use {tool} on {}", on.first().map_or("undefined", String::as_str)),
                _ => format!("use {tool}"),
            }
        }
        Action::UseOnEntity { r#use, .. } => match know.entity_uses.get(*r#use) {
            Some(entry) if entry.trade => format!("trade {} with a {}", entry.takes.keys().next().map_or("?", String::as_str), entry.on),
            Some(entry) => format!("use {} on {}", entry.tools.first().map_or("?", String::as_str), entry.on),
            None => "use ? on ?".to_string(),
        },
        Action::Consume { item, .. } => format!("eat {item}"),
        Action::Cross { dimension, .. } => format!("cross a portal to {}", dimension.replace('_', " ")),
        Action::Give { item, count, .. } | Action::Store { item, count, .. } => format!("{} {item} x{count}", action.op()),
        Action::Take { item, count, .. } => format!("take {item} x{count} from a chest"),
        Action::Herd { mob, count, .. } => format!("herd {mob} x{count}"),
        Action::Breed { mob, pairs, .. } => format!("breed {mob} x{pairs}"),
        _ => action.op().as_str().to_string(),
    }
}

/** What the player hears about a failure: the thing the action was after. */
pub fn subject_of(action: &Action, fallback: Option<&str>, know: &Knowledge) -> String {
    if let (Some(fallback), Action::Place { .. } | Action::Dig { .. } | Action::Move { .. }) = (fallback, action) {
        return fallback.to_string();
    }
    match action {
        Action::Craft { recipe, .. } => know.recipes.get(*recipe).map_or("it", |recipe| recipe.item.as_str()).to_string(),
        Action::Mine { item, .. } | Action::Hunt { item, .. } | Action::Give { item, .. } | Action::Store { item, .. } | Action::Take { item, .. } => item.clone(),
        Action::Smelt { output, .. } => output.clone(),
        Action::Move { to: Target::Player(player), .. } => player.clone(),
        Action::Move { .. } => "there".to_string(),
        Action::Herd { mob, .. } | Action::Breed { mob, .. } => mob.clone(),
        _ => fallback.unwrap_or("it").to_string(),
    }
}

pub fn step_info(action: &Action, know: &Knowledge) -> Option<StepInfo> {
    match action {
        Action::Craft { recipe, times } => Some(StepInfo { kind: StepKind::Craft, item: know.recipes.get(*recipe).map(|recipe| recipe.item.clone()).unwrap_or_default(), count: *times }),
        Action::Mine { item, count, .. } => Some(StepInfo { kind: StepKind::Mine, item: item.clone(), count: *count }),
        Action::Hunt { item, count, .. } => Some(StepInfo { kind: StepKind::Hunt, item: item.clone(), count: *count }),
        Action::Smelt { output, count, .. } => Some(StepInfo { kind: StepKind::Smelt, item: output.clone(), count: *count }),
        _ => None,
    }
}

/** What an exploration looks out for: these kinds, blocks or creatures, and for ore the height it is dug for at. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchFor {
    pub kinds: Vec<String>,
    pub what: ExploreKind,
    pub level: Option<i64>,
}

/** What to look for while exploring: what the plan named, and anything else that would do. */
pub fn search_for(action: &Action, goal: &Condition, state: &State, know: &Knowledge) -> SearchFor {
    let named: Vec<String> = match action {
        Action::Explore { what, .. } | Action::Prospect { what, .. } => what.clone(),
        Action::Hunt { mob, .. } => vec![mob.clone()],
        Action::Mine { block, .. } => vec![block.clone()],
        Action::Use { r#use, at: None } => match know.uses.get(*r#use).map(|entry| &entry.on) {
            Some(UsedOn::Blocks(on)) => on.clone(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    if named.is_empty() {
        return SearchFor { kinds: Vec::new(), what: ExploreKind::Blocks, level: None };
    }
    let unique = |kinds: Vec<String>| kinds.into_iter().collect::<IndexSet<String>>().into_iter().collect::<Vec<String>>();
    // Ore is dug for, at the height where it is found: any block giving the same thing ends the search.
    if let Some(ore) = named.iter().find(|kind| know.underground.contains_key(*kind)) {
        let same: Vec<&String> = know.drops.iter().filter(|drop| named.contains(&drop.block)).map(|drop| &drop.item).collect();
        let alike = know.drops.iter().filter(|drop| same.contains(&&drop.item) && know.underground.contains_key(&drop.block)).map(|drop| drop.block.clone());
        return SearchFor { kinds: unique(named.iter().cloned().chain(alike).collect()), what: ExploreKind::Blocks, level: Some(know.underground.get(ore).copied().unwrap_or(0)) };
    }
    let relevant = relevant_kinds(std::slice::from_ref(goal), know);
    // A villager is no animal to hunt, but it is looked for as a creature all the same: it is what the trade is made with.
    let mobs = named.iter().any(|kind| know.mobs.contains_key(kind) || know.entity_uses.iter().any(|entry| entry.on == *kind));
    // Any wood will do when the plan says "cherry": stop on whatever useful comes in sight,
    // the next plan takes the cheapest way with it.
    // For animals, only those that give the thing being hunted: a cow is no help to someone after wool.
    let same_drop: Vec<String> = match action {
        Action::Hunt { item, .. } => index_of(know).hunted.get(item).cloned().unwrap_or_default(),
        _ => named.clone(),
    };
    // Meat is meat: hunting one animal for food, any animal that gives food will do. Looking for
    // rabbits only, on a plain full of cows, ended the task with "no rabbit found".
    let feeds = |mob: &String| know.mobs.get(mob).is_some_and(|mob| mob.drops.keys().any(|item| know.foods.contains_key(item)));
    let food: Vec<String> = if mobs && same_drop.iter().any(feeds) { know.mobs.keys().filter(|mob| feeds(mob)).cloned().collect() } else { Vec::new() };
    // Only what is found by walking about: an ore glimpsed in a cliff, or the cobblestone of the
    // bot's own stairs, would cut every hop short with nothing the next plan can walk to.
    let walked_to = |kind: &String| !know.underground.contains_key(kind) && !LEFT_BY_SOMEONE.contains(&kind.as_str());
    let candidates: Vec<String> = if mobs { same_drop.into_iter().chain(food).collect() } else { relevant.blocks.iter().filter(|kind| walked_to(kind)).cloned().collect() };
    let others = candidates.into_iter().filter(|kind| !state.visible.contains_key(kind));
    SearchFor { kinds: unique(named.iter().cloned().chain(others).collect()), what: if mobs { ExploreKind::Mobs } else { ExploreKind::Blocks }, level: None }
}
