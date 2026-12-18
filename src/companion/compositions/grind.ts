// Levels had at an xp farm: what comes down it struck by hand where the player strikes it.
import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { HOSTILE_ANYWAY } from '../threats.ts';
import type { FailureCode, Position } from '../types.ts';
import { type CompanionBot, bestBlade, metadataOf } from './shared.ts';
import { walk } from './sail.ts';

/** How far a blow reaches, from the eyes to the body struck. */
const REACH = 3;
/** A fist strikes four times a second at full strength. */
const BLOW_MS = 250;
/** A blade swings back to full strength in about this long. */
const BLADE_MS = 650;
/** What a fist finishes in a blow or two: above it (a farm with no fall to weaken them), the blade. */
const FIST_KILLS = 4;
const LOOK_MS = 250;
/** Nothing came down for this long: the farm is not working (its chunks not loaded, a mob cap full elsewhere). */
const IDLE_MS = 90_000;
/** Below this health the bot steps back from the farm: the engine eats and comes back. */
const HURT = 10;
/** Pushed this far off the spot, the bot walks back onto it. */
const ASTRAY = 1.5;
/** A button this close to the spot works the farm's crusher: a block pushed into the heads of what came down. */
const BUTTON_NEAR = 3;
/** A crushing ends when no health has dropped for this long: suffocation strikes every half second. */
const CRUSH_STILL_MS = 1500;
/** A press that changed nothing for this long crushed nothing (the circuit broken, or nothing in it). */
const CRUSH_MS = 15_000;

/** A mob within a blow's reach, at a farm with a crusher. */
export interface Crushed {
    readonly id: number;
    readonly health: number | undefined;
}

/**
 * What to do next at a farm whose button crushes what came down to half a heart, as a player works it: the weakened ones
 * are finished by hand (a fist wears nothing out); one a crushing left whole (a baby zombie, its head under the block)
 * takes the blade; the others wait for the button, pressed only once nothing weakened is left in it, or the next crushing
 * would kill them, and a death by suffocation drops no experience.
 */
export function atCrusher(mobs: readonly Crushed[], spared: ReadonlySet<number>): { readonly act: 'fist' | 'blade' | 'press' | 'wait'; readonly id?: number } {
    const weak = mobs.find(mob => mob.health !== undefined && mob.health <= FIST_KILLS);
    if (weak) return { act: 'fist', id: weak.id };
    const whole = mobs.find(mob => spared.has(mob.id));
    if (whole) return { act: 'blade', id: whole.id };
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
    // The ones a crushing left as they were: struck with the blade from then on.
    const spared = new Set<number>();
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
            const mobs = inReach(bot).map(entity => ({ id: entity.id, health: metadataOf(bot, entity, 'health') }));
            const next = atCrusher(mobs, spared);
            if (next.act === 'press') {
                await crush(bot, button, mobs, spared);
                continue;
            }
            const struckOne = inReach(bot).find(entity => entity.id === next.id);
            if (struckOne) {
                const blade = next.act === 'blade' ? bestBlade(bot) : null;
                if (blade) {
                    if (bot.heldItem?.name !== blade) await bricks.hold(bot, blade);
                } else if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
                if ((await bricks.attack(bot, struckOne)).ok) struck++;
                await bricks.wait(bot, blade ? BLADE_MS : BLOW_MS);
            }
            continue;
        }
        // A fist for what a fall left at a heart or two (it wears nothing out); the best blade for what comes down whole: a
        // farm round a spawner with no fall sends zombies at full health, twenty blows of a fist each.
        const health = metadataOf(bot, target, 'health');
        const blade = health === undefined || health > FIST_KILLS ? bestBlade(bot) : null;
        if (blade) {
            if (bot.heldItem?.name !== blade) await bricks.hold(bot, blade);
        } else if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
        const blow = await bricks.attack(bot, target);
        if (blow.ok) struck++;
        await bricks.wait(bot, blade ? BLADE_MS : BLOW_MS);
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
 * Press the button, then wait as the crusher works: until no health has dropped for a while. What it left as it was is
 * `spared`: out of the block's reach (a baby zombie), the blade's from then on.
 */
async function crush(bot: CompanionBot, button: Position, mobs: readonly Crushed[], spared: Set<number>): Promise<void> {
    if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
    const pressed = await bricks.activateBlock(bot, button);
    if (!pressed.ok) {
        await bricks.wait(bot, LOOK_MS);
        return;
    }
    const start = Date.now();
    const health = new Map(mobs.map(mob => [mob.id, mob.health]));
    let lastDrop = start;
    while (!bot.interrupt_code && Date.now() - start < CRUSH_MS) {
        await bricks.wait(bot, LOOK_MS);
        for (const entity of inReach(bot)) {
            const now = metadataOf(bot, entity, 'health');
            const was = health.get(entity.id);
            if (now !== undefined && was !== undefined && now < was) lastDrop = Date.now();
            if (health.has(entity.id)) health.set(entity.id, now);
        }
        if (lastDrop > start && Date.now() - lastDrop >= CRUSH_STILL_MS) break;
    }
    for (const mob of mobs) if (health.get(mob.id) === mob.health) spared.add(mob.id);
    skills.log(bot, `Crushed at the xp farm: ${mobs.length - mobs.filter(mob => spared.has(mob.id)).length} of ${mobs.length} weakened.`);
}
