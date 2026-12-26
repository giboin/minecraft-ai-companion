// The only place where the companion touches Mindcraft's JavaScript: everything the
// rest of the companion sees of the game goes through the typed ports implemented here.
import { Vec3 } from 'vec3';
import * as skills from '../agent/library/skills.js';
import * as world from '../agent/library/world.js';
import { isHostile as isHostileByData } from '../utils/mcdata.js';
import { isAngry, watchAnger } from './bricks/anger.ts';
import { runBrick } from './bricks/console.ts';
import * as bricks from './bricks/index.ts';
import { airToSpare, CLEARING, enforceCaution, HAZARD, installHands, lightAround, permitted } from './bricks/index.ts';
import { chartedBy } from './charts.ts';
import { cropKind } from './crops.ts';
import { menaceKind, menaceOf } from './threats.ts';
import { pointsAt } from './engine/model.ts';
import { acrossVoid, END_VOID } from './engine/knowledge.ts';
import * as gestures from './compositions.ts';
import type { CompanionBot } from './compositions.ts';
import type { Facing } from './room.ts';
import type {
    BlockLookup,
    BlockName,
    EyeSight,
    FailureCode,
    Inventory,
    ItemName,
    Position,
    SkillOutcome,
    Skills,
    Surroundings,
    WorldView,
} from './types.ts';

interface ActionResult {
    success: boolean;
    message: string | null;
    interrupted: boolean;
    timedout: boolean;
}

/** What the adapter needs from Mindcraft's Agent. */
export interface AgentHandle {
    readonly bot: CompanionBot;
    readonly actions: {
        timedout: boolean;
        runAction(label: string, fn: () => Promise<void>, options?: { timeout?: number }): Promise<ActionResult>;
        stop(): Promise<void>;
    };
    isIdle(): boolean;
}

/** How much further than the distance it keeps a flight looks round for what it flees: what is beyond is no business of it. */
const FLEE_LOOK = 8;
const isHostile = isHostileByData;

const NO_PICKUP_AFTER_GIVE_MS = 60_000;
const MINUTES = { short: 3, long: 10, dig: 30, endless: -1 } as const;

/** A leg of a walk that took the bot less far than this went nowhere: the way is then forced. */
const LEG_PROGRESS = 8;
/** A spot this far under the bot is gone down to by a staircase. */
const DEEP_BELOW = 12;

