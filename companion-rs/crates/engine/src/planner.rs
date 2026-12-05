// The one planner: given a condition and a state, the actions that make the condition true.
// It works backwards (what is missing? which action gives it? what does that action need?)
// on a simulated copy of the state, so that what one step uses up is no longer there for
// the next. It knows no item, no mob and no block: all of that is in the operators.
use indexmap::IndexMap;

use crate::model::{atoms, has, held, holds, holds_atom, Action, Atom, Condition, Knowledge, State, AIR};
use crate::operators::{all_operators, operator_of};

#[derive(Debug, Clone, PartialEq)]
pub enum PlanResult {
    Ok { actions: Vec<Action> },
    /** `stuck` is the condition nothing can bring about; `actions` is what can be done all the same. */
    Stuck { stuck: Atom, actions: Vec<Action> },
}

impl PlanResult {
    pub fn ok(&self) -> bool {
        matches!(self, PlanResult::Ok { .. })
    }

    pub fn actions(&self) -> &[Action] {
        match self {
            PlanResult::Ok { actions } | PlanResult::Stuck { actions, .. } => actions,
        }
    }

    /** The condition nothing can bring about, `None` for a plan that was made. */
    pub fn stuck(&self) -> Option<&Atom> {
        match self {
            PlanResult::Ok { .. } => None,
            PlanResult::Stuck { stuck, .. } => Some(stuck),
        }
    }
}

const MAX_DEPTH: usize = 14;
const MAX_REPEATS: usize = 64;
const MAX_ROUNDS: usize = 16;

// "has 3 planks" and "has 4 planks" are the same pursuit as far as cycles go.
fn pursuit(atom: &Atom) -> String {
    match atom {
        Atom::Has { items, .. } => format!("has:{}", items.join("|")),
        Atom::Block { at, blocks } => format!("block:{},{},{}:{}", at.x, at.y, at.z, blocks.join("|")),
        Atom::Support { cell } | Atom::Off { cell } => format!("{}:{},{},{}", atom.kind(), cell.x, cell.y, cell.z),
        Atom::Sees { what } => format!("sees:{}", what.join("|")),
        Atom::Station { block } => format!("station:{block}"),
        _ => serde_json::to_string(atom).unwrap_or_default(),
    }
}

fn prerequisites(action: &Action, s: &State, know: &Knowledge) -> Vec<Condition> {
    let needs = operator_of(action).needs(action, s, know);
    // What is used up comes first: gathering it may take the bot far away, and a crafting table
    // is only worth putting down once everything to craft with is in the bags.
    needs.consumes.iter().map(|(item, n)| has(&[item], *n).into()).chain(needs.requires).collect()
}

/**
 * The ways an operator proposes for a condition, less those that use up as much of what is
 * sought as they make: cooking meat to have more to eat leaves as much to eat as before.
 */
fn proposals_for(c: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
    let proposals: Vec<Action> = all_operators().iter().flat_map(|operator| operator.propose(c, s, know)).collect();
    let Atom::Has { items, .. } = c else { return proposals };
    proposals
        .into_iter()
        .filter(|action| {
            let consumes = operator_of(action).needs(action, s, know).consumes;
            if !consumes.keys().any(|item| items.contains(item)) {
                return true;
            }
            let mut after = s.clone();
            for (item, n) in &consumes {
                *after.inventory.entry(item.clone()).or_insert(0) += n;
            }
            let before = held(&after, items);
            operator_of(action).apply(action, &mut after, know);
            held(&after, items) > before
        })
        .collect()
}

/**
 * Rough effort to make conditions true in one given state, without simulating anything.
 * Valid as long as the state does not change: the planner makes a new one after each action.
 */
struct Estimator<'a> {
    s: &'a State,
    know: &'a Knowledge,
    memo: IndexMap<String, f64>,
    cycle_cuts: usize,
}

impl<'a> Estimator<'a> {
    fn new(s: &'a State, know: &'a Knowledge) -> Self {
        Estimator { s, know, memo: IndexMap::new(), cycle_cuts: 0 }
    }

