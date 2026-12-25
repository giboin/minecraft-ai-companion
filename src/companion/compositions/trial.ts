import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import { isHostile } from '../../utils/mcdata.js';
import * as bricks from '../bricks/index.ts';
import { TRIAL } from '../engine/knowledge.ts';
import type { Done } from '../bricks/types.ts';
import type { FailureCode, ItemName, Position } from '../types.ts';
import { mendInCover } from './cover.ts';
import { inLineOfSight } from './explore.ts';
import { fight } from './fight.ts';
import { consume, eatIfHurt } from './hand.ts';
import { type CompanionBot, held, wait } from './shared.ts';

// Trial chambers made ominous, as a player does for a heavy core: an ominous bottle drunk (the bad omen turns into the trial
// omen as the first spawner sees the bot), each trial spawner around walked up to so that it wakes ominous, its waves fought
// by its side until it is beaten and throws out an ominous key for each player who fought there, then each ominous vault
// opened with a key, what it throws out picked up. The vault gives each player once: a player fighting beside the bot earns
// keys and vaults of their own, and the bot's own are as many more chances at the heavy core.

/** How far the spawners and vaults of the chambers are looked for: the loaded chunks of the chambers around. */
const CHAMBERS = 48;
/** Where the bot stands to wake a spawner: it sees players within fourteen blocks; closer, nothing hides the bot from it. */
const WAKE_REACH = 4;
/** How far from its spawner what it sent is fought: a spider's or a breeze's leap carries it a few blocks out of the room's middle. */
const ROOM = 14;
/** Beyond this from its spawner the bot walks back to it: out of its sight, the spawner sends nothing more and is never beaten. */
const STRAYED = 9;
/** How long a spawner is waited for to wake ominous once walked to: the omen turns as it sees the bot, its first wave comes at once. */
const WAKE_MS = 10_000;
/** How long one spawner's waves are fought at most: an ominous one sends more, faster, and a fight longer than this goes nowhere. */
const SPAWNER_MS = 6 * 60_000;
/** How long its reward is waited for, once beaten: it throws its keys out one after another. */
const REWARD_MS = 12_000;
/** How long a vault is waited for to throw out what it holds: one item a second or so. */
const VAULT_MS = 10_000;
/** Within this of a spawner or a vault, what lies on the ground is what it threw out. */
const THROWN = 5;
/**
 * Below this the bot backs out of the room to eat; with nothing to eat it leaves the room to the defense. An ominous wave of
 * strays takes four or five a volley through iron: at eight, the bot was dead before it was out.
 */
const SPENT = 11;
/** Below this health (or hungry), a calm moment between two waves is a meal. */
const EAT_BELOW = 16;
/** How far the bot backs out of a room to eat, how far it mends to there, and for how long at most. */
const BACK_OUT = 14;
const MENDED = 16;
const MEND_MS = 30_000;
/** Within this, a monster followed the bot out of the room; up to this many of them are struck rather than walked away from. */
const FOLLOWED = 4;
const FOLLOWERS_STRUCK = 2;
/** Under this, even one that followed is walked away from: two blows of an ominous husk. */
const LAST_STAND = 6;
/** Within this, a monster has come up to the bot walking between two spawners: the walk stops for it, at most so many times. */
const UPON = 3.5;
const WALK_FIGHTS = 8;
const WATCH_MS = 250;
/** The states in which a trial spawner has been beaten: it gives its reward, then rests half an hour. */
const BEATEN = new Set(['waiting_for_reward_ejection', 'ejecting_reward', 'cooldown']);

/** How long the omen of a bottle drunk is waited for: the server tells the effect a moment after. */
const OMEN_MS = 3000;

const keyOf = (p: Position): string => `${p.x},${p.y},${p.z}`;
const centre = (p: Position) => new Vec3(p.x + 0.5, p.y + 0.5, p.z + 0.5);

/** Both ominous effects the game names: the bad omen of the bottle, the trial omen it turns into in the chambers. */
const OMENS = ['TrialOmen', 'BadOmen'] as const;

function effectOn(bot: CompanionBot, name: string): boolean {
    const id = bot.registry.effectsByName?.[name]?.id;
    return id !== undefined && bot.entity.effects?.[id] !== undefined;
}

const ominous = (block: { getProperties(): Record<string, unknown> } | null): boolean => {
    const value = block?.getProperties().ominous;
    return value === true || value === 'true';
};

interface Spawner {
    readonly at: Position;
    readonly state: string;
    readonly ominous: boolean;
}

