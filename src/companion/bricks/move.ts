// Brick 1: go somewhere. Walking, jumping, swimming, climbing, backing away from something:
// one brick, told where to end up and how careful to be on the way.
import pathfinder from 'mineflayer-pathfinder';
import type { Entity } from 'prismarine-entity';
import { breakingOut } from './rules.ts';
import { type BrickBot, type Cell, type Done, done, failed } from './types.ts';

const { goals, Movements } = pathfinder;

export type Destination =
    /** `notOn`: cells not to end the walk standing on (a block still to dig or put down under the feet). */
    | { readonly cell: Cell; readonly within: number; readonly notOn?: readonly Cell[] }
    /**
     * Within `within` blocks of a cell, but not in its column: where a block under it is worked on, not stood on. `clear`: not
     * within a step of the column either, where a floor over a drop is dug from (the rule `chasm`).
     */
    | { readonly beside: Cell; readonly within: number; readonly clear?: boolean }
    /** Anywhere in this column, whatever the height; within `within` blocks of it when given: for a spot whose height nobody knows. */
    | { readonly column: { readonly x: number; readonly z: number }; readonly within?: number }
    | { readonly entity: Entity; readonly within: number }
    /** At least this far from a point. */
    | { readonly awayFrom: Cell; readonly distance: number }
    | { readonly awayFromEntity: Entity; readonly distance: number }
    /**
     * At least this far from every one of them: away from the nearest alone, a bot ringed by a monument's guardians swam
     * straight into the beams of the others.
     */
    | { readonly awayFromEntities: readonly Entity[]; readonly distance: number };

/** What the bot allows itself on the way. */
export interface Gait {
    /** Break blocks that are in the way. */
    readonly dig: boolean;
    /** Put blocks down to bridge or climb. */
    readonly build: boolean;
    /** Cross water freely; when false it is a last resort. */
    readonly swim: boolean;
    /**
     * Break a block that holds water back. Only for a bot already in the water and out of
     * breath: what runs in then changes nothing, and the wall between it and the air may be one
     * block of rock beside the water. Lava stays shut: the `flood` rule never lets it in.
     */
    readonly flow?: boolean;
}

/** Leaves no trace: nothing broken, nothing placed, water avoided. */
export const LIGHT_FOOTED: Gait = { dig: false, build: false, swim: false };
/** Gets there whatever it takes. */
export const DETERMINED: Gait = { dig: true, build: true, swim: true };
/** Out of the water to breathe, through whatever holds it in. */
export const DROWNING: Gait = { dig: true, build: true, swim: true, flow: true };

export function goalFor(to: Destination): InstanceType<typeof goals.Goal> {
    if ('cell' in to) {
        const near = new goals.GoalNear(to.cell.x, to.cell.y, to.cell.z, to.within);
        if (!to.notOn?.length) return near;
        return new goals.GoalCompositeAll([near, ...to.notOn.map(under => new goals.GoalInvert(new goals.GoalBlock(under.x, under.y + 1, under.z)))]);
    }
    if ('beside' in to) {
        // A step off, diagonals included, is within one and a half of the column.
        const off = to.clear ? new goals.GoalNearXZ(to.beside.x, to.beside.z, 1.5) : new goals.GoalXZ(to.beside.x, to.beside.z);
        return new goals.GoalCompositeAll([new goals.GoalNear(to.beside.x, to.beside.y, to.beside.z, to.within), new goals.GoalInvert(off)]);
    }
    if ('column' in to) return to.within ? new goals.GoalNearXZ(to.column.x, to.column.z, to.within) : new goals.GoalXZ(to.column.x, to.column.z);
    if ('entity' in to) return new goals.GoalFollow(to.entity, to.within);
    if ('awayFrom' in to) return new goals.GoalInvert(new goals.GoalNear(to.awayFrom.x, to.awayFrom.y, to.awayFrom.z, to.distance));
    if ('awayFromEntities' in to) return new goals.GoalInvert(new goals.GoalCompositeAny(to.awayFromEntities.map(entity => new goals.GoalFollow(entity, to.distance))));
    return new goals.GoalInvert(new goals.GoalFollow(to.awayFromEntity, to.distance));
}

/** The price of a move that ends with the head under water, for a gait that keeps out of it: a long walk on land is cheaper. */
const SUBMERGED_COST = 20;

