// What the engine would do for a condition, worked out without doing anything: how a task is
// checked before it is promised (validate.rs).
use std::rc::Rc;

use vocab::{Containers, GameData, Places, WorldView};

use crate::knowledge::knowledge_of;
use crate::model::{Condition, Knowledge, Pos};
use crate::perception::{perceive, PerceptionDeps};
use crate::planner::{plan, PlanResult};

#[derive(Debug, Clone)]
pub struct DryRun {
    pub result: PlanResult,
    pub know: Rc<Knowledge>,
}

/**
 * The plan for a condition from where the bot is now, without doing anything. With the containers the bot knows:
 * what a chest holds is a way of getting something, for the check as for the doing.
 */
pub fn dry_run(condition: &Condition, world: &dyn WorldView, data: &dyn GameData, far: bool, containers: Option<&dyn Containers>, places: Option<&dyn Places>) -> DryRun {
    let know = knowledge_of(data);
    let portals = places.map(|places| move |dimension: &str| -> Vec<Pos> { places.known("nether_portal", dimension) });
    let conditions = std::slice::from_ref(condition);
    let state = perceive(conditions, &PerceptionDeps { far, containers, portals: portals.as_ref().map(|portals| portals as &dyn Fn(&str) -> Vec<Pos>), ..PerceptionDeps::new(world, &know) });
    DryRun { result: plan(condition, &state, &know), know }
}

#[cfg(all(test, feature = "fake"))]
mod tests {
    use super::*;
    use crate::fake_game::{data, FakeGame};
    use crate::model::has;

    // The one test of `nether.test.ts` that asks the engine and not the check of a turn.
    #[test]
    fn ancient_debris_is_dug_for_at_its_height_in_the_nether_with_the_pickaxe_carried_from_the_overworld_it_is_out_of_reach() {
        let nether = FakeGame::new();
        *nether.dimension.borrow_mut() = "the_nether".to_string();
        nether.set_inv(&[("diamond_pickaxe", 1), ("cooked_beef", 10)]);
        let plan = dry_run(&has(&["ancient_debris"], 1).into(), &nether, data(), false, None, None).result;
        assert!(plan.ok());
        assert_eq!(plan.actions().iter().map(|action| action.op().as_str()).collect::<Vec<_>>(), ["prospect", "mine"]);
        let overworld = FakeGame::new();
        overworld.set_inv(&[("diamond_pickaxe", 1), ("cooked_beef", 10)]);
        assert!(!dry_run(&has(&["ancient_debris"], 1).into(), &overworld, data(), false, None, None).result.ok());
    }
}
