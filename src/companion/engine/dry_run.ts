// What the engine would do for a condition, worked out without doing anything: how a task is
// checked before it is promised (validate.ts).
import { xpFarms } from '../places.ts';
import { LOCATE_RADIUS } from '../seed.ts';
import type { Containers, GameData, Places, Seed, WorldView } from '../types.ts';
import { END_PORTAL } from './knowledge.ts';
import { knowledgeOf } from './knowledge.ts';
import type { Condition, Knowledge, Pos } from './model.ts';
import { perceive } from './perception.ts';
import { plan, type PlanResult } from './planner.ts';

/**
 * The plan for a condition from where the bot is now, without doing anything. With the containers the bot knows:
 * what a chest holds is a way of getting something, for the check as for the doing.
 */
export function dryRun(condition: Condition, world: WorldView, data: GameData, far = false, containers?: Containers, places?: Pick<Places, 'known'>, seed?: Seed | null): { readonly result: PlanResult; readonly know: Knowledge } {
    const know = knowledgeOf(data);
    const known = places?.known
        ? { portals: (dimension: string) => places.known?.('nether_portal', dimension) ?? [], endPortals: () => places.known?.('end_portal', END_PORTAL.from) ?? [], xpFarms: () => xpFarms((kind, dimension) => places.known?.(kind, dimension) ?? []) }
        : {};
    const stronghold = seed
        ? {
              stronghold: (near: Pos): Pos | null => {
                  const spot = seed.locate(END_PORTAL.structure, near, LOCATE_RADIUS, END_PORTAL.from);
                  return spot && spot.dimension === END_PORTAL.from ? { x: spot.x, y: near.y, z: spot.z } : null;
              },
          }
        : {};
    return { result: plan(condition, perceive([condition], { world, know, ledger: {}, far, ...(containers ? { containers } : {}), ...known, ...stronghold }), know), know };
}
