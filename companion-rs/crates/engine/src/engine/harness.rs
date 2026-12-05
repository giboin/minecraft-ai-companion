// An engine over the fake game, as the tests of every crate set one up: `setup()` of
// `engine.test.ts` and of the test files beside it.
use std::cell::RefCell;
use std::future::Future;
use std::rc::Rc;

use futures::future::FutureExt;
use vocab::{ExecutorEvent, ExecutorState, Seed, Stance, TaskReport};

use super::{Engine, EngineDeps, Sleep};
use crate::fake_game::{shared_data, ContainerHooks, FakeContainers, FakeGame, FakePlaces, FakeRooms};

/** A pause that only lets the others run: `() => new Promise(resolve => setImmediate(resolve))`. */
pub fn no_wait() -> Sleep {
    Rc::new(|_ms| tokio::task::yield_now().boxed_local())
}

/** Run a test: the engine and its loop are tasks of one thread, in a `LocalSet`. */
pub async fn local<F: Future>(test: F) -> F::Output {
    tokio::task::LocalSet::new().run_until(test).await
}

/** `await new Promise(resolve => setTimeout(resolve, ms))`. */
pub async fn wait(ms: u64) {
    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
}

/** What a setup may be given beside the fake game. */
#[derive(Default)]
pub struct SetupOptions {
    /** The containers the engine knows; open to the bot and empty when left out. */
    pub containers: Option<Rc<FakeContainers>>,
    /** True to have the gestures of the game tell these containers what they open, and ask them what may be taken. */
    pub hooked: bool,
    pub seed: Option<Rc<dyn Seed>>,
    /** Told of every pause the engine takes, in milliseconds, before it is taken (and not waited for: see `no_wait`). */
    pub nap: Option<Rc<dyn Fn(u64)>>,
}

pub struct Setup {
    pub game: Rc<FakeGame>,
    pub events: Rc<RefCell<Vec<ExecutorEvent>>>,
    pub places: Rc<FakePlaces>,
    pub rooms: Rc<FakeRooms>,
    pub containers: Rc<FakeContainers>,
    pub executor: Rc<Engine>,
    saved: Rc<RefCell<ExecutorState>>,
}

impl Setup {
    /** The reports of the tasks finished so far. */
    pub fn reports(&self) -> Vec<TaskReport> {
        self.events.borrow().iter().filter_map(|event| if let ExecutorEvent::TaskFinished { report, .. } = event { Some(report.clone()) } else { None }).collect()
    }

    /** "done" or "blocked", one per task finished. */
    pub fn outcomes(&self) -> Vec<&'static str> {
        self.reports().iter().map(|report| if matches!(report, TaskReport::Done { .. }) { "done" } else { "blocked" }).collect()
    }

    /** "done", or the reason a task was blocked for, one per task finished. */
    pub fn reasons(&self) -> Vec<&'static str> {
        self.reports()
            .iter()
            .map(|report| match report {
                TaskReport::Done { .. } => "done",
                TaskReport::Blocked { reason, .. } => reason.as_str(),
            })
            .collect()
    }

    /** What was last persisted. */
    pub fn saved(&self) -> ExecutorState {
        self.saved.borrow().clone()
    }
}

/** Inside a `LocalSet` (see `local`): the engine starts its watch when it is made. */
pub fn setup() -> Setup {
    setup_with(SetupOptions::default())
}

pub fn setup_with(options: SetupOptions) -> Setup {
    let game = Rc::new(FakeGame::new());
    let containers = options.containers.unwrap_or_default();
    if options.hooked {
        let hooks: Rc<dyn ContainerHooks> = containers.clone();
        *game.hooks.borrow_mut() = Some(hooks);
    }
    let events: Rc<RefCell<Vec<ExecutorEvent>>> = Rc::default();
    let places = Rc::new(FakePlaces::default());
    let rooms = Rc::new(FakeRooms::default());
    let saved = Rc::new(RefCell::new(ExecutorState { queue: Vec::new(), stance: Stance::Free }));
    let (emitted, persisted) = (events.clone(), saved.clone());
    let executor = Engine::new(EngineDeps {
        data: shared_data(),
        world: game.clone(),
        skills: game.clone(),
        places: places.clone(),
        rooms: rooms.clone(),
        containers: containers.clone(),
        seed: options.seed,
        emit: Rc::new(move |event| emitted.borrow_mut().push(event)),
        persist: Rc::new(move |state| *persisted.borrow_mut() = state),
        sleep: Some(match options.nap {
            Some(nap) => Rc::new(move |ms| {
                nap(ms);
                tokio::task::yield_now().boxed_local()
            }),
            None => no_wait(),
        }),
        now: None,
    });
    Setup { game, events, places, rooms, containers, executor, saved }
}