/**
 * How long a reading of the chambers around is kept. A search of the blocks round goes through every section that holds one of
 * them, and in trial chambers nearly all do: over a second each, and asked every quarter second while the omen was waited for,
 * the process was held up thirty seconds and the game dropped the bot. The states that change in a fight are read in the block.
 */
const READ_MS = 5000;
const readings = new WeakMap<CompanionBot, { at: Vec3; when: number; found: { spawners: Spawner[]; vaults: Position[] } }>();

/** The trial spawners and the ominous vaults of the chambers around, nearest first, as last read when it is fresh. */
function chambers(bot: CompanionBot): { spawners: Spawner[]; vaults: Position[] } {
    const last = readings.get(bot);
    const here = bot.entity.position;
    if (last && Date.now() - last.when < READ_MS && last.at.distanceTo(here) < 8) {
        // The states as they are now, at the cells found then.
        const spawners = last.found.spawners.flatMap(spawner => spawnerAt(bot, spawner.at) ?? []);
        return { spawners, vaults: last.found.vaults };
    }
    const found = scan(bot);
    readings.set(bot, { at: here.clone(), when: Date.now(), found });
    return found;
}

function scan(bot: CompanionBot): { spawners: Spawner[]; vaults: Position[] } {
    const find = (name: string) => {
        const id = bot.registry.blocksByName[name]?.id;
        return id === undefined ? [] : bot.findBlocks({ matching: id, maxDistance: CHAMBERS, count: 32 });
    };
    const spawners = find(TRIAL.spawner).flatMap(at => {
        const block = bot.blockAt(at);
        if (!block) return [];
        return [{ at: { x: at.x, y: at.y, z: at.z }, state: String(block.getProperties().trial_spawner_state), ominous: ominous(block) }];
    });
    const vaults = find(TRIAL.vault)
        .filter(at => ominous(bot.blockAt(at)))
        .map(at => ({ x: at.x, y: at.y, z: at.z }));
    return { spawners, vaults };
}

/** Whether the bot itself bears an omen: the bottle's, or the trial omen it turned into. */
const ownOmen = (bot: CompanionBot): boolean => OMENS.some(name => effectOn(bot, name));

/** Whether the bot bears an omen, or an ominous spawner about says one of the players by it does: a plan then wants no bottle. */
export function omenOn(bot: CompanionBot): boolean {
    return ownOmen(bot) || chambers(bot).spawners.some(spawner => spawner.ominous && !BEATEN.has(spawner.state));
}

const spawnerAt = (bot: CompanionBot, at: Position): Spawner | null => {
    const block = bot.blockAt(new Vec3(at.x, at.y, at.z));
    return block?.name === TRIAL.spawner ? { at, state: String(block.getProperties().trial_spawner_state), ominous: ominous(block) } : null;
};

/** What the room's spawner sent: a monster within the room. The player beside the bot and its creatures are not. */
const sentBy = (at: Position) => (entity: Entity) => isHostile(entity) && entity.position.distanceTo(centre(at)) <= ROOM;

/** Pick up what lies on the ground near a spot: the keys of a spawner, what a vault threw out. */
async function pickUpNear(bot: CompanionBot, at: Position): Promise<void> {
    const tried = new Set<number>();
    for (let n = 0; n < 12 && !bot.interrupt_code; n++) {
        const item = Object.values(bot.entities)
            .filter(entity => entity.name === 'item' && !tried.has(entity.id) && entity.position.distanceTo(centre(at)) <= THROWN)
            .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
        if (!item) return;
        tried.add(item.id);
        await bricks.goTo(bot, { entity: item, within: 0.5 }, bricks.LIGHT_FOOTED);
        await wait(300);
    }
}

/**
 * Walk to a spawner or a vault: round by the corridors first, leaving the chambers as they are; with no way round, as a player
 * does there, through a wall or up a block put down. The chambers' rooms stand on floors a ladder shaft or a trench apart, and a
 * walk that neither dug nor built reached two vaults of twenty and no spawner from the bottom of one (a wall of tuff between).
 */
async function reach(bot: CompanionBot, at: Position, within: number): Promise<boolean> {
    const round = await walk(bot, { cell: at, within }, bricks.LIGHT_FOOTED);
    if (round.ok || bot.interrupt_code) return round.ok;
    if (bot.entity.position.distanceTo(centre(at)) <= within + 1) return true;
    skills.log(bot, `No way round to x:${at.x} y:${at.y} z:${at.z}: through the walls.`);
    return (await walk(bot, { cell: at, within }, bricks.DETERMINED)).ok;
}

