// What the engine would do for a condition, worked out without doing anything: how a task is
// checked before it is promised (validate.ts).
import { xpFarms } from '../places.ts';
import type { Containers, GameData, Places, Seed, WorldView } from '../types.ts';
import { END_PORTAL } from './knowledge.ts';
import { knowledgeOf } from './knowledge.ts';
import type { Condition, Knowledge, Pos } from './model.ts';
import { perceive } from './perception.ts';
import { plan, type PlanResult } from './planner.ts';
import { strongholdNear } from './stronghold.ts';

/**
 * The plan for a condition from where the bot is now, without doing anything. With the containers the bot knows:
 * what a chest holds is a way of getting something, for the check as for the doing.
 */
export function dryRun(condition: Condition, world: WorldView, data: GameData, far = false, containers?: Containers, places?: Pick<Places, 'known'>, seed?: Seed | null): { readonly result: PlanResult; readonly know: Knowledge } {
    const know = knowledgeOf(data);
    const known = places?.known
        ? { portals: (dimension: string) => places.known?.('nether_portal', dimension) ?? [], endPortals: () => places.known?.('end_portal', END_PORTAL.from) ?? [], xpFarms: () => xpFarms((kind, dimension) => places.known?.(kind, dimension) ?? []) }
        : {};
    // The seed's stronghold, else the one eyes pointed at; else eyes are thrown to find one.
    const stronghold = { stronghold: (near: Pos): Pos | null => strongholdNear(near, seed, places?.known?.bind(places)), byEyes: true };
    return { result: plan(condition, perceive([condition], { world, know, ledger: {}, far, ...(containers ? { containers } : {}), ...known, ...stronghold }), know), know };
}