export function createSkills(agent: AgentHandle, containers?: gestures.ContainerHooks): Skills {
    const { bot } = agent;
    // From here on every dig, placement, click and blow of this bot goes through one door,
    // whoever asks for it: a brick, the path-finder, a plugin, or Mindcraft's own skills.
    // The rules of caution are in force at that door.
    enforceCaution();
    installHands(bot);
    gestures.watchFireballs(bot);
    gestures.watchBreath(bot);
    gestures.watchFalls(bot);
    gestures.watchLevitation(bot);
    gestures.watchGlide(bot);
    gestures.watchDives(bot);
    gestures.watchMissiles(bot);
    watchAnger(bot);
    // Whether to fight, hide or run is decided in one place, the engine. Mindcraft's own reflexes
    // keep to the body (fire, lava, drowning); its "run when hurt" stands back (see agent/modes.js).
    (bot as unknown as { companionDefends?: boolean }).companionDefends = true;

    /** Run a gesture as a Mindcraft action, so that reflexes (modes) can interrupt it. */
    async function act(
        label: string,
        timeout: number,
        gesture: () => Promise<FailureCode | undefined | void | boolean>,
    ): Promise<SkillOutcome> {
        let code: FailureCode | undefined;
        agent.actions.timedout = false;
        // Mindcraft's unstuck reflex cuts short any action after 20 s in the same spot, smelting
        // and waiting included, and a gesture it cuts short is not a failure: the engine asks for
        // the same again, for ever. The gestures give up a walk that marks time themselves
        // (bricks/move.ts), and the watchdog tells a task that is stuck.
        const modes = (bot as unknown as { modes?: { pause(name: string): void; unpause(name: string): void } }).modes;
        modes?.pause('unstuck');
        const result = await agent.actions.runAction(
            `companion:${label}`,
            async () => {
                // A gesture the engine planned was asked for, fire and lava included; a brick called
                // by hand or by the script of a pattern was not.
                // Building and digging where asked may go through a field: the plants in the way were asked away too.
                const planned = async () => (label === 'build' ? permitted(bot, CLEARING, async () => gesture()) : gesture());
                const returned = label === 'brick' ? await gesture() : await permitted(bot, HAZARD, planned);
                if (typeof returned === 'string') code = returned;
            },
            { timeout },
        ).finally(() => modes?.unpause('unstuck'));
        console.log(`[companion] ${label}${result.interrupted ? ' (interrupted)' : ''}: ${(result.message ?? '').trim().replaceAll('\n', ' | ')}`);
        return {
            // A timeout also sets the interrupt flag, but it is a failure, not a reflex taking over.
            interrupted: result.interrupted && !result.timedout,
            log: result.message ?? '',
            ...(code ? { code } : {}),
        };
    }

    const playerMissing = (player: string): boolean => !bot.players[player]?.entity;

    return {
        mine: (blocks, item, count, felled) =>
            act('mine', MINUTES.long, () => {
                // What grows is harvested, not mined.
                const ripe = blocks.map(cropKind).find(kind => kind?.stage === 'ripe');
                return ripe ? gestures.harvest(bot, ripe.crop, count) : gestures.mine(bot, blocks, item, count, felled);
            }),
        craft: (item, times) => act('craft', MINUTES.short, () => skills.craftRecipe(bot, item, times)),
        smelt: (input, count, fuel) => act('smelt', MINUTES.long, () => skills.smeltItem(bot, input, count, fuel)),
        hunt: (mobs, item, count) => act('hunt', MINUTES.long, () => gestures.hunt(bot, mobs, item, count)),
        slay: async (mob, count, risky = false) => {
            let killed = 0;
            // A fight with the dragon lasts as long as it takes it to come down often enough: no clock on it but the fight's own.
            const outcome = await act('slay', mob === 'ender_dragon' ? MINUTES.endless : MINUTES.long, async () => {
                const modes = (bot as unknown as { modes?: { pause(mode: string): void } }).modes;
                modes?.pause('self_defense');
                modes?.pause('cowardice');
                const result = await gestures.slay(bot, mob, count, risky);
                killed = result.killed;
                return result.code;
            });
            return { ...outcome, killed };
        },
        tame: async (mob, count, chest) => {
            let tamed = 0;
            const outcome = await act('tame', MINUTES.long, async () => {
                const result = await gestures.tame(bot, mob, count, chest);
                tamed = result.tamed;
                return result.code;
            });
            return { ...outcome, tamed };
        },
        orderPets: (mob, sit, player) => act('pet', MINUTES.short, () => gestures.orderPets(bot, mob, sit, player)),
        tunnel: (searchFor, level) => act('tunnel', MINUTES.long, () => gestures.tunnel(bot, searchFor, level)),
        explore: (searchFor, kind) => act('explore', MINUTES.short, () => gestures.explore(bot, searchFor, kind)),
        build: async (cells, space, site) => {
            const props: Position[] = [];
            const breaches: (Position & { readonly block: string })[] = [];
            const outcome = await act('build', MINUTES.dig, () => gestures.build(bot, cells, props, space, site, breaches));
            return { ...outcome, ...(props.length > 0 ? { props } : {}), ...(breaches.length > 0 ? { breaches } : {}) };
        },
        useOnBlock: (tool, target, leftToRun) => act('use', MINUTES.short, () => gestures.useOnBlock(bot, tool, target, leftToRun)),
        useOnEntity: (tool, kind, item, count) => act('use on', MINUTES.short, () => gestures.useOnEntity(bot, tool, kind, item, count)),
        barter: (kind, give, get, count) => act('barter', MINUTES.long, () => gestures.barter(bot, kind, give, get, count)),
        trade: async (kind, give, get, count, bearing) => {
            let asked: number | undefined;
            const outcome = await act('trade', MINUTES.short, async () => {
                const result = await gestures.trade(bot, kind, give, get, count, bearing);
                asked = result.asked;
                return result.code;
            });
            return asked === undefined ? outcome : { ...outcome, asked };
        },
        enchant: async (item, choice) => {
            let asked: number | undefined;
            const outcome = await act('enchant', MINUTES.short, async () => {
                asked = (await gestures.enchant(bot, item, choice)).asked;
            });
            return asked === undefined ? outcome : { ...outcome, asked };
        },
        anvil: async (item, other, enchantments) => {
            let asked: number | undefined;
            let worked = false;
            const outcome = await act('anvil', MINUTES.short, async () => {
                const result = await gestures.anvil(bot, item, other, enchantments);
                asked = result.asked;
                worked = result.worked === true;
                return result.code;
            });
            return { ...outcome, ...(asked !== undefined ? { asked } : {}), ...(worked ? { worked } : {}) };
        },
        grindstone: async item => {
            let worked = false;
            const outcome = await act('grindstone', MINUTES.short, async () => {
                const result = await gestures.grindstone(bot, item);
                worked = result.worked === true;
                return result.code;
            });
            return { ...outcome, ...(worked ? { worked } : {}) };
        },
        brew: (from, steps, count) => act('brew', MINUTES.short, () => gestures.brew(bot, from, steps, count)),
        smith: (template, base, addition, count) => act('smith', MINUTES.short, () => gestures.smith(bot, template, base, addition, count)),
        grind: (at, level, use) => act('grind', MINUTES.dig, () => gestures.grind(bot, at, level, use)),
        breed: (mob, foods, pairs, near) => act('breed', MINUTES.short, () => gestures.breed(bot, mob, foods, pairs, near)),
        herd: (mob, foods, count, to) => act('herd', MINUTES.long, () => gestures.herd(bot, mob, foods, count, to)),
        consume: item => act('eat', MINUTES.short, () => gestures.consume(bot, item)),
        // A name tag is a catch in a hundred and twenty: the composition stops by itself when nothing bites any more.
        fish: (item, count, open) => act('fish', MINUTES.endless, () => gestures.fish(bot, item, count, open)),
        collect: block => act('collect', MINUTES.short, () => skills.collectBlock(bot, block, 1)),
        surface: () => act('surface', MINUTES.short, () => gestures.surface(bot)),
        wear: (item, slot) =>
            act('wear', MINUTES.short, async () => {
                const put = await bricks.hold(bot, item, slot);
                if (!put.ok) skills.log(bot, `Could not put ${item} on: ${put.why} ${put.detail}`);
            }),
        discard: (item, count) =>
            act('discard', MINUTES.short, async () => {
                // Left on the ground: the item-collecting reflex would take it right back.
                bot.no_pickup_until = Date.now() + NO_PICKUP_AFTER_GIVE_MS;
                const tossed = await bricks.toss(bot, item, count);
                if (!tossed.ok) skills.log(bot, `Could not drop ${item}: ${tossed.why} ${tossed.detail}`);
            }),
        pack: keep => act('pack', MINUTES.short, () => gestures.loadPack(bot, keep)),
        cross: portal => act('cross', MINUTES.short, () => gestures.cross(bot, portal)),
        // The frames may lie at the far end of a stronghold, through its rock: a long walk.
        fillFrame: middle => act('fill', MINUTES.long, () => gestures.fillFrame(bot, middle)),
        topple: (block, onto) => act('topple', MINUTES.short, () => gestures.topple(bot, block, onto)),
        summon: (mob, shape) => act('summon', MINUTES.short, () => gestures.summon(bot, mob, shape)),
        // Five waves, each walked to and fought: half an hour at the most.
        callRaid: raids => act('raid', MINUTES.dig, () => gestures.raid(bot, raids)),
        // Each spawner's waves, six minutes at the most, and the vaults: half an hour at the most.
        trial: (item, count) => act('trial', MINUTES.dig, () => gestures.trial(bot, item, count)),
        // The walk onto the island, then clouds waited for, five minutes at the most without one: half an hour at the most.
        bottle: (item, count) => act('bottle', MINUTES.dig, () => gestures.bottleBreath(bot, item, count)),
        // A fight of the wither, ten minutes at the most, the roses picked up after: half an hour at the most.
        loose: (item, count, mob, victims) => act('loose', MINUTES.dig, () => gestures.loose(bot, item, count, mob, victims)),
        // A night lasts ten minutes of the clock at most: the bed is the gesture's until morning.
        sleep: beside => act('sleep', MINUTES.long, () => gestures.goToBed(bot, beside)),
        sightEye: async () => {
            let sight: EyeSight | undefined;
            const outcome = await act('eye', MINUTES.short, async () => {
                const seen = await gestures.sightEye(bot);
                if (typeof seen === 'string') return seen;
                sight = seen;
            });
            return sight ? { ...outcome, sight } : outcome;
        },
        quell: (at, destroy) => act('quell', MINUTES.short, () => gestures.quell(bot, at, destroy)),
        unlight: at => act('unlight', MINUTES.short, () => gestures.unlight(bot, at)),
        shelter: () => act('shelter', MINUTES.short, () => gestures.shelter(bot)),
        unshelter: () => act('unshelter', MINUTES.short, () => gestures.unshelter(bot)),
        niche: () => act('niche', MINUTES.short, () => gestures.niche(bot)),
        leaveNiche: () => act('leaveNiche', MINUTES.short, () => gestures.leaveNiche(bot)),
        strike: stopBelow => act('strike', MINUTES.short, () => gestures.strikeFromCover(bot, isHostile, stopBelow)),
        takeCover: () => act('cover', MINUTES.short, async () => ((await gestures.takeCover(bot)) ? undefined : 'unsafe')),
        mendInCover: () => act('mend_in_cover', MINUTES.short, async () => ((await gestures.mendInCover(bot)) ? undefined : 'unsafe')),
        drinkFireResistance: () => act('drink', MINUTES.short, async () => ((await gestures.drinkFireResistance(bot)) ? undefined : 'unsafe')),
        fight: (range, only) =>
            act('fight', MINUTES.short, async () => {
                // Mindcraft's own reflexes of combat stand back while the fight is on, as its own fighting skill had them do.
                const modes = (bot as unknown as { modes?: { pause(mode: string): void } }).modes;
                modes?.pause('self_defense');
                modes?.pause('cowardice');
                await gestures.fight(bot, range, only ? entity => isHostile(entity) && only.includes(entity.name ?? '') : isHostile);
            }),
        flee: distance =>
            act('flee', MINUTES.short, async () => {
                // Away from every monster around, not just away from here, nor from the nearest alone: ringed by a monument's
                // guardians, away from the nearest was into the beams of the others.
                const here = bot.entity.position;
                const around = Object.values(bot.entities).filter(entity => entity !== bot.entity && (isHostile(entity) || bricks.guardsYoung(bot, entity)) && entity.position.distanceTo(here) <= distance + FLEE_LOOK);
                // Through the brick, which reports a walk cut short (a reflex taking the feet: a dodge of the dragon's breath) instead of throwing.
                const cell = here.floored();
                await bricks.goTo(bot, around.length > 0 ? { awayFromEntities: around, distance } : { awayFrom: { x: cell.x, y: cell.y, z: cell.z }, distance });
            }),
        ashore: () =>
            act('ashore', MINUTES.short, async () => {
                // Out of reach of every one of them that keeps to the water, not only of the nearest.
                const here = bot.entity.position;
                const from = Object.values(bot.entities)
                    .filter(entity => entity !== bot.entity && isHostile(entity) && menaceOf(menaceKind(bricks.kindsOf(bot, entity))).waterbound === true && entity.position.distanceTo(here) <= ASHORE_SIGHT)
                    .map(entity => entity.position);
                return (await gestures.ashore(bot, from)) || bot.interrupt_code ? undefined : 'unreachable';
            }),
        give: (player, item, count) =>
            act('give', MINUTES.short, async () => {
                if (playerMissing(player)) return 'player_not_found';
                const received = await skills.giveToPlayer(bot, item, player, count);
                // Leave what was tossed alone: the item-collecting reflex would take it right back.
                bot.no_pickup_until = Date.now() + NO_PICKUP_AFTER_GIVE_MS;
                return received || bot.interrupt_code ? undefined : 'not_received';
            }),
        store: (item, count, at, only = false) => act('store', MINUTES.short, () => gestures.store(bot, item, count, at, containers, only)),
        take: (item, count, at, told = false) => act('take', MINUTES.short, () => gestures.take(bot, item, count, at, containers, told)),
        gather: (item, count) => act('gather', MINUTES.short, () => gestures.gather(bot, item, count)),
        goToPlayer: player =>
            act('come', MINUTES.short, async () => {
                if (playerMissing(player)) return 'player_not_found';
                const there = bot.players[player]?.entity?.position;
                if (there) await gestures.ferry(bot, there, 3);
                await skills.goToPlayer(bot, player, 3);
                return undefined;
            }),
        goTo: (position, within) =>
            act('goto', MINUTES.long, async () => {
                // With a boat in the pack, a lake on the way is rowed across, not swum.
                await gestures.ferry(bot, position, within);
                if (gestures.dimensionOf(bot) === 'the_end' && acrossVoid(bot.entity.position, position)) return 'unreachable';
                // On top of a column of its own (a build cut short by a restart, thirty-nine blocks up the rows of an enderman farm): down
                // it first, block by block, as a player comes down their pillar. No walk finds a way off it.
                if (position.y < bot.entity.position.y - 1) await gestures.climbDown(bot);
                // Far below: down a staircase, as a player digs to a cave or a portal room, then the rest of the way.
                if (position.y < bot.entity.position.y - DEEP_BELOW && (await gestures.reachDeep(bot, position, Math.max(within, 1)))) return undefined;
                if (bot.interrupt_code) return undefined;
                return skills.goToPosition(bot, position.x, position.y, position.z, within);
            }),
        goToColumn: (x, z, within) =>
            act('goto', MINUTES.long, async () => {
                // As for any long walk: a lake on the way is rowed across when there is a boat. The ground is walked on lightly first, and broken through only when that goes nowhere.
                await gestures.ferry(bot, { x, z }, within);
                // Still a void away from it in the End: no gateway was crossed, and no walk gets there (the trace says why).
                if (gestures.dimensionOf(bot) === 'the_end' && acrossVoid(bot.entity.position, { x, z })) return 'unreachable';
                const from = bot.entity.position.clone();
                await gestures.walk(bot, { column: { x, z }, within }, bricks.LIGHT_FOOTED);
                if (!bot.interrupt_code && bot.entity.position.distanceTo(from) < LEG_PROGRESS) await gestures.walk(bot, { column: { x, z }, within }, bricks.DETERMINED);
                gestures.restartSpiral(bot);
            }),
        crossVoid: () =>
            act('goto', MINUTES.short, async () => {
                // Out from the middle of the End when on its main island, back towards it when out there.
                const { x, z } = bot.entity.position;
                const far = Math.hypot(x, z);
                const out = far < END_VOID.island;
                const to = out ? (far < 1 ? { x: END_VOID.island * 2, z: 0 } : { x: (x / far) * END_VOID.island * 2, z: (z / far) * END_VOID.island * 2 }) : { x: 0, z: 0 };
                return (await gestures.throughGateway(bot, to)) ? undefined : 'unreachable';
            }),
        follow: player =>
            act('follow', MINUTES.endless, async () => {
                if (playerMissing(player)) return 'player_not_found';
                await skills.followPlayer(bot, player, 4);
                return undefined;
            }),
        guard: player => act('guard', MINUTES.endless, () => gestures.guard(bot, player)),
        stay: at => act('stay', MINUTES.endless, () => gestures.stay(bot, at)),
        brick: words =>
            act('brick', MINUTES.short, async () => {
                skills.log(bot, await runBrick(bot, words));
            }),
        stop: () => agent.actions.stop(),
        isIdle: () => agent.isIdle(),
    };
}