/** What has come up to the bot on its way, in its sight. */
const upon = (bot: CompanionBot): Entity[] =>
    Object.values(bot.entities).filter(entity => entity !== bot.entity && isHostile(entity) && entity.position.distanceTo(bot.entity.position) <= UPON && inLineOfSight(bot, entity.position, entity.height || 1));

/**
 * A walk inside the chambers, cut short by what comes up to the bot on the way, which is struck there before the walk goes on;
 * hurt by it, the bot backs out to eat first. What the spawners sent is the trial's and none of the defense's: walking to a
 * vault through a room its waves still filled, a bot was struck down by the zombies there without a blow back.
 */
async function walk(bot: CompanionBot, to: bricks.Destination, gait: bricks.Gait): Promise<Done> {
    let walked: Done = { ok: false, why: 'no_way', detail: 'never set off' };
    for (let met = 0; met <= WALK_FIGHTS && !bot.interrupt_code; met++) {
        let cut = false;
        const watch = setInterval(() => {
            if (!cut && upon(bot).length > 0) {
                cut = true;
                bot.pathfinder.setGoal(null);
            }
        }, WATCH_MS);
        try {
            walked = await bricks.goTo(bot, to, gait);
        } finally {
            clearInterval(watch);
        }
        if (!cut || bot.interrupt_code) return walked;
        const here = bot.entity.position.floored();
        await fight(bot, FOLLOWED + 2, entity => bot.health >= LAST_STAND && isHostile(entity) && inLineOfSight(bot, entity.position, entity.height || 1));
        if (bot.health < SPENT) await backOut(bot, { x: here.x, y: here.y, z: here.z });
    }
    return walked;
}

/**
 * Fight one spawner's waves to the end: the bot stays in its sight, strikes what it sends, eats between blows. 'beaten' once it
 * gives its reward, 'asleep' when it never woke, 'hurt' when the bot is too hurt to go on with nothing to eat.
 */
async function beat(bot: CompanionBot, at: Position): Promise<'beaten' | 'asleep' | 'hurt' | 'out_of_reach' | 'stopped'> {
    skills.log(bot, `Going to the trial spawner at x:${at.x} y:${at.y} z:${at.z}.`);
    const went = await reach(bot, at, WAKE_REACH);
    if (bot.interrupt_code) return 'stopped';
    // No way there even through the walls: no spawner of this round (walked to again and again, every half second).
    if (!went && bot.entity.position.distanceTo(centre(at)) > STRAYED) return 'out_of_reach';
    const started = Date.now();
    let woke = false;
    const unreached = new Map<number, number>();
    while (Date.now() - started < SPAWNER_MS && !bot.interrupt_code) {
        const spawner = spawnerAt(bot, at);
        if (!spawner) return 'asleep';
        if (BEATEN.has(spawner.state)) return woke || spawner.ominous ? 'beaten' : 'asleep';
        if (spawner.state === 'active') woke = true;
        else if (!woke && Date.now() - started > WAKE_MS) return 'asleep';
        if (bot.health < SPENT) {
            if (!bot.inventory.items().some(stack => bot.registry.foodsByName[stack.name] !== undefined)) return 'hurt';
            await backOut(bot, at);
            // Backed out and still going down: the waves are more than the bot takes on, and it leaves them to the defense.
            if (bot.health < SPENT) return 'hurt';
            continue;
        }
        if (bot.entity.position.distanceTo(centre(at)) > STRAYED) {
            const back = await reach(bot, at, WAKE_REACH);
            if (!back && !bot.interrupt_code && bot.entity.position.distanceTo(centre(at)) > STRAYED) return 'out_of_reach';
        }
        // The fight lets go as soon as the bot is hurt enough to back out: seen through, it went on from one stray to the next
        // down to the last heart, the bot's health only looked at once the room was empty.
        const sent = sentBy(at);
        const outcome = await fight(bot, ROOM, entity => bot.health >= SPENT && sent(entity), { unreached });
        // Between two waves: a meal, as hunger comes, for the engine leaves the fight to eat by itself.
        if (outcome.killed === 0) {
            await eatIfHurt(bot, EAT_BELOW);
            await wait(500);
        }
    }
    return bot.interrupt_code ? 'stopped' : 'asleep';
}

/**
 * Hurt in the middle of the waves: out of the room, away from what it sent, and a meal, as a player backs into the corridor
 * to eat before going back in. The spawner stays awake for a while without a player in sight.
 */
