import { resolveItem } from './items.ts';
import { dryRun } from './engine/engine.ts';
import { has } from './engine/model.ts';
import { roomProblem } from './room.ts';
import { type Box, type Shape, shapeProblem } from './shapes.ts';
import type { TaskRequest, Turn } from './schema.ts';
import { INSIDE, OUTSIDE, type BlockName, type BuildLocation, type DigLocation, type GameData, type ItemName, type Stance, type Task, type WorldView } from './types.ts';

export interface ValidationContext {
    readonly data: GameData;
    readonly world: WorldView;
    /** Player the turn answers to; null when the turn was triggered by a report. */
    readonly player: string | null;
    readonly knownPlaces: readonly string[];
    /** True once the bot has dug a room it can light or fill. */
    readonly hasRoom: boolean;
}

export type Validation =
    | { readonly ok: true; readonly tasks: readonly Task[]; readonly stance: Stance | null }
    | { readonly ok: false; readonly errors: readonly string[] };

const MAX_TASKS = 10;
const EVERYTHING = new Set(['all', 'everything', 'tout', 'inventory']);

const DEFAULT_COUNT = { unstackable: 1, block: 16, other: 4 } as const;

function defaultCount(item: ItemName, data: GameData): number {
    if (data.stackSize(item) === 1) return DEFAULT_COUNT.unstackable;
    return data.isBlock(item) ? DEFAULT_COUNT.block : DEFAULT_COUNT.other;
}

const unknownItem = (name: string, suggestions: readonly string[]): string =>
    suggestions.length > 0
        ? `"${name}" is not an item. Closest names: ${suggestions.join(', ')}.`
        : `"${name}" is not an item. Use the English Minecraft item id, like "stone_pickaxe".`;

const HERE = new Set(['', 'here', 'ici', 'la', 'there']);
const AT_PLAYER = new Set(['player', 'me', 'moi', 'you', 'toi', 'your_feet', 'my_feet']);

/** Where to dig: here, at the player, at a named place, or next to the nearest block of a kind. */
function resolveDigLocation(at: string | null, context: ValidationContext): DigLocation | string {
    const name = (at ?? '').trim().toLowerCase().replace(/\s+/g, '_');
    if (HERE.has(name)) return { kind: 'here' };
    if (AT_PLAYER.has(name) || name === context.player?.toLowerCase()) {
        return context.player
            ? { kind: 'player', player: context.player }
            : 'digging at the player needs a player, and nobody is talking to me.';
    }
    if (context.knownPlaces.includes(name)) return { kind: 'place', place: name };
    const resolved = resolveItem(name, context.data);
    const blocks = resolved.ok ? resolved.items.filter(item => context.data.isBlock(item)) : [];
    if (blocks.length > 0) return { kind: 'block', blocks };
    const known = context.knownPlaces.length > 0 ? context.knownPlaces.join(', ') : 'none yet';
    return `I do not know where "${at}" is. "at" can be null (where I stand), "player", a named place (${known}), or a block to dig next to, like "spruce_log" or "chest".`;
}

const AT_ROOM = new Set(['room', 'the_room', 'piece', 'la_piece', 'salle']);

/** A block name as the model wrote it, turned into a block of this game version. */
function resolveBlock(name: string, context: ValidationContext): BlockName | string {
    if (name.trim().toLowerCase() === 'air') return 'air';
    // Not an item, yet something one can ask for: it is lit with flint and steel.
    if (name.trim().toLowerCase() === 'fire') return 'fire';
    const resolved = resolveItem(name, context.data);
    if (!resolved.ok) return unknownItem(name, resolved.suggestions);
    const blocks = resolved.items.filter(item => context.data.isBlock(item));
    if (blocks.length === 0) return `"${name}" is not a block, it cannot be placed.`;
    // Any plank will do: prefer the variant already carried.
    const inventory = context.world.inventory();
    return blocks.find(block => (inventory[block] ?? 0) > 0) ?? blocks[0] ?? name;
}