/** The frames of two End portals at most: one stronghold has one. */
/** How far round the bot what keeps to the water is counted, for the bank to get out of its reach. */
const ASHORE_SIGHT = 24;
const END_FRAMES = 24;
/** Spawners told of at once: a dungeon has one, a mineshaft a few. */
const SPAWNERS = 8;
/**
 * How long a sweep for End portal frames is taken as the answer. A sweep that wide reads thousands of sections and is
 * asked on every perception of a way to the End: half a second each time, while a drowned struck. The frames never
 * move, so where they are is kept long, their eyes read again each time; that there are none, a moment.
 */
const FRAMES_KEPT_MS = 60_000;
const NO_FRAMES_KEPT_MS = 5_000;

/** Lookup that asks the world once per block type, then remembers the answer. */
function cachedLookup(bot: CompanionBot, range: number): BlockLookup {
    const distances = new Map<BlockName, number | null>();
    const scan = (blocks: readonly BlockName[]): void => {
        const unknown = blocks.filter(block => !distances.has(block));
        if (unknown.length === 0) return;
        // Seen where it can be worked (a liquid at its source): what the gestures will look for.
        const nearest = gestures.nearestOfEach(bot, unknown.map(gestures.workable), range);
        const here = bot.entity.position;
        for (const block of unknown) {
            const at = nearest.get(gestures.workable(block));
            distances.set(block, at ? Math.hypot(at.x - here.x, at.z - here.z) + 3 * Math.abs(at.y - here.y) : null);
        }
    };
    const distance = (block: BlockName): number | null => {
        scan([block]);
        return distances.get(block) ?? null;
    };
    return { scan, has: block => distance(block) !== null, distance };
}

