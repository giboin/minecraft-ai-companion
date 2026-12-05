//! `Skills` asked of the body: each gesture is one call on the line, carried out by `createSkills`
//! of `src/companion/adapter.ts`, and resolves when the body says it ended.
use async_trait::async_trait;
use serde_json::{json, Value};
use vocab::shapes::PlannedCell;
use vocab::{BlockName, ExploreKind, FailureCode, ItemName, MobName, Near, Position, SkillOutcome, Skills, Stump, UseTarget, WearSlot};

use crate::link::Link;
use crate::protocol::Port;

/// The hands of the bot, in the body.
pub struct BodySkills {
    link: Link,
}

impl BodySkills {
    pub fn new(link: Link) -> BodySkills {
        BodySkills { link }
    }

    /// A gesture that could not even be asked for is one that failed: the engine reads the log and
    /// plans again, and if the body is gone the bot ends on its next look at the world.
    fn outcome(method: &str, answer: anyhow::Result<Value>) -> SkillOutcome {
        match answer.and_then(|value| serde_json::from_value::<SkillOutcome>(value).map_err(Into::into)) {
            Ok(outcome) => outcome,
            Err(err) => {
                eprintln!("[bridge] skills.{method} failed on the line: {err:#}");
                SkillOutcome { interrupted: false, log: format!("The gesture could not be carried out: {err}"), code: None::<FailureCode> }
            }
        }
    }

    async fn run(&self, method: &str, args: Vec<Value>) -> SkillOutcome {
        Self::outcome(method, self.link.run(Port::Skills, method, args).await)
    }
}

