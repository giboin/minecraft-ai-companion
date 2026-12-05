// ---- the loop that makes a condition true --------------------------------------
use futures::future::{FutureExt, LocalBoxFuture};
use indexmap::IndexMap;
use vocab::scarce::FAR_HOPS;
use vocab::shapes::PlannedCell;
use vocab::{ExecutorEvent, ExploreKind, SkillOutcome, Stump, TaskBlockReason, UseTarget};

use super::standing::LIT;
use super::tasks::{Headed, Pursuit, MAX_STEP_FAILURES, SETTLE_MS};
use super::{CellWork, Engine, Run, Station, STEP_PAUSE_MS};
use crate::actions::{action_key, describe_action, keep_course, search_for, step_info, subject_of, water_first, without_churn, STAYS_PUT};
use crate::knowledge::index_of;
use crate::model::{atoms, count, held, holds, holds_atom, key, neighbours, unmet, Action, Atom, ChangedCell, Condition, Pos, State, Target, UsedOn, AIR};
use crate::planner::plan;
use crate::spots::spot_beside;
use crate::verdict::{blocked, why_stuck, Verdict};

const FAILURE_PAUSE_MS: u64 = 1500;
const MAX_EXPLORE_HOPS: i64 = 12;
/** How many steps of a plan are written to the log. */
const PLAN_SHOWN: usize = 40;
const MAX_TUNNEL_STRETCHES: i64 = 48;
/** Stretches in a row that could not enter a single cell: one per way to turn, then the rock wins. */
const MAX_STUCK_STRETCHES: i64 = 4;
/** How many times a search heads for its habitat: a spot that is not quite in the biome is not walked to for ever. */
const MAX_HEADINGS: i64 = 3;

/** A gesture that had nothing to do. */
fn nothing_done() -> SkillOutcome {
    SkillOutcome { interrupted: false, log: String::new(), code: None }
}

/** The cell an action works on (`'at' in action`), `None` when it names none. */
fn cell_of(action: &Action) -> Option<Pos> {
    match action {
        Action::Place { at, .. } | Action::Dig { at } | Action::Take { at, .. } | Action::Herd { at, .. } | Action::Breed { at, .. } => Some(*at),
        Action::Store { at, .. } | Action::Use { at, .. } => *at,
        _ => None,
    }
}

impl Engine {
    /**
     * Make a condition true, then take back the stations put down on the way.
     *
     * Boxed: a search heads for a habitat by pursuing a walk there, which is this very loop again.
     */
    pub(super) fn pursue<'a>(&'a self, goal: Condition, run: &'a Run, options: Pursuit) -> LocalBoxFuture<'a, Verdict> {
        async move {
            self.clumsy.set(false);
            self.far.set(options.far);
            self.sow_back.set(options.sow_back);
            let verdict = self.work(&goal, run, &options).await;
            self.far.set(false);
            self.sow_back.set(false);
            if verdict != Verdict::Cancelled && !self.pack_up(run).await {
                return Verdict::Cancelled;
            }
            verdict
        }
        .boxed_local()
    }

    /**
     * A crafting table or a furnace is put down once and serves all the crafts that follow.
     * It is taken back when the bot is about to leave, not after each use. False when cancelled.
     */
    async fn pack_up(&self, run: &Run) -> bool {
        let stations: Vec<Station> = std::mem::take(&mut *self.stations.borrow_mut());
        for station in stations {
            if self.deps.world.block_at(station.at).as_deref() != Some(station.block.as_str()) {
                continue;
            }
            if self.gesture(run, self.deps.skills.collect(&station.block), false).await.is_none() {
                return false;
            }
            self.pause(STEP_PAUSE_MS).await;
        }
        true
    }

