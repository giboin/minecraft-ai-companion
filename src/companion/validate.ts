import { type Family, familyNamed, resolveItem } from './items.ts';
import { dryRun } from './engine/dry_run.ts';
import { cropNamed, CROPS } from './crops.ts';
import { LIVESTOCK, livestockNamed } from './livestock.ts';
import { knowledgeOf } from './engine/knowledge.ts';
import { type Obstacle, obstacleTo, scarceBehind } from './engine/obstacle.ts';
import { has } from './engine/model.ts';
import { expand, type PlainRequest } from './patterns/expand.ts';
import { isScript, type Pattern } from './patterns/schema.ts';
import { CLEAR_LIMIT, terrainCells } from './site.ts';
import { coversOf, liquidBeside, openGroundProblem, roomProblem, underGround } from './room.ts';
import { type Box, BUILD_LIMITS, type Shape, shapeProblem } from './shapes.ts';
import { type PlaceFound, placeKey } from './places.ts';
import type { TaskRequest, Turn } from './schema.ts';
import { INSIDE, OUTSIDE, type BlockName, type BuildLocation, type DigLocation, type GameData, type ItemName, type Position, type Stance, type Task, type Whereabouts, type WorldView } from './types.ts';

export interface ValidationContext {
    readonly data: GameData;
    readonly world: WorldView;
    /** Player the turn answers to; null when the turn was triggered by a report. */
    readonly player: string | null;
    /** Names that lead to a place as they are written: those known, and those the turn makes up to here. */
    readonly knownPlaces: readonly string[];
    /** The places as a player names them: "home" for the one base. Left out, only exact names are known. */
    readonly places?: { find(name: string, position: Position, where: Whereabouts): PlaceFound };
    /** True once the bot has dug a room it can light or fill. */
    readonly hasRoom: boolean;
    /** The patterns the bot was taught, by name. */
    readonly patterns?: ReadonlyMap<string, Pattern>;
    /** Where a named place is, to look at the ground there before promising to build on it. */
    readonly placeAt?: (name: string) => Position | undefined;
    /** Variants already picked in this turn; filled as the turn is checked. */
    readonly choices?: Choices;
    /** Crops sown by a field earlier in this turn: not there to harvest yet. */
    readonly sown?: Set<string>;
    /** Animals led to a place earlier in this turn: they will be there to breed, though not in sight yet. */
    readonly herded?: Set<string>;
    /**
     * Long searches the player was told about. One is only accepted once the player has
     * answered: `agreed` says whether they were told of it at an earlier turn, `offered`
     * records that they are being told now. Left out, any search is accepted (a command typed by hand).
     */
    readonly searches?: { agreed(item: ItemName): boolean; offered(item: ItemName): void };
}

export type Validation =
    | { readonly ok: true; readonly tasks: readonly Task[]; readonly stance: Stance | null }
    | { readonly ok: false; readonly errors: readonly string[] };

const MAX_TASKS = 10;
/** How far animals are counted from. */
const HERD_RANGE = 48;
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

type PlaceResolution = { readonly ok: true; readonly place: string } | { readonly ok: false; readonly error: string; readonly unknown: boolean };

/**
 * The place a name means. A player rarely says a place the same way twice: "home", "the base",
 * "la maison" lead to the one base. When the name leads nowhere, or to several places, or to
 * another dimension, the model is told what to say instead of guessing.
 */