#[async_trait(?Send)]
impl Skills for BodySkills {
    async fn mine(&self, blocks: &[BlockName], item: &str, count: i64, felled: Option<&dyn Fn(Stump)>) -> SkillOutcome {
        let args = vec![json!(blocks), json!(item), json!(count)];
        let nobody = |_: Stump| {};
        Self::outcome("mine", self.link.run_mine(args, felled.unwrap_or(&nobody)).await)
    }
    async fn craft(&self, item: &str, times: i64) -> SkillOutcome {
        self.run("craft", vec![json!(item), json!(times)]).await
    }
    async fn smelt(&self, input: &str, count: i64, fuel: &str) -> SkillOutcome {
        self.run("smelt", vec![json!(input), json!(count), json!(fuel)]).await
    }
    async fn hunt(&self, mobs: &[MobName], item: &str, count: i64) -> SkillOutcome {
        self.run("hunt", vec![json!(mobs), json!(item), json!(count)]).await
    }
    async fn explore(&self, search_for: &[String], kind: ExploreKind) -> SkillOutcome {
        self.run("explore", vec![json!(search_for), json!(kind)]).await
    }
    async fn tunnel(&self, search_for: &[BlockName], level: i64) -> SkillOutcome {
        self.run("tunnel", vec![json!(search_for), json!(level)]).await
    }
    async fn build(&self, cells: &[PlannedCell]) -> SkillOutcome {
        self.run("build", vec![json!(cells)]).await
    }
    async fn use_on_block(&self, tool: &str, target: &UseTarget, left_to_run: bool) -> SkillOutcome {
        self.run("useOnBlock", vec![json!(tool), json!(target), json!(left_to_run)]).await
    }
    async fn use_on_entity(&self, tool: &str, kind: &str, item: &str, count: i64) -> SkillOutcome {
        self.run("useOnEntity", vec![json!(tool), json!(kind), json!(item), json!(count)]).await
    }
    async fn trade(&self, kind: &str, give: &str, get: &str, count: i64) -> SkillOutcome {
        self.run("trade", vec![json!(kind), json!(give), json!(get), json!(count)]).await
    }
    async fn breed(&self, mob: &str, foods: &[ItemName], pairs: i64, near: Option<Near>) -> SkillOutcome {
        // Left out when there is none: the gesture tells "around the bot" by its absence.
        let mut args = vec![json!(mob), json!(foods), json!(pairs)];
        args.extend(near.map(|near| json!(near)));
        self.run("breed", args).await
    }
    async fn herd(&self, mob: &str, foods: &[ItemName], count: i64, to: Position) -> SkillOutcome {
        self.run("herd", vec![json!(mob), json!(foods), json!(count), json!(to)]).await
    }
    async fn consume(&self, item: &str) -> SkillOutcome {
        self.run("consume", vec![json!(item)]).await
    }
    async fn collect(&self, block: &str) -> SkillOutcome {
        self.run("collect", vec![json!(block)]).await
    }
    async fn surface(&self) -> SkillOutcome {
        self.run("surface", vec![]).await
    }
    async fn wear(&self, item: &str, slot: WearSlot) -> SkillOutcome {
        self.run("wear", vec![json!(item), json!(slot)]).await
    }
    async fn cross(&self, portal: Position) -> SkillOutcome {
        self.run("cross", vec![json!(portal)]).await
    }
    async fn shelter(&self) -> SkillOutcome {
        self.run("shelter", vec![]).await
    }
    async fn unshelter(&self) -> SkillOutcome {
        self.run("unshelter", vec![]).await
    }
    async fn niche(&self) -> SkillOutcome {
        self.run("niche", vec![]).await
    }
    async fn leave_niche(&self) -> SkillOutcome {
        self.run("leaveNiche", vec![]).await
    }
    async fn strike(&self, stop_below: f64) -> SkillOutcome {
        self.run("strike", vec![json!(stop_below)]).await
    }
    async fn take_cover(&self) -> SkillOutcome {
        self.run("takeCover", vec![]).await
    }
    async fn drink_fire_resistance(&self) -> SkillOutcome {
        self.run("drinkFireResistance", vec![]).await
    }
    async fn fight(&self, range: f64) -> SkillOutcome {
        self.run("fight", vec![json!(range)]).await
    }
    async fn flee(&self, distance: f64) -> SkillOutcome {
        self.run("flee", vec![json!(distance)]).await
    }
    async fn give(&self, player: &str, item: &str, count: i64) -> SkillOutcome {
        self.run("give", vec![json!(player), json!(item), json!(count)]).await
    }
    async fn store(&self, item: &str, count: i64, at: Option<Position>, only: bool) -> SkillOutcome {
        self.run("store", vec![json!(item), json!(count), json!(at), json!(only)]).await
    }
    async fn take(&self, item: Option<&str>, count: i64, at: Position, told: bool) -> SkillOutcome {
        self.run("take", vec![json!(item), json!(count), json!(at), json!(told)]).await
    }
    async fn go_to_player(&self, player: &str) -> SkillOutcome {
        self.run("goToPlayer", vec![json!(player)]).await
    }
    async fn go_to(&self, position: Position, within: f64) -> SkillOutcome {
        self.run("goTo", vec![json!(position), json!(within)]).await
    }
    async fn go_to_column(&self, x: i64, z: i64, within: f64) -> SkillOutcome {
        self.run("goToColumn", vec![json!(x), json!(z), json!(within)]).await
    }
    async fn follow(&self, player: &str) -> SkillOutcome {
        self.run("follow", vec![json!(player)]).await
    }
    async fn guard(&self, player: &str) -> SkillOutcome {
        self.run("guard", vec![json!(player)]).await
    }
    async fn stay(&self) -> SkillOutcome {
        self.run("stay", vec![]).await
    }
    async fn brick(&self, words: &[String]) -> SkillOutcome {
        self.run("brick", vec![json!(words)]).await
    }
    async fn stop(&self) {
        if let Err(err) = self.link.run(Port::Skills, "stop", vec![]).await {
            eprintln!("[bridge] skills.stop failed on the line: {err:#}");
        }
    }
    fn is_idle(&self) -> bool {
        // A body that does not answer is not doing anything.
        self.link.ask(Port::Skills, "isIdle", vec![]).ok().and_then(|value| value.as_bool()).unwrap_or(true)
    }
}