/** How long a look around stays good, the bot standing still: a moment, not a gesture. */
const SIGHT_FRESH_MS = 1000;

/** A yes-or-no question asked once per answer. */
function memo(ask: (name: string) => boolean): { has(name: string): boolean } {
    const answers = new Map<string, boolean>();
    return {
        has(name) {
            let answer = answers.get(name);
            if (answer === undefined) answers.set(name, (answer = ask(name)));
            return answer;
        },
    };
}

/** mineflayer: yaw 0 looks north (-z) and grows counter-clockwise. */
function facingOf(yaw: number): Facing {
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 'east' : 'west';
    return dz > 0 ? 'south' : 'north';
}

type Hit = { readonly at: Position; readonly facing: Facing; readonly time: number };
const hitsByBot = new WeakMap<object, Map<string, Hit>>();

/**
 * The blocks players start to break, as the server shows them to the bot: a block being broken is
 * drawn cracking for everyone around (within 32 blocks), with its exact position and who breaks it.
 * Started and given up at once, it is how a player shows the bot one block without breaking it. A block
 * that breaks at the first blow (grass, flowers, anything in creative) shows no crack, and names nothing.
 */
function watchHits(bot: CompanionBot): Map<string, Hit> {
    const known = hitsByBot.get(bot);
    if (known) return known;
    const hits = new Map<string, Hit>();
    hitsByBot.set(bot, hits);
    const events = bot as unknown as { on(event: 'blockBreakProgressObserved', listener: (block: { position: Vec3 }, stage: number, entity?: { type?: string; username?: string; yaw: number }) => void): void };
    events.on('blockBreakProgressObserved', (block, _stage, entity) => {
        if (entity?.type !== 'player' || !entity.username) return;
        const { x, y, z } = block.position;
        hits.set(entity.username, { at: { x, y, z }, facing: facingOf(entity.yaw), time: Date.now() });
    });
    return hits;
}