    async fn work(&self, goal: &Condition, run: &Run, options: &Pursuit) -> Verdict {
        let patience = options.patience.unwrap_or(MAX_STEP_FAILURES);
        let world = &self.deps.world;
        let know = &*self.know;
        let subject = options.subject.as_deref();
        let mut failures: IndexMap<String, i64> = IndexMap::new();
        let mut hops = 0;
        let mut stuck_stretches = 0;
        let mut headings = 0;
        let mut lit_at = String::new();
        // The order the bot is working in: kept from one gesture to the next (see keep_course).
        let mut course: Vec<Action> = Vec::new();
        // The cells this work wants open: no station goes down in one of them.
        *self.spared.borrow_mut() = atoms(goal)
            .into_iter()
            .filter_map(|atom| match atom {
                Atom::Block { at, blocks } if blocks.iter().any(|block| block == AIR) => Some(key(*at)),
                _ => None,
            })
            .collect();

        // Where the time of a step goes, for the log: waiting for the bot, thinking, acting.
        let mut lap_start = self.now();
        loop {
            let wait_start = self.now();
            if !self.wait_idle(run).await {
                return Verdict::Cancelled;
            }
            let waited = self.now() - wait_start;
            match self.survive(run).await {
                super::Urgent::Cancelled => return Verdict::Cancelled,
                super::Urgent::Acted => continue,
                super::Urgent::Calm => {}
            }

            let think_start = self.now();
            let (state, planned) = self.perceive_and_plan(goal);
            if holds(goal, &state, know) {
                return Verdict::Done;
            }
            // Walled in by its own work: do everything else, the cells it stands in stay open.
            if let Some(stuck) = planned.stuck() {
                let partial = matches!(stuck, Atom::Off { .. }) && !planned.actions().is_empty();
                if !partial {
                    return why_stuck(stuck, &state, subject, &**world, know);
                }
            }
            // The order of a field (water before tilling, the seed right after) comes from the knowledge
            // table; sugar cane still waits here for the water running down its channel.
            let sown = water_first(&without_churn(planned.actions()), know, &|at| world.block_at(at));
            let actions = keep_course(&course, &sown, &state, know);
            course = actions.clone();
            let Some(first) = actions.first() else { return Verdict::Done };
            // What the bot is about to do and why, whenever it changes: the first thing to read when it does something odd.
            let outline = actions.iter().take(PLAN_SHOWN).map(|action| describe_action(action, know)).collect::<Vec<_>>().join(" > ");
            if outline != *self.last_outline.borrow() {
                *self.last_outline.borrow_mut() = outline.clone();
                println!("[plan] {outline}{}", if actions.len() > PLAN_SHOWN { format!(" > … ({} steps)", actions.len()) } else { String::new() });
                self.emit(ExecutorEvent::Plan { outline, steps: actions.len() as i64 });
            }

            // Digging in the dark: a torch first, once per spot (a spot that cannot hold one is not tried again). The overworld's
            // rule: nothing spawns in the nether for want of light.
            if matches!(first, Action::Dig { .. } | Action::Mine { .. } | Action::Prospect { .. }) && world.whereabouts(None).dimension == "overworld" {
                let spot = key(state.at);
                let lit: Condition = LIT.into();
                let dark = self.perceive(std::slice::from_ref(&lit), true);
                let torch = if spot != lit_at && !holds_atom(&LIT, &dark, know) { Some(plan(&lit, &dark, know)) } else { None };
                if let Some(lighting) = torch.as_ref().filter(|torch| torch.ok()).and_then(|torch| torch.actions().first()) {
                    lit_at = spot;
                    if self.gesture(run, self.perform(lighting, std::slice::from_ref(lighting), &dark), false).await.is_none() {
                        return Verdict::Cancelled;
                    }
                    self.pause(STEP_PAUSE_MS).await;
                    continue;
                }
            }

            // Anything but work at the stations takes the bot away: its stations come along. Taking
            // one back is such work: it takes that one, not the furnace the next step smelts in.
            let stays = STAYS_PUT.contains(&first.op());
            if !stays && !self.stations.borrow().is_empty() {
                if !self.pack_up(run).await {
                    return Verdict::Cancelled;
                }
                continue;
            }

            let attempt = action_key(first);
            let failed = failures.get(&attempt).copied().unwrap_or(0);
            // Using an item on the nearest block of a kind (a bucket on lava) is gathering too: when
            // the blocks in sight cannot be reached, more are looked for, as for ore.
            let gathers = matches!(first, Action::Mine { .. } | Action::Hunt { .. } | Action::Use { at: None, .. });
            // Out of sight, or in sight but out of reach twice: look somewhere else.
            if matches!(first, Action::Explore { .. } | Action::Prospect { .. }) || (gathers && failed == MAX_STEP_FAILURES - 1) {
                // What was not found is what this search was for, not what the plan gathers later on.
                let wanted = actions.iter().find_map(|action| match action {
                    Action::Mine { item, .. } | Action::Hunt { item, .. } => Some(item.clone()),
                    _ => None,
                });
                let (sought, scouting) = match first {
                    Action::Explore { what, key } => (what.first().cloned(), key.clone()),
                    _ => (None, None),
                };
                let subject = sought.or(wanted).unwrap_or_else(|| subject.unwrap_or("it").to_string());
                let looking = search_for(first, goal, &state, know);
                // A far search goes where what it looks for lives before it spirals (see head_for_habitat).
                if self.far.get() && looking.level.is_none() && headings < MAX_HEADINGS {
                    match self.head_for_habitat(&looking.kinds, &subject, run).await {
                        Headed::Went => {
                            headings += 1;
                            self.pause(STEP_PAUSE_MS).await;
                            continue;
                        }
                        Headed::Nowhere => headings = MAX_HEADINGS,
                        Headed::None => {}
                        Headed::Ended(verdict) => return verdict,
                    }
                }
                // Going down to the right level takes several stretches before the search proper begins.
                let stretches = match looking.level {
                    None if self.far.get() => FAR_HOPS,
                    None => MAX_EXPLORE_HOPS,
                    Some(_) => MAX_TUNNEL_STRETCHES,
                };
                if scouting.is_none() && hops >= stretches {
                    return blocked(TaskBlockReason::NotFound, subject, "");
                }
                hops += 1;
                self.emit(ExecutorEvent::Exploring { search_for: looking.kinds.clone() });
                let skills = &self.deps.skills;
                let stretch = async {
                    match looking.level {
                        None => skills.explore(&looking.kinds, looking.what).await,
                        Some(level) => skills.tunnel(&looking.kinds, level).await,
                    }
                };
                let Some(outcome) = self.gesture(run, stretch, false).await else { return Verdict::Cancelled };
                // A stretch that went nowhere (rock no pickaxe carried can break, water every way):
                // counted, or the budget of stretches is spent in seconds digging nothing.
                stuck_stretches = if outcome.code.is_some() { stuck_stretches + 1 } else { 0 };
                if let Some(code) = outcome.code.filter(|_| stuck_stretches >= MAX_STUCK_STRETCHES) {
                    return blocked(code.into(), subject, outcome.log);
                }
                if let Some(scouted) = scouting.filter(|_| !outcome.interrupted) {
                    *self.ledger.borrow_mut().entry(scouted).or_insert(0) += 1;
                }
                if gathers {
                    failures.insert(attempt, 0);
                }
                self.pause(STEP_PAUSE_MS).await;
                continue;
            }

            let step = step_info(first, know);
            if let Some(step) = &step {
                self.emit(ExecutorEvent::StepStarted { step: step.clone() });
            }
            if let Some(work) = options.work.filter(|_| matches!(first, Action::Place { .. } | Action::Dig { .. } | Action::Use { at: Some(_), .. })) {
                let remaining = unmet(goal, &state, know) as i64;
                self.emit(match work {
                    CellWork::Digging => ExecutorEvent::Digging { remaining },
                    CellWork::Building => ExecutorEvent::Building { remaining },
                    CellWork::Lighting => ExecutorEvent::Lighting { remaining },
                    CellWork::Filling => ExecutorEvent::Filling { remaining },
                });
            }

            let before = self.fingerprint(goal, &state, first);
            let carried = self.moved_item(first);
            let thought = self.now() - think_start;
            let act_start = self.now();
            let Some(outcome) = self.gesture(run, self.perform(first, &actions, &state), false).await else { return Verdict::Cancelled };
            let acted = self.now() - act_start;
            println!("[step] {}: {acted:.0} ms acting, {thought:.0} ms thinking, {waited:.0} ms waiting for the bot, {:.0} ms since the previous step", describe_action(first, know), self.now() - lap_start);
            lap_start = self.now();
            // What was really handed over is what left the inventory.
            if let (Action::Give { key, item, .. } | Action::Store { key, item, .. }, None) = (first, outcome.code) {
                let moved = carried - world.inventory().get(item).copied().unwrap_or(0);
                if moved > 0 {
                    *self.ledger.borrow_mut().entry(key.clone()).or_insert(0) += moved;
                }
            }
            if let Some(code) = outcome.code {
                return blocked(code.into(), subject_of(first, subject, know), outcome.log);
            }

            // What tells whether the gesture did anything is in the bags and the cells: no need to look around.
            let now = self.perceive(std::slice::from_ref(goal), false);
            if self.fingerprint(goal, &now, first) != before {
                failures.shift_remove(&attempt);
                hops = 0;
                if let Some(step) = &step {
                    if count(&now, &step.item) <= count(&state, &step.item) {
                        // Things moved but the product is not in the bags yet: the inventory lags behind
                        // a gesture that juggles with a crafting table. Planning now would make it twice.
                        self.pause(SETTLE_MS).await;
                        continue;
                    }
                    self.emit(ExecutorEvent::Progress { item: step.item.clone(), have: count(&now, &step.item) });
                }
                self.pause(STEP_PAUSE_MS).await;
            } else if outcome.interrupted {
                self.pause(STEP_PAUSE_MS).await;
            } else {
                if failed + 1 >= patience {
                    // What only holds out of the light and will not take: the game finds the spot brighter than it looked from here.
                    if let Action::Place { block, .. } = first {
                        if know.dim.contains_key(block) {
                            return blocked(TaskBlockReason::TooBright, subject_of(first, subject, know), outcome.log);
                        }
                    }
                    let reason = if matches!(first, Action::Move { .. }) { TaskBlockReason::Unreachable } else { TaskBlockReason::StepFailed };
                    return blocked(reason, subject_of(first, subject, know), outcome.log);
                }
                failures.insert(attempt, failed + 1);
                self.pause(FAILURE_PAUSE_MS * (failed + 1) as u64).await;
            }
        }
    }

