// Levels had at an xp farm: what comes down it struck by hand where the player strikes it.
import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { HOSTILE_ANYWAY } from '../threats.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, bestBlade } from './shared.ts';
import { walk } from './sail.ts';

/** How far a blow reaches, from the eyes to the body struck. */
const REACH = 3;
/** A fist strikes four times a second at full strength. */
const BLOW_MS = 250;
/** A blade swings back to full strength in about this long. */
const BLADE_MS = 650;
/**
 * Fist blows a mob takes before the blade comes out: a farm leaves its mobs at a heart or two, and one still standing
 * after this many came down whole (a baby zombie under a crusher, a farm with no fall). The game does not tell a client
 * how hurt a mob is (its health is sent once, when it appears, and not as it changes): the blows are counted instead.
 */
const FIST_TRIES = 4;
const LOOK_MS = 250;
/** Nothing came down for this long: the farm is not working (its chunks not loaded, a mob cap full elsewhere). */
const IDLE_MS = 90_000;
/** Below this health the bot steps back from the farm: the engine eats and comes back. */
const HURT = 10;
/** Pushed this far off the spot, the bot walks back onto it. */
const ASTRAY = 1.5;
/** A button this close to the spot works the farm's crusher: a block pushed into the heads of what came down. */
const BUTTON_NEAR = 3;
/** The block a press sends into the heads shows within this long, or the press did nothing. */
const CRUSH_SHOWS_MS = 2000;
/** The longest a crushing is waited for. */
const CRUSH_MS = 20_000;

/** The blade once a mob stood up to the fist blows a weakened one dies of, the fist before. */
export const bladeFor = (blows: number) => blows >= FIST_TRIES;

/**
 * What to do next at a farm whose button crushes what came down to half a heart, as a player works it: what was in it
 * during the last crushing is finished by hand (a fist wears nothing out, and the blade comes out for one that stands
 * up to it); what came down since waits for the button, pressed only once none of those is left: the next crushing
 * would kill them, and a death by suffocation drops no experience.
 */
export function atCrusher(mobs: readonly number[], crushed: ReadonlySet<number>, blows: ReadonlyMap<number, number>): { readonly act: 'fist' | 'blade' | 'press' | 'wait'; readonly id?: number } {
    const weak = mobs.find(id => crushed.has(id));
    if (weak !== undefined) return { act: bladeFor(blows.get(weak) ?? 0) ? 'blade' : 'fist', id: weak };
    return mobs.length > 0 ? { act: 'press' } : { act: 'wait' };
}

/**
 * Stand on the spot the player kills from at an xp farm and strike what comes within reach, empty-handed: a farm leaves
 * its mobs at a heart or two, and a fist wears nothing out. Until the experience reaches `level`; nothing coming for a
 * while is `idle`, and the bot steps back when hurt (the engine eats, then sends it again).
 */
export async function grind(bot: CompanionBot, at: Position, level: number): Promise<FailureCode | undefined> {
    const spot = { x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) };
    const back = async () => {
        const walked = await walk(bot, { cell: spot, within: 1 });
        if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: spot, within: 1 }, bricks.LIGHT_FOOTED);
    };
    await back();
    if (bot.interrupt_code) return undefined;
    const before = bot.experience.level;
    let idle = 0;
    let struck = 0;
    // What was in the farm during the last crushing, and the fist blows each mob took.
    const crushed = new Set<number>();
    const blows = new Map<number, number>();
    const strike = async (target: Entity) => {
        const blade = bladeFor(blows.get(target.id) ?? 0) ? bestBlade(bot) : null;
        if (blade) {
            if (bot.heldItem?.name !== blade) await bricks.hold(bot, blade);
        } else if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
        if ((await bricks.attack(bot, target)).ok) {
            struck++;
            if (!blade) blows.set(target.id, (blows.get(target.id) ?? 0) + 1);
        }
        await bricks.wait(bot, blade ? BLADE_MS : BLOW_MS);
    };
    while (!bot.interrupt_code && bot.experience.level < level) {
        if (bot.health < HURT) {
            skills.log(bot, `Hurt at the xp farm (health ${Math.round(bot.health)}): stepping back to heal.`);
            return undefined;
        }
        const here = bot.entity.position;
        if (Math.hypot(here.x - (spot.x + 0.5), here.z - (spot.z + 0.5)) > ASTRAY) await back();
        const target = nearestInReach(bot);
        if (!target) {
            idle += LOOK_MS;
            if (idle >= IDLE_MS) {
                skills.log(bot, `Nothing came down the xp farm for ${IDLE_MS / 1000} s: level ${bot.experience.level}, ${level} wanted.`);
                return 'idle';
            }
            await bricks.wait(bot, LOOK_MS);
            continue;
        }
        idle = 0;
        const button = buttonNear(bot, spot);
        if (button) {
            const mobs = inReach(bot);
            const next = atCrusher(mobs.map(entity => entity.id), crushed, blows);
            if (next.act === 'press') {
                crushed.clear();
                for (const id of await crush(bot, button)) crushed.add(id);
                continue;
            }
            const one = mobs.find(entity => entity.id === next.id);
            if (one) await strike(one);
            continue;
        }
        // A fist for what a fall left at a heart or two (it wears nothing out); the blade for what stands up to it.
        await strike(target);
    }
    if (!bot.interrupt_code) skills.log(bot, `Level ${bot.experience.level} at the xp farm (from ${before}), ${struck} blow(s).`);
    return undefined;
}