function resolveBuild(request: Extract<TaskRequest, { type: 'build' }>, context: ValidationContext): Task | string {
    const { width, length, height } = request;
    const need = (label: string, value: number | null): number | string =>
        value === null ? `a ${request.shape} needs "${label}".` : value;
    const sizes = (...labels: ('width' | 'length' | 'height')[]): number[] | string => {
        const values: number[] = [];
        for (const label of labels) {
            const value = need(label, request[label]);
            if (typeof value === 'string') return value;
            values.push(value);
        }
        return values;
    };

    let shape: Shape;
    let block: BlockName | null | string = request.block === null ? null : resolveBlock(request.block, context);
    switch (request.shape) {
        case 'single':
            shape = { kind: 'single' };
            break;
        case 'wall': {
            const dims = sizes('width', 'height');
            if (typeof dims === 'string') return dims;
            shape = { kind: 'wall', width: dims[0]!, height: dims[1]! };
            break;
        }
        case 'floor': {
            const dims = sizes('width', 'length');
            if (typeof dims === 'string') return dims;
            shape = { kind: 'floor', width: dims[0]!, length: dims[1]! };
            break;
        }
        case 'pillar': {
            const dims = sizes('height');
            if (typeof dims === 'string') return dims;
            shape = { kind: 'pillar', height: dims[0]! };
            break;
        }
        case 'hole': {
            const dims = sizes('width', 'length', 'height');
            if (typeof dims === 'string') return dims;
            shape = { kind: 'hole', width: dims[0]!, length: dims[1]!, depth: dims[2]! };
            block = 'air';
            break;
        }
        case 'box':
        case 'hollow_box': {
            const dims = sizes('width', 'length', 'height');
            if (typeof dims === 'string') return dims;
            shape = { kind: 'box', width: dims[0]!, length: dims[1]!, height: dims[2]!, hollow: request.shape === 'hollow_box' };
            break;
        }
        case 'frame': {
            const dims = sizes('width', 'height');
            if (typeof dims === 'string') return dims;
            shape = { kind: 'frame', width: dims[0]!, height: dims[1]! };
            break;
        }
        case 'fill_space':
            shape = { kind: 'space', mode: 'fill' };
            break;
        case 'light_space':
            shape = { kind: 'space', mode: 'light' };
            block = 'torch';
            break;
        case 'boxes': {
            const boxes: Box[] = [];
            for (const entry of request.boxes) {
                const of = resolveBlock(entry.block, context);
                if (context.data.hasItem(of) || of === 'air') {
                    const [r0 = 0, u0 = 0, f0 = 0] = entry.from;
                    const [r1 = 0, u1 = 0, f1 = 0] = entry.to;
                    boxes.push({ block: of, from: [r0, u0, f0], to: [r1, u1, f1] });
                } else return of;
            }
            shape = { kind: 'boxes', boxes };
            block = 'air';
            break;
        }
    }
    if (typeof block === 'string' && block !== 'air' && block !== 'fire' && !context.data.isBlock(block)) return block;
    if (block === null && shape.kind !== 'space') return `a ${request.shape} needs a "block".`;
    if (block === 'air' && shape.kind !== 'hole' && shape.kind !== 'boxes') return 'use the "hole" shape to dig, "air" is not a building block.';
    const problem = shapeProblem(shape);
    if (problem) return problem;

    let where: BuildLocation | string;
    if (AT_ROOM.has((request.at ?? '').trim().toLowerCase().replace(/\s+/g, '_'))) {
        where = context.hasRoom ? { kind: 'room' } : 'I have not dug a room yet, so "at": "room" means nothing.';
    } else {
        where = resolveDigLocation(request.at, context);
    }
    if (typeof where === 'string') return where;
    return { type: 'build', shape, block, where, direction: request.direction, cells: null };
}