export function createWorldView(agent: AgentHandle): WorldView {
    const { bot } = agent;
    let sight: { at: string; until: number; value: Surroundings; unbroken: boolean } | null = null;
    const hits = watchHits(bot);
    let framesSwept: { at: number; from: Vec3; dimension: string; range: number; cells: Vec3[] } | undefined;
    return {
        // Main inventory and hotbar only: worn armor is not something to craft with or hand over.
        inventory(): Inventory {
            const counts: Record<ItemName, number> = {};
            // A potion by what it holds: one of fire resistance is not one of water breathing.
            for (const stack of bot.inventory.items()) counts[bricks.kindOf(stack)] = (counts[bricks.kindOf(stack)] ?? 0) + stack.count;
            return counts;
        },
        freeSlots() {
            return bot.inventory.emptySlotCount();
        },
        worn(): Inventory {
            const counts: Record<ItemName, number> = {};
            // Slots 5 to 8 are the armor, 45 the other hand.
            for (const slot of [5, 6, 7, 8, 45]) {
                const stack = bot.inventory.slots[slot];
                if (stack) counts[stack.name] = (counts[stack.name] ?? 0) + stack.count;
            }
            return counts;
        },
        experience() {
            // Worked out from the level and the bar: the total the game sends is a score, which enchanting does not take back.
            const { level, progress } = bot.experience;
            return pointsAt(level) + Math.floor((pointsAt(level + 1) - pointsAt(level)) * (progress ?? 0));
        },
        enchanted(): Inventory {
            const counts: Record<ItemName, number> = {};
            const stacks = [...bot.inventory.items(), ...[5, 6, 7, 8, 45].flatMap(slot => bot.inventory.slots[slot] ?? [])];
            for (const stack of stacks) if (bricks.isEnchanted(stack)) counts[stack.name] = (counts[stack.name] ?? 0) + stack.count;
            return counts;
        },
        gear() {
            const stacks = [...bot.inventory.items(), ...[5, 6, 7, 8, 45].flatMap(slot => bot.inventory.slots[slot] ?? [])];
            return stacks.flatMap(stack => {
                const on = bricks.enchantmentsOf(bot.registry, stack);
                const enchantments = on.map(enchantment => enchantment.name);
                const levels = Object.fromEntries(on.map(enchantment => [enchantment.name, enchantment.level]));
                const wear = bricks.wearOf(bot.registry, stack);
                return enchantments.length > 0 || (bot.registry.itemsByName[stack.name]?.maxDurability ?? 0) > 0 ? [{ item: stack.name, enchantments, levels, wear }] : [];
            });
        },
        bookshelves() {
            const table = gestures.tableNearby(bot);
            if (table) return gestures.shelvesRound(bot, table);
            // No table: the shelves already standing where one would go back (see library).
            return gestures.libraryNearby(bot)?.shelves ?? null;
        },
        library() {
            if (gestures.tableNearby(bot)) return null;
            const found = gestures.libraryNearby(bot);
            return found ? { x: found.at.x, y: found.at.y, z: found.at.z } : null;
        },
        light() {
            const feet = bot.entity.position.offset(0, 0.5, 0).floored();
            return lightAround(bot, feet) ?? 15;
        },
        surroundings(): Surroundings {
            // One look around per moment, shared by every perception of that moment: checking a turn
            // runs a dry run per task, and each used to scan the area anew, block kind after block
            // kind, holding the process up long enough for the game to drop the bot.
            const here = bot.entity.position.floored().toString();
            // Within one run of the process (a turn checked, task after task) the world cannot change, however long it takes:
            // nothing from the game is read until it lets go. A look that outlived its moment was taken twice.
            if (sight && sight.at === here && (sight.unbroken || Date.now() < sight.until)) return sight.value;
            const value: Surroundings = {
                nearbyBlocks: cachedLookup(bot, gestures.SCAN_RANGE),
                // The question the crafting and smelting gestures ask, answered the same way: any station of
                // that kind within their range, which they walk up to. Not a block in sight that is safe to
                // mine: a table beside water is no less a table to craft on.
                stations: memo(block => world.getNearestBlock(bot, block, gestures.STATION_RANGE) !== null),
                nearbyMobs: memo(mob => gestures.nearestMob(bot, [mob], gestures.HUNT_RANGE) !== undefined),
            };
            const taken = { at: here, until: Date.now() + SIGHT_FRESH_MS, value, unbroken: true };
            setImmediate(() => (taken.unbroken = false));
            sight = taken;
            return value;
        },
        position(): Position {
            // The block the bot's feet are in.
            const { x, y, z } = bot.entity.position;
            return { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) };
        },
        distanceToPlayer(player) {
            const entity = bot.players[player]?.entity;
            return entity ? entity.position.distanceTo(bot.entity.position) : null;
        },
        playerPosition(player) {
            const entity = bot.players[player]?.entity;
            if (!entity) return null;
            const { x, y, z } = entity.position;
            return { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) };
        },
        struck(player) {
            const hit = hits.get(player);
            return hit ? { at: hit.at, facing: hit.facing, ago: Date.now() - hit.time } : null;
        },
        countBlocks(block, max) {
            const id = bot.registry.blocksByName[block]?.id;
            return id === undefined ? 0 : bot.findBlocks({ matching: id, maxDistance: gestures.SCAN_RANGE, count: max }).length;
        },
        flowing(position) {
            const block = bot.blockAt(new Vec3(position.x, position.y, position.z));
            if (block?.name !== 'water' && block?.name !== 'lava') return false;
            return Number(block.getProperties().level ?? 0) !== 0;
        },
        nearestBlock(blocks) {
            const ids = blocks.flatMap(name => bot.registry.blocksByName[name]?.id ?? []);
            const [nearest] = bot.findBlocks({ matching: ids, maxDistance: gestures.SCAN_RANGE, count: 1 });
            return nearest ? { x: nearest.x, y: nearest.y, z: nearest.z } : null;
        },
        endFrames(range) {
            const id = bot.registry.blocksByName.end_portal_frame?.id;
            if (id === undefined) return [];
            const here = bot.entity.position;
            const dimension = gestures.dimensionOf(bot);
            const kept = framesSwept;
            const fresh = kept && kept.dimension === dimension && kept.range >= range && Date.now() - kept.at < (kept.cells.length > 0 ? FRAMES_KEPT_MS : NO_FRAMES_KEPT_MS) && here.distanceTo(kept.from) < range / 4;
            const cells = fresh ? kept.cells : bot.findBlocks({ matching: id, maxDistance: range, count: END_FRAMES });
            if (!fresh) framesSwept = { at: Date.now(), from: here.clone(), dimension, range, cells };
            return cells.flatMap(at => {
                const block = bot.blockAt(at);
                return block?.name === 'end_portal_frame' && at.distanceTo(here) <= range ? [{ at: { x: at.x, y: at.y, z: at.z }, eye: String(block.getProperties().eye) === 'true' }] : [];
            });
        },
        walkProps: () => bricks.walkPropsOf(bot).map(at => ({ x: at.x, y: at.y, z: at.z })),
        breaches() {
            // Those shut since (by the bot or anyone) are no business any more.
            const open: (Position & { readonly block: string })[] = [];
            for (const [key, block] of bricks.breachesOf(bot)) {
                const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
                if (bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty') open.push({ x, y, z, block });
                else bricks.breachesOf(bot).delete(key);
            }
            return open;
        },
        spawners(range) {
            const id = bot.registry.blocksByName.spawner?.id;
            if (id === undefined) return [];
            return bot.findBlocks({ matching: id, maxDistance: range, count: SPAWNERS }).map(at => {
                // What it makes is in its block entity, which the game sends with the chunk so that the client can show it spinning.
                const data = bot.blockAt(at)?.blockEntity as { SpawnData?: { entity?: { id?: unknown } } } | undefined;
                const named = data?.SpawnData?.entity?.id;
                const position = { x: at.x, y: at.y, z: at.z };
                return { at: position, mob: typeof named === 'string' ? named.replace(/^minecraft:/, '') : null, dark: gestures.darkCells(bot, position).length, lit: gestures.ownTorches(bot, position).length };
            });
        },
        creatures(mob, near, within) {
            const found = gestures.creaturesNear(bot, mob, near, within);
            return { adults: found.adults.length, young: found.young.length };
        },
        pets: () => [
            ...gestures.ownPets(bot).map(pet => ({ mob: pet.name ?? '', sitting: gestures.isSitting(bot, pet) })),
            ...Array.from({ length: gestures.shoulderParrots(bot) }, () => ({ mob: 'parrot', sitting: false })),
        ],
        sleepers: () => gestures.sleepers(bot),
        asleep: () => bot.isSleeping,
        hostiles(range) {
            const here = bot.entity.position;
            return Object.values(bot.entities).filter(entity => entity !== bot.entity && isHostile(entity) && entity.position.distanceTo(here) <= range).length;
        },
        fireResistance: () => gestures.fireResistance(bot),
        mounted: () => bricks.mountOf(bot) !== null,
        inWater: () => bricks.inWater(bot),
        raid(range) {
            if (!bricks.raidOn(bot)) return null;
            const here = bot.entity.position;
            const raiders = Object.values(bot.entities)
                .filter(entity => entity !== bot.entity && menaceOf(entity.name ?? '').raider === true && entity.position.distanceTo(here) <= range)
                .map(entity => ({ kind: entity.name ?? '', distance: entity.position.distanceTo(here), position: { x: entity.position.x, y: entity.position.y, z: entity.position.z } }));
            return { raiders };
        },
        omen: () => gestures.omenOn(bot),
        packs: () => gestures.packsInSight(bot),
        coverNear: () => gestures.findCover(bot) !== null,
        threats(range) {
            const here = bot.entity.position;
            return Object.values(bot.entities)
                .filter(entity => entity !== bot.entity && (isHostile(entity) || bricks.guardsYoung(bot, entity)) && entity.position.distanceTo(here) <= range)
                // A monster behind a wall of rock is no threat yet, and digging to it would make it one. A mother by its young is
                // seen all the same: one swimming in a hole of a frozen sea was behind the ice, and climbed out to charge. So is what
                // a wall does not stop (a warden's boom, a vex): one summoned beyond a wall stood five blocks off, unseen.
                .filter(entity => gestures.inLineOfSight(bot, entity.position, entity.height || 2) || bricks.guardsYoung(bot, entity) || menaceOf(entity.name ?? '').throughWalls === true)
                .map(entity => {
                    const { x, y, z } = entity.position;
                    return { id: entity.id, kind: menaceKind(bricks.kindsOf(bot, entity)), angry: isAngry(entity) || undefined, guarding: bricks.guardsYoung(bot, entity) || undefined, position: { x: Math.floor(x), y: Math.floor(y + 0.5), z: Math.floor(z) } };
                });
        },
        nicheNear: () => gestures.findNiche(bot) !== null,
        chestNearby: () => gestures.containersInRange(bot).length > 0,
        lying: (items, range) => {
            const counts: Record<string, number> = {};
            for (const entity of gestures.lyingAround(bot, items, range)) {
                const item = gestures.droppedItem(entity);
                if (item) counts[item.name] = (counts[item.name] ?? 0) + item.count;
            }
            return counts;
        },
        containersAround: (near, radius) => gestures.containersNear(bot, near ? new Vec3(near.x, near.y, near.z) : null, radius),
        facing: () => facingOf(bot.entity.yaw),
        blockAt: position => bot.blockAt(new Vec3(position.x, position.y, position.z))?.name ?? null,
        stateAt: position => {
            const block = bot.blockAt(new Vec3(position.x, position.y, position.z));
            return block ? Object.fromEntries(Object.entries(block.getProperties()).map(([name, value]) => [name, String(value)])) : null;
        },
        openSpace: (from, limit) => gestures.openSpace(bot, from, limit),
        solidCount: cells => cells.filter(cell => gestures.isDiggable(bot, cell)).length,
        lightAt: position => lightAround(bot, position),
        lightParts: position => bricks.lightOf(bot, position),
        simulationDistance: () => (bot.game as { simulationDistance?: number }).simulationDistance ?? null,
        whereabouts: position => {
            const at = position ? new Vec3(position.x, position.y, position.z) : bot.entity.position;
            const dimension = gestures.dimensionOf(bot);
            const biome = bot.blockAt(at)?.biome?.name;
            return { dimension, biome: biome && biome.length > 0 ? biome : null };
        },
        biomeNear: words => gestures.biomeNear(bot, words),
        charted: structure => {
            for (const stack of bot.inventory.items()) {
                const spot = chartedBy(stack as never);
                if (spot?.structure === structure) return { x: spot.x, z: spot.z };
            }
            return null;
        },
        vitals: () => ({
            health: Math.round(bot.health),
            food: Math.round(bot.food),
            air: airToSpare(bot),
            // Night is the overworld's: the other worlds have no day to wait for.
            night: gestures.dimensionOf(bot) === 'overworld' && bot.time.timeOfDay >= 13000,
        }),
    };
}
