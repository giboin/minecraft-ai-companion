import { resolveItem } from './items.ts';
import { plan } from './planner.ts';
import { roomProblem } from './room.ts';
import type { TaskRequest, Turn } from './schema.ts';
import type { DigLocation, GameData, ItemName, Stance, Task, WorldView } from './types.ts';

export interface ValidationContext {
    readonly data: GameData;
    readonly world: WorldView;
    /** Player the turn answers to; null when the turn was triggered by a report. */
    readonly player: string | null;
    readonly knownPlaces: readonly string[];
}

export type Validation =
    | { readonly ok: true; readonly tasks: readonly Task[]; readonly stance: Stance | null }
    | { readonly ok: false; readonly errors: readonly string[] };

const MAX_TASKS = 6;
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
            const dryRun = plan([{ items: resolved.items, count }], world.inventory(), world.surroundings(), data);
            if (!dryRun.ok) {
                return dryRun.item === first
                    ? `I have no way to obtain "${first}" (it does not come from crafting, mining, hunting or smelting).`
                    : `I have no way to obtain "${first}": it needs "${dryRun.item}", which does not come from crafting, mining, hunting or smelting.`;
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
        }
    }
    const stance = resolveStance(turn.stance, context.player);
    if (typeof stance === 'string') errors.push(stance);
    if (errors.length > 0 || typeof stance === 'string') return { ok: false, errors };
    return { ok: true, tasks, stance };
}
