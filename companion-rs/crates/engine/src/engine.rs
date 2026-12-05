// The engine: a queue of tasks, each turned into a condition, and one loop that makes
// conditions true: perceive, plan, do the first action, perceive again. Nothing is kept
// between two turns but the queue, so an interruption, a failed gesture or a restart need
// no special handling. No LLM in here.
//
// One file in TypeScript (`engine/engine.ts`), a few here, each an `impl Engine` of its own:
//   engine.rs           the queue, the loop, one gesture and what interrupts it
//   engine/standing.rs  the standing goals: breath, monsters, hunger, arms and armor
//   engine/tasks.rs     what was asked, as a condition: one function per kind of task
//   engine/build.rs     a build laid out into cells, lit, and remembered
//   engine/pursue.rs    the loop that makes a condition true, and one action carried out
use std::cell::{Cell, RefCell};
use std::future::Future;
use std::rc::{Rc, Weak};
use std::time::Duration;

use futures::future::{FutureExt, LocalBoxFuture, Shared};
use indexmap::{IndexMap, IndexSet};
use tokio::task::JoinHandle;
use tokio::time::MissedTickBehavior;
use vocab::room::Facing;
use vocab::{Containers, ExecutorEvent, ExecutorState, GameData, Places, Position, Rooms, Seed, SkillOutcome, Skills, Stance, Task, TaskReport, Work, WorldView};

use crate::knowledge::knowledge_of;
use crate::model::{Atom, Knowledge, Pos};
use crate::verdict::Verdict;

mod build;
mod pursue;
mod standing;
mod tasks;

#[cfg(feature = "fake")]
pub mod harness;

#[cfg(all(test, feature = "fake"))]
mod chests_test;
#[cfg(all(test, feature = "fake"))]
mod farming_test;
#[cfg(all(test, feature = "fake"))]
mod livestock_test;
#[cfg(all(test, feature = "fake"))]
mod seed_test;
#[cfg(all(test, feature = "fake"))]
mod tests;

/** A pause of that many milliseconds: `(ms: number) => Promise<void>`. */
pub type Sleep = Rc<dyn Fn(u64) -> LocalBoxFuture<'static, ()>>;
/** The time it is, in milliseconds: what `Date.now()` is to the TypeScript. Only ever compared with itself. */
pub type Clock = Rc<dyn Fn() -> f64>;

pub struct EngineDeps {
    pub data: Rc<dyn GameData>,
    pub world: Rc<dyn WorldView>,
    pub skills: Rc<dyn Skills>,
    pub places: Rc<dyn Places>,
    pub rooms: Rc<dyn Rooms>,
    /** The containers the bot knows and the rules on what it may take from them. */
    pub containers: Rc<dyn Containers>,
    /** What the seed tells, when the player turned it on and gave it; `None` otherwise. */
    pub seed: Option<Rc<dyn Seed>>,
    pub emit: Rc<dyn Fn(ExecutorEvent)>,
    /** Called on every change of queue or stance, so a restarted process can resume. */
    pub persist: Rc<dyn Fn(ExecutorState)>,
    pub sleep: Option<Sleep>,
    /** The clock the pauses between two tries are counted on (arming, dressing, calm after a struggle); the machine's when left out. */
    pub now: Option<Clock>,
}

/** Shortest pause between two gestures. The action manager kills the process on faster loops. */
const STEP_PAUSE_MS: u64 = 500;
/** Time left to a reflex of the body (drowning, fire) to take over after it interrupted a gesture. */
const INTERRUPTION_PAUSE_MS: u64 = 1000;
const IDLE_POLL_MS: u64 = 300;
const HALT_RETRY_MS: u64 = 200;
/** How often a running gesture is checked against the standing goals. */
const WATCH_MS: u64 = 700;

/** Marks one run of the loop; cancelling it makes every await point bail out. */
type Run = Rc<Cell<bool>>;

/** How a standing goal, or anything else that comes before the task, left things. */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Urgent {
    Calm,
    Acted,
    Cancelled,
}

