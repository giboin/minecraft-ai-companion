// How a task ends, and the reasons it can be blocked for, said so that the player can be told.
use vocab::crops::grown_as;
use vocab::{TaskBlockReason, WorldView};

use crate::model::{Atom, Knowledge, Recipient, State, Target};
use crate::obstacle::{obstacle_to, Obstacle};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Done,
    Cancelled,
    Blocked { reason: TaskBlockReason, subject: String, detail: String },
}

/** A task that cannot go on; `detail` is empty when there is nothing more to say. */
pub fn blocked(reason: TaskBlockReason, subject: impl Into<String>, detail: impl Into<String>) -> Verdict {
    Verdict::Blocked { reason, subject: subject.into(), detail: detail.into() }
}

/** A plan that cannot be made, as a reason the player can be told. */
pub fn why_stuck(stuck: &Atom, state: &State, subject: Option<&str>, world: &dyn WorldView, know: &Knowledge) -> Verdict {
    // Not everything missing is missing the same way: it may be growing, never sown, far off, or out of reach.
    match obstacle_to(stuck, world, know) {
        Some(Obstacle::NotReady { crop }) => return blocked(TaskBlockReason::NotReady, grown_as(crop), ""),
        Some(Obstacle::NotSown { crop }) => return blocked(TaskBlockReason::NotSown, grown_as(crop), ""),
        Some(Obstacle::Scarce { rare }) => return blocked(TaskBlockReason::Scarce, format!("{}, which only comes from {}", rare.item, rare.r#where), ""),
        Some(Obstacle::Beyond { rare, why }) => return blocked(TaskBlockReason::Beyond, format!("{}: it only comes from {}, and {why}", rare.item, rare.r#where), ""),
        None => {}
    }
    match stuck {
        Atom::Has { items, .. } => blocked(TaskBlockReason::Unsupported, items.first().cloned().unwrap_or_default(), ""),
        Atom::Sees { what } => blocked(TaskBlockReason::NotFound, what.first().cloned().unwrap_or_default(), ""),
        Atom::Near { to: Target::Player(player), .. } => blocked(TaskBlockReason::PlayerNotFound, player.clone(), ""),
        Atom::Near { .. } => blocked(TaskBlockReason::Unreachable, subject.unwrap_or("there"), ""),
        Atom::Delivered { to: Recipient::Chest, .. } => blocked(TaskBlockReason::NoChest, "chest", ""),
        Atom::Delivered { to: Recipient::Player(player), .. } => blocked(if state.players.contains_key(player) { TaskBlockReason::StepFailed } else { TaskBlockReason::PlayerNotFound }, player.clone(), ""),
        // Walled in by its own work: the only cells left are the ones it stands in.
        Atom::Off { .. } => Verdict::Done,
        Atom::Dim { .. } => blocked(TaskBlockReason::TooBright, subject.unwrap_or("that"), ""),
        Atom::Support { .. } => blocked(TaskBlockReason::StepFailed, subject.unwrap_or("build"), "Nothing to rest a block on."),
        Atom::Creatures { mob, .. } => blocked(if know.livestock.contains_key(mob) { TaskBlockReason::NotFound } else { TaskBlockReason::Unsupported }, mob.clone(), ""),
        // Say which condition nothing brings about: it is the only lead to what is missing.
        _ => blocked(TaskBlockReason::StepFailed, subject.unwrap_or("it"), format!("No way to get: {}.", serde_json::to_string(stuck).unwrap_or_default())),
    }
}