    /** Infinity when there is no way. */
    fn condition(&mut self, c: &Condition, pursued: &mut Vec<String>) -> f64 {
        let c = match c {
            Condition::All(of) => return of.iter().fold(0.0, |sum, sub| sum + self.condition(sub, pursued)),
            Condition::Atom(atom) => atom,
        };
        let name = pursuit(c);
        // Using up what is being sought is no way to get more of it, even when enough is carried
        // to start: nine raw iron make a block, which gives the same nine back.
        if pursued.contains(&name) {
            self.cycle_cuts += 1;
            return f64::INFINITY;
        }
        if holds_atom(c, self.s, self.know) {
            return 0.0;
        }
        if pursued.len() >= MAX_DEPTH {
            self.cycle_cuts += 1;
            return f64::INFINITY;
        }
        let memo_key = match c {
            Atom::Has { count, .. } => format!("{name}:{count}"),
            _ => name.clone(),
        };
        if let Some(known) = self.memo.get(&memo_key) {
            return *known;
        }

        let cuts_before = self.cycle_cuts;
        pursued.push(name);
        let mut best = f64::INFINITY;
        for action in proposals_for(c, self.s, self.know) {
            best = best.min(self.action(&action, pursued));
        }
        pursued.pop();
        // "No way" found while cutting a cycle depends on the path taken: do not reuse it. A way
        // that was found stands, even if a cut hid a cheaper one: this is an estimate.
        if best != f64::INFINITY || self.cycle_cuts == cuts_before {
            self.memo.insert(memo_key, best);
        }
        best
    }

    fn action(&mut self, action: &Action, pursued: &mut Vec<String>) -> f64 {
        let mut cost = operator_of(action).cost(action, self.s, self.know);
        for need in prerequisites(action, self.s, self.know) {
            cost += self.condition(&need, pursued);
            if cost == f64::INFINITY {
                break;
            }
        }
        cost
    }
}

/** True when the actions can be run in this order from this state and leave the goal true. */
fn works(actions: &[Action], goal: &Condition, state: &State, know: &Knowledge) -> bool {
    let mut s = state.clone();
    for action in actions {
        if !prerequisites(action, &s, know).iter().all(|need| holds(need, &s, know)) {
            return false;
        }
        operator_of(action).apply(action, &mut s, know);
    }
    holds(goal, &s, know)
}

/**
 * Do in one go what the backward search found in several: three trips to the same tree
 * become one. A later action is folded into an earlier one of the same kind whenever the
 * plan still works afterwards.
 */
fn compress(actions: &[Action], goal: &Condition, state: &State, know: &Knowledge) -> Vec<Action> {
    let mut plan = actions.to_vec();
    let mut later = 1;
    while later < plan.len() {
        let mut folded = false;
        for earlier in 0..later {
            let (a, b) = (&plan[earlier], &plan[later]);
            if a.op() != b.op() {
                continue;
            }
            let Some(merged) = operator_of(a).merge(a, b) else { continue };
            let mut candidate = plan.clone();
            candidate.remove(later);
            candidate[earlier] = merged;
            if works(&candidate, goal, state, know) {
                plan = candidate;
                folded = true;
                break;
            }
        }
        // The action that slid into this place is looked at next.
        if !folded {
            later += 1;
        }
    }
    plan
}

/** One search: the state simulated on, the actions found so far, and what is being pursued. */
struct Search<'a> {
    sim: State,
    know: &'a Knowledge,
    actions: Vec<Action>,
    pursued: Vec<String>,
}