/** Blocks put down to bridge or climb beside the dirt and cobblestone the path-finder knows. */
const EXTRA_SCAFFOLD = ['end_stone'];

/** How the path-finder may get about with this gait. */
export function movementsFor(bot: BrickBot, gait: Gait): InstanceType<typeof Movements> {
    const movements = new Movements(bot);
    movements.canDig = gait.dig;
    if (!gait.build) {
        movements.allow1by1towers = false;
        movements.scafoldingBlocks = [];
    } else {
        // The End's ground is what bridges the void between its islands: what a walk out there dug through, it builds with.
        for (const name of EXTRA_SCAFFOLD) {
            const id = bot.registry.itemsByName[name]?.id;
            if (id !== undefined && !movements.scafoldingBlocks.includes(id)) movements.scafoldingBlocks.push(id);
        }
    }
    // Dearer than land, no more: sprinting through water is not far off the pace of a walk, and a price
    // of twenty left the path-finder giving its way over open water in short stretches.
    if (!gait.swim) {
        movements.liquidCost = 4;
        // Under water is another matter: breath runs out. A walk to dry ground up a mountainside swam up a waterfall,
        // twenty blocks with the head under, and was cut short out of breath three times over. A walk that keeps out
        // of the water goes round on land when there is a way, and holds its breath only when there is none.
        movements.submergedCost = SUBMERGED_COST;
    }
    if (gait.flow) {
        movements.dontCreateFlow = false;
        breakingOut.add(movements);
    }
    return movements;
}

export async function goTo(bot: BrickBot, to: Destination, gait: Gait = DETERMINED): Promise<Done> {
    bot.pathfinder.setMovements(movementsFor(bot, gait));
    // A walk is in one world: carried into another (a step into a portal on the way to its edge), its cell is somewhere
    // else there. Left going, a walk to the End portal of the overworld bridged out over the void of the End, and fell.
    let elsewhere = false;
    const carried = () => {
        elsewhere = true;
        bot.pathfinder.setGoal(null);
    };
    bot.once('respawn', carried);
    try {
        const goal = goalFor(to);
        // DEBUG-SPIRAL
        const dbgPath = (r: { status: string; path: { x: number; y: number; z: number; toBreak: unknown[]; toPlace: unknown[] }[] }) => console.log('[dbg] path', r.status, r.path.map(n => `${n.x},${n.y},${n.z}${n.toBreak.length ? 'B' : ''}${n.toPlace.length ? 'P' : ''}`).join(' '));
        const dbgTick = setInterval(() => console.log('[dbg] at', bot.entity.position.toString(), 'ground', bot.entity.onGround, JSON.stringify(Object.entries((bot as unknown as { controlState: Record<string, boolean> }).controlState).filter(([, v]) => v).map(([k]) => k))), 500);
        bot.on('path_update' as never, dbgPath as never);
        try {
            await bot.pathfinder.goto(goal);
        } finally {
            clearInterval(dbgTick);
            bot.removeListener('path_update' as never, dbgPath as never);
        }
        if (elsewhere) return failed('no_way', 'came out in another world on the way');
        // The path-finder also resolves when it found no path at all, without a step: whoever
        // asked for a walk would then act from where it stood. A place is checked on arrival.
        if ('cell' in to || 'column' in to) {
            const at = bot.entity.position;
            const target = 'cell' in to ? to.cell : { x: to.column.x, y: at.y, z: to.column.z };
            const off = Math.hypot(at.x - (target.x + 0.5), at.y - target.y, at.z - (target.z + 0.5));
            // A block and a half of slack: standing on a slab or at the edge of the cell is being there.
            const within = 'cell' in to ? to.within : (to.within ?? 0);
            if (off > within + 1.5) return failed('no_way', `stopped ${off.toFixed(1)} blocks from the goal`);
        }
        return done;
    } catch (err) {
        if (elsewhere) return failed('no_way', 'came out in another world on the way');
        if (bot.interrupt_code) return failed('interrupted');
        return failed('no_way', err instanceof Error ? err.message : String(err));
    } finally {
        bot.removeListener('respawn', carried);
    }
}

/** Brick 1, continued: stop walking. Whoever waits on a `goTo` gets it back, unfinished. */
export function halt(bot: BrickBot): void {
    bot.pathfinder.stop();
}
