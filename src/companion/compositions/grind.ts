// Levels had at an xp farm: what comes down it struck where the player strikes it, the farm worked as they said.
import type { Entity } from 'prismarine-entity';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { HOSTILE_ANYWAY } from '../threats.ts';
import type { FailureCode, MachineStep, Position } from '../types.ts';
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
/** How far from the eyes a button or lever the farm is worked with is pressed: an arm's reach for a block. */
const PRESS_REACH = 4.5;
/** The longest the mobs in reach are struck for in one turn of the way a farm is worked: one that cannot be reached is left. */
const STRIKE_MS = 60_000;

/** The blade once a mob stood up to the fist blows a weakened one dies of, the fist before. */
export const bladeFor = (blows: number) => blows >= FIST_TRIES;

/**
 * Stand on the spot the player kills from at an xp farm and work it as they said (`use`, from their words or the pattern
 * that built it), each time mobs come within reach: a button or lever pressed, a wait, what is in reach struck until none
 * is left. Told nothing, what comes within reach is struck, a fist first: a farm leaves its mobs at a heart or two, and a
 * fist wears nothing out. Until the experience reaches `level`; nothing coming for a while is `idle`, and the bot steps
 * back when hurt (the engine eats, then sends it again).
 */
export async function grind(bot: CompanionBot, at: Position, level: number, use: readonly MachineStep[] = []): Promise<FailureCode | undefined> {
    const spot = { x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) };
    // On the spot itself: the button the farm is worked with is in reach from there, and one block over it was not.
    const back = async () => {
        const walked = await walk(bot, { cell: spot, within: 0 });
        if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: spot, within: 1 }, bricks.LIGHT_FOOTED);
    };
    await back();
    if (bot.interrupt_code) return undefined;
    const before = bot.experience.level;
    let idle = 0;
    let struck = 0;
    // The fist blows each mob took: the game does not say how hurt it is.
    const blows = new Map<number, number>();
    const strike = async (target: Entity, hand: boolean) => {
        const blade = !hand || bladeFor(blows.get(target.id) ?? 0) ? bestBlade(bot) : null;
        if (blade) {
            if (bot.heldItem?.name !== blade) await bricks.hold(bot, blade);
        } else if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
        if ((await bricks.attack(bot, target)).ok) {
            struck++;
            if (!blade) blows.set(target.id, (blows.get(target.id) ?? 0) + 1);
        }
        await bricks.wait(bot, blade ? BLADE_MS : BLOW_MS);
    };
    const hurt = () => bot.health < HURT;
    while (!bot.interrupt_code && bot.experience.level < level) {
        if (hurt()) {
            skills.log(bot, `Hurt at the xp farm (health ${Math.round(bot.health)}): stepping back to heal.`);
            return undefined;
        }
        const here = bot.entity.position;
        if (Math.hypot(here.x - (spot.x + 0.5), here.z - (spot.z + 0.5)) > ASTRAY) await back();
        const target = inReach(bot)[0];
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
        if (use.length === 0) {
            await strike(target, true);
            continue;
        }
        // One turn of the way the player works it, whole: a press left halfway (a gate shut, never opened again) stops the farm.
        for (const step of use) {
            if (bot.interrupt_code) break;
            if (step.do === 'press') await press(bot);
            else if (step.do === 'wait') await bricks.wait(bot, step.seconds * 1000);
            else {
                const until = Date.now() + STRIKE_MS;
                for (let one = inReach(bot)[0]; one && Date.now() < until && !bot.interrupt_code && !hurt(); one = inReach(bot)[0]) await strike(one, step.with === 'hand');
            }
        }
    }
    if (!bot.interrupt_code) skills.log(bot, `Level ${bot.experience.level} at the xp farm (from ${before}), ${struck} blow(s).`);
    return undefined;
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

/** Press the button or lever the farm is worked with: the one nearest the eyes, within an arm's reach. */
async function press(bot: CompanionBot): Promise<void> {
    if (bot.heldItem) await bot.unequip('hand').catch(() => undefined);
    const eyes = bot.entity.position.offset(0, bot.entity.height ?? 1.62, 0);
    const found = bot
        .findBlocks({ point: eyes, maxDistance: Math.ceil(PRESS_REACH), count: 16, matching: block => block.name.endsWith('_button') || block.name === 'lever' })
        .filter(at => at.offset(0.5, 0.5, 0.5).distanceTo(eyes) <= PRESS_REACH)
        .sort((a, b) => a.distanceTo(eyes) - b.distanceTo(eyes))[0];
    if (!found) {
        skills.log(bot, 'No button or lever within reach of the xp farm\'s spot: the way it is worked says to press one.');
        return;
    }
    const pressed = await bricks.activateBlock(bot, { x: found.x, y: found.y, z: found.z });
    skills.log(bot, pressed.ok ? `Pressed the ${bot.blockAt(found)?.name ?? 'button'} of the xp farm.` : `Could not press the xp farm's button: ${pressed.why}.`);
}