async function backOut(bot: CompanionBot, at: Position): Promise<void> {
    skills.log(bot, `Health down to ${Math.round(bot.health)}: backing out of the room to eat.`);
    const until = Date.now() + MEND_MS;
    // No way away from here (a ledge, a corner of the shaft): the bot mends where it stands rather than ask for the way again and
    // again, which it did three times in four seconds.
    let cornered = false;
    while (bot.health < MENDED && Date.now() < until && !bot.interrupt_code) {
        // Behind a wall from what shoots, when one is near; else away from them all.
        if (!(await mendInCover(bot))) {
            const near = Object.values(bot.entities).filter(sentBy(at));
            // Light-footed: backing out at full tilt, a bot dropped ten blocks into the pit under a spawner, where the strays finished it.
            if (!cornered) cornered = !(await bricks.goTo(bot, near.length > 0 ? { awayFromEntities: near, distance: BACK_OUT } : { awayFrom: at, distance: BACK_OUT }, bricks.LIGHT_FOOTED)).ok;
            await eatIfHurt(bot, MENDED);
            await wait(500);
        }
        // What followed round the wall is struck, as a player in the corridor turns on the one zombie at their heels, then goes
        // back to eating: left at the first one that came round, a bot ended its trial at ten health, and the strays it left
        // behind killed it all the same. A crowd at its heels is walked away from instead.
        const beside = Object.values(bot.entities).filter(entity => entity !== bot.entity && isHostile(entity) && entity.position.distanceTo(bot.entity.position) <= FOLLOWED && inLineOfSight(bot, entity.position, entity.height || 1));
        if (beside.length === 0) continue;
        if (beside.length > FOLLOWERS_STRUCK && !cornered) {
            cornered = !(await bricks.goTo(bot, { awayFromEntities: beside, distance: BACK_OUT }, bricks.LIGHT_FOOTED)).ok;
            continue;
        }
        await fight(bot, FOLLOWED + 1, entity => bot.health >= LAST_STAND && beside.includes(entity));
        if (bot.health < LAST_STAND && !cornered) {
            cornered = !(await bricks.goTo(bot, { awayFromEntities: beside.filter(entity => entity.isValid), distance: BACK_OUT }, bricks.LIGHT_FOOTED)).ok;
            await eatIfHurt(bot, MENDED);
        }
    }
}

/** Open an ominous vault with a key: 'opened' when the key went in, 'refused' when this vault gave the bot its share already. */
async function open(bot: CompanionBot, at: Position): Promise<'opened' | 'refused' | 'out_of_reach' | 'stopped'> {
    const went = await reach(bot, at, 2);
    if (bot.interrupt_code) return 'stopped';
    if (!went && bot.entity.position.distanceTo(centre(at)) > bricks.REACH) {
        skills.log(bot, `No way to the ominous vault at x:${at.x} y:${at.y} z:${at.z}.`);
        return 'out_of_reach';
    }
    const before = held(bot, TRIAL.key);
    const used = await bricks.useOnBlock(bot, TRIAL.key, at);
    if (!used.ok || held(bot, TRIAL.key) >= before) {
        skills.log(bot, `The ominous vault at x:${at.x} y:${at.y} z:${at.z} would not take my key${used.ok ? ': it gave me my share already' : `: ${used.why}`}.`);
        return 'refused';
    }
    // It throws out what it holds one item after another, then shuts.
    const until = Date.now() + VAULT_MS;
    await wait(1500);
    while (Date.now() < until && !bot.interrupt_code) {
        const state = String(bot.blockAt(new Vec3(at.x, at.y, at.z))?.getProperties().vault_state ?? '');
        if (state !== 'unlocking' && state !== 'ejecting') break;
        await wait(500);
    }
    await pickUpNear(bot, at);
    skills.log(bot, `Opened the ominous vault at x:${at.x} y:${at.y} z:${at.z}.`);
    return 'opened';
}

/**
 * Get `count` more of `item` out of the ominous trial chambers around: ominous keys from their spawners, or what their vaults
 * give (a heavy core). 'spent' once every spawner around is beaten and every vault opened, short of it.
 */
