import { EXPLORER_MAP_NAMES, EXPLORER_MAPS, MAP_BOUGHT_WITH, mapTo } from './charts.ts';
import { armorPieces, type Family, familyNamed, resolveItem } from './items.ts';
import { dryRun } from './engine/dry_run.ts';
import { cropNamed, cropOfBlock, CROPS, grownAs } from './crops.ts';
import { LIVESTOCK, type Livestock, livestockNamed, PEN_REACH, several } from './livestock.ts';
import { dropChance, ENCHANTING, END_PORTAL, END_VOID, enchantmentsFor, knowledgeOf, MOUNTS, PETS, SIMULATION_DEFAULT } from './engine/knowledge.ts';
import { machineView, readMachine, standFor } from './engine/machine.ts';
import { type Obstacle, obstacleTo, scarceBehind } from './engine/obstacle.ts';
import { all, type Atom, type Condition, has } from './engine/model.ts';
import { foundIn } from './engine/operators.ts';
import { type Scarce, SCARCE, whyBeyond } from './scarce.ts';
import { type Quest, QUESTS, type QuestStep, questFor, questFrom } from './quests.ts';
import { MENACES, menaceOf } from './threats.ts';
import { expand, type LeftOut, missingParams, type PlainRequest } from './patterns/expand.ts';
import { isChoice, isScript, type Pattern, rangeOf } from './patterns/schema.ts';
import { chooseSite, CLEAR_LIMIT, terrainCells } from './site.ts';
import { coversOf, liquidBeside, openGroundProblem, roomProblem, underGround } from './room.ts';
import { type Box, BUILD_LIMITS, type Shape, shapeCells, shapeProblem, toWorld } from './shapes.ts';
import { meansDeathSpot, type PlaceFound, placeKey, XP_FARM } from './places.ts';
import type { TaskRequest, Turn } from './schema.ts';
import { INSIDE, OUTSIDE, type BlockName, type BuildLocation, type BuiltRecord, type DigLocation, type GameData, type ItemName, type Containers, type DeathSpot, type Position, type Seed, type Stance, type SummonShape, type Task, type Whereabouts, type WorldView } from './types.ts';
import { describeTask } from './progress.ts';
import { KILL_SECONDS, slowPart } from './engine/actions.ts';
import { isProblem, type Problem } from './problems.ts';

export interface ValidationContext {
    readonly data: GameData;
    readonly world: WorldView;
    /** Player the turn answers to; null when the turn was triggered by a report. */
    readonly player: string | null;
    /** Names that lead to a place as they are written: those known, and those the turn makes up to here. */
    readonly knownPlaces: readonly string[];
    /** The places as a player names them: "home" for the one base. Left out, only exact names are known. */
    readonly places?: { find(name: string, position: Position, where: Whereabouts): PlaceFound; known?(kind: string, dimension: string): readonly Position[] };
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
    /** Animals led to a place earlier in this turn, and where to: they will be there to breed, though not in sight yet. */
    readonly herded?: Map<string, string>;
    /**
     * Long searches the player was told about. One is only accepted once the player has
     * answered: `agreed` says whether they were told of it at an earlier turn, `offered`
     * records that they are being told now. Left out, any search is accepted (a command typed by hand).
     */
    /** The containers the bot knows: what a chest holds is a way of getting something, so a task is checked with them. */
    readonly containers?: Containers;
    /** The seed tools, when the player turned them on and gave the seed; left out, "locate" is refused. */
    readonly seed?: Seed | null;
    readonly searches?: { agreed(item: ItemName): boolean; offered(item: ItemName): void; /** Told of it already, answered or not. */ told?(item: ItemName): boolean };
    /** Risks a kill runs that the player was told of (a TASK BLOCKED), by creature. Left out, any risk is taken (a command typed by hand). */
    readonly risks?: { told(mob: string): boolean };
    /** The tasks [STATE] numbers, in progress and put aside: what "resume" may take back. Left out, none. */
    readonly numbered?: readonly Task[];
    /** What the bot built and remembers the plan of: what "check" looks over. Left out, nothing. */
    readonly built?: readonly BuiltRecord[];
    /** Where the bot last died: what a goto to "death" goes back to. Left out or null, it never died. */
    readonly lastDeath?: DeathSpot | null;
}

export type Validation =
    /** `left`: the optional steps of a pattern that were left out, cannot be done from here (patterns/expand.ts). */
    | { readonly ok: true; readonly tasks: readonly Task[]; readonly stance: Stance | null; readonly left: readonly LeftOut[] }
    /** `kept`: what the model asked for that was fine, to keep in its next answer. */
    | { readonly ok: false; readonly errors: readonly string[]; readonly kept: readonly TaskRequest[] };

const MAX_TASKS = 10;
/** Words for anything eaten, against "food" and "meat", which are raw meat (items.ts). */
/** Words for whatever the bot eats (`meals` of the knowledge), for an item: the first is the one an editor offers. */
export const MEALS: ReadonlySet<string> = new Set(['meals', 'meal', 'repas']);
/** How far animals are counted from. */
const HERD_RANGE = 48;
const EVERYTHING = new Set(['all', 'everything', 'tout', 'inventory']);

const DEFAULT_COUNT = { unstackable: 1, block: 16, other: 4 } as const;

function defaultCount(item: ItemName, data: GameData): number {
    if (data.stackSize(item) === 1) return DEFAULT_COUNT.unstackable;
    return data.isBlock(item) ? DEFAULT_COUNT.block : DEFAULT_COUNT.other;
}

/** Why a task is refused: the engine's reasons as prose for the model, or a problem a client can word itself. */
type Reason = string | Problem;

// A name of an enchanted thing is no unknown name: its message sends the model to an "enchant", which only the words tell.
const unknownItem = (name: string, suggestions: readonly string[]): Problem =>
    /enchant/i.test(name) ? { code: 'refused', message: unknownItemText(name, suggestions) } : { code: 'unknown_name', name, expected: 'item', known: suggestions, message: unknownItemText(name, suggestions) };

const unknownItemText = (name: string, suggestions: readonly string[]): string =>
    // An enchanted tool is the tool, enchanted: the table makes it, from the plain one.
    /enchant/i.test(name)
        ? `"${name}" is not an item: an enchanted thing is the thing itself, enchanted at a table. Send {"type":"enchant","item":"${name.toLowerCase().replace(/[\s_-]*enchant(ed|ment)?[\s_-]*/g, '_').replace(/^_+|_+$/g, '')}","count":...}; it is obtained first when it is not carried.`
        : suggestions.length > 0
        ? `"${name}" is not an item. Closest names: ${suggestions.join(', ')}.`
        : `"${name}" is not an item. Use the English Minecraft item id, like "stone_pickaxe".`;

/** The worlds a portal leads to, by the names a player gives them. */
const WORLDS: ReadonlyMap<string, string> = new Map([
    ['nether', 'the_nether'],
    ['the_nether', 'the_nether'],
    ['le_nether', 'the_nether'],
    ['overworld', 'overworld'],
    ['the_overworld', 'overworld'],
    ['l_overworld', 'overworld'],
    ['end', 'the_end'],
    ['the_end', 'the_end'],
    ['l_end', 'the_end'],
]);

// "There" is not here: it is a spot shown, the block hit (see HIT).
const HERE = new Set(['', 'here', 'ici', 'la', 'là']);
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
            const there = found.dimension.replaceAll('_', ' ');
            return { ok: false, unknown: false, error: `"${name}" is in ${there} and I am in ${where.dimension.replaceAll('_', ' ')}. Go there first with {"type":"goto","place":"${there}"} (through a portal), and only then to "${name}": send the second goto in a later answer, once I am there.` };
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

/** Words for the block the player hit last. */
const HIT = new Set(['hit', 'struck', 'hit_block', 'block_hit', 'the_block_i_hit', 'pointed', 'this_block', 'that_block', 'ce_bloc', 'there', 'over_there', 'la_bas', 'là_bas']);
/**
 * A hit older than this names nothing: the player has moved on, and a block shown for something
 * else long ago would be taken for the one they mean now.
 */
export const HIT_FRESH_MS = 5 * 60_000;
const HOW_TO_HIT = 'ask them to hit the block they mean: start breaking it and stop before it breaks (one that breaks at the first blow, like grass or a flower, shows nothing, nor does anything in creative mode), then to tell you again';

/** Three whole numbers, as a player reads them off the debug screen: "120 64 -30", "120, 64, -30", "x:120 y:64 z:-30". */
export function coordinatesIn(text: string): Position | null {
    const numbers = text.replace(/[xyz]\s*[:=]/gi, ' ').trim().split(/[\s,;]+/);
    if (numbers.length !== 3 || !numbers.every(number => /^-?\d+$/.test(number))) return null;
    const [x, y, z] = numbers.map(Number) as [number, number, number];
    return { x, y, z };
}

/** The spot standing on the block the player hit, or why there is none to go by. */
function hitSpot(context: ValidationContext): DigLocation | string {
    const { player, world } = context;
    if (!player) return 'Nobody is talking to me, so no block was shown to me.';
    const hit = world.struck(player);
    if (!hit) return `${player} has not shown me any block. Send no task for it: ${HOW_TO_HIT}.`;
    if (hit.ago > HIT_FRESH_MS) return `The last block ${player} hit was ${Math.round(hit.ago / 60_000)} minutes ago, too long to be the one they mean now. Send no task for it: ${HOW_TO_HIT}.`;
    return { kind: 'spot', at: { x: hit.at.x, y: hit.at.y + 1, z: hit.at.z }, facing: hit.facing };
}