/** The hostile mob nearest the eyes within a blow's reach. */
function nearestInReach(bot: CompanionBot): Entity | undefined {
    return inReach(bot)[0];
}

/** The hostile mobs within a blow's reach, nearest the eyes first. */
function inReach(bot: CompanionBot): Entity[] {
    const eyes = bot.entity.position.offset(0, bot.entity.height ?? 1.62, 0);
    const hostile = (entity: Entity) => entity.type === 'hostile' || (entity.name !== undefined && HOSTILE_ANYWAY.has(entity.name));
    const distance = (entity: Entity) => eyes.distanceTo(entity.position.offset(0, (entity.height ?? 1) / 2, 0));
    return (Object.values(bot.entities) as Entity[])
        .filter(entity => entity !== (bot.entity as unknown) && hostile(entity) && distance(entity) <= REACH)
        .sort((a, b) => distance(a) - distance(b));
}

/** The button the player works the farm's crusher with, beside the spot they kill from. */
function buttonNear(bot: CompanionBot, spot: Position): Position | undefined {
    const found = bot.findBlocks({
        point: bot.entity.position.offset(0, 1, 0),
        maxDistance: BUTTON_NEAR + 2,
        count: 8,
        matching: block => block.name.endsWith('_button'),
    });
    return found
        .filter(at => Math.max(Math.abs(at.x - spot.x), Math.abs(at.y - spot.y), Math.abs(at.z - spot.z)) <= BUTTON_NEAR)
        .map(at => ({ x: at.x, y: at.y, z: at.z }))[0];
}

/**
 * Press the button, then wait as the crusher works, as a player watches it: the block shows in the heads of what came
 * down, and the press is over when it is gone from them. The mobs that were there are its; none of them, the press did
 * nothing, and what is there is struck as it is.
 */
async function crush(bot: CompanionBot, button: Position): Promise<number[]> {
    if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
    const there = inReach(bot).map(entity => entity.id);
    const pressed = await bricks.activateBlock(bot, button);
    if (!pressed.ok) {
        await bricks.wait(bot, LOOK_MS);
        return there;
    }
    const start = Date.now();
    let shown = false;
    while (!bot.interrupt_code && Date.now() - start < CRUSH_MS) {
        await bricks.wait(bot, LOOK_MS);
        const inHeads = inReach(bot).some(entity => headIn(bot, entity));
        if (inHeads) shown = true;
        else if (shown || Date.now() - start > CRUSH_SHOWS_MS) break;
    }
    skills.log(bot, shown ? `Crushed ${there.length} at the xp farm.` : 'The xp farm\'s button crushed nothing.');
    return there;
}

/** Whether a block that stops a body stands at the eyes of this one. */
function headIn(bot: CompanionBot, entity: Entity): boolean {
    const eyes = entity.position.offset(0, (entity.height ?? 1.95) * 0.85, 0);
    return bot.blockAt(eyes)?.boundingBox === 'block';
}