export async function trial(bot: CompanionBot, item: ItemName, count: number): Promise<FailureCode | undefined> {
    const target = held(bot, item) + count;
    const fought = new Set<string>();
    const opened = new Set<string>();
    // What no way led to: a round of the chambers where the bot reached nothing is no round that beat them.
    const unreached = new Set<string>();
    // Every spawner and vault seen on the way is kept: the chambers spread wider than the reading round the bot, and a round of
    // them read from where the bot stood ended the trial with eleven spawners never gone to, out of the reading once it had
    // fought its way to the far end.
    const seenSpawners = new Map<string, Position>();
    const seenVaults = new Map<string, Position>();
    const nearest = (a: Position, b: Position) => bot.entity.position.distanceTo(centre(a)) - bot.entity.position.distanceTo(centre(b));
    while (held(bot, item) < target && !bot.interrupt_code) {
        const read = chambers(bot);
        for (const found of read.spawners) seenSpawners.set(keyOf(found.at), found.at);
        for (const at of read.vaults) seenVaults.set(keyOf(at), at);
        const spawners = [...seenSpawners.values()].sort(nearest).flatMap(at => spawnerAt(bot, at) ?? []);
        const vaults = [...seenVaults.values()].sort(nearest);
        if (spawners.length === 0 && vaults.length === 0) {
            skills.log(bot, 'No trial spawner or vault around: the chambers are elsewhere.');
            return 'not_found';
        }
        // A key carried goes into a vault first, unless keys are what was asked for.
        const vault = item === TRIAL.key || held(bot, TRIAL.key) === 0 ? undefined : vaults.find(at => !opened.has(keyOf(at)));
        if (vault) {
            opened.add(keyOf(vault));
            if ((await open(bot, vault)) === 'out_of_reach') unreached.add(keyOf(vault));
            continue;
        }
        // A spawner ominous and beaten already gave its keys; one not ominous turns so as it sees the omen, even resting.
        const spawner = spawners.find(found => !fought.has(keyOf(found.at)) && !(found.ominous && BEATEN.has(found.state)));
        if (!spawner) {
            const beaten = spawners.filter(found => !unreached.has(keyOf(found.at)));
            if (beaten.length === 0 || (unreached.size > 0 && held(bot, TRIAL.key) > 0)) {
                skills.log(bot, `No way to ${unreached.size} of the trial spawners and vaults around: ${held(bot, item)} ${item} carried.`);
                return 'unreachable';
            }
            skills.log(bot, `Every trial spawner around I could reach is beaten${vaults.length > 0 ? ' and every ominous vault opened' : ''}: ${held(bot, item)} ${item} carried. They wake again in half an hour.`);
            return 'spent';
        }
        // The omen is the bot's own or this spawner's: one spawner left ominous across the chambers said "an omen is on", the
        // bottle stayed in the bags, and the waves of plain spawners were fought for keys that open no ominous vault. The trial
        // omen also wears off (a quarter of an hour), and the next plain spawner wants another bottle.
        if (!spawner.ominous && !ownOmen(bot)) {
            if (held(bot, TRIAL.omen) === 0) {
                // No bottle left: the spawners already ominous are still worth their waves, and this one is not.
                fought.add(keyOf(spawner.at));
                if (spawners.some(found => found.ominous && !fought.has(keyOf(found.at)) && !BEATEN.has(found.state))) continue;
                skills.log(bot, `No ominous bottle left to make the trial spawners ominous: ${held(bot, item)} ${item} carried.`);
                return 'missing_blocks';
            }
            await consume(bot, TRIAL.omen);
            // The effect comes with the server's next word on it, a moment after the bottle is drunk.
            for (let waited = 0; waited < OMEN_MS && !ownOmen(bot) && !bot.interrupt_code; waited += 250) await wait(250);
            if (bot.interrupt_code) return undefined;
            // Not drunk, no omen: the spawners stay as they are, and a round of them fought for nothing is no round.
            if (!ownOmen(bot)) {
                skills.log(bot, 'I could not drink the ominous bottle: no omen on me.');
                return 'refused';
            }
        }
        fought.add(keyOf(spawner.at));
        const outcome = await beat(bot, spawner.at);
        if (outcome === 'stopped') return undefined;
        if (outcome === 'hurt') {
            skills.log(bot, `Too hurt to go on (health ${Math.round(bot.health)}): the waves are more than I take on.`);
            return 'outnumbered';
        }
        if (outcome === 'out_of_reach') {
            unreached.add(keyOf(spawner.at));
            skills.log(bot, `No way to the trial spawner at x:${spawner.at.x} y:${spawner.at.y} z:${spawner.at.z}.`);
            continue;
        }
        if (outcome === 'asleep') {
            skills.log(bot, `The trial spawner at x:${spawner.at.x} y:${spawner.at.y} z:${spawner.at.z} did not wake.`);
            continue;
        }
        // Its keys come out one by one as it ejects them.
        const until = Date.now() + REWARD_MS;
        while (Date.now() < until && !bot.interrupt_code && spawnerAt(bot, spawner.at)?.state !== 'cooldown') await wait(500);
        await pickUpNear(bot, spawner.at);
        skills.log(bot, `Beat the trial spawner at x:${spawner.at.x} y:${spawner.at.y} z:${spawner.at.z}: ${held(bot, TRIAL.key)} ominous key(s) carried.`);
    }
    return undefined;
}