/** Where to dig: here, at the player, at a named place, next to the nearest block of a kind, or on a spot shown exactly. */
function resolveDigLocation(at: string | null, context: ValidationContext): DigLocation | string {
    const name = placeKey(at ?? '');
    if (HERE.has(name)) return { kind: 'here' };
    if (HIT.has(name)) return hitSpot(context);
    const given = coordinatesIn(at ?? '');
    if (given) return { kind: 'spot', at: given, facing: null };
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
    return `${place.error} "at" can also be null (where I stand), "player", "hit" (the block the player hit last), coordinates "x y z", or a block to dig next to, like "spruce_log" or "chest".`;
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
            const { result } = dryRun(has([block], 1), context.world, context.data, false, context.containers);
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

/** A block, or why the name stands for none: two answers, never told apart by asking the game whether a sentence is a block. */
type BlockResolution = { readonly ok: true; readonly block: BlockName } | { readonly ok: false; readonly error: string };

/** A block name as the model wrote it, turned into a block of this game version. */
function resolveBlock(name: string, context: ValidationContext, choices: Choices): BlockResolution {
    const found = (block: BlockName): BlockResolution => ({ ok: true, block });
    if (name.trim().toLowerCase() === 'air') return found('air');
    // Not an item, yet something one can ask for: it is lit with flint and steel.
    if (name.trim().toLowerCase() === 'fire') return found('fire');
    // Not an item either: it is poured from a bucket.
    if (name.trim().toLowerCase() === 'water') return found('water');
    // What grows is named after what it gives as often as after the plant: "carrot" for a field of carrots.
    const crop = cropNamed(name);
    if (crop?.plot && context.data.isBlock(crop.block)) return found(crop.block);
    // What is put down with an item of another name and stands as a block of its own: a torch on a wall.
    if (knowledgeOf(context.data).placedWith[name.trim()] !== undefined) return found(name.trim());
    const resolved = resolveItem(name, context.data);
    if (!resolved.ok) return { ok: false, error: unknownItemText(name, resolved.suggestions) };
    const blocks = resolved.items.filter(item => context.data.isBlock(item));
    if (blocks.length === 0) return { ok: false, error: `"${name}" is not a block, it cannot be placed.` };
    if (blocks.length === 1) return found(blocks[0] ?? name);
    // Any plank, any bed will do: the one that costs the least.
    return found(cheapest(blocks, familyNamed(name, context.data), context, choices));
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
    // A name that stands for no block is only said once the shape is known: a hole, a space to light and boxes do not read it.
    let asked: BlockResolution | null = request.block === null ? null : resolveBlock(request.block, context, choices);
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
            asked = { ok: true, block: 'air' };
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
            asked = { ok: true, block: 'torch' };
            break;
        case 'boxes': {
            const boxes: Box[] = [];
            for (const entry of request.boxes) {
                const of = resolveBlock(entry.block, context, choices);
                if (!of.ok) return of.error;
                const [r0 = 0, u0 = 0, f0 = 0] = entry.from;
                const [r1 = 0, u1 = 0, f1 = 0] = entry.to;
                boxes.push({ block: of.block, from: [r0, u0, f0], to: [r1, u1, f1], ...(entry.facing ? { facing: entry.facing } : {}), ...(entry.state ? { state: entry.state } : {}), ...(entry.only ? { only: entry.only } : {}), ...(familyNamed(entry.block, context.data) ? { any: true as const } : {}) });
            }
            shape = { kind: 'boxes', boxes };
            asked = { ok: true, block: 'air' };
            break;
        }
    }
    if (asked && !asked.ok) return asked.error;
    const block = asked?.block ?? null;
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
 * Why the End cannot be reached from here, and what to say instead. The End portal lies in a stronghold, which eyes of
 * ender thrown or the seed tools find; it opens with an eye of ender in each of its twelve frames.
 */
function noWayToTheEnd(stuck: Atom, context: ValidationContext): string {
    const { world, data } = context;
    if (world.whereabouts().dimension !== END_PORTAL.from) return 'The End portal is in the overworld, and I am not. Send no task: tell the player I have to go back to the overworld first, and only then to the End.';
    const atoms = stuck.kind === 'has' || stuck.kind === 'sees' ? (stuck.kind === 'has' ? stuck.items : stuck.what) : [];
    if (stuck.kind === 'in' || (stuck.kind === 'sees' && atoms.includes(END_PORTAL.frame))) {
        return context.seed
            ? 'The seed shows no stronghold near enough, and I know of no End portal. Send no task: tell the player.'
            : 'I know of no End portal: it lies in a stronghold, deep underground, which I find with eyes of ender thrown, or from the seed of the world. Send no task: tell the player they can turn the seed tools on in the interface (seed_tools, and the seed in world_seed), or bring me to the portal room.';
    }
    const eyes = `up to ${END_PORTAL.frames} ${END_PORTAL.eye} (one for each frame of the portal that has none, each made of blaze_powder and ender_pearl)`;
    const obstacle = obstacleTo(stuck, world, knowledgeOf(data));
    if (obstacle?.kind === 'scarce') {
        const { item, where } = obstacle.rare;
        context.searches?.offered(item);
        return `The End portal opens with ${eyes}, and I lack ${item}, which only comes from ${where}: finding it means a long search, which can take a long time and find nothing. Send no task. Tell the player so: they can give me what I lack, or ask me to go looking for it on the way, and then ask again to go to the End.`;
    }
    const lacking = atoms[0] ?? stuck.kind;
    return `The End portal opens with ${eyes}, and I have no way to get "${lacking}" from here. Send no task: tell the player what I lack, and that they can give it to me.`;
}

/** What to say of a rarity that lies where the bot is not (a world it can be sent to) or cannot go at all. */
function outOfReach(what: string, rare: Scarce, why: string, note = '', context?: ValidationContext): string {
    // A rarity of the End is a quest seen from here (the dragon first): told as one, unless nothing can reach it at all.
    const quest = rare.beyond || !context ? undefined : questFor(rare.item);
    if (quest && context) return onAQuest(what, quest, context);
    const ending = rare.beyond ? 'it cannot be done yet' : `it has to be fetched there: say so, and that I go when they ask me to travel there, after which they can ask for it again`;
    return `There is no way to get ${what} ${rare.beyond ? 'for now' : 'from here'}: ${rare.item} only comes from ${rare.where}, and ${why}.${note} Send no task; tell the player ${ending}.`;
}

/**
 * What cannot be done right now, and what to tell the player instead of promising it: still
 * growing, just sown in this very turn, never sown, a long way off, or out of reach.
 */
function standsInTheWay(item: ItemName, obstacle: Obstacle, context: ValidationContext, waits = false, count = 1): string {
    if (obstacle.kind === 'scarce' || obstacle.kind === 'beyond') {
        const { rare } = obstacle;
        const what = item === rare.item ? rare.item : `${item} (it takes ${rare.item})`;
        if (obstacle.kind === 'beyond') return outOfReach(what, rare, obstacle.why, lootingNote(rare.item, count, context), context);
        context.searches?.offered(rare.item);
        // What a far structure's creature gives (a breeze's rod) is a quest before it is a search: long and dangerous alone.
        // Or a quest whose place is what is out of sight (a heavy core, trial chambers): the thing asked for is the quest's.
        const own = questFor(item);
        if (own) return onAQuest(item, own, context, count);
        const quest = questFor(rare.item);
        if (quest) return onAQuest(what, quest, context, count);
        return `Getting ${what} means a long search: ${rare.item} only comes from ${rare.where}, and none is in sight. I am not good at long searches yet: it can take a long time and find nothing.${lootingNote(rare.item, count, context)} Send no task. Tell the player so and ask whether to go looking anyway; only if they then say yes, send {"type":"search","item":"${rare.item}","count":...}.`;
    }
    const { block } = obstacle.crop;
    const gives = grownAs(obstacle.crop);
    const what = item === gives ? gives : `${item} (it takes ${gives})`;
    // The other tasks of the turn (the pen of a farm, say) still stand: only the one that needs
    // the harvest goes, or the model drops everything but the field.
    // What already grows here comes first: a second field sown in the same turn would not bring it any sooner.
    if (obstacle.kind === 'not_ready') return `Nothing to do for now for ${what}: the ${gives} around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later.`;
    if (context.sown?.has(block)) return `The ${gives} sown in this turn needs time to grow: drop the task asking for ${what}, keep the other tasks, and tell the player to ask for it later.`;
    const field = sowing(block, context);
    // Animals wait for their food (see foodGrows): the field goes before them, they stay.
    if (waits) return `No ${gives} is growing around here yet. Add a field before this task (${field}) and keep every task: they wait for the ${gives} to grow. Tell the player the animals come once it has grown.`;
    return `No ${gives} is growing around here, so there is none to harvest for ${what}. A field has to be sown first (${field}), and then it takes time to grow: put the field in place of the task asking for ${what}, keep the other tasks, and tell the player to ask again later.`;
}

/**
 * What stands in the way of leading animals of a kind to a place, all of it at once: a small
 * model fixes one thing per answer, and has only so many answers before the player is told it
 * cannot be done.
 */
function herdProblems(animal: Livestock, to: string, context: ValidationContext): string[] {
    const { world, data } = context;
    const problems: string[] = [];
    const found = resolvePlace(to, context);
    if (!found.ok) problems.push(`I know no place called "${to}" to lead the ${several(animal.mob)} to.${penning(context)}`);
    // None in sight is no reason to refuse: they are looked for around, as prey is when hunting.
    const { result } = dryRun(has(animal.food, 1), world, data, false, context.containers);
    if (!result.ok) {
        const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
        const food = animal.food[0] ?? '';
        if (!foodGrows(obstacle, context)) problems.push(obstacle ? `${several(animal.mob)} follow whoever holds ${food}. ${standsInTheWay(food, obstacle, context, true)}` : unobtainable(food, food, context));
    }
    return problems;
}

/**
 * Animals whose food is growing, or sown by an earlier task of this turn: accepted all the same.
 * When the bot gets to them the food is still growing, and the task ends waiting (TASK WAITING), so
 * the whole farm is asked for at once instead of the model having to split it across two answers.
 */
function foodGrows(obstacle: Obstacle | null, context: ValidationContext): boolean {
    if (!obstacle || obstacle.kind === 'scarce' || obstacle.kind === 'beyond') return false;
    return obstacle.kind === 'not_ready' || (context.sown?.has(obstacle.crop.block) ?? false);
}

/** The task that makes a place to keep animals: the pattern whose marks include "center" ("pen.center"), when one is taught. */
function penning(context: ValidationContext): string {
    const places = context.knownPlaces.length > 0 ? ` Places I know: ${context.knownPlaces.join(', ')}.` : '';
    for (const pattern of context.patterns?.values() ?? []) {
        const marks = Object.values(pattern.structures ?? {}).flatMap(structure => Object.keys(structure.marks ?? {}));
        if (!marks.includes('center')) continue;
        const args = Object.fromEntries(Object.keys(pattern.params ?? {}).map(name => [name, null]));
        const task = JSON.stringify({ type: 'do', pattern: pattern.name, args, at: null, direction: null, site: null, terrain: null });
        return `${places} Add before this task ${task}, and lead them to its centre: "to":"${pattern.name}.center".`;
    }
    return places ? `${places} Lead them to one of those.` : ' Ask the player where they should go.';
}

/**
 * The task that sows a crop: a taught pattern that offers it among its choices, which finds
 * ground fit for it, or else a floor of it right where the bot stands.
 */
function sowing(block: BlockName, context: ValidationContext): string {
    for (const pattern of context.patterns?.values() ?? []) {
        const params = Object.entries(pattern.params ?? {});
        const choice = params.find(([, param]) => isChoice(param) && param.choices.some(name => name === block || cropNamed(name)?.block === block));
        if (!choice) continue;
        const named = isChoice(choice[1]) ? choice[1].choices.find(name => name === block || cropNamed(name)?.block === block) : undefined;
        const args = Object.fromEntries(params.map(([name]) => [name, name === choice[0] ? (named ?? block) : null]));
        return JSON.stringify({ type: 'do', pattern: pattern.name, args, at: null, direction: null, site: null, terrain: null });
    }
    return `{"type":"build","shape":"floor","block":"${block}",...}`;
}

/** What getting an item takes, somewhere along the way, is found nowhere in this world: no tree in the End for a torch. */
function notInThisWorld(item: ItemName, what: readonly string[], dimension: string, context: ValidationContext): string {
    const world = dimension.replace('the_', 'the ');
    const onto = knowledgeOf(context.data).toppled[item];
    const missing = onto ? `a ${onto}: the ${item.replaceAll('_', ' ')} is not mined, it is made to fall onto one` : `${what.join(' or ')} (for what it is made of, or the tool for it)`;
    const why = onto ? `I carry none, and making one takes ${what.join(' or ')}, which walking about ${world} never finds` : `walking about ${world} never finds any`;
    return `Getting "${item}" needs ${missing}. ${why}. Send no task: tell the player just that, and that it can be brought from the overworld.`;
}

/**
 * Why an item cannot be obtained, and above all what to ask for instead: the model reads this
 * and answers again, so a bare "no" only invites another wrong guess.
 */
/**
 * An item enchanted at a table: one the table takes (an enchanted book is a book enchanted), the one carried not enchanted
 * yet when several would do. The dry run says whether the table, the lapis, the levels and the item itself can be had.
 */
function resolveEnchant(request: Extract<TaskRequest, { type: 'enchant' }>, context: ValidationContext): Task | Reason {
    const { data, world } = context;
    const know = knowledgeOf(data);
    const asked = request.item.trim().toLowerCase().replaceAll(' ', '_');
    const plain = Object.entries(know.enchantedAs).find(([, into]) => into === asked)?.[0];
    const resolved = resolveItem(plain ?? request.item, data);
    if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
    const takes = resolved.items.filter(item => know.enchantable.has(item));
    if (takes.length === 0) {
        return `"${request.item}" cannot be enchanted at an enchanting table: it takes tools, weapons, armor, a bow, a crossbow, a trident, a fishing rod and books. Tell the player so.`;
    }
    if (request.count !== null && request.count < 1) return `count for "enchant" must be at least 1.`;
    const carried = world.inventory();
    const item = takes.find(kind => (carried[kind] ?? 0) > (world.enchanted?.()[kind] ?? 0)) ?? takes[0]!;
    const count = request.count ?? 1;
    // The enchantments asked for: ones a table gives, and gives this item.
    const tooHigh = beyondMaxLevel(request.enchantments, data);
    if (tooHigh) return tooHigh;
    const want = request.enchantments.map(enchantmentName).filter(name => name.length > 0);
    const unanswered = pendingLooting(want, context);
    if (unanswered) return unanswered;
    const fits = enchantmentsFor(item, know);
    for (const name of want) {
        if (fits.includes(name)) continue;
        const everyone = data.enchantments?.() ?? [];
        if (everyone.some(entry => entry.name === name && !entry.table)) {
            // Out of a table's reach, it is put on from a book, at an anvil: one the bot carries, or one the player gives it.
            const book = (world.gear?.() ?? []).some(gear => gear.item === BOOK && gear.enchantments.includes(name));
            const combine = `{"type":"combine","item":"${item}","with":"${BOOK}","enchantments":["${name}"]}`;
            return book
                ? `${name} is never offered by an enchanting table, but I carry an enchanted book of it: send ${combine} instead, which puts it on ${item} at an anvil.`
                : `${name} is never offered by an enchanting table: it comes on an enchanted book, which a librarian villager may sell. Send ${combine} instead: it buys the book from a librarian in sight that offers it, and puts it on ${item} at an anvil.`;
        }
        const known = everyone.some(entry => entry.name === name) || know.enchantments[name] !== undefined;
        return `${known ? `${name} does not go on ${item}` : `"${name}" is not an enchantment`}. What a table may give ${item}: ${fits.join(', ')}. Use those names in "enchantments", or [] for none in particular.`;
    }
    // A level of offer the bookshelves round the table do not allow puts more round it: the dry run says whether they can be had.
    const wish = { ...(want.length > 0 ? { want } : {}), ...(request.level !== null ? { level: request.level } : {}), ...(request.spend !== null ? { spend: request.spend } : {}) };
    const goalOf = (rerolls: number): Condition => ({ kind: 'enchanted', items: [item], count: (world.enchanted?.()[know.enchantedAs[item] ?? item] ?? 0) + count, ...(Object.keys(wish).length > 0 || rerolls > 0 ? { wish: { ...wish, ...(rerolls > 0 ? { rerolls } : {}) } } : {}) });
    const tried = (rerolls: number) => dryRun(goalOf(rerolls), world, data, false, context.containers, context.places).result;
    let result = tried(want.length > 0 ? ENCHANTING.rerolls : 0);
    // The books that turn the offers over when none shows what is wanted: without a way to them, the best offer is taken.
    const noBooks = want.length > 0 && !result.ok;
    if (noBooks) result = tried(0);
    if (!result.ok) {
        const obstacle = obstacleTo(result.stuck, world, know);
        if (obstacle) return standsInTheWay(item, obstacle, context);
        const lacking = result.stuck.kind === 'has' ? (result.stuck.items[0] ?? item) : item;
        return unobtainable(item, lacking, context);
    }
    return { type: 'enchant', item, count, ...(want.length > 0 ? { enchantments: want } : {}), ...(request.level !== null ? { level: request.level } : {}), ...(request.spend !== null ? { spend: request.spend } : {}), ...(noBooks ? { rerolls: 0 } : {}) };
}

const BOOK = 'enchanted_book';

/**
 * An item worked at an anvil with another: an enchanted book the bot carries (one bearing the enchantments asked, which must
 * go on the item), the item's own material (an item that is worn), or another of the same item. With nothing named, its material.
 * The dry run says whether the item, what goes beside it, the anvil and the levels can be had.
 */
function resolveCombine(request: Extract<TaskRequest, { type: 'combine' }>, context: ValidationContext): Task | Reason {
    const { data, world } = context;
    const know = knowledgeOf(data);
    const resolved = resolveItem(request.item, data);
    if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
    const gear = world.gear?.() ?? [];
    const carried = world.inventory();
    const item = resolved.items.find(kind => (carried[kind] ?? 0) > 0) ?? resolved.items[0]!;
    const materials = data.repairWith?.(item) ?? [];
    const asked = request.with?.trim().toLowerCase().replaceAll(' ', '_') ?? null;
    if (asked === GRINDSTONE) return resolveGrindstone(item, context);
    const other = asked === null ? (materials.find(material => (carried[material] ?? 0) > 0) ?? materials[0]) : asked === 'book' ? BOOK : (resolveItem(asked, data).ok ? asked : undefined);
    const ways = `an enchanted book (its enchantments go on ${item})${materials.length > 0 ? `, its material (${materials.slice(0, 3).join(', ')}) to repair it` : ''}, or another ${item}`;
    if (other === undefined) return asked === null ? `Nothing repairs ${item} at an anvil. What may go with it: ${ways}.` : `"${request.with}" is not an item. What may go with ${item} at an anvil: ${ways}.`;
    const tooHigh = beyondMaxLevel(request.enchantments, data);
    if (tooHigh) return tooHigh;
    const want = request.enchantments.map(enchantmentName).filter(name => name.length > 0);
    const unanswered = pendingLooting(want, context);
    if (unanswered) return unanswered;
    if (other === BOOK) {
        const kinds = data.enchantCategories?.(item) ?? [];
        const everyone = data.enchantments?.() ?? [];
        for (const name of want) {
            const entry = everyone.find(candidate => candidate.name === name);
            if (!entry) return `"${name}" is not an enchantment. Use the game's names (mending, sharpness, protection...) in "enchantments".`;
            if (!kinds.includes(entry.category)) return `${name} does not go on ${item}: send no task, and tell the player so.`;
        }
        const books = gear.filter(piece => piece.item === BOOK);
        const bearing = books.filter(book => want.every(name => book.enchantments.includes(name)));
        // None carried: a librarian in sight may sell one (the dry run below says whether one is there, and the means to pay).
        const bought = want.length > 0 && bearing.length === 0 && dryRun({ kind: 'combined', key: 'validate', item, with: other, enchantments: want }, world, data, false, context.containers, context.places).result.ok;
        if (bearing.length === 0 && !bought) {
            const held = books.map(book => book.enchantments.join(' and ')).filter(Boolean);
            const librarian = want.length > 0 ? ' A librarian villager may sell one: I see none here that I could buy it from.' : '';
            return `I carry no enchanted book${want.length > 0 ? ` of ${want.join(' and ')}` : ''}${held.length > 0 ? `; the ones I carry bear ${held.join(', ')}` : ''}.${librarian} Send no task: tell the player, and ask them to give me one, or name one I carry.`;
        }
    } else if (other !== item && !materials.includes(other)) {
        return `${other} does not go with ${item} at an anvil. What may: ${ways}.`;
    } else if (other !== item) {
        // Repaired: only what is worn. One that is not carried yet is made new, and needs nothing.
        const pieces = gear.filter(piece => piece.item === item);
        if (pieces.length > 0 && pieces.every(piece => piece.wear === 0)) return `My ${item} is not worn: there is nothing to repair. Send no task, and tell the player so.`;
    }
    const goal: Condition = { kind: 'combined', key: 'validate', item, with: other, ...(want.length > 0 ? { enchantments: want } : {}) };
    const { result } = dryRun(goal, world, data, false, context.containers, context.places);
    if (!result.ok) {
        const obstacle = obstacleTo(result.stuck, world, know);
        if (obstacle) return standsInTheWay(item, obstacle, context);
        const lacking = result.stuck.kind === 'has' ? (result.stuck.items[0] ?? item) : 'anvil';
        return unobtainable(item, lacking, context);
    }
    return { type: 'combine', item, with: other, ...(want.length > 0 ? { enchantments: want } : {}) };
}

const GRINDSTONE = 'grindstone';

/**
 * An item's enchantments taken off at a grindstone: only one carried bearing some besides its curses, which the grindstone
 * leaves on. A new one would bear none, so nothing is made for it. The dry run says whether a grindstone can be had.
 */
function resolveGrindstone(item: ItemName, context: ValidationContext): Task | string {
    const { data, world } = context;
    const curses = new Set((data.enchantments?.() ?? []).filter(entry => entry.curse).map(entry => entry.name));
    const pieces = (world.gear?.() ?? []).filter(piece => piece.item === item);
    if (!pieces.some(piece => piece.enchantments.some(name => !curses.has(name)))) {
        const cursed = pieces.some(piece => piece.enchantments.length > 0);
        return `I carry no ${item} bearing an enchantment${cursed ? ' a grindstone takes off: it leaves the curses on' : ''}. Send no task, and tell the player so.`;
    }
    const goal: Condition = { kind: 'combined', key: 'validate', item, with: GRINDSTONE };
    const { result } = dryRun(goal, world, data, false, context.containers, context.places);
    if (!result.ok) {
        const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
        if (obstacle) return standsInTheWay(item, obstacle, context);
        return unobtainable(item, result.stuck.kind === 'has' ? (result.stuck.items[0] ?? GRINDSTONE) : GRINDSTONE, context);
    }
    return { type: 'combine', item, with: GRINDSTONE };
}

const LOOTING = 'looting';
/** The question put to the player, whether to try for looting before a farm by luck, as kept among the searches offered. */
const LOOTING_ASKED = 'ask:looting';

/**
 * An enchanting for looting the player was asked about and has not answered yet: the model, told to ask, also sent the
 * enchanting in the same turn, and the bot went off for logs while its question was still on the player's screen.
 */
function pendingLooting(want: readonly string[], context: ValidationContext): string | null {
    const { searches } = context;
    if (!want.includes(LOOTING) || !searches?.told?.(LOOTING_ASKED) || searches.agreed(LOOTING_ASKED)) return null;
    return `The player has not answered yet whether to try for ${LOOTING} first. Send no task: ask them, and send it once they have said yes.`;
}

/** The most looting on a blade the bot carries. */
const lootingCarried = (context: ValidationContext): number =>
    Math.max(0, ...(context.world.gear?.() ?? []).filter(gear => /_(sword|axe)$/.test(gear.item)).map(gear => gear.levels?.[LOOTING] ?? (gear.enchantments.includes(LOOTING) ? 1 : 0)));

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** The level written after an enchantment's name ("looting 5", "Fire Aspect II"), when there is one. */
function levelAsked(name: string): number | undefined {
    const written = /[\s_-](\d+|i{1,3}|iv|v|vi{1,3}|ix|x)$/i.exec(name.trim())?.[1];
    if (written === undefined) return undefined;
    return /^\d+$/.test(written) ? Number(written) : ROMAN.indexOf(written.toUpperCase());
}

/**
 * A level the game never gives (looting 5: it goes up to III): nothing is promised, and the player is asked whether the best
 * there is will do. Without it the level was cut off the name, and the bot enchanted for less than was asked, without a word.
 */
function beyondMaxLevel(asked: readonly string[], data: GameData): string | null {
    for (const raw of asked) {
        const level = levelAsked(raw);
        const name = enchantmentName(raw);
        const max = data.enchantments?.().find(entry => entry.name === name)?.max;
        if (level === undefined || max === undefined || level <= max) continue;
        return `${name} goes no higher than ${ROMAN[max] ?? max} in the game: ${name} ${ROMAN[level] ?? level} does not exist. Send no task. Tell the player so, and ask whether ${name} ${ROMAN[max] ?? max}, the best there is, will do.`;
    }
    return null;
}

/**
 * What a farm by luck could be quicker with, said with the time it takes: a blade with looting makes a creature drop what
 * it drops by luck more often. When the bot's blade has less than the most there is, the player is asked whether to try
 * for it first (a table gives it by luck, a book at an anvil for sure), or to go with what the bot has: theirs to say.
 */
function lootingNote(item: ItemName, count: number, context: ValidationContext): string {
    const { data, world } = context;
    const know = knowledgeOf(data);
    const mob = Object.entries(know.mobs).find(([, entry]) => entry.looting?.[item] !== undefined);
    if (!mob) return '';
    const [kind, entry] = mob;
    const max = data.enchantments?.().find(enchantment => enchantment.name === LOOTING)?.max ?? 3;
    const blades = (world.gear?.() ?? []).filter(gear => /_(sword|axe)$/.test(gear.item));
    const has = lootingCarried(context);
    const kills = (level: number) => Math.ceil(count / (dropChance(entry, item, level) ?? 1));
    const minutes = (level: number) => Math.round((kills(level) * KILL_SECONDS) / 60);
    const mine = has > 0 ? `my blade has ${LOOTING} ${ROMAN[has] ?? has}` : `my blade has no ${LOOTING}`;
    const toKill = (level: number) => `about ${kills(level)} ${kind.replaceAll('_', ' ')}s to kill (${minutes(level)} minutes)`;
    if (has >= max) return ` For ${count}, ${mine}, the most there is: ${toKill(has)}.`;
    const blade = blades.map(gear => gear.item).find(name => name.endsWith('_sword')) ?? 'iron_sword';
    // What the player answers decides it: the enchanting proposed here waits for their word (pendingLooting).
    context.searches?.offered(LOOTING_ASKED);
    return ` For ${count}, as it is (${mine}): ${toKill(has)}; with ${LOOTING} ${ROMAN[max] ?? max} on my blade, ${toKill(max)}. Ask the player whether to try to get ${LOOTING} first: at an enchanting table it comes by luck, from I to ${ROMAN[max] ?? max} ({"type":"enchant","item":"${blade}","count":1,"enchantments":["${LOOTING}"],"level":30,"spend":3}), or from an enchanted book of it at an anvil, carried or bought from a librarian ({"type":"combine","item":"${blade}","with":"enchanted_book","enchantments":["${LOOTING}"]}); or to go with what I have.`;
}

/** An enchantment as the game names it: "Fire Aspect II" is fire_aspect. */
const enchantmentName = (name: string): string =>
    name.trim().toLowerCase().replace(/^minecraft:/, '').replace(/[\s-]+/g, '_').replace(/_(\d+|i{1,3}|iv|v)$/, '');

function unobtainable(item: ItemName, lacking: ItemName, context: ValidationContext): string {
    const { data } = context;
    const start = `I have no way to obtain "${item}"`;
    // A small model reaches for spawn eggs when it wants animals: point it at the live ones.
    const hatched = /^(.+)_spawn_egg$/.exec(item)?.[1];
    const kept = hatched ? livestockNamed(hatched) : undefined;
    if (kept) {
        // What leading them will take is said now, or the next answer is refused for it in turn.
        const before = herdProblems(kept, 'pen.center', context);
        return `${start}: spawn eggs cannot be had in survival. Living ${several(kept.mob)} are found around and led to a place with {"type":"herd","animal":"${kept.mob}","count":...,"to":...}, which also breeds them there when there are not enough.${before.length > 0 ? ` For it: ${before.join(' ')}` : ''}`;
    }
    // A pattern that is there to produce it: the way to get it exists, under another task.
    for (const pattern of context.patterns?.values() ?? []) {
        const makes = pattern.steps.some(step => isScript(step) && 'has' in step.ensures && step.ensures.has === item);
        if (makes) return `${start} with "obtain", but the pattern "${pattern.name}" gets it: use {"type":"do","pattern":"${pattern.name}",...} instead.`;
    }
    // The game's own name of a map: the ones a cartographer sells go by where they lead (charts.ts).
    if (item === 'filled_map') {
        const maps = EXPLORER_MAP_NAMES.map(map => `${map} (to a ${EXPLORER_MAPS[map].structure}, sold by a cartographer of ${EXPLORER_MAPS[map].level} level)`).join(', ');
        return `${start}: a filled_map of my own is drawn as I walk, and the maps villagers sell are named by where they lead: ${maps}. Ask for the one the player means by that name.`;
    }
    // A block of the ground that never ends up in the bags as such: mining it gives something else.
    const gives = data.isBlock(item) ? data.itemNames().filter(other => other !== item && data.blockSources(other).some(source => source.block === item)) : [];
    if (gives.length > 0) {
        return `${start}: it is a block in the ground, and mining it gives ${gives.join(' or ')}, not the block. Do not ask for what a thing is made of: ask for the finished thing the player wants (the tool, the armor, the ingot), in one "obtain", and the mining and smelting are worked out for you.`;
    }
    // What a villager sells, with none of its trade in sight (a purchase is only planned beside the seller).
    const seller = knowledgeOf(data).entityUses.find(use => use.inSight && (use.gives[lacking] ?? 0) > 0);
    if (seller) {
        const of = lacking === item ? 'it' : `"${lacking}", which it needs`;
        const besides = Object.entries(seller.takes).filter(([paid]) => paid !== 'emerald').map(([paid, many]) => ` and ${many} ${paid}`).join('');
        return `${start} here: a ${seller.on} villager sells ${of}, for about ${seller.takes.emerald ?? '?'} emeralds${besides}, and I see none around. Send no task: tell the player, who may take me to a village or bring me beside one.`;
    }
    // What a boss or a creature of a far structure gives (a shulker's shell, the wither's star): a quest, told as one.
    const quest = questFor(item) ?? questFor(lacking);
    if (quest) return onAQuest(item, quest, context);
    // What lies in the chests of a structure: the player gives it, or shows the chest.
    const where = knowledgeOf(data).looted?.[lacking];
    if (where !== undefined) {
        const of = lacking === item ? 'it' : `"${lacking}", which it needs`;
        const copied = lacking.endsWith('_smithing_template') ? ' (and copy the template with diamonds)' : '';
        return `${start} yet: ${of} is only found in ${where}, and I carry none. Send no task: tell the player so; once they give me one, or show me a chest that holds one, I can make it${copied}.`;
    }
    if (lacking !== item) {
        return `${start}: it needs "${lacking}", which does not come from crafting, mining, hunting or smelting. Asking for "${lacking}" will not work either: tell the player it cannot be done.`;
    }
    return `${start}: it does not come from crafting, mining, hunting or smelting (it may come from trading, looting or another dimension). Asking for what it is made of will not work either: tell the player it cannot be done.`;
}

/** What a plan does away from where the bot stands: a step with one of them is no step to start right here. */
const AFAR: ReadonlySet<string> = new Set(['explore', 'prospect', 'move', 'cross', 'delve', 'fill']);

/**
 * What getting a boss's loot takes, said as a player would to a friend: the steps, why it is long and why it is dangerous alone,
 * and the steps the bot can start with, offered and sent only on the player's word. "It cannot be done" was all it said before,
 * of a quest a human player beside them would have laid out.
 */
function onAQuest(item: ItemName, quest: Quest, context: ValidationContext, count = 1): string {
    const what = item === quest.item || item.includes(' ') ? item : `${item} (it takes ${quest.item})`;
    // Told, the quest's steps wait for the player's word only: a "locate" of its structure sent after the yes was refused for a
    // quest not offered yet, and the bot answered the yes with "it is a quest".
    context.searches?.offered(`quest:${quest.item}`);
    // The steps the bot can do are marked in the list, and their tasks written apart, for the turn after the player's yes: written
    // as steps to send, a small model sent one at once, before the player had said a word (a shulker box answered with a walk to
    // the End, refused in turn, then "I cannot"); left out, the yes was answered with a structure of its own guessing.
    const located = context.seed?.kinds() ?? [];
    // Without the seed, an explorer map carried shows where its structure lies: the walk there follows it (headForHabitat).
    const charted = (structure: string) => !located.includes(structure) && context.world.charted(structure) !== null;
    // A step of gathering that what the bot carries already covers (the skulls handed over) is said done, and not offered again.
    const inventory = context.world.inventory();
    const { dimension } = context.world.whereabouts();
    const at = context.world.position();
    const outer = dimension === END_PORTAL.to && Math.hypot(at.x, at.z) >= END_VOID.island;
    // The structure the creature lives in, in sight (a mansion's planks, the tuff of trial chambers): finding it is behind. Told
    // "find a woodland mansion, thousands of blocks away" at its door, the player heard the bot was lost.
    const dwelling = SCARCE.find(entry => entry.kind === quest.from)?.habitat;
    const atDwelling = dwelling?.structure !== undefined && dwelling.builtOf !== undefined && context.world.nearestBlock(dwelling.builtOf) !== null;
    const done = (step: QuestStep) => {
        if (atDwelling && step.structure === dwelling?.structure && step.task === undefined) return true;
        if (step.behind === 'the_end' && dimension === END_PORTAL.to) return true;
        if (step.behind === 'outer_end' && outer) return true;
        const obtain = step.task ? /"type":"obtain","item":"([a-z_]+)","count":(\d+)/.exec(step.task) : null;
        return obtain !== null && (inventory[obtain[1]!] ?? 0) >= Number(obtain[2]);
    };
    const task = (step: QuestStep) => (done(step) || (step.orElse && !here(step)) ? undefined : (step.task?.replace('{count}', String(count)) ?? (step.structure && located.includes(step.structure) ? `{"type":"locate","what":"${step.structure}","go":true,"y":null}` : undefined)));
    // Left out of the steps told: listed as done, a small model still told the player of the Nether trip for skulls it carried, and
    // answered the yes with a portal.
    const carried = quest.steps.filter(done).flatMap(step => /"item":"([a-z_]+)"/.exec(step.task ?? '')?.[1] ?? []);
    // The step that gets the thing itself, when the plan starts it right where the bot stands (a raid: villagers about, the bottle
    // carried), says so: told only that it could do it, a small model answered the yes with a village to look for, in the village.
    let startsHere: boolean | undefined;
    const here = (step: QuestStep) => {
        const obtain = step.task ? /"type":"obtain","item":"([a-z_]+)"/.exec(step.task) : null;
        if (obtain?.[1] !== quest.item) return false;
        if (startsHere === undefined) {
            const { result } = dryRun(has([quest.item], count), context.world, context.data, false, context.containers);
            startsHere = result.ok && !result.actions.some(action => AFAR.has(action.op));
        }
        return startsHere;
    };
    // Where that step starts right here, the plan from here gets the thing, and every step before it is no step any more: the
    // structure it is done in is where the bot stands (in trial chambers, a heavy core asked for was answered with a locate of the
    // chambers), and another way to it is no way the player needs to hear of (a totem, the raid at hand, offered beside a far
    // search of a mansion: both tasks were sent on the yes).
    const reached = quest.steps.findIndex(step => !done(step) && here(step));
    const left = quest.steps.filter((step, index) => !done(step) && !(index < reached));
    const next = (step: QuestStep) => quest.steps[quest.steps.indexOf(step) + 1];
    const byNext = (step: QuestStep) => step.foundByNext === true && task(step) === undefined && next(step) !== undefined && task(next(step)!) !== undefined;
    const mark = (step: QuestStep) => (byNext(step) ? " (I can do this step: the next step's task looks for it)" : task(step) === undefined ? '' : here(step) ? ' (I can do this step right here, now)' : ' (I can do this step)');
    const steps = left.map((step, index) => `${index + 1}) ${step.says}${mark(step)}`).join('; ') + (carried.length > 0 ? ` (I already carry the ${carried.join(' and the ')} it takes)` : '');
    const tasks = left.flatMap(step => task(step) ?? []);
    const later = tasks.length > 0 ? ` Offer to start with the steps I can do. Only in a later turn, once the player has answered yes, the tasks for them are: ${tasks.join(', ')}.` : '';
    // Another quest the player was told of and has answered since: a yes to it, misread by a small model as some other quest's
    // step (a trident's drowned taken for an ocean monument, a sponge's), is pointed back to the tasks offered for it.
    const answered = QUESTS.filter(other => other !== quest && context.searches?.agreed(`quest:${other.item}`) && other.steps.some(step => step.task !== undefined));
    const theirs = answered.map(other => `${other.item}: ${other.steps.flatMap(step => (step.orElse ? [] : (step.task?.replace('{count}', '1') ?? []))).join(', ')}`).join('; ');
    const before = answered.length > 0 ? ` But first: the player was told of another quest before and has answered since (${theirs}). If their words agree to that one, send its task instead of all this.` : '';
    // The way there behind, what made it long may be behind too (the twelve eyes of a trip to the End, the bot in the End).
    const there = quest.steps.some(step => step.behind !== undefined && done(step));
    const long = there && quest.longThere !== undefined ? quest.longThere : quest.long;
    const why = long === null ? `It is dangerous for me alone (${quest.danger})` : `It is long (${long}) and dangerous for me alone (${quest.danger})`;
    const told = long === null ? 'that it is dangerous for me alone' : 'that it is long and dangerous for me alone';
    // A structure the seed does not place is a search for next to nothing: the player hears it before saying yes, and how to do better.
    const blind = left.find(step => step.blind !== undefined && step.structure !== undefined && !located.includes(step.structure) && !charted(step.structure))?.blind;
    // What a cartographer sells leads there as well as the seed does: the player hears of it, or that the map carried shows the way.
    const unplaced = left.find(step => step.structure !== undefined && !located.includes(step.structure))?.structure;
    const chart = unplaced === undefined ? undefined : mapTo(unplaced);
    const map = chart === undefined || unplaced === undefined ? '' : charted(unplaced) ? ` The ${chart} I carry shows where the ${unplaced} lies, and I will follow it: say so.` : ` A ${chart} would show me where the ${unplaced} lies: a cartographer villager of ${EXPLORER_MAPS[chart].level} level sells one for ${EXPLORER_MAPS[chart].emeralds} emeralds and a ${MAP_BOUGHT_WITH}; say so${blind === undefined ? '' : ', beside the seed tools'}.`;
    const odds = blind === undefined ? map : ` And ${blind}: say so plainly, and that they can turn the seed tools on in the interface (seed_tools, and the seed of the world in world_seed) for me to know where it lies.${map}`;
    return `Getting ${what} is a quest, not a gathering: ${quest.item} comes from the ${quest.from}. It takes: ${steps}. ${why}. Send no task at all in this turn: answer in words. Tell the player in a few words what the quest takes and ${told}${blind !== undefined ? ' (and my poor chances)' : ''}, and ask whether they come along or would rather get the ${quest.item} themselves and give it to me.${odds}${later}${before}`;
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
    const spot = knownSpot(where, context);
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

/** Where a build was asked for, when that is known before going there. */
function knownSpot(where: BuildLocation, context: ValidationContext): Position | null | undefined {
    const { world } = context;
    return where.kind === 'here' ? world.position() : where.kind === 'player' ? world.playerPosition(where.player) : where.kind === 'place' ? context.placeAt?.(where.place) : where.kind === 'block' ? world.nearestBlock(where.blocks) : null;
}

/**
 * Building right on a spot removes what stands there, and what stands there may be what was
 * just planted: a field, a square of saplings. Nobody means that by "a bit further": it is
 * refused, and the nearest clear spot offered instead.
 */
function plantedProblem(tasks: readonly Task[], request: Extract<TaskRequest, { type: 'do' }>, context: ValidationContext): string | null {
    const { world } = context;
    const first = tasks.find(task => task.type === 'build' && task.site?.exact === true && task.site.footprint !== undefined);
    if (first?.type !== 'build' || !first.site?.footprint) return null;
    const spot = knownSpot(first.where, context);
    if (!spot) return null;
    const frame = { origin: { x: Math.floor(spot.x), y: Math.floor(spot.y), z: Math.floor(spot.z) }, facing: request.direction ?? world.facing() };
    const { min, max } = first.site.footprint;
    const planted = new Set<string>();
    for (let right = min[0]; right <= max[0]; right++) {
        for (let forward = min[2]; forward <= max[2]; forward++) {
            for (let up = 0; up <= Math.max(max[1], 1); up++) {
                const crop = cropOfBlock(world.blockAt(toWorld(frame, right, up, forward)) ?? '');
                if (crop) planted.add(crop.block);
            }
        }
    }
    if (planted.size === 0) return null;
    return `Building "${request.pattern}" right there ("site":"exact") would tear out what is planted there (${[...planted].join(', ')}). Leave "site" null: it then goes on the nearest clear spot beside it. Keep "exact" only if the player asked for what is planted there to be replaced.`;
}

/**
 * What the place itself refuses, seen before anything is promised rather than once the task is
 * on: no ground to build on (water every way), or daylight where what is planted only holds in
 * the dark. Only for a spot known now, and laid out as the engine will lay it out.
 */
function placeProblem(tasks: readonly Task[], request: Extract<TaskRequest, { type: 'do' }>, context: ValidationContext): string | null {
    const { world, data } = context;
    const first = tasks.find(task => task.type === 'build' && task.site?.footprint !== undefined);
    if (first?.type !== 'build' || !first.site?.footprint || first.site.exact) return null;
    const spot = knownSpot(first.where, context);
    if (!spot) return null;
    const facing = request.direction ?? world.facing();
    const start = { x: Math.floor(spot.x), y: Math.floor(spot.y), z: Math.floor(spot.z) };
    const origin = chooseSite({ blockAt: position => world.blockAt(position), isWalkThrough: block => data.isWalkThrough(block) }, start, facing, first.site.footprint);
    if (origin === null) return `There is no ground to put "${request.pattern}" on around there: it is water every way. Send no task for it; tell the player it has to be asked for from dry land.`;
    if (first.block && first.shape.kind !== 'space' && knowledgeOf(data).dim[first.block]) {
        const cells = shapeCells(first.shape, { origin, facing }, first.block, data.isWalkThrough(first.block));
        const { result } = dryRun(all(cells.map(planned => ({ kind: 'block' as const, at: { x: planned.x, y: planned.y, z: planned.z }, blocks: planned.accept ?? [planned.block] }))), world, data, false, context.containers);
        if (!result.ok && result.stuck.kind === 'dim') return `It is too bright there for ${first.block}: it only holds in the dark (a cave, a room with no torch close by) or on podzol or mycelium. Send no task for it; tell the player.`;
    }
    return null;
}

/** A pattern asked for by name: the tasks it stands for. */
function resolvePattern(request: Extract<TaskRequest, { type: 'do' }>, context: ValidationContext): { readonly tasks: readonly Task[]; readonly left: readonly LeftOut[] } | string {
    const library = context.patterns ?? new Map<string, Pattern>();
    const name = request.pattern.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const pattern = library.get(name);
    if (!pattern) return `I know no pattern called "${request.pattern}". Patterns: ${library.size > 0 ? [...library.keys()].join(', ') : 'none yet'}.`;
    // What the pattern cannot do without and the call does not give: the player is asked, nothing is made up.
    const missing = missingParams(pattern, request.args);
    if (missing.length > 0) {
        const wanted = missing.map(param => {
            const { doc } = pattern.params![param]!;
            return `"${param}" (${doc ? `${doc.replace(/\.$/, '')}: ` : ''}${rangeOf(pattern.params![param]!)})`;
        });
        return `"${name}" has no usual value for ${wanted.join(' and ')}. If the player said it, write it in "args". If they did not, send no "${name}" task now: ask them for it in "reply", and send the task once they have answered.`;
    }
    const expansion = expand(pattern, request.args, {
        data: context.data,
        library,
        at: request.at,
        direction: request.direction,
        // Every step goes through the check a task of a turn goes through, dry run included.
        resolve: (step, places) => resolveTask(step, { ...context, knownPlaces: [...context.knownPlaces, ...places] }),
        carried: item => (context.world.inventory()[item] ?? 0) > 0 || (context.world.worn()[item] ?? 0) > 0,
        ...(request.site === 'exact' ? { exact: true } : {}),
        ...(request.terrain ? { terrain: request.terrain } : {}),
    });
    if (expansion.ok) {
        const problem = clearingProblem(expansion.tasks, request, context) ?? plantedProblem(expansion.tasks, request, context) ?? placeProblem(expansion.tasks, request, context);
        return problem ?? { tasks: expansion.tasks, left: expansion.left };
    }
    // Wrong arguments are the caller's doing; anything else is the pattern's.
    return expansion.errors.map(error => (error.path === '/args' ? error.message : `"${name}" cannot be done here (${error.path}): ${error.message}`)).join(' ');
}

/** A creature by the name the model gives it: "the dragon", "Zombies", "ender dragon". Null when the bot knows no such creature. */
function mobNamed(name: string, context: ValidationContext): string | null {
    const known = [...new Set([...Object.keys(MENACES), ...Object.keys(knowledgeOf(context.data).mobs)])];
    const wanted = name.trim().toLowerCase().replace(/^(the|a|an|le|la|les|l')\s*/, '').replace(/[\s-]+/g, '_');
    for (const word of [wanted, wanted.replace(/s$/, ''), wanted.replace(/es$/, '')]) {
        if (known.includes(word)) return word;
        // "dragon" is the ender_dragon: a word that ends exactly one kind is that kind.
        const ending = known.filter(kind => kind.endsWith(`_${word}`) || kind.replaceAll('_', '') === word);
        if (ending.length === 1) return ending[0]!;
    }
    return null;
}

/** Kill creatures of a kind, for the kill itself: checked like any task, the way to a creature that lives in a world of its own included. */
/** Every block of a creature's shape is carried: four soul sand and three skulls for the wither. */
function carriesShape(shape: SummonShape, inventory: Readonly<Record<string, number>>): boolean {
    const needed = new Map<string, { blocks: readonly string[]; count: number }>();
    for (const cell of shape.cells) needed.set(cell.blocks.join('|'), { blocks: cell.blocks, count: (needed.get(cell.blocks.join('|'))?.count ?? 0) + 1 });
    return [...needed.values()].every(({ blocks, count }) => blocks.reduce((sum, block) => sum + (inventory[block] ?? 0), 0) >= count);
}

/** How far a creature built out of blocks (the wither) counts as there already, to be fought rather than built. */
const SUMMON_SIGHT = 48;

function resolveKill(request: Extract<PlainRequest, { type: 'kill' }>, context: ValidationContext): Task | string {
    const { world, data } = context;
    const mob = mobNamed(request.mob, context);
    if (mob === null) return `"${request.mob}" is no creature I know how to fight. For what an animal drops (leather, wool, meat), send "obtain" with the item instead.`;
    if (request.count !== null && request.count < 1) return 'count for "kill" must be at least 1.';
    const count = request.count ?? 1;
    const { lair } = menaceOf(mob);
    const name = mob.replaceAll('_', ' ');
    const asIs = request.as_is === true;
    const risky = request.risky === true;
    if (risky && context.risks && !context.risks.told(mob)) {
        return `"risky" is true only once a TASK BLOCKED told of a risk this fight runs and the player then said to take it; none was told yet. Send the "kill" again with "risky" false (a player who says to go with what you carry means "as_is").`;
    }
    // A creature farmed for what it drops by luck (a wither skeleton's skull): asked to kill some, the model most often meant the
    // drop (seen: "farm wither skeleton skulls, I need 3" sent as a kill of three). A kill does not wait for the drop, an
    // "obtain" does: said once, and the kill taken once the player has spoken since.
    const luck = Object.keys(knowledgeOf(data).mobs[mob]?.looting ?? {})[0];
    if (luck !== undefined && context.searches && !context.searches.agreed(`kill:${mob}`)) {
        context.searches.offered(`kill:${mob}`);
        // A count of kills as many as a drop takes is the kills told to the player (120 for three skulls), not the drops wanted:
        // copied as it was, it became an "obtain" of 120 skulls. A small model follows a task written out, not one to fill in.
        const chance = knowledgeOf(data).mobs[mob]?.drops[luck] ?? 1;
        const drops = count * chance >= 1 ? Math.round(count * chance) : count;
        return `Send {"type":"obtain","item":"${luck}","count":${drops}} instead of this "kill": it hunts ${name}s until ${drops} ${luck} have dropped, where a "kill" stops at ${count} dead ${name}s, most often with no ${luck} (one kill in ${Math.round(1 / chance)} drops one). Send the "kill" only if the player said they want the ${name}s dead and nothing else.`;
    }
    // A creature built out of blocks (the wither), none in sight: a quest, told before anything is tried, its blocks carried or not.
    // Without them, a dry run would send the bot off on the long farm of skulls without a word; with them, building it wakes a fight
    // a bot alone in iron does not survive (it died in every try), and the blast as it wakes hurts whoever stands by: the player
    // says they come along first.
    const shape = knowledgeOf(data).summoned[mob];
    const summonQuest = shape ? QUESTS.find(quest => quest.from === mob) : undefined;
    if (shape && summonQuest && !world.threats(SUMMON_SIGHT).some(threat => threat.kind === mob) && !context.searches?.agreed(`quest:${summonQuest.item}`)) {
        return onAQuest(summonQuest.item, summonQuest, context);
    }
    const { result } = dryRun({ kind: 'slain', key: 'kill', mob, count, ...(asIs ? { asIs } : {}) }, world, data, false, context.containers, context.places, context.seed);
    if (result.ok) return { type: 'kill', mob, count, ...(asIs ? { asIs } : {}), ...(risky ? { risky } : {}) };
    const stuck = result.stuck;
    // A boss the bot cannot get to the fight of (the wither, called up from skulls) is most often asked for its loot: its quest is told.
    const quest = questFrom(mob);
    if (quest) return onAQuest(quest.item, quest, context);
    if (stuck.kind === 'in' && lair === END_PORTAL.to) return `The ${name} lives in the End. ${noWayToTheEnd(stuck, context)}`;
    // No blade good enough, nor a way to one: the fight is not proposed at all (operators.ts, slay).
    if (stuck.kind === 'slain' || (stuck.kind === 'has' && stuck.items.some(item => item.endsWith('_sword')))) {
        return `The ${name} is not fought with less than an iron sword, and I have none nor the iron for one. Send no task: tell the player, and ask for the sword or the iron, or whether to go as I am.`;
    }
    // What is carried into its lair (threats.ts) and that the bot has no way to get: the player is asked for it.
    const provision = stuck.kind === 'has' ? menaceOf(mob).provisions?.find(({ items }) => items !== 'food' && items.some(item => stuck.items.includes(item))) : undefined;
    if (provision && provision.items !== 'food') {
        return `Before going to fight the ${name}, I carry ${provision.count} ${provision.items[0]!.replaceAll('_', ' ')} and I see no way to get them. Send no task: tell the player, and ask for them, or whether to go as I am.`;
    }
    if (lair !== undefined && world.whereabouts().dimension !== lair) {
        const way = dryRun({ kind: 'in', dimension: lair }, world, data, false, context.containers, context.places, context.seed).result;
        if (!way.ok && lair === END_PORTAL.to) return `The ${name} lives in the End. ${noWayToTheEnd(way.stuck, context)}`;
    }
    if (stuck.kind === 'sees') return `I see no ${name} around, and it is not something I find by walking about. Send no task: tell the player, or kill it once one is in sight.`;
    return `I see no way to kill the ${name} from here (stuck on ${stuck.kind === 'has' ? stuck.items[0] : stuck.kind}). Send no task: tell the player.`;
}

/**
 * Tame creatures: one to ride or to carry (MOUNTS), a chest only on one that carries, the saddle within reach of the plan; or a pet
 * (PETS), fed until it is tame, what it eats within reach of the plan.
 */
function resolveTame(request: Extract<PlainRequest, { type: 'tame' }>, context: ValidationContext): Task | string {
    const { world, data } = context;
    const wanted = request.animal.trim().toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[\s-]+/g, '_');
    const tameable = (word: string) => MOUNTS[word] !== undefined || PETS[word] !== undefined;
    const mob = [wanted, wanted.replace(/s$/, ''), wanted.replace(/es$/, '')].find(tameable);
    const kinds = [...Object.keys(MOUNTS), ...Object.keys(PETS)].join(', ');
    if (!mob) return `"${request.animal}" is not a creature I tame. I tame: ${kinds}.`;
    if (request.count !== null && request.count < 1) return 'count for "tame" must be at least 1.';
    const carriers = Object.entries(MOUNTS).filter(([, kind]) => kind.chest).map(([name]) => name);
    if (request.chest && !MOUNTS[mob]?.chest) return `A ${mob} carries no chest: ${carriers.join(', ')} do. Send "chest": false, or tame one of those.`;
    const count = request.count ?? 1;
    const chest = request.chest && MOUNTS[mob]?.chest === true;
    const { result } = dryRun({ kind: 'tamed', key: 'tame', mob, count, ...(chest ? { chest: true as const } : {}) }, world, data, false, context.containers, context.places, context.seed);
    if (result.ok) return { type: 'tame', mob, count, ...(chest ? { chest: true as const } : {}) };
    const stuck = result.stuck;
    const want = (stuck.kind === 'has' ? stuck.items[0] : undefined) ?? PETS[mob]?.food[0] ?? 'saddle';
    const how = PETS[mob] ? `is tamed with ${PETS[mob].food.map(food => food.replaceAll('_', ' ')).join(' or ')}` : `is ridden with ${want.replaceAll('_', ' ')}`;
    if (stuck.kind === 'has') return `A ${mob} ${how}, and I have none nor a way to get some. ${unobtainable(want, want, context)}`;
    if (stuck.kind === 'sees') return `I see no ${mob} around, and it is not something I find by walking about. Send no task: tell the player.`;
    return `I see no way to tame a ${mob} from here (stuck on ${stuck.kind}). Send no task: tell the player.`;
}

export function resolveTask(request: PlainRequest, context: ValidationContext): Task | Problem {
    const resolved = resolveRequest(request, context);
    return typeof resolved === 'string' ? { code: 'refused', message: resolved } : resolved;
}

function resolveRequest(request: PlainRequest, context: ValidationContext): Task | Reason {
    const { data, world, player } = context;
    switch (request.type) {
        case 'obtain': {
            // A whole armor is four things to get, each its own "obtain": the planner counts one kind of thing at a time.
            const pieces = armorPieces(request.item);
            if (pieces) return `"${request.item}" is not one item but four pieces: send one "obtain" for each, count 1: ${pieces.map(piece => `"${piece}"`).join(', ')}.`;
            // Something to eat, whatever it is: what the engine counts as a meal (knowledge.ts), raw meat that cooks into one included.
            const resolved = MEALS.has(request.item.trim().toLowerCase()) ? { ok: true as const, items: knowledgeOf(data).meals } : resolveItem(request.item, data);
            if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
            const first = resolved.items[0];
            if (first === undefined) return unknownItem(request.item, []);
            if (request.count !== null && request.count < 1) return `count for "${request.item}" must be at least 1.`;
            const count = request.count ?? defaultCount(first, data);
            // What a quest the player just agreed to takes, carried already, is no step of it: the yes was meant for the quest's own
            // task. Told to "start by drinking the bottle", a small model answered the yes with an obtain of the bottle it carried.
            const carried = world.inventory()[first] ?? 0;
            const meant = carried >= count ? QUESTS.find(quest => quest.item !== first && context.searches?.agreed(`quest:${quest.item}`) && quest.steps.some(step => step.task !== undefined && step.says.includes(first))) : undefined;
            if (meant) {
                const step = meant.steps.find(candidate => candidate.task !== undefined && candidate.says.includes(first))!;
                return `I already carry ${carried} ${first}: an "obtain" of it does nothing. The player agreed to the quest for ${meant.item}, and its step with the ${first} is done by this task, which uses it: ${step.task!.replace('{count}', '1')}. Send that task instead.`;
            }
            // Dry run: is there any way at all to produce this? It says nothing about
            // whether the resource exists nearby, only the executor finds that out.
            const { result } = dryRun(has(resolved.items, count), world, data, false, context.containers);
            // A quest agreed to is a far search agreed to: what it is done at, out of sight (trial chambers without the seed), is
            // looked for far and wide. Sent as an "obtain", the engine ended it at once, blocked as scarce.
            if (!result.ok && context.searches?.agreed(`quest:${first}`) && dryRun(has(resolved.items, count), world, data, true, context.containers).result.ok) return { type: 'search', items: resolved.items, count };
            if (!result.ok) {
                const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
                if (obstacle) return standsInTheWay(first, obstacle, context, false, count);
                const here = world.whereabouts().dimension;
                if (result.stuck.kind === 'sees' && result.stuck.what.every(kind => !foundIn(here, kind))) return notInThisWorld(first, result.stuck.what, here, context);
                const lacking = result.stuck.kind === 'has' ? (result.stuck.items[0] ?? first) : first;
                // A quest the player agreed to, whose step cannot start here: what it lacks is said, not the quest told again.
                const agreed = questFor(first);
                if (agreed && context.searches?.agreed(`quest:${agreed.item}`)) {
                    const what = result.stuck.kind === 'sees' ? `${result.stuck.what.join(' or ')} in sight` : lacking;
                    return `The player agreed to the quest for ${first}, but I cannot start it from here: it needs ${what}. Send no task: tell the player what it needs, and that they can give it to me or take me there.`;
                }
                return unobtainable(first, lacking, context);
            }
            // What only luck gives, slowly (a treasure fished for): the player is told how long first, and agrees.
            const slow = slowPart(result.actions, knowledgeOf(data), lootingCarried(context));
            if (slow && context.searches && !context.searches.agreed(`long:${first}`)) {
                context.searches.offered(`long:${first}`);
                return `The player has not agreed yet: ${count} ${first} takes a long time, about ${slow.minutes} minutes in all of ${slow.how} (${slow.item}), and luck may make it longer.${lootingNote(slow.item, count, context)} Send no task. Tell the player how long it takes and ask whether to go ahead; send the "obtain" again only once they have answered yes.`;
            }
            // What only a fight called on purpose gives (a raid for its evoker's totem, ominous trial chambers for a heavy core, the
            // dragon's way for its breath): told as its quest first, sent on the player's yes.
            const quest = questFor(first);
            if (quest && result.actions.some(action => action.op === 'raid' || action.op === 'trial' || action.op === 'bottle' || action.op === 'loose') && !context.searches?.agreed(`quest:${quest.item}`)) return onAQuest(first, quest, context, count);
            return { type: 'obtain', items: resolved.items, count, ...(typeof request.trees === 'number' ? { trees: request.trees } : {}) };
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
            if (request.type === 'store') {
                const asked = request.into?.trim().toLowerCase().replaceAll(' ', '_') ?? '';
                let into: string | null = null;
                if (asked === 'ender' || asked === 'ender_chest') {
                    // Only one the bot knows: placed by it, or opened: there is no way to find one by looking.
                    const known = context.containers?.containers(world.whereabouts().dimension).some(record => record.block === 'ender_chest');
                    if (known === false) return 'I know no ender chest to put things in: one has to be placed first (a "build" of "ender_chest" if you carry one) or pointed at with "take". Say so, or send "into": null for an ordinary chest.';
                    into = 'ender';
                } else if (asked === 'player') {
                    if (!player) return 'store with "into":"player" needs a player at whose side the chest is, and nobody is talking to me.';
                    if (world.playerPosition(player) === null) return `${player} is not in sight, so "the chest at their side" is nowhere: name a place you know, or send "into": null.`;
                    into = 'player';
                } else if (asked.length > 0) {
                    const resolved = resolvePlace(request.into ?? '', context);
                    if (!resolved.ok) return resolved.error;
                    into = resolved.place;
                }
                return { type: 'store', items, count: request.count, into, player: player ?? null };
            }
            if (!player) return 'give needs a player to give to, and nobody is talking to me.';
            // What only drops by luck is farmed by an "obtain", with the time it takes told first: a "give" of more than is carried
            // would have farmed it on the way, the player never asked.
            const lucky = items === 'all' ? undefined : items.find(item => Object.values(knowledgeOf(data).mobs).some(mob => mob.looting?.[item] !== undefined));
            const carried = lucky === undefined ? 0 : (world.inventory()[lucky] ?? 0);
            if (lucky !== undefined && carried < (request.count ?? 1)) {
                return `I carry ${carried} ${lucky}. Send {"type":"obtain","item":"${lucky}","count":${(request.count ?? 1) - carried}} before the "give", alone in this turn: it says how long it takes.`;
            }
            return { type: 'give', items, count: request.count, player };
        }
        case 'come':
            return player ? { type: 'come', player } : 'come needs a player to go to, and nobody is talking to me.';
        case 'goto': {
            // Back where the bot died: the walk that picks up what still lies there (gone after five minutes, the walk is all there is).
            if (meansDeathSpot(request.place) && !resolvePlace(request.place, context).ok) {
                const death = context.lastDeath;
                if (!death) return 'I have not died, as far as I remember: there is no spot where I died to go back to. Send no task and say so.';
                if (death.dimension !== context.world.whereabouts().dimension) {
                    const { result } = dryRun({ kind: 'in', dimension: death.dimension }, context.world, context.data, false, context.containers, context.places, context.seed);
                    if (!result.ok) return `I died in ${death.dimension.replace(/^the_/, 'the ')}, and I know of no way there from here. Send no task: tell the player.`;
                    return { type: 'recover', at: death.at, dimension: death.dimension };
                }
                return { type: 'recover', at: death.at };
            }
            const world = WORLDS.get(placeKey(request.place));
            if (world !== undefined) {
                const name = world.replaceAll('_', ' ');
                if (context.world.whereabouts().dimension === world) return `I am already in ${name}. Send no task and say so.`;
                let { result } = dryRun({ kind: 'in', dimension: world }, context.world, context.data, false, context.containers, context.places, context.seed);
                // What the eyes of the End portal are made of may be scarce: once the player agreed to a search for it, the way there goes looking.
                let far = false;
                const scarce = result.ok ? null : obstacleTo(result.stuck, context.world, knowledgeOf(context.data));
                if (!result.ok && world === END_PORTAL.to && scarce?.kind === 'scarce' && context.searches?.agreed(scarce.rare.item)) {
                    const searched = dryRun({ kind: 'in', dimension: world }, context.world, context.data, true, context.containers, context.places, context.seed).result;
                    if (searched.ok) [result, far] = [searched, true];
                }
                if (!result.ok && world === END_PORTAL.to) return noWayToTheEnd(result.stuck, context);
                if (!result.ok && context.world.whereabouts().dimension === END_PORTAL.to) {
                    return world === END_PORTAL.from
                        ? 'The way out of the End is its exit portal, on the fountain in the middle of the island, and it only opens once the dragon is dead. Send no task: tell the player, and offer to kill the dragon first.'
                        : `From the End, the only way is back to the overworld, through the exit portal. Send no task: tell the player.`;
                }
                if (!result.ok) return `I know of no portal to ${name} that I can walk to from here (none in sight, none remembered in this world). Send no task: tell the player, and offer to build one if you were taught a pattern for it, or to be shown the way.`;
                return { type: 'travel', dimension: world, ...(far ? { far: true as const } : {}) };
            }
            const place = resolvePlace(request.place, context);
            return place.ok ? { type: 'goto', place: place.place } : place.error;
        }
        case 'mark': {
            const place = placeKey(request.place);
            if (place.length === 0) return 'mark needs a place name.';
            if (request.use && request.use.length > 0 && request.kind !== XP_FARM) return '"use" says how an xp farm is worked: it only goes with "kind":"xp_farm". Send the mark without it.';
            // How the player works the farm from that spot is theirs to tell, not to guess: a button pressed at the wrong time
            // kills the mobs where they stand, and a death by a machine drops no experience.
            if (request.kind === XP_FARM && request.use === undefined) {
                const who = context.player ?? 'the player';
                return `Before marking this xp farm, ask ${who} how they work it from that spot: whether something is pressed (a button, a lever) and when, how many seconds to wait, whether the mobs are struck by hand or with a sword. Then send the mark again with "use", those gestures in order, from {"do":"press"}, {"do":"wait","seconds":n} and {"do":"strike","with":"hand" or "blade"}; "use":[] when they only strike what comes down.`;
            }
            const kind = { ...(request.kind ? { kind: request.kind } : {}), ...(request.use ? { use: request.use } : {}) };
            if (request.at === null) return { type: 'mark', place, ...kind };
            const where = resolveDigLocation(request.at, context);
            if (typeof where === 'string') return where;
            switch (where.kind) {
                case 'here':
                    return { type: 'mark', place, ...kind };
                case 'spot':
                    return { type: 'mark', place, at: where.at, ...kind };
                case 'player': {
                    // Where they stand as they say it, not where they will have walked to by the time it is done.
                    const at = world.playerPosition(where.player);
                    return at ? { type: 'mark', place, at, ...kind } : `${where.player} is not in sight, so I cannot tell where they stand.`;
                }
                case 'place':
                    return { type: 'mark', place, of: where.place, ...kind };
                default:
                    return '"at" of a mark is null (where I stand), "player" (where the player stands), "hit" (the block the player hit last), coordinates "x y z" or a place I know.';
            }
        }
        case 'tend':
            return resolveTend(request.place, context);
        case 'check':
            return resolveCheck(request.place, context);
        case 'resume': {
            const numbered = context.numbered ?? [];
            const task = numbered.find(candidate => candidate.id === request.task);
            if (task) return task;
            const known = numbered.flatMap(candidate => (candidate.id === undefined ? [] : [`#${candidate.id} ${describeTask(candidate)}`]));
            return `There is no task #${request.task} in progress or put aside. ${known.length > 0 ? `Those there are: ${known.join('; ')}.` : 'There is none.'} Send no "resume" for it: send the task again in full, or ask the player what they mean.`;
        }
        case 'locate': {
            const seed = context.seed;
            // What the seed finds lies in the overworld or the nether: from the End, a stronghold is the way that led here.
            if (world.whereabouts().dimension === END_PORTAL.to) {
                return `I am in the End already: the seed finds nothing here, and the ${END_PORTAL.structure} is the way in, not a place of this world. What is done here is a "kill" of its dragon while it lives, an "obtain" of what lies here (its egg once it is dead), or a "goto" of the overworld to go home.`;
            }
            // A creature or what it gives is no structure: it is had with "obtain", which heads for where it lives by itself.
            const named = request.what.trim().toLowerCase().replace(/[\s-]+/g, '_');
            const rare = SCARCE.find(entry => named.includes(entry.kind) || named.includes(entry.item));
            if (rare && !(seed?.kinds() ?? []).includes(named)) return `"locate" finds structures from the seed, not ${rare.mob ? 'creatures' : 'blocks'}. For ${rare.item}, send {"type":"obtain","item":"${rare.item}","count":...} instead: it goes looking for ${rare.where} by itself.`;
            // A structure looked for for what lives in it (a fortress, for its wither skeletons): what lives there is had with "obtain",
            // which heads for it, or looks round it when the bot is there already. Seen: a fortress located for skulls, the bot in it.
            const dwellers = SCARCE.filter(entry => entry.habitat?.structure !== undefined && (entry.habitat.structure === named || entry.habitat.structure.endsWith(`_${named}`) || entry.habitat.structure.startsWith(`${named}_`)) && (entry.mob || !entry.habitat.builtOf?.includes(entry.kind)));
            // A structure the way to a boss's loot goes through (a mansion, for its evokers): the quest is told first, then the walk
            // to it waits for the player's word. Seen: a totem asked for, answered at once with a mansion located.
            const through = QUESTS.filter(entry => entry.steps.some(step => step.structure === named || step.structure?.endsWith(`_${named}`) || step.structure?.startsWith(`${named}_`)));
            // Several quests go through one structure (trial chambers: a breeze's rods, a heavy core): the one the player was told of
            // already is the one under way. None told, the model is asked which thing it is for: the first of the list was told
            // instead, a heavy core asked for answered with the breeze's quest.
            const toldOf = through.filter(entry => context.searches?.agreed(`quest:${entry.item}`) || context.searches?.told?.(`quest:${entry.item}`));
            const quest = toldOf.length === 1 ? toldOf[0] : through.length === 1 ? through[0] : undefined;
            if (!quest && through.length > 1 && !through.some(entry => seed && context.searches?.agreed(`quest:${entry.item}`))) {
                // Each task written whole: told to send an "obtain" of the one wanted, a small model sent the same locate twice more.
                const each = through.map(entry => `for ${entry.item}, {"type":"obtain","item":"${entry.item}","count":1}`).join('; ');
                return `Do not send "locate" for ${request.what}: they are the way to more than one thing, and the task is the thing itself. Send instead, ${each}. That task tells what it takes, the way there included. If the player's words do not say which, send no task and ask them.`;
            }
            // The quest agreed to and no seed to find the structure by: its tasks are what the yes is answered with. Told the quest
            // again, a small model answered the player's yes with the same locate, and the yes was lost.
            const agreedTasks = quest && !seed && context.searches?.agreed(`quest:${quest.item}`) ? quest.steps.flatMap(step => (step.orElse ? [] : (step.task?.replace('{count}', '1') ?? []))) : [];
            if (quest && agreedTasks.length > 0) {
                return `"locate" finds structures from the seed, and the seed tools are off. The player agreed to the quest for ${quest.item}: send its tasks instead: ${agreedTasks.join(', ')}.`;
            }
            if (quest && (!seed || (context.searches && !context.searches.agreed(`quest:${quest.item}`)))) {
                context.searches?.offered(`quest:${quest.item}`);
                const off = seed ? '' : ' The seed tools are off, so I cannot find it from the seed: they can turn them on in the interface (seed_tools, and the seed of the world in world_seed).';
                return `${onAQuest(quest.item, quest, context)}${off}`;
            }
            // A name made up round a boss (a "wither_summon_spawner", for its roses): what it gives is had with "obtain", whose quest says
            // what it takes. Told only that the seed was off, a small model said the roses could not be had.
            const words = named.split('_');
            const bossed = [...new Set(QUESTS.filter(entry => words.includes(entry.from) || named.includes(entry.item)).map(entry => entry.item))];
            const forBoss = bossed.length > 0 ? ` If it is for ${bossed.join(' or ')}, send {"type":"obtain","item":...,"count":...} of it instead: I tell what it takes.` : '';
            const forDwellers = (dwellers.length > 0 ? ` If it is for what lives there (${dwellers.map(entry => entry.item).join(', ')}), send {"type":"obtain","item":...,"count":...} of it instead: it goes there and looks round it by itself.` : '') + forBoss;
            // Nor any thing the player asked for: its "obtain" works out what it takes, the structure where it lies included, and says it.
            // Seen: a heavy core asked for in French ("noyau lourd" named heavy_core in the state), answered with a stronghold located,
            // then with words on the seed tools.
            const forThing = forDwellers === '' ? ' If the player asked for a thing, send {"type":"obtain","item":...,"count":...} of that thing instead: what it takes is worked out and told, the place where it lies included.' : '';
            if (!seed) return `The seed tools are off, so nothing can be found from the seed.${forDwellers}${forThing} Otherwise send no task; tell the player they can turn them on in the interface (seed_tools, and the seed of the world in world_seed).`;
            const kinds = seed.kinds();
            const wanted = request.what.trim().toLowerCase().replace(/[\s-]+/g, '_');
            // "monument" is "ocean_monument": a word that ends or starts exactly one kind is that kind.
            const matches = kinds.includes(wanted) ? [wanted] : kinds.filter(kind => kind.endsWith(`_${wanted}`) || kind.startsWith(`${wanted}_`));
            if (matches.length !== 1) return `"${request.what}" is not something the seed can find${matches.length > 1 ? ` (it could be ${matches.join(' or ')})` : ''}. It finds: ${kinds.join(', ')}.${forBoss} Send one of those, or send no task and say so.`;
            // The lowest and highest a block of the world can be.
            if (request.y !== null && (request.y < -64 || request.y > 319)) return `"y": ${request.y} is not a height of the world: between -64 and 319, or null to stay on the ground.`;
            return { type: 'locate', what: matches[0] ?? wanted, go: request.go || request.y !== null, y: request.y };
        }
        case 'take': {
            if (request.count !== null && request.count < 1) return 'count must be at least 1.';
            let items: readonly ItemName[] | null = null;
            if (request.item !== null && request.item.trim().length > 0) {
                const resolved = resolveItem(request.item, data);
                if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
                items = resolved.items;
            }
            let place: string | null = null;
            if (request.place !== null && request.place.trim().length > 0) {
                if (/^ender([ _]chest)?$/.test(request.place.trim().toLowerCase())) {
                    // The nearest ender chest in sight: opening one is how the bot comes to know it.
                    place = 'ender';
                } else if (request.place.trim().toLowerCase() === 'player') {
                    if (!player) return 'take with "place":"player" needs a player at whose side the chest is, and nobody is talking to me.';
                    if (world.playerPosition(player) === null) return `${player} is not in sight, so "the chest at their side" is nowhere: name a place you know, or send "place": null for the nearest chest.`;
                    place = 'player';
                } else {
                    const resolved = resolvePlace(request.place, context);
                    // A word that names no place ("nearest", "east") is the model asking for the chest next to it: say how.
                    if (!resolved.ok) return resolved.unknown ? `${resolved.error} For the chest nearest to you, send "place": null.` : resolved.error;
                    place = resolved.place;
                }
            }
            return { type: 'take', items, count: request.count, place, player: player ?? null };
        }
        case 'reserve': {
            const hasItem = request.item !== null && request.item.trim().length > 0;
            const hasPlace = request.place !== null && request.place.trim().length > 0;
            if (!hasItem && !hasPlace) return 'reserve needs an item, a place, or both: what may not be taken out of chests, or where.';
            let item: ItemName | null = null;
            if (hasItem) {
                const resolved = resolveItem(request.item ?? '', data);
                if (!resolved.ok) return unknownItem(request.item ?? '', resolved.suggestions);
                if (resolved.items.length > 1) return `reserve names one item exactly, and "${request.item}" stands for several (${resolved.items.slice(0, 4).join(', ')}...): send one reserve per item.`;
                item = resolved.items[0] ?? null;
            }
            let place: string | null = null;
            if (hasPlace) {
                if ((request.place ?? '').trim().toLowerCase() === 'player') {
                    if (!player) return 'reserve with "place":"player" needs a player at whose side the chest is, and nobody is talking to me.';
                    if (world.playerPosition(player) === null) return `${player} is not in sight, so "the chest at their side" is nowhere. If they spoke of an item ("the diamonds"), send it as "item" with "place": null; if of a chest, ask them to come to it.`;
                    place = 'player';
                } else {
                    const resolved = resolvePlace(request.place ?? '', context);
                    if (!resolved.ok) return resolved.error;
                    place = resolved.place;
                }
            }
            return { type: 'reserve', item, place, allowed: request.allowed, player: player ?? null };
        }
        case 'explore':
            return { type: 'explore' };
        case 'pet': {
            const wanted = (request.animal ?? '').trim().toLowerCase().replace(/^(the|a|an|my|your)\s+/, '').replace(/[\s-]+/g, '_');
            const mob = wanted.length === 0 || /^(pets?|all|animals?)$/.test(wanted) ? null : [wanted, wanted.replace(/s$/, '')].find(word => PETS[word] !== undefined);
            if (mob === undefined) return `"${request.animal}" is not a pet: ${Object.keys(PETS).join(', ')} are, or null for all of mine.`;
            const mine = world.pets?.();
            if (mine && !mine.some(pet => mob === null || pet.mob === mob)) {
                return `I have no ${mob ?? 'pet'} of my own in sight${mine.length > 0 ? ` (mine here: ${[...new Set(mine.map(pet => pet.mob))].join(', ')})` : ''}. Send no task: tell the player.`;
            }
            return { type: 'pet', mob, sit: request.sit, player: player ?? null };
        }
        case 'sleep':
            // Only the overworld has nights to sleep through: elsewhere a bed blows up.
            if (request.when === 'now' && world.whereabouts().dimension !== 'overworld') return 'There is no sleeping outside the overworld: a bed blows up here. Tell the player so, with no task.';
            return { type: 'sleep', when: request.when };
        case 'breed': {
            const animal = livestockNamed(request.animal);
            if (!animal) return `"${request.animal}" is not an animal I know how to breed. I breed: ${LIVESTOCK.map(kept => kept.mob).join(', ')}.`;
            if (request.count !== null && request.count < 1) return `count for "breed" is a number of pairs, at least 1.`;
            // Where they are bred, settled here once and kept in the task: where an earlier task of this
            // turn leads them (they will be there by then), else a place known to hold a pair of them,
            // else around the bot. The engine counts them there, and nowhere else.
            const ledTo = context.herded?.get(animal.mob);
            const herded = ledTo !== undefined;
            const kept = ledTo ?? context.knownPlaces.find(name => {
                const at = context.placeAt?.(name);
                return at !== undefined && world.creatures(animal.mob, at, PEN_REACH).adults >= 2;
            });
            const { adults } = kept !== undefined && !herded ? world.creatures(animal.mob, context.placeAt?.(kept) ?? null, PEN_REACH) : world.creatures(animal.mob, null, HERD_RANGE);
            // As for the food: the task that brings them is said, to go before this one, rather than giving up on the breed.
            if (adults < 2 && !herded) return `Breeding takes two grown ${several(animal.mob)}, and I see ${adults} around. Add before this task {"type":"herd","animal":"${animal.mob}","count":2,"to":...}, which finds them around and leads them to a named place (a pen built with "do" has "pen.center"), and keep this task.`;
            const pairs = herded ? (request.count ?? 1) : Math.min(request.count ?? 1, Math.floor(adults / 2));
            const { result } = dryRun(has(animal.food, pairs * 2), world, data, false, context.containers);
            if (!result.ok) {
                const obstacle = obstacleTo(result.stuck, world, knowledgeOf(data));
                const food = animal.food[0] ?? '';
                if (!foodGrows(obstacle, context)) return obstacle ? `${several(animal.mob)} are fed with ${food} to breed. ${standsInTheWay(food, obstacle, context, true)}` : unobtainable(food, food, context);
            }
            return { type: 'breed', mob: animal.mob, pairs, ...(kept !== undefined ? { place: kept } : {}) };
        }
        case 'kill':
            return resolveKill(request, context);
        case 'enchant':
            return resolveEnchant(request, context);
        case 'combine':
            return resolveCombine(request, context);
        case 'tame':
            return resolveTame(request, context);
        case 'herd': {
            const animal = livestockNamed(request.animal);
            if (!animal) return `"${request.animal}" is not an animal I know how to lead. I lead: ${LIVESTOCK.map(kept => kept.mob).join(', ')}.`;
            if (request.count !== null && request.count < 1) return `count for "herd" must be at least 1.`;
            const problems = herdProblems(animal, request.to, context);
            const found = resolvePlace(request.to, context);
            if (!found.ok || problems.length > 0) return problems.join(' ');
            const place = found.place;
            context.herded?.set(animal.mob, place);
            return { type: 'herd', mob: animal.mob, count: request.count ?? 2, place };
        }
        case 'search': {
            const resolved = resolveItem(request.item, data);
            if (!resolved.ok) return unknownItem(request.item, resolved.suggestions);
            const first = resolved.items[0] ?? request.item;
            if (request.count !== null && request.count < 1) return `count for "${request.item}" must be at least 1.`;
            const rare = scarceBehind(resolved.items, knowledgeOf(data));
            if (!rare) {
                // Sent to "obtain" only when that can be done: a refusal that leads to another teaches nothing.
                const { result } = dryRun(has(resolved.items, 1), world, data, false, context.containers);
                if (!result.ok && !obstacleTo(result.stuck, world, knowledgeOf(data))) return unobtainable(first, result.stuck.kind === 'has' ? (result.stuck.items[0] ?? first) : first, context);
                return `"search" is only for what is not found around here and takes a long search far away. For "${first}", use {"type":"obtain","item":"${first}",...}.`;
            }
            const why = whyBeyond(rare, world.whereabouts().dimension);
            if (why !== undefined) return outOfReach(first, rare, why, lootingNote(rare.item, request.count ?? 1, context), context);
            // Never on the bot's own initiative: the player has to have been told, and to have answered. A quest agreed to is its
            // search agreed to: the quest told what it takes, the long search among it.
            const quested = questFor(rare.item);
            if (context.searches && !context.searches.agreed(rare.item) && !(quested && context.searches.agreed(`quest:${quested.item}`))) {
                context.searches.offered(rare.item);
                return `The player has not agreed to a search yet. ${rare.item} only comes from ${rare.where}: finding it means a long search, which I am not good at yet, and it can take a long time and find nothing.${lootingNote(rare.item, request.count ?? 1, context)} Send no task. Tell the player so and ask whether to go looking anyway; send "search" only once they have answered yes.`;
            }
            const count = request.count ?? defaultCount(first, data);
            const { result } = dryRun(has(resolved.items, count), world, data, true, context.containers);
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
            const origin = where.kind === 'here' ? world.position() : where.kind === 'player' ? world.playerPosition(where.player) : where.kind === 'place' ? (context.placeAt?.(where.place) ?? null) : where.kind === 'spot' ? where.at : null;
            if (origin) {
                const start = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) };
                const site = { origin: start, facing: request.direction ?? (where.kind === 'spot' ? where.facing : null) ?? world.facing() };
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

/**
 * Where the machine to keep running is: the player's spot when nothing is said, a block they hit, coordinates or a place known.
 * When it is in the loaded world, it is read at once, so that nothing is promised of a machine that is not there or cannot run.
 */
function resolveTend(place: string | null, context: ValidationContext): Task | string {
    const where = place === null ? (context.player ? ({ kind: 'player', player: context.player } as const) : ({ kind: 'here' } as const)) : resolveDigLocation(place, context);
    if (typeof where === 'string') return where;
    let at: Position | null;
    switch (where.kind) {
        case 'here':
            at = context.world.position();
            break;
        case 'spot':
            at = where.at;
            break;
        case 'player':
            at = context.world.playerPosition(where.player);
            if (!at) return `${where.player} is not in sight, so I cannot tell which machine they stand in. Send no task: ask them to come to it, or to name a place you know.`;
            break;
        case 'block':
            at = context.world.nearestBlock(where.blocks);
            if (!at) return `I see no ${where.blocks[0]} here. Send no task: ask the player to stand in the machine, or to hit a block of it.`;
            break;
        case 'place':
            return { type: 'tend', at: null, place: where.place };
    }
    const dimension = context.world.whereabouts().dimension;
    const view = machineView(context.world, context.data);
    if (view.blockAt(at) === null) return { type: 'tend', at, place: null };
    const machine = readMachine(view, at, dimension);
    if (!machine) return `There is nothing built at ${at.x} ${at.y} ${at.z}, only the ground. Send no task: ask the player to stand in the machine, or hit a block of it, and ask again.`;
    const stand = standFor(view, machine, context.world.simulationDistance?.() ?? SIMULATION_DEFAULT, dimension, at);
    if (!stand.ok && stand.why === 'too_wide') return `The machine there is ${stand.chunks} chunks across, and the server only keeps ${stand.most} running round one player (its simulation distance): from any one spot, a part of it would stand still. Send no task: tell the player.`;
    if (!stand.ok) return `There is nowhere round that machine to stand where it all runs: a farm of monsters wants a spot more than 24 blocks from its dark floors and within 128 of them, with ground to stand on. Send no task: tell the player, who may build a spot to wait on.`;
    return { type: 'tend', at, place: null };
}

/** How far from what the bot built the spot shown may be, for that to be what the player means. */
const CHECK_REACH = 16;

/**
 * What the bot built that the player means: the nearest of its records to the spot shown (where the player stands when nothing
 * is said, a block they hit, coordinates, a place known), in this world. Nothing built there is said, with what was built.
 */
function resolveCheck(place: string | null, context: ValidationContext): Task | string {
    const built = (context.built ?? []).filter(record => record.dimension === context.world.whereabouts().dimension && record.cells.length > 0);
    const listed = built.length === 0 ? 'I have built nothing that I remember the plan of.' : `What I built here: ${built.map(record => `the ${record.name} around ${centreOf(record.cells)}`).join('; ')}.`;
    if (built.length === 0) return `${listed} Send no task: tell the player that only what you built yourself can be looked over against its plan.`;
    const where = place === null ? (context.player ? ({ kind: 'player', player: context.player } as const) : ({ kind: 'here' } as const)) : resolveDigLocation(place, context);
    if (typeof where === 'string') return where;
    let at: Position | undefined;
    switch (where.kind) {
        case 'here':
            at = context.world.position();
            break;
        case 'spot':
            at = where.at;
            break;
        case 'player':
            // Out of sight, the player means what the bot built last.
            at = context.world.playerPosition(where.player) ?? undefined;
            if (!at) return { type: 'check', structure: built[built.length - 1]!.id, name: built[built.length - 1]!.name };
            break;
        case 'place':
            at = context.placeAt?.(where.place);
            if (!at) return `I do not know where ${where.place} is.`;
            break;
        case 'block':
            at = context.world.nearestBlock(where.blocks) ?? undefined;
            if (!at) return `I see no ${where.blocks[0]} here.`;
            break;
    }
    const spot = at!;
    const distance = (record: BuiltRecord) => Math.min(...record.cells.map(planned => Math.max(Math.abs(planned.x - spot.x), Math.abs(planned.y - spot.y), Math.abs(planned.z - spot.z))));
    const nearest = [...built].sort((a, b) => distance(a) - distance(b))[0]!;
    if (distance(nearest) > CHECK_REACH) return `I built nothing near ${Math.floor(spot.x)} ${Math.floor(spot.y)} ${Math.floor(spot.z)}. ${listed} Send no task: ask the player which one they mean, or to stand by it.`;
    return { type: 'check', structure: nearest.id, name: nearest.name };
}

const centreOf = (cells: readonly Position[]): string => {
    const mid = (pick: (cell: Position) => number) => Math.round(cells.reduce((sum, cell) => sum + pick(cell), 0) / cells.length);
    return `${mid(cell => cell.x)} ${mid(cell => cell.y)} ${mid(cell => cell.z)}`;
};

/** Check a turn against the game before anything is said or done. No LLM involved. */
/** Where a room or a build goes, when it names one spot whatever the bot does meanwhile: a block shown, coordinates, a place. */
function fixedSpot(task: Task): string | null {
    if (task.type !== 'dig' && task.type !== 'build') return null;
    const { where } = task;
    if (where.kind === 'spot') return `${where.at.x},${where.at.y},${where.at.z}`;
    if (where.kind === 'place') return `place:${where.place}`;
    return null;
}

/**
 * A room or a build sent again on the very spot of one in progress or put aside: a small model asked
 * to go on with something writes it anew, and a second room dug over the first is never what was meant.
 */
function sentAgain(tasks: readonly Task[], numbered: readonly Task[]): string | null {
    for (const task of tasks) {
        const spot = fixedSpot(task);
        if (spot === null) continue;
        const same = numbered.find(other => other.id !== undefined && other.type === task.type && fixedSpot(other) === spot);
        if (same) return `#${same.id} ${describeTask(same)} is already there, begun or waiting: sending it again would start another one over it. To go on with it, send {"type":"resume","task":${same.id}} in its place, and the rest of the answer as it was.`;
        // Something put at a mark of a pattern whose steps wait, put aside: the model asked to go on with a farm sent a torch at its
        // kill spot, said the farm was ready, and its lights, water and use were never done.
        const place = spot.startsWith('place:') ? spot.slice('place:'.length) : null;
        const part = place?.includes('.') ? place.slice(0, place.lastIndexOf('.')) : null;
        const steps = part ? numbered.filter(other => other.id !== undefined && other.purpose?.part === part) : [];
        if (steps.length > 0) {
            const resumes = steps.map(step => `{"type":"resume","task":${step.id}}`).join(', ');
            return `${place} is a mark of ${steps[0]!.purpose!.pattern}, whose steps are waiting, put aside: ${steps.map(step => `#${step.id} ${describeTask(step)}`).join('; ')}. To go on with it, send ${resumes} in its place, in that order, and the rest of the answer as it was.`;
        }
    }
    return null;
}

/**
 * A creature built out of blocks (the wither) drawn by the model as a "build": the shape it writes is most often wrong (three soul
 * sand in a row, the skulls in another frame), and the blocks it used up are no longer there for the creature. The "kill" builds it
 * itself, in its shape, on a spot clear of the player, and warns them: the build is refused for it, in a turn that kills it or while
 * every block of it is carried. A build of the waking block alone
 * (a wither's skull) is refused too: put down on soul sand, it is the wither.
 */
/**
 * What an "obtain" of the turn asks for that a creature leaves where `mob` kills it (a wither rose): that obtain builds `mob` and
 * fights it by itself. Undefined when the turn asks for none.
 */
function lootOfKiller(turn: Turn, mob: string, context: ValidationContext): string | undefined {
    const killedBy = knowledgeOf(context.data).killedBy;
    return turn.tasks.flatMap(task => (task.type === 'obtain' && typeof task.item === 'string' ? [task.item.trim().toLowerCase().replace(/[\s-]+/g, '_')] : [])).find(item => killedBy[item]?.by === mob);
}

/**
 * A "kill" of a creature beside the "obtain" of what it leaves where it kills (the wither, beside its roses): the obtain does both,
 * and the kill alone is told as another quest (its star). Seen: told to send the kill, a small model sent it with the roses, and was
 * refused the kill three times.
 */
function killBesideItsLoot(request: TaskRequest, turn: Turn, context: ValidationContext): string | null {
    if (request.type !== 'kill') return null;
    const mob = request.mob.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const loot = lootOfKiller(turn, mob, context);
    return loot ? `Leave this "kill" out: the "obtain" of ${loot} builds the ${mob}, lets it kill and fights it by itself. Send only the "obtain".` : null;
}

/**
 * The walk to a quest's structure sent alone, the quest agreed to: what is done there (the next step's task) goes with it, or the bot
 * stands at the door. Seen: a mansion walked to on the player's yes, and at the report the model said "we go in" and sent nothing.
 */
function questHalfSent(request: TaskRequest, turn: Turn, context: ValidationContext): string | null {
    // Without the seed the locate is refused anyway, with the quest's tasks to send instead.
    if (request.type !== 'locate' || !request.go || !context.seed) return null;
    const named = request.what.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const sent = (task: string) => {
        const wanted = JSON.parse(task) as { type: string; item?: string };
        return turn.tasks.some(other => other.type === wanted.type && 'item' in other && typeof other.item === 'string' && other.item.trim().toLowerCase().replace(/[\s-]+/g, '_') === wanted.item);
    };
    for (const quest of QUESTS) {
        if (!context.searches?.agreed(`quest:${quest.item}`)) continue;
        const at = quest.steps.findIndex(step => step.structure !== undefined && (step.structure === named || step.structure.endsWith(`_${named}`) || step.structure.startsWith(`${named}_`)));
        const then = quest.steps[at + 1];
        if (at < 0 || !then?.task || then.orElse) continue;
        const next = then.task.replace('{count}', '1');
        if (sent(next)) continue;
        return `The player agreed to the quest for ${quest.item}: the walk to the ${quest.steps[at]!.structure} is only its first step. Send its tasks together, in this order: {"type":"locate","what":"${quest.steps[at]!.structure}","go":true,"y":null}, ${next}.`;
    }
    return null;
}

function summonedByHand(request: TaskRequest, turn: Turn, context: ValidationContext): string | null {
    if (request.type !== 'build') return null;
    const named = (name: string) => name.trim().toLowerCase().replace(/^minecraft:/, '').replace(/[\s-]+/g, '_');
    const blocks = [request.block, ...(request.boxes ?? []).map(box => box.block)].flatMap(block => (block ? [named(block)] : []));
    for (const [mob, shape] of Object.entries(knowledgeOf(context.data).summoned)) {
        const waking = shape.cells.at(-1)?.blocks ?? [];
        const its = shape.cells.flatMap(cell => cell.blocks);
        const killed = turn.tasks.some(task => task.type === 'kill' && named(task.mob).includes(mob));
        // Carrying the whole of it, a build of its blocks is the creature drawn by hand (soul sand alone, the skulls left for later).
        const carried = carriesShape(shape, context.world.inventory());
        if (!blocks.some(block => waking.includes(block)) && !((killed || carried) && blocks.some(block => its.includes(block)))) continue;
        const loot = lootOfKiller(turn, mob, context);
        if (loot) return `Do not build the ${mob} with "build": its blocks put down in the wrong shape are lost. Send only the "obtain" of ${loot}: it builds the ${mob} itself, in its shape, and fights it where it kills.`;
        return `Do not build the ${mob} with "build": its blocks put down in the wrong shape are lost, and it is not built that way. To call up the ${mob} and fight it, send only {"type":"kill","mob":"${mob}","count":1,"as_is":false,"risky":false}: the kill builds it itself, in its shape, on a clear spot out of the player's way, and warns them first.`;
    }
    return null;
}

export function validateTurn(turn: Turn, context: ValidationContext): Validation {
    const errors: string[] = [];
    const tasks: Task[] = [];
    if (turn.tasks.length > MAX_TASKS) errors.push(`At most ${MAX_TASKS} tasks per turn.`);
    // What is picked for one task holds for the next: the same wood, the same colour all along.
    context = { ...context, choices: context.choices ?? new Map(), sown: context.sown ?? new Set(), herded: context.herded ?? new Map() };
    // A `mark` earlier in the same turn makes its place known to the tasks after it.
    const knownPlaces = [...context.knownPlaces];
    // What a task accepted in this turn tells the tasks after it, whether written by the model or
    // expanded from a pattern: the field of a farm counts as sown for the animals that follow it.
    const accept = (task: Task): void => {
        tasks.push(task);
        // A field laid out in this turn: what it is sown with is not there to harvest yet.
        if (task.type === 'build' && task.shape.kind === 'floor' && task.block && CROPS.some(crop => crop.plot !== null && crop.block === task.block)) context.sown?.add(task.block);
        if (task.type === 'mark') knownPlaces.push(task.place);
        // The marks of what it builds are places for the tasks after it.
        if (task.type === 'build') {
            knownPlaces.push(...(task.marks ?? []).map(mark => mark.place));
            for (const mark of task.marks ?? []) builtThisTurn.add(mark.place);
        }
        // A shelter built earlier in the same turn has an inside the next tasks can be sent to.
        if (task.type === 'build' && task.shape.kind === 'box' && task.shape.hollow && !knownPlaces.includes(INSIDE)) knownPlaces.push(INSIDE, OUTSIDE);
    };
    const kept: TaskRequest[] = [];
    const left: LeftOut[] = [];
    // Places that what is built earlier in this turn will stand on.
    const builtThisTurn = new Set<string>();
    for (const request of turn.tasks.slice(0, MAX_TASKS)) {
        // "exact" clears what stands at the spot: there, it would be what this very turn builds first.
        if (request.type === 'do' && request.site === 'exact' && request.at !== null && builtThisTurn.has(request.at)) {
            errors.push(`"site":"exact" at "${request.at}" would tear down what an earlier task of this turn builds there. Leave "site" null: the ${request.pattern} goes on clear ground nearby.`);
            continue;
        }
        const byHand = summonedByHand(request, turn, context) ?? killBesideItsLoot(request, turn, context) ?? questHalfSent(request, turn, context);
        if (byHand) {
            errors.push(byHand);
            continue;
        }
        const pattern = request.type === 'do' ? resolvePattern(request, { ...context, knownPlaces }) : null;
        let resolved: string | Task | readonly Task[];
        if (request.type === 'do') resolved = typeof pattern === 'string' ? pattern : pattern!.tasks;
        else {
            const task = resolveTask(request, { ...context, knownPlaces });
            resolved = isProblem(task) ? task.message : task;
        }
        // Not a pattern: it is several tasks, and taking back one of them would not be taking it back.
        const again = typeof resolved === 'string' || request.type === 'resume' || request.type === 'do' ? null : sentAgain(Array.isArray(resolved) ? resolved : [resolved], context.numbered ?? []);
        if (typeof resolved === 'string') errors.push(resolved);
        else if (again) errors.push(again);
        else {
            kept.push(request);
            for (const task of Array.isArray(resolved) ? resolved : [resolved]) accept(task);
            if (pattern && typeof pattern !== 'string') left.push(...pattern.left);
        }
    }
    const stance = resolveStance(turn.stance, context.player);
    if (typeof stance === 'string') errors.push(stance);
    if (errors.length > 0 || typeof stance === 'string') return { ok: false, errors, kept };
    return { ok: true, tasks, stance, left };
}
