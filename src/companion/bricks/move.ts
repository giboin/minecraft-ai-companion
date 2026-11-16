// Brick 1: go somewhere. Walking, jumping, swimming, climbing, backing away from something:
// one brick, told where to end up and how careful to be on the way.
import pathfinder from 'mineflayer-pathfinder';
import type { Entity } from 'prismarine-entity';
import { type BrickBot, type Cell, type Done, done, failed } from './types.ts';

const { goals, Movements } = pathfinder;

export type Destination =
    | { readonly cell: Cell; readonly within: number }
    /** Anywhere in this column, whatever the height. */
    | { readonly column: { readonly x: number; readonly z: number } }
    | { readonly entity: Entity; readonly within: number }
    /** At least this far from a point. */
    | { readonly awayFrom: Cell; readonly distance: number }
    | { readonly awayFromEntity: Entity; readonly distance: number };

/** What the bot allows itself on the way. */
export interface Gait {
    /** Break blocks that are in the way. */
    readonly dig: boolean;
    /** Put blocks down to bridge or climb. */
    readonly build: boolean;
    /** Cross water freely; when false it is a last resort. */
    readonly swim: boolean;
}

/** Leaves no trace: nothing broken, nothing placed, water avoided. */
export const LIGHT_FOOTED: Gait = { dig: false, build: false, swim: false };
/** Gets there whatever it takes. */
export const DETERMINED: Gait = { dig: true, build: true, swim: true };

function goalFor(to: Destination): InstanceType<typeof goals.Goal> {
    if ('cell' in to) return new goals.GoalNear(to.cell.x, to.cell.y, to.cell.z, to.within);
    if ('column' in to) return new goals.GoalXZ(to.column.x, to.column.z);
    if ('entity' in to) return new goals.GoalFollow(to.entity, to.within);
    if ('awayFrom' in to) return new goals.GoalInvert(new goals.GoalNear(to.awayFrom.x, to.awayFrom.y, to.awayFrom.z, to.distance));
    return new goals.GoalInvert(new goals.GoalFollow(to.awayFromEntity, to.distance));
}

export async function goTo(bot: BrickBot, to: Destination, gait: Gait = DETERMINED): Promise<Done> {
    const movements = new Movements(bot);
    movements.canDig = gait.dig;
    if (!gait.build) {
        movements.allow1by1towers = false;
        movements.scafoldingBlocks = [];
    }
    if (!gait.swim) movements.liquidCost = 20;
    bot.pathfinder.setMovements(movements);
    try {
        await bot.pathfinder.goto(goalFor(to));
        return done;
    } catch (err) {
        if (bot.interrupt_code) return failed('interrupted');
        return failed('no_way', err instanceof Error ? err.message : String(err));
    }
}

/** Brick 1, continued: stop walking. Whoever waits on a `goTo` gets it back, unfinished. */
export function halt(bot: BrickBot): void {
    bot.pathfinder.stop();
}