function resolvePlace(name: string, context: ValidationContext): PlaceResolution {
    const key = placeKey(name);
    if (context.knownPlaces.includes(key)) return { ok: true, place: key };
    const { world } = context;
    const where = world.whereabouts();
    const found: PlaceFound = context.places?.find(name, world.position(), where) ?? { kind: 'none', known: context.knownPlaces };
    if (found.kind === 'one') {
        if (found.dimension !== where.dimension) {
            return { ok: false, unknown: false, error: `"${name}" is in ${found.dimension.replaceAll('_', ' ')} and I am in ${where.dimension.replaceAll('_', ' ')}: I cannot travel between dimensions yet. Send no task for it and tell the player so.` };
        }
        return { ok: true, place: found.key };
    }
    if (found.kind === 'many') {
        return { ok: false, unknown: false, error: `"${name}" could be ${found.candidates.length} places: ${found.candidates.join('; ')}. Send no task for it: ask the player which one they mean, naming them as written here (the biome and the distance tell them apart).` };
    }
    const known = found.known.length > 0 ? `Places I know: ${found.known.join('; ')}.` : 'I know no place yet.';
    return {
        ok: false,
        unknown: true,
        error: `I do not know a place called "${name}". ${known} Do not guess: tell the player you do not know it yet, and offer to remember it the next time you are both there (they say its name, you send {"type":"mark","place":...}).`,
    };
}

/** Where to dig: here, at the player, at a named place, or next to the nearest block of a kind. */
function resolveDigLocation(at: string | null, context: ValidationContext): DigLocation | string {
    const name = placeKey(at ?? '');
    if (HERE.has(name)) return { kind: 'here' };
    if (AT_PLAYER.has(name) || name === context.player?.toLowerCase()) {
        return context.player
            ? { kind: 'player', player: context.player }
            : 'digging at the player needs a player, and nobody is talking to me.';
    }
    if (context.knownPlaces.includes(name)) return { kind: 'place', place: name };
    const resolved = resolveItem(name, context.data);
    const blocks = resolved.ok ? resolved.items.filter(item => context.data.isBlock(item)) : [];
    // "Next to the chest": the one in sight, before any chest remembered far away.
    if (blocks.length > 0 && context.world.nearestBlock(blocks)) return { kind: 'block', blocks };
    const place = resolvePlace(at ?? '', context);
    if (place.ok) return { kind: 'place', place: place.place };
    if (blocks.length > 0) return { kind: 'block', blocks };
    if (!place.unknown) return place.error;
    return `${place.error} "at" can also be null (where I stand), "player", or a block to dig next to, like "spruce_log" or "chest".`;
}

const AT_ROOM = new Set(['room', 'the_room', 'piece', 'la_piece', 'salle']);

/**
 * The variant picked for each family in a turn, and the colour and the wood that went with
 * it, so that everything built in one go matches: a pen is not half oak, half birch.
 */
export type Choices = Map<string, string>;

/** Among interchangeable blocks, the one that takes the least to get, given what is carried and around. */
function cheapest(blocks: readonly BlockName[], family: Family | undefined, context: ValidationContext, choices: Choices): BlockName {
    const key = family ? `family:${family.name}` : blocks.join('|');
    const known = choices.get(key);
    if (known) return known;
    let pick: BlockName | undefined;
    // Same wood or same colour as what was already picked this turn, when that variant exists.
    const matching = family ? family.members.get(choices.get(family.kind) ?? '') : undefined;
    if (matching && blocks.includes(matching)) pick = matching;
    else {
        let least = Infinity;
        for (const block of blocks) {
            const { result } = dryRun(has([block], 1), context.world, context.data);
            const steps = result.ok ? result.actions.length : Infinity;
            if (steps < least) [pick, least] = [block, steps];
            if (steps === 0) break;
        }
    }
    const chosen = pick ?? blocks[0] ?? '';
    choices.set(key, chosen);
    if (family) {
        const prefix = [...family.members].find(([, item]) => item === chosen)?.[0];
        if (prefix && !choices.has(family.kind)) choices.set(family.kind, prefix);
    }
    return chosen;
}