function resolveTask(request: TaskRequest, context: ValidationContext): Task | string {
    const { data, world, player } = context;
    switch (request.type) {
        case 'obtain': {
            const resolved = resolveItem(request.item, data);
            if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
            const first = resolved.items[0];
            if (first === undefined) return unknownItem(request.item, []);
            if (request.count !== null && request.count < 1) return `count for "${request.item}" must be at least 1.`;
            const count = request.count ?? defaultCount(first, data);
            // Dry run: is there any way at all to produce this? It says nothing about
            // whether the resource exists nearby, only the executor finds that out.
            const { result } = dryRun(has(resolved.items, count), world, data);
            if (!result.ok) {
                const lacking = result.stuck.kind === 'has' ? (result.stuck.items[0] ?? first) : first;
                return lacking === first
                    ? `I have no way to obtain "${first}" (it does not come from crafting, mining, hunting or smelting).`
                    : `I have no way to obtain "${first}": it needs "${lacking}", which does not come from crafting, mining, hunting or smelting.`;
            }
            return { type: 'obtain', items: resolved.items, count };
        }
        case 'give':
        case 'store': {
            if (request.count !== null && request.count < 1) return `count for "${request.item}" must be at least 1.`;
            let items: readonly ItemName[] | 'all';
            if (EVERYTHING.has(request.item.trim().toLowerCase())) {
                items = 'all';
            } else {
                const resolved = resolveItem(request.item, data);
                if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
                items = resolved.items;
            }
            if (request.type === 'store') return { type: 'store', items, count: request.count };
            if (!player) return 'give needs a player to give to, and nobody is talking to me.';
            return { type: 'give', items, count: request.count, player };
        }
        case 'come':
            return player ? { type: 'come', player } : 'come needs a player to go to, and nobody is talking to me.';
        case 'goto': {
            const place = request.place.trim().toLowerCase().replace(/\s+/g, '_');
            if (context.knownPlaces.includes(place)) return { type: 'goto', place };
            const known = context.knownPlaces.length > 0 ? context.knownPlaces.join(', ') : 'none yet';
            return `I do not know a place called "${request.place}". Known places: ${known}.`;
        }
        case 'mark': {
            const place = request.place.trim().toLowerCase().replace(/\s+/g, '_');
            return place.length > 0 ? { type: 'mark', place } : 'mark needs a place name.';
        }
        case 'explore':
            return { type: 'explore' };
        case 'build':
            return resolveBuild(request, context);
        case 'dig': {
            const room = { width: request.width, length: request.length, height: request.height, depth: request.depth ?? 0 };
            const problem = roomProblem(room);
            if (problem) return problem;
            const where = resolveDigLocation(request.at, context);
            if (typeof where === 'string') return where;
            return { type: 'dig', room, where, direction: request.direction, site: null };
        }
    }
}

function resolveStance(stance: Turn['stance'], player: string | null): Stance | null | string {
    switch (stance) {
        case 'keep':
            return null;
        case 'free':
        case 'stay':
            return { kind: stance };
        case 'follow':
        case 'guard':
            return player ? { kind: stance, player } : `stance "${stance}" needs a player, and nobody is talking to me.`;
    }
}

/** Check a turn against the game before anything is said or done. No LLM involved. */
export function validateTurn(turn: Turn, context: ValidationContext): Validation {
    const errors: string[] = [];
    const tasks: Task[] = [];
    if (turn.tasks.length > MAX_TASKS) errors.push(`At most ${MAX_TASKS} tasks per turn.`);
    // A `mark` earlier in the same turn makes its place known to the tasks after it.
    const knownPlaces = [...context.knownPlaces];
    for (const request of turn.tasks.slice(0, MAX_TASKS)) {
        const task = resolveTask(request, { ...context, knownPlaces });
        if (typeof task === 'string') errors.push(task);
        else {
            tasks.push(task);
            if (task.type === 'mark') knownPlaces.push(task.place);
            // A shelter built earlier in the same turn has an inside the next tasks can be sent to.
            if (task.type === 'build' && task.shape.kind === 'box' && task.shape.hollow && !knownPlaces.includes(INSIDE)) knownPlaces.push(INSIDE, OUTSIDE);
        }
    }
    const stance = resolveStance(turn.stance, context.player);
    if (typeof stance === 'string') errors.push(stance);
    if (errors.length > 0 || typeof stance === 'string') return { ok: false, errors };
    return { ok: true, tasks, stance };
}