    fn moved_item(&self, action: &Action) -> i64 {
        match action {
            Action::Give { item, .. } | Action::Store { item, .. } => self.deps.world.inventory().get(item).copied().unwrap_or(0),
            _ => 0,
        }
    }

    /**
     * What an action is expected to move: the inventory, the cells still to do, the counters,
     * and where the bot is when all it does is walk. Unchanged after the gesture means it failed.
     */
    fn fingerprint(&self, goal: &Condition, state: &State, action: &Action) -> String {
        let moving = matches!(action, Action::Move { .. }).then(|| (&state.at, &state.players));
        // The cell worked on, read from the world: tilled earth is no cell of the goal, the wheat on it is.
        let cell = cell_of(action).and_then(|at| self.deps.world.block_at(at));
        serde_json::to_string(&(&state.inventory, unmet(goal, state, &self.know), &state.ledger, moving, cell)).unwrap_or_default()
    }

    /** Carry one action out with a gesture. Consecutive cells to dig or fill go in one gesture. */
    pub(super) async fn perform(&self, action: &Action, planned: &[Action], state: &State) -> SkillOutcome {
        let skills = &self.deps.skills;
        let world = &self.deps.world;
        let know = &*self.know;
        let index = index_of(know);
        match action {
            Action::Craft { recipe, times } => skills.craft(know.recipes.get(*recipe).map_or("", |recipe| recipe.item.as_str()), *times).await,
            Action::Mine { block, item, count } => {
                // Every block in sight that drops the item and that a carried tool can harvest.
                let mut blocks: Vec<String> =
                    index.drops.get(item).into_iter().flatten().filter(|drop| state.visible.contains_key(&drop.block) && (drop.tools.is_empty() || held(state, &drop.tools) > 0)).map(|drop| drop.block.clone()).collect();
                if blocks.is_empty() {
                    blocks.push(block.clone());
                }
                let owe = |stump: Stump| self.owe(stump);
                let felled: Option<&dyn Fn(Stump)> = if self.sow_back.get() { Some(&owe) } else { None };
                skills.mine(&blocks, item, *count, felled).await
            }
            Action::Smelt { input, count, fuel, .. } => skills.smelt(input, *count, fuel).await,
            Action::Hunt { mob, item, count, .. } => {
                let mut mobs: Vec<String> = index.hunted.get(item).into_iter().flatten().filter(|mob| state.visible.contains_key(*mob)).cloned().collect();
                if mobs.is_empty() {
                    mobs.push(mob.clone());
                }
                skills.hunt(&mobs, item, *count).await
            }
            Action::Explore { what, .. } => skills.explore(what, ExploreKind::Blocks).await,
            Action::Prospect { what, level } => skills.tunnel(what, *level).await,
            Action::Place { .. } | Action::Dig { .. } => {
                let mut cells: Vec<PlannedCell> = Vec::new();
                for next in planned {
                    match next {
                        // Some blocks are put down with an item of another name: wheat, with seeds.
                        Action::Place { block, at } => {
                            let block_at = |p: Pos| world.block_at(p).unwrap_or_default();
                            // What hangs on a side is put against its hold, not against the ground under it.
                            let above = Pos { y: at.y + 1, ..*at };
                            let against = match know.hangs_on.get(block) {
                                Some(hold) => neighbours(*at).into_iter().find(|p| p.y == at.y && hold.contains(&block_at(*p))),
                                None => know.hangs_under.get(block).is_some_and(|hold| hold.contains(&block_at(above))).then_some(above),
                            };
                            let mut cell = PlannedCell::new(*at, block.clone());
                            cell.with = know.placed_with.get(block).cloned();
                            cell.facing = self.facings.borrow().get(&key(*at)).copied();
                            cell.against = against;
                            cells.push(cell);
                        }
                        Action::Dig { at } => cells.push(PlannedCell::new(*at, AIR)),
                        _ => break,
                    }
                }
                skills.build(&cells).await
            }
            Action::Put { block } => {
                // A different side each time: what failed once is not tried again straight away.
                let turn = self.puts.get();
                self.puts.set(turn + 1);
                let spot = {
                    let spared = self.spared.borrow();
                    spot_beside(&**world, turn, Some(&|position| spared.contains(&key(position))))
                };
                let mut cells: Vec<PlannedCell> = spot.clear.iter().map(|position| PlannedCell::new(*position, AIR)).collect();
                cells.push(PlannedCell::new(spot.at, block.clone()));
                let outcome = skills.build(&cells).await;
                if world.block_at(spot.at).as_deref() == Some(block.as_str()) {
                    self.stations.borrow_mut().push(Station { block: block.clone(), at: spot.at });
                }
                // Twice without success: stop insisting, the crafting gesture will manage from the bags.
                else if self.puts.get() >= 2 {
                    self.clumsy.set(true);
                }
                // A side that would not do (water behind the rock to clear) is no reason to give
                // the task up: the next try is another side.
                SkillOutcome { interrupted: outcome.interrupted, log: outcome.log, code: None }
            }
            Action::Collect { block } => {
                self.stations.borrow_mut().retain(|station| station.block != *block);
                skills.collect(block).await
            }
            Action::Move { to, within } => match to {
                Target::Itself => nothing_done(),
                Target::Player(player) => skills.go_to_player(player).await,
                Target::Pos(pos) => skills.go_to(*pos, if *within < 2.0 { 0.0 } else { 2.0 }).await,
            },
            Action::Give { player, item, count, .. } => skills.give(player, item, *count).await,
            Action::Store { item, count, at, .. } => skills.store(item, *count, *at, false).await,
            Action::Take { item, count, at } => skills.take(Some(item), *count, *at, false).await,
            Action::Use { r#use, at } => {
                let Some(entry) = know.uses.get(*r#use) else { return nothing_done() };
                let tool = entry.tools.iter().find(|item| count(state, item) > 0).or(entry.tools.first()).map_or("", String::as_str);
                // The block the item is applied to: the cell itself, or the one under the cell that changes.
                let Some(at) = at else {
                    let kinds = match &entry.on {
                        UsedOn::Any => Vec::new(),
                        UsedOn::Blocks(on) => on.clone(),
                    };
                    return skills.use_on_block(tool, &UseTarget::Kinds(kinds), entry.left_to_run).await;
                };
                let applied = if entry.change.as_ref().is_some_and(|change| change.cell == ChangedCell::Above) { Pos { y: at.y - 1, ..*at } } else { *at };
                skills.use_on_block(tool, &UseTarget::At(applied), entry.left_to_run).await
            }
            Action::UseOnEntity { r#use, item, count: wanted } => {
                let Some(entry) = know.entity_uses.get(*r#use) else { return nothing_done() };
                if entry.trade {
                    return skills.trade(&entry.on, entry.takes.keys().next().map_or("", String::as_str), item, *wanted).await;
                }
                let tool = entry.tools.iter().find(|item| count(state, item) > 0).or(entry.tools.first()).map_or("", String::as_str);
                skills.use_on_entity(tool, &entry.on, item, *wanted).await
            }
            Action::Consume { item, .. } => skills.consume(item).await,
            Action::Surface => skills.surface().await,
            Action::Cross { portal, .. } => self.cross(*portal).await,
            Action::Fight { within } => skills.fight(*within).await,
            Action::Flee { distance } => skills.flee(*distance).await,
            Action::Herd { mob, at, total, .. } => skills.herd(mob, know.livestock.get(mob).map_or(&[][..], Vec::as_slice), *total, *at).await,
            Action::Breed { mob, at, within, pairs } => skills.breed(mob, know.livestock.get(mob).map_or(&[][..], Vec::as_slice), *pairs, Some(vocab::Near { at: *at, within: *within })).await,
        }
    }
}