/** `'replace' | 'append'`: what `submit` does with the queue. */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubmitMode {
    Replace,
    Append,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CellWork {
    Digging,
    Building,
    Lighting,
    Filling,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Station {
    block: String,
    at: Position,
}

/** Dug in, waiting for the monsters to go. */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DugIn {
    ticks: i64,
    few: i64,
    tall: bool,
}

fn cell(at: Position, blocks: &[String]) -> Atom {
    Atom::Block { at, blocks: blocks.to_vec() }
}

/**
 * Runs a queue of tasks with no LLM in the loop. Every turn it plans again from what it
 * perceives, so a task that was interrupted, restarted or half done simply continues.
 *
 * Shared (`Rc<Engine>`) between whoever gives it tasks and its own loop, which is a task of the
 * `LocalSet` it was made in: everything it keeps is behind `Cell` and `RefCell`, never borrowed
 * across an await, nor while one of the callbacks (`emit`, `persist`) or of the ports is called.
 */
pub struct Engine {
    deps: EngineDeps,
    know: Rc<Knowledge>,
    sleep: Sleep,
    now: Clock,
    me: Weak<Engine>,
    queue: RefCell<Vec<Task>>,
    stance: RefCell<Stance>,
    run: RefCell<Option<Run>>,
    /** The loop while it runs: `this.loop`, a promise anyone may wait on. */
    looping: RefCell<Option<Shared<LocalBoxFuture<'static, ()>>>>,
    in_stance: Cell<bool>,
    ledger: RefCell<IndexMap<String, i64>>,
    entries: Cell<u64>,
    /** Crafting tables and furnaces the bot put down and has not taken back yet. */
    stations: RefCell<Vec<Station>>,
    /** Cells the work in hand wants open, where no station may be put down, by "x,y,z". */
    spared: RefCell<IndexSet<String>>,
    /** Set when a station could not be put down where the bot stands (up a tree, on a ledge). */
    clumsy: Cell<bool>,
    /** Set while the bot is dug in, waiting for the monsters to go. */
    dug_in: Cell<Option<DugIn>>,
    last_response: Cell<&'static str>,
    next_arming: Cell<f64>,
    next_dressing: Cell<f64>,
    last_outline: RefCell<String>,
    /** True while a long search that was agreed to is under way: what is scarce may be gone after. */
    far: Cell<bool>,
    /** Set while trees are felled to be sown back: each tree begun is then owed its saplings. */
    sow_back: Cell<bool>,
    puts: Cell<usize>,
    /** Which way the blocks of the build at hand face, by cell ("x,y,z"), for those the game orients. */
    facings: RefCell<IndexMap<String, Facing>>,
    struggles: Cell<i64>,
    calm_until: Cell<f64>,
    cover_until: Cell<f64>,
    cover_found: Cell<bool>,
    /** Why the engine cut short the gesture that is running, until that gesture has ended. */
    alarmed: RefCell<Option<String>>,
    idle_watch: RefCell<Option<JoinHandle<()>>>,
}

impl Engine {
    /**
     * Made inside a `tokio::task::LocalSet`: with nothing to do the loop is not running, and the
     * watch that still has to notice a monster is a task of that set, as the loop will be.
     */
    pub fn new(deps: EngineDeps) -> Rc<Engine> {
        let know = knowledge_of(&*deps.data);
        let sleep: Sleep = deps.sleep.clone().unwrap_or_else(|| Rc::new(|ms| tokio::time::sleep(Duration::from_millis(ms)).boxed_local()));
        let started = tokio::time::Instant::now();
        let now: Clock = deps.now.clone().unwrap_or_else(|| Rc::new(move || started.elapsed().as_secs_f64() * 1000.0));
        let engine = Rc::new_cyclic(|me| Engine {
            deps,
            know,
            sleep,
            now,
            me: me.clone(),
            queue: RefCell::new(Vec::new()),
            stance: RefCell::new(Stance::Free),
            run: RefCell::new(None),
            looping: RefCell::new(None),
            in_stance: Cell::new(false),
            ledger: RefCell::new(IndexMap::new()),
            entries: Cell::new(0),
            stations: RefCell::new(Vec::new()),
            spared: RefCell::new(IndexSet::new()),
            clumsy: Cell::new(false),
            dug_in: Cell::new(None),
            last_response: Cell::new(""),
            next_arming: Cell::new(0.0),
            next_dressing: Cell::new(0.0),
            last_outline: RefCell::new(String::new()),
            far: Cell::new(false),
            sow_back: Cell::new(false),
            puts: Cell::new(0),
            facings: RefCell::new(IndexMap::new()),
            struggles: Cell::new(0),
            calm_until: Cell::new(0.0),
            cover_until: Cell::new(0.0),
            cover_found: Cell::new(false),
            alarmed: RefCell::new(None),
            idle_watch: RefCell::new(None),
        });
        // With nothing to do the loop is not running: something still has to notice a monster.
        // The watch does not keep the engine alive: it ends with it.
        let watched = Rc::downgrade(&engine);
        let idle_watch = tokio::task::spawn_local(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(WATCH_MS)).await;
                let Some(engine) = watched.upgrade() else { return };
                if engine.looping.borrow().is_none() && engine.endangered() {
                    engine.start(true);
                }
            }
        });
        *engine.idle_watch.borrow_mut() = Some(idle_watch);
        engine
    }

    pub fn dispose(&self) {
        if let Some(idle_watch) = self.idle_watch.borrow_mut().take() {
            idle_watch.abort();
        }
    }

    pub fn state(&self) -> ExecutorState {
        ExecutorState { queue: self.queue.borrow().clone(), stance: self.stance.borrow().clone() }
    }

    pub fn current_task(&self) -> Option<Task> {
        self.queue.borrow().first().cloned()
    }

    /** Pick up where a previous process left off. */
    pub fn restore(&self, state: ExecutorState) {
        *self.queue.borrow_mut() = state.queue;
        *self.stance.borrow_mut() = state.stance;
        self.start(false);
    }

    /** Replace the queue (an empty list stops everything) or add tasks behind it. */
    pub async fn submit(&self, mode: SubmitMode, tasks: Vec<Task>) {
        if mode == SubmitMode::Replace {
            self.halt().await;
            *self.queue.borrow_mut() = tasks;
        } else {
            self.queue.borrow_mut().extend(tasks);
        }
        self.changed();
    }

    /** Nothing is waited for: the TypeScript one is `async` in name only. */
    pub fn set_stance(&self, stance: Stance) {
        *self.stance.borrow_mut() = stance;
        self.changed();
    }

    /** Wait until the queue is empty and no stance keeps the loop alive. */
    pub async fn settled(&self) {
        loop {
            let looping = self.looping.borrow().clone();
            match looping {
                Some(looping) => looping.await,
                None => return,
            }
        }
    }

    fn emit(&self, event: ExecutorEvent) {
        (self.deps.emit)(event);
    }

    fn persist(&self) {
        (self.deps.persist)(self.state());
    }

    fn pause(&self, ms: u64) -> LocalBoxFuture<'static, ()> {
        (self.sleep)(ms)
    }

    fn now(&self) -> f64 {
        (self.now)()
    }

    /** `void this.deps.skills.stop()`: asked, and not waited for. */
    fn cut(&self) {
        let skills = self.deps.skills.clone();
        tokio::task::spawn_local(async move { skills.stop().await });
    }

    /** The task at the head of the queue, as it is now. */
    fn head(&self) -> Option<Task> {
        self.queue.borrow().first().cloned()
    }

    /** `this.queue[0] = task`. */
    fn set_head(&self, task: Task) {
        let mut queue = self.queue.borrow_mut();
        match queue.first_mut() {
            Some(head) => *head = task,
            None => queue.push(task),
        }
    }

    /**
     * Write on the task at the head of the queue what was just settled for it (its cells, its site, its
     * goal), and save. On the head as it is now, not as it was when the task started: what was written
     * on it since (the frame `lay_out` gives every build of a pattern, this one included) stays.
     */
    fn settle(&self, settled: impl FnOnce(&mut Work)) {
        let Some(mut head) = self.head() else { return };
        settled(&mut head.work);
        self.set_head(head);
        self.persist();
    }

    fn changed(&self) {
        self.persist();
        if self.looping.borrow().is_none() {
            self.start(false);
        }
        // A stance gesture never ends by itself: cut it so the loop sees the change.
        else if self.in_stance.get() {
            self.cut();
        }
    }

    fn start(&self, for_danger: bool) {
        if self.looping.borrow().is_some() {
            return;
        }
        if !for_danger && self.queue.borrow().is_empty() && *self.stance.borrow() == Stance::Free {
            return;
        }
        let Some(engine) = self.me.upgrade() else { return };
        let run: Run = Rc::new(Cell::new(false));
        *self.run.borrow_mut() = Some(run.clone());
        let (ended, end) = futures::channel::oneshot::channel::<()>();
        // The loop keeps the engine alive for as long as it runs, as a pending promise does its closure.
        tokio::task::spawn_local(async move {
            engine.drive(run.clone(), for_danger).await;
            let mine = engine.run.borrow().as_ref().is_some_and(|current| Rc::ptr_eq(current, &run));
            if mine {
                *engine.run.borrow_mut() = None;
                *engine.looping.borrow_mut() = None;
            }
            let _ = ended.send(());
        });
        *self.looping.borrow_mut() = Some(end.map(|_| ()).boxed_local().shared());
    }

    async fn halt(&self) {
        let looping = self.looping.borrow().clone();
        let run = self.run.borrow().clone();
        let (Some(looping), Some(run)) = (looping, run) else {
            // No task under way, but a gesture may be: a brick called by hand runs outside the queue,
            // and "stop" has to reach it too.
            self.deps.skills.stop().await;
            return;
        };
        run.set(true);
        // A gesture may start right after the stop request: ask again until the loop has ended.
        while looping.peek().is_none() {
            self.deps.skills.stop().await;
            futures::future::select(looping.clone(), self.pause(HALT_RETRY_MS)).await;
        }
    }

    // ---- main loop ---------------------------------------------------------------

    async fn drive(&self, run: Run, for_danger: bool) {
        // A loop woken by a monster has no queue to announce the end of.
        let mut announced_empty = for_danger;
        while !run.get() {
            match self.survive(&run).await {
                Urgent::Cancelled => return,
                Urgent::Acted => continue,
                Urgent::Calm => {}
            }

            if let Some(task) = self.head() {
                announced_empty = false;
                self.emit(ExecutorEvent::TaskStarted { task: task.clone() });
                let verdict = self.run_task(&task, &run).await;
                if run.get() {
                    return;
                }
                let mut dropped: Vec<Task> = Vec::new();
                let report = match verdict {
                    Verdict::Cancelled => return,
                    Verdict::Done => {
                        // The task as it ended, with what it was laid out into: a space already lit had no torch to place.
                        let ended = {
                            let mut queue = self.queue.borrow_mut();
                            (!queue.is_empty()).then(|| queue.remove(0))
                        };
                        TaskReport::Done { task: ended.unwrap_or(task) }
                    }
                    Verdict::Blocked { reason, subject, detail } => {
                        if matches!(task.work, Work::Recover(_)) {
                            // Not getting its things back does not stop the bot from doing what it was asked.
                            let mut queue = self.queue.borrow_mut();
                            if !queue.is_empty() {
                                queue.remove(0);
                            }
                        } else {
                            // What follows a blocked task usually depends on it (obtain, then give).
                            dropped = std::mem::take(&mut *self.queue.borrow_mut()).into_iter().skip(1).collect();
                        }
                        TaskReport::Blocked { task, reason, subject, detail }
                    }
                };
                self.persist();
                self.emit(ExecutorEvent::TaskFinished { report, dropped });
                self.pause(STEP_PAUSE_MS).await;
                continue;
            }
            if !announced_empty {
                announced_empty = true;
                self.emit(ExecutorEvent::QueueEmpty);
            }
            // Nothing left to do: put on what was picked up or handed over on the way (survive() only dresses between steps).
            match self.dress(&run).await {
                Urgent::Cancelled => return,
                Urgent::Acted => continue,
                Urgent::Calm => {}
            }
            if *self.stance.borrow() == Stance::Free {
                return;
            }
            if !self.wait_idle(&run).await || !self.queue.borrow().is_empty() {
                continue;
            }
            let stance = self.stance.borrow().clone();
            self.in_stance.set(true);
            self.watched(self.hold_stance(stance)).await;
            self.in_stance.set(false);
            // What cut the stance short is dealt with by the next turn of the loop: it is not the reason of a later interruption.
            *self.alarmed.borrow_mut() = None;
            // Interrupted by a danger, a new task or a new stance: let it settle, then look again.
            self.pause(INTERRUPTION_PAUSE_MS).await;
        }
    }

    /** What the bot does when it has nothing to do: a gesture that only ends when it is cut. */
    async fn hold_stance(&self, stance: Stance) {
        let skills = &self.deps.skills;
        match stance {
            Stance::Follow { player } => {
                skills.follow(&player).await;
            }
            Stance::Guard { player } => {
                skills.guard(&player).await;
            }
            Stance::Stay => {
                skills.stay().await;
            }
            Stance::Free => {}
        }
    }

    /** Resolve once no gesture is running. False when the run was cancelled meanwhile. */
    async fn wait_idle(&self, run: &Run) -> bool {
        while !run.get() && !self.deps.skills.is_idle() {
            self.pause(IDLE_POLL_MS).await;
        }
        !run.get()
    }

    /**
     * Run one gesture and wait out whatever interrupted it.
     * `None` means the run was cancelled; `interrupted` means "try again", not a failure.
     *
     * The gesture is given as a future, which does nothing until it is waited for: what the
     * TypeScript gets by passing a function to call.
     */
    async fn gesture(&self, run: &Run, action: impl Future<Output = SkillOutcome>, urgent: bool) -> Option<SkillOutcome> {
        if !self.wait_idle(run).await || run.get() {
            return None;
        }
        let outcome = if urgent { action.await } else { self.watched(action).await };
        if run.get() {
            return None;
        }
        // The alarm raised during this gesture is this gesture's: said with its interruption, or dropped
        // with it (a gesture that ended just as it was being cut), never kept for the next one.
        let why = self.alarmed.borrow_mut().take();
        if outcome.interrupted {
            self.emit(ExecutorEvent::Interrupted { why });
            self.pause(INTERRUPTION_PAUSE_MS).await;
            if !self.wait_idle(run).await {
                return None;
            }
            self.emit(ExecutorEvent::Resumed);
        }
        Some(outcome)
    }

    /** Let something run, looking in on it every so often: a `setInterval` that lasts as long as the promise it is wrapped around. */
    async fn every<T>(&self, ms: u64, running: impl Future<Output = T>, mut look: impl FnMut()) -> T {
        let period = Duration::from_millis(ms);
        let mut ticks = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
        ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
        tokio::pin!(running);
        loop {
            tokio::select! {
                biased;
                ended = &mut running => return ended,
                _ = ticks.tick() => look(),
            }
        }
    }

    /** Let a gesture run, cutting it short as soon as a standing goal breaks. */
    async fn watched<T>(&self, gesture: impl Future<Output = T>) -> T {
        self.every(WATCH_MS, gesture, || {
            if let Some(why) = self.alarm() {
                *self.alarmed.borrow_mut() = Some(why);
                self.cut();
            }
        })
        .await
    }

    /** The bot died and came back somewhere else: whatever it was in the middle of about monsters is over. */
    pub fn died(&self) {
        self.dug_in.set(None);
        self.last_response.set("");
        self.struggles.set(0);
    }

    /** The nearest portal known in this world, to leave by. */
    fn nearest_portal(&self) -> Option<Pos> {
        let world = &self.deps.world;
        let here = world.position();
        let mut known = self.deps.places.known("nether_portal", &world.whereabouts(None).dimension);
        known.sort_by(|a, b| crate::model::dist(*a, here).total_cmp(&crate::model::dist(*b, here)));
        known.first().copied()
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.dispose();
    }
}