/** A block name as the model wrote it, turned into a block of this game version. */
function resolveBlock(name: string, context: ValidationContext, choices: Choices): BlockName | string {
    if (name.trim().toLowerCase() === 'air') return 'air';
    // Not an item, yet something one can ask for: it is lit with flint and steel.
    if (name.trim().toLowerCase() === 'fire') return 'fire';
    // Not an item either: it is poured from a bucket.
    if (name.trim().toLowerCase() === 'water') return 'water';
    // What grows is named after what it gives as often as after the plant: "carrot" for a field of carrots.
    const crop = cropNamed(name);
    if (crop?.plot && context.data.isBlock(crop.block)) return crop.block;
    const resolved = resolveItem(name, context.data);
    if (!resolved.ok) return unknownItem(name, resolved.suggestions);
    const blocks = resolved.items.filter(item => context.data.isBlock(item));
    if (blocks.length === 0) return `"${name}" is not a block, it cannot be placed.`;
    if (blocks.length === 1) return blocks[0] ?? name;
    // Any plank, any bed will do: the one that costs the least.
    return cheapest(blocks, familyNamed(name, context.data), context, choices);
}

function resolveBuild(request: Extract<TaskRequest, { type: 'build' }>, context: ValidationContext): Task | string {
    const choices: Choices = context.choices ?? new Map();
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
    let block: BlockName | null | string = request.block === null ? null : resolveBlock(request.block, context, choices);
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
            shape = { kind: 'floor', width: dims[0]!, length: dims[1]!, ...(request.irrigate === false ? { dry: true as const } : {}) };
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
                const of = resolveBlock(entry.block, context, choices);
                // What resolveBlock gives back is a block, or else why not; a crop block (carrots) is no item.
                if (context.data.isBlock(of) || context.data.hasItem(of) || of === 'air' || of === 'water') {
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
    // Lighting "here" is lighting the enclosed space the bot is in: none, and there is nothing to promise.
    if (shape.kind === 'space' && shape.mode === 'light' && where.kind === 'here') {
        const space = context.world.openSpace(context.world.position(), BUILD_LIMITS.cells);
        if (space === null) return 'The space I am in is too large to light in one go (a cave system, or wide open). Ask the player where exactly, or light a room I dug ("at": "room").';
        if (space.length === 0) return 'I am not in an enclosed space (a room, a cave, a tunnel), so there is nothing here to light. Light the room I dug with "at": "room", or a named place; otherwise ask the player to bring me there.';
    }
    return { type: 'build', shape, block, where, direction: request.direction, cells: null };
}

/**
 * What cannot be done right now, and what to tell the player instead of promising it: still
 * growing, just sown in this very turn, never sown, a long way off, or out of reach.
 */
function standsInTheWay(item: ItemName, obstacle: Obstacle, context: ValidationContext): string {
    if (obstacle.kind === 'scarce' || obstacle.kind === 'beyond') {
        const { rare } = obstacle;
        const what = item === rare.item ? rare.item : `${item} (it takes ${rare.item})`;
        if (obstacle.kind === 'beyond') return `There is no way to get ${what} for now: ${rare.item} only comes from ${rare.where}, and ${rare.beyond}. Send no task; tell the player it cannot be done yet.`;
        context.searches?.offered(rare.item);
        return `Getting ${what} means a long search: ${rare.item} only comes from ${rare.where}, and none is in sight. I am not good at long searches yet: it can take a long time and find nothing. Send no task. Tell the player so and ask whether to go looking anyway; only if they then say yes, send {"type":"search","item":"${rare.item}","count":...}.`;
    }
    const { gives, block } = obstacle.crop;
    const what = item === gives ? gives : `${item} (it takes ${gives})`;
    // The other tasks of the turn (the pen of a farm, say) still stand: only the one that needs
    // the harvest goes, or the model drops everything but the field.
    if (context.sown?.has(block)) return `The ${gives} sown in this turn needs time to grow: drop the task asking for ${what}, keep the other tasks, and tell the player to ask for it later.`;
    if (obstacle.kind === 'not_ready') return `Nothing to do for now for ${what}: the ${gives} around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later.`;
    return `No ${gives} is growing around here, so there is none to harvest for ${what}. A field has to be sown first ({"type":"build","shape":"floor","block":"${block}",...}), and then it takes time to grow: put the field in place of the task asking for ${what}, keep the other tasks, and tell the player to ask again later.`;
}

/**
 * Why an item cannot be obtained, and above all what to ask for instead: the model reads this
 * and answers again, so a bare "no" only invites another wrong guess.
 */
function unobtainable(item: ItemName, lacking: ItemName, context: ValidationContext): string {
    const { data } = context;
    const start = `I have no way to obtain "${item}"`;
    // A pattern that is there to produce it: the way to get it exists, under another task.
    for (const pattern of context.patterns?.values() ?? []) {
        const makes = pattern.steps.some(step => isScript(step) && 'has' in step.ensures && step.ensures.has === item);
        if (makes) return `${start} with "obtain", but the pattern "${pattern.name}" gets it: use {"type":"do","pattern":"${pattern.name}",...} instead.`;
    }
    // A block of the ground that never ends up in the bags as such: mining it gives something else.
    const gives = data.isBlock(item) ? data.itemNames().filter(other => other !== item && data.blockSources(other).some(source => source.block === item)) : [];
    if (gives.length > 0) {
        return `${start}: it is a block in the ground, and mining it gives ${gives.join(' or ')}, not the block. Do not ask for what a thing is made of: ask for the finished thing the player wants (the tool, the armor, the ingot), in one "obtain", and the mining and smelting are worked out for you.`;
    }
    if (lacking !== item) {
        return `${start}: it needs "${lacking}", which does not come from crafting, mining, hunting or smelting. Asking for "${lacking}" will not work either: tell the player it cannot be done.`;
    }
    return `${start}: it does not come from crafting, mining, hunting or smelting (it may come from trading, fishing, looting or another dimension). Asking for what it is made of will not work either: tell the player it cannot be done.`;
}

/**
 * Building right on a spot means removing what stands there. When the spot is known and in
 * sight, count now, and refuse before anything is said rather than once the bot is at it.
 */
function clearingProblem(tasks: readonly Task[], request: Extract<TaskRequest, { type: 'do' }>, context: ValidationContext): string | null {
    const { world, data } = context;
    const first = tasks.find(task => task.type === 'build' && task.terrain !== undefined);
    if (first?.type !== 'build' || !first.terrain || !first.site?.exact || !first.site.footprint) return null;
    const { where } = first;
    const spot =
        where.kind === 'here' ? world.position() : where.kind === 'player' ? world.playerPosition(where.player) : where.kind === 'place' ? context.placeAt?.(where.place) : where.kind === 'block' ? world.nearestBlock(where.blocks) : null;
    if (!spot) return null;
    const taken = new Set<string>();
    for (const task of tasks) {
        if (task.type !== 'build' || task.site?.key !== first.site.key || task.shape.kind !== 'boxes') continue;
        // Structures are written one cell per box.
        for (const box of task.shape.boxes) taken.add(box.from.join(','));
    }
    const frame = { origin: { x: Math.floor(spot.x), y: Math.floor(spot.y), z: Math.floor(spot.z) }, facing: request.direction ?? world.facing() };
    const cells = terrainCells({ blockAt: position => world.blockAt(position), isWalkThrough: block => data.isWalkThrough(block) }, frame, first.site.footprint, taken, first.terrain);
    if (cells === null || cells.length <= CLEAR_LIMIT) return null;
    return `Building "${request.pattern}" right there means changing ${cells.length} blocks of what is already there, and I stop at ${CLEAR_LIMIT}. Tell the player, and offer another spot or "site": null to use the nearest clear one.`;
}

/** A pattern asked for by name: the tasks it stands for. */
function resolvePattern(request: Extract<TaskRequest, { type: 'do' }>, context: ValidationContext): readonly Task[] | string {
    const library = context.patterns ?? new Map<string, Pattern>();
    const name = request.pattern.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const pattern = library.get(name);
    if (!pattern) return `I know no pattern called "${request.pattern}". Patterns: ${library.size > 0 ? [...library.keys()].join(', ') : 'none yet'}.`;
    const expansion = expand(pattern, request.args, {
        data: context.data,
        library,
        at: request.at,
        direction: request.direction,
        // Every step goes through the check a task of a turn goes through, dry run included.
        resolve: (step, places) => resolveTask(step, { ...context, knownPlaces: [...context.knownPlaces, ...places] }),
        ...(request.site === 'exact' ? { exact: true } : {}),
        ...(request.terrain ? { terrain: request.terrain } : {}),
    });
    if (expansion.ok) {
        const problem = clearingProblem(expansion.tasks, request, context);
        return problem ?? expansion.tasks;
    }
    // Wrong arguments are the caller's doing; anything else is the pattern's.
    return expansion.errors.map(error => (error.path === '/args' ? error.message : `"${name}" cannot be done here (${error.path}): ${error.message}`)).join(' ');
}

export function resolveTask(request: PlainRequest, context: ValidationContext): Task | string {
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
                const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
                if (obstacle) return standsInTheWay(first, obstacle, context);
                const lacking = result.stuck.kind === 'has' ? (result.stuck.items[0] ?? first) : first;
                return unobtainable(first, lacking, context);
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
            const place = resolvePlace(request.place, context);
            return place.ok ? { type: 'goto', place: place.place } : place.error;
        }
        case 'mark': {
            const place = placeKey(request.place);
            return place.length > 0 ? { type: 'mark', place } : 'mark needs a place name.';
        }
        case 'explore':
            return { type: 'explore' };
        case 'breed': {
            const animal = livestockNamed(request.animal);
            if (!animal) return `"${request.animal}" is not an animal I know how to breed. I breed: ${LIVESTOCK.map(kept => kept.mob).join(', ')}.`;
            if (request.count !== null && request.count < 1) return `count for "breed" is a number of pairs, at least 1.`;
            // Led to a pen by an earlier task of this turn: they will be there by then.
            const herded = context.herded?.has(animal.mob) ?? false;
            const { adults } = world.creatures(animal.mob, null, HERD_RANGE);
            if (adults < 2 && !herded) return `Breeding takes two grown ${animal.mob}s, and I see ${adults} around. Send no task for it; tell the player, who may want some brought here first ({"type":"herd",...} leads animals to a named place).`;
            const pairs = herded ? (request.count ?? 1) : Math.min(request.count ?? 1, Math.floor(adults / 2));
            const { result } = dryRun(has(animal.food, pairs * 2), world, data);
            if (!result.ok) {
                const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
                const food = animal.food[0] ?? '';
                return obstacle ? `${animal.mob}s are fed with ${food} to breed. ${standsInTheWay(food, obstacle, context)}` : unobtainable(food, food, context);
            }
            return { type: 'breed', mob: animal.mob, pairs };
        }
        case 'herd': {
            const animal = livestockNamed(request.animal);
            if (!animal) return `"${request.animal}" is not an animal I know how to lead. I lead: ${LIVESTOCK.map(kept => kept.mob).join(', ')}.`;
            if (request.count !== null && request.count < 1) return `count for "herd" must be at least 1.`;
            const found = resolvePlace(request.to, context);
            if (!found.ok) return `${found.error} To lead the ${animal.mob}s there, a pen that was built has a spot of its own ("pen.center").`;
            const place = found.place;
            // None in sight is no reason to refuse: they are looked for around, as prey is when hunting.
            const { result } = dryRun(has(animal.food, 1), world, data);
            if (!result.ok) {
                const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
                const food = animal.food[0] ?? '';
                return obstacle ? `${animal.mob}s follow whoever holds ${food}. ${standsInTheWay(food, obstacle, context)}` : unobtainable(food, food, context);
            }
            context.herded?.add(animal.mob);
            return { type: 'herd', mob: animal.mob, count: request.count ?? 2, place };
        }
        case 'search': {
            const resolved = resolveItem(request.item, data);
            if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
            const first = resolved.items[0] ?? request.item;
            if (request.count !== null && request.count < 1) return `count for "${request.item}" must be at least 1.`;
            const rare = scarceBehind(resolved.items, knowledgeOf(data));
            if (!rare) return `"search" is only for what is not found around here and takes a long search far away. For "${first}", use {"type":"obtain","item":"${first}",...}.`;
            if (rare.beyond) return `There is no way to get ${first} for now: it only comes from ${rare.where}, and ${rare.beyond}. Send no task; tell the player it cannot be done yet.`;
            // Never on the bot's own initiative: the player has to have been told, and to have answered.
            if (context.searches && !context.searches.agreed(rare.item)) {
                context.searches.offered(rare.item);
                return `The player has not agreed to a search yet. ${rare.item} only comes from ${rare.where}: finding it means a long search, which I am not good at yet, and it can take a long time and find nothing. Send no task. Tell the player so and ask whether to go looking anyway; send "search" only once they have answered yes.`;
            }
            const count = request.count ?? defaultCount(first, data);
            const { result } = dryRun(has(resolved.items, count), world, data, true);
            if (!result.ok) return unobtainable(first, first, context);
            return { type: 'search', items: resolved.items, count };
        }
        case 'build':
            return resolveBuild(request, context);
        case 'dig': {
            const room = { width: request.width, length: request.length, height: request.height, depth: request.depth ?? 0 };
            const problem = roomProblem(room);
            if (problem) return problem;
            const where = resolveDigLocation(request.at, context);
            if (typeof where === 'string') return where;
            // Looked at from where the digging starts, when that is known now: a room has to be under ground.
            const { world } = context;
            const origin = where.kind === 'here' ? world.position() : where.kind === 'player' ? world.playerPosition(where.player) : where.kind === 'place' ? (context.placeAt?.(where.place) ?? null) : null;
            if (origin) {
                const start = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) };
                const site = { origin: start, facing: request.direction ?? world.facing() };
                const solid = coversOf(world);
                const open = underGround(room, site, solid);
                if (open) return openGroundProblem(room, open);
                const wet = liquidBeside(room, site, position => world.blockAt(position));
                if (wet) {
                    const fine = (['north', 'east', 'south', 'west'] as const).filter(
                        facing => facing !== site.facing && !underGround(room, { origin: start, facing }, solid) && !liquidBeside(room, { origin: start, facing }, position => world.blockAt(position)),
                    );
                    const instead = fine.length > 0 ? `Towards ${fine.join(' or ')} there is none: send "direction": "${fine[0]}", and tell the player why.` : 'Every way from here meets some: ask the player for another spot.';
                    return `${wet.liquid} lies right beside where the room would be dug ${site.facing} (at ${wet.at.x} ${wet.at.y} ${wet.at.z}): digging would let it in. ${instead}`;
                }
            }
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
    // What is picked for one task holds for the next: the same wood, the same colour all along.
    context = { ...context, choices: context.choices ?? new Map(), sown: context.sown ?? new Set(), herded: context.herded ?? new Set() };
    // A `mark` earlier in the same turn makes its place known to the tasks after it.
    const knownPlaces = [...context.knownPlaces];
    for (const request of turn.tasks.slice(0, MAX_TASKS)) {
        if (request.type === 'do') {
            const expanded = resolvePattern(request, { ...context, knownPlaces });
            if (typeof expanded === 'string') errors.push(expanded);
            else {
                tasks.push(...expanded);
                // The marks of what it builds are places for the tasks after it.
                for (const task of expanded) if (task.type === 'build') knownPlaces.push(...(task.marks ?? []).map(mark => mark.place));
            }
            continue;
        }
        const task = resolveTask(request, { ...context, knownPlaces });
        if (typeof task === 'string') errors.push(task);
        else {
            // A field laid out in this turn: what it is sown with is not there to harvest yet.
            if (task.type === 'build' && task.shape.kind === 'floor' && task.block && CROPS.some(crop => crop.plot !== null && crop.block === task.block)) context.sown?.add(task.block);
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