impl Search<'_> {
    fn achieve(&mut self, c: &Condition) -> Option<Atom> {
        if holds(c, &self.sim, self.know) {
            return None;
        }
        let c = match c {
            Condition::All(of) => return self.achieve_all(c, of),
            Condition::Atom(atom) => atom,
        };

        let name = pursuit(c);
        if self.pursued.contains(&name) || self.pursued.len() >= MAX_DEPTH {
            return Some(c.clone());
        }
        self.pursued.push(name);
        let stuck = self.pursue(c);
        self.pursued.pop();
        stuck
    }

    fn achieve_all(&mut self, c: &Condition, of: &[Condition]) -> Option<Atom> {
        // Gather the materials of everything to be placed first, in one go.
        let mut demand: IndexMap<String, (Vec<String>, i64)> = IndexMap::new();
        for atom in atoms(c) {
            let Atom::Block { blocks, .. } = atom else { continue };
            if blocks.iter().any(|block| block == AIR) || holds_atom(atom, &self.sim, self.know) {
                continue;
            }
            // What is to be carried is what the block is put down with: seeds for wheat, not wheat.
            let carried: Vec<String> = blocks.iter().map(|block| self.know.placed_with.get(block).unwrap_or(block).clone()).collect();
            let name = carried.join("|");
            let count = demand.get(&name).map_or(0, |(_, count)| *count) + 1;
            demand.insert(name, (carried, count));
        }
        // What cannot be gathered is left to its own cell: either something other than placing
        // makes it (a portal is lit), or that cell will say what is missing.
        for (blocks, count) in demand.values() {
            self.achieve(&has(blocks, *count).into());
        }
        // A part that cannot be done yet (a block with nothing to rest on) is left for the next round,
        // when the parts around it are there. The rounds stop when one brings nothing new.
        let mut first_stuck: Option<Atom> = None;
        let mut round = 0;
        while round < MAX_ROUNDS && !holds(c, &self.sim, self.know) {
            let before = self.actions.len();
            first_stuck = None;
            for sub in of {
                let stuck = self.achieve(sub);
                if first_stuck.is_none() {
                    first_stuck = stuck;
                }
            }
            if self.actions.len() == before {
                break;
            }
            round += 1;
        }
        // What is left hangs in mid-air and no neighbour will come: go round again, shoring up from the ground.
        if !holds(c, &self.sim, self.know) && matches!(first_stuck, Some(Atom::Support { .. })) && !self.sim.last_resort {
            self.sim.last_resort = true;
            return self.achieve(c);
        }
        if holds(c, &self.sim, self.know) {
            return None;
        }
        first_stuck.or_else(|| atoms(c).into_iter().find(|atom| !holds_atom(atom, &self.sim, self.know)).cloned())
    }

    /** What `achieve` does of an atom once it is on the list of what is pursued. */
    fn pursue(&mut self, c: &Atom) -> Option<Atom> {
        let mut repeat = 0;
        while !holds_atom(c, &self.sim, self.know) {
            if repeat >= MAX_REPEATS {
                return Some(c.clone());
            }
            let proposals = proposals_for(c, &self.sim, self.know);
            let mut chosen: Option<usize> = if proposals.is_empty() { None } else { Some(0) };
            // One way only (a cell to dig, a field to till): nothing to weigh.
            if proposals.len() > 1 {
                let mut estimator = Estimator::new(&self.sim, self.know);
                chosen = None;
                let mut cheapest = f64::INFINITY;
                for (index, action) in proposals.iter().enumerate() {
                    let cost = estimator.action(action, &mut self.pursued);
                    if cost < cheapest {
                        chosen = Some(index);
                        cheapest = cost;
                    }
                }
                // No way at all: go down the first one anyway, to name what is really missing.
                chosen = chosen.or(Some(0));
            }
            let Some(chosen) = chosen else { return Some(c.clone()) };
            if let Some(stuck) = self.perform(&proposals[chosen]) {
                return Some(stuck);
            }
            repeat += 1;
        }
        None
    }

    fn perform(&mut self, action: &Action) -> Option<Atom> {
        for _round in 0..3 {
            let pending: Vec<Condition> = prerequisites(action, &self.sim, self.know).into_iter().filter(|need| !holds(need, &self.sim, self.know)).collect();
            if pending.is_empty() {
                break;
            }
            for need in &pending {
                if let Some(stuck) = self.achieve(need) {
                    return Some(stuck);
                }
            }
        }
        let needs = prerequisites(action, &self.sim, self.know);
        let still_unmet = needs.iter().flat_map(atoms).find(|need| !holds_atom(need, &self.sim, self.know));
        if let Some(still_unmet) = still_unmet {
            return Some(still_unmet.clone());
        }
        operator_of(action).apply(action, &mut self.sim, self.know);
        self.actions.push(action.clone());
        None
    }
}

pub fn plan(goal: &Condition, state: &State, know: &Knowledge) -> PlanResult {
    let mut search = Search { sim: state.clone(), know, actions: Vec::new(), pursued: Vec::new() };
    match search.achieve(goal) {
        Some(stuck) => PlanResult::Stuck { stuck, actions: search.actions },
        None => PlanResult::Ok { actions: compress(&search.actions, goal, state, know) },
    }
}

// `planner.test.ts`, test for test.
#[cfg(all(test, feature = "fake"))]
#[path = "planner_test.rs"]
mod tests;
