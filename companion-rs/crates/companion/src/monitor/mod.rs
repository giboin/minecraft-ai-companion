// The monitor: what the bot does, told as it happens. See `journal.rs` for where it goes.
pub mod describe;
pub mod journal;
#[allow(clippy::module_inception)]
pub mod monitor;
pub mod trace;
pub mod watchdog;
