// What the engine would do for a condition, worked out without doing anything: how a task is
// checked before it is promised (validate.ts).
import type { GameData, WorldView } from '../types.ts';
import { knowledgeOf } from './knowledge.ts';
import type { Condition, Knowledge } from './model.ts';
import { perceive } from './perception.ts';
import { plan, type PlanResult } from './planner.ts';

/** The plan for a condition from where the bot is now, without doing anything. */
export function dryRun(condition: Condition, world: WorldView, data: GameData, far = false): { readonly result: PlanResult; readonly know: Knowledge } {
    const know = knowledgeOf(data);
    return { result: plan(condition, perceive([condition], { world, know, ledger: {}, far }), know), know };
}
