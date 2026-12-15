import type { Entity } from 'prismarine-entity';
import { Vec3 } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { PETS } from '../engine/knowledge.ts';
import type { FailureCode, MobName } from '../types.ts';
import { type CompanionBot, metadataOf, wait } from './shared.ts';

// ---- pets --------------------------------------------------------------------------
//
// A wolf, a cat or a parrot is tamed the way a player does it: what it eats is held out to it and given,
// mouthful after mouthful, until hearts rise (one time in three). A cat runs from whoever walks at it, and
// comes to whoever stands with a fish in hand: so the fish is held all the way, and the last steps are left
// to the cat. The game sits a pet down as soon as it is tame: the bot stands it up again, so that it follows,
// as a player does with the pet they wanted. The game knows whose it is, so nothing is remembered here.

/** How far a wild one is gone to. */
const PET_RANGE = 48;
/** Mouthfuls given to one creature before it is given up: past this, bad luck is not the reason. */
const MOST_MOUTHFULS = 15;
/** Walks that came no nearer before a creature is given up (a parrot in a tree top, a cat that keeps running). */
const MOST_MISSES = 4;
/** A cat comes to a fish held out by someone standing still: how long it is waited for, and from how near. */
const TEMPT_MS = 6_000;
const TEMPT_FROM = 6;

/** The game's flags of a creature that can be tamed: it sits, it is tame. */
const SITTING = 0x01;
const TAME = 0x04;

const flagsOf = (bot: CompanionBot, creature: Entity): number => metadataOf(bot, creature, 'flags') ?? 0;
const plain = (uuid: unknown): string => (typeof uuid === 'string' ? uuid.replaceAll('-', '').toLowerCase() : '');

function ownerOf(bot: CompanionBot, creature: Entity): string {
    const keys = (bot.registry.entitiesByName[creature.name ?? ''] as { metadataKeys?: readonly string[] } | undefined)?.metadataKeys;
    const index = keys?.indexOf('owneruuid') ?? -1;
    return index >= 0 ? plain((creature.metadata as unknown[] | undefined)?.[index]) : '';
}

export const isPetTame = (bot: CompanionBot, creature: Entity): boolean => (flagsOf(bot, creature) & TAME) !== 0;
/** A pet the bot tamed: the game says whose it is. */
export const isOwnPet = (bot: CompanionBot, creature: Entity): boolean => isPetTame(bot, creature) && ownerOf(bot, creature) === plain(bot.player?.uuid);
export const isSitting = (bot: CompanionBot, creature: Entity): boolean => (flagsOf(bot, creature) & SITTING) !== 0;

/**
 * How many parrots ride on the bot's shoulders. A parrot that follows its owner perches there, and is then no creature of the
 * world but a part of the player (a number on each shoulder, 0 when bare); it gets down when the player falls half a block.
 */
export const shoulderParrots = (bot: CompanionBot): number =>
    ['shoulder_parrot_left', 'shoulder_parrot_right'].filter(side => (metadataOf(bot, bot.entity, side) ?? 0) > 0).length;

/** The bot's own pets in sight, nearest first. */
export function ownPets(bot: CompanionBot, within = PET_RANGE): Entity[] {
    const here = bot.entity.position;
    return Object.values(bot.entities)
        .filter(entity => PETS[entity.name ?? ''] !== undefined && isOwnPet(bot, entity) && entity.position.distanceTo(here) <= within)
        .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here));
}

/** Tame up to `count` wild creatures of a kind by feeding them. Resolves to how many were tamed. */
export async function befriend(bot: CompanionBot, kind: MobName, count: number): Promise<{ tamed: number; code?: FailureCode }> {
    const pet = PETS[kind];
    if (!pet) return { tamed: 0, code: 'refused' };
    const food = () => bot.inventory.items().find(stack => pet.food.includes(stack.name));
    let tamed = 0;
    const tried = new Set<number>();
    while (tamed < count && !bot.interrupt_code) {
        if (!food()) {
            // No failure: the plan sees what is missing and gathers more of it.
            skills.log(bot, `I have nothing left a ${kind} eats (${pet.food.join(', ')}).`);
            return { tamed };
        }
        const here = bot.entity.position;
        const creature = Object.values(bot.entities)
            .filter(entity => entity.name === kind && !tried.has(entity.id) && !isPetTame(bot, entity) && entity.position.distanceTo(here) <= PET_RANGE)
            .sort((a, b) => a.position.distanceTo(here) - b.position.distanceTo(here))[0];
        if (!creature) break;
        tried.add(creature.id);
        const given = await feed(bot, creature, food);
        if (isOwnPet(bot, creature)) {
            tamed++;
            const follows = await seat(bot, creature, false);
            skills.log(bot, `The ${kind} is mine${given > 1 ? ` after ${given} mouthfuls` : ''}; ${follows ? 'it follows me' : 'it sits where it is'}.`);
        } else skills.log(bot, `The ${kind} is still wild after ${given} mouthful(s).`);
    }
    if (tamed === 0 && !bot.interrupt_code) skills.log(bot, `No wild ${kind} within reach to tame.`);
    // Cut short (a threat, the player) is no proof that none is left: the engine takes it back.
    return { tamed, ...(tamed < count && !bot.interrupt_code ? { code: 'not_found' as const } : {}) };
}

/** Feed one creature until it is tame, food runs out or it cannot be come near. Resolves to the mouthfuls given. */
async function feed(bot: CompanionBot, creature: Entity, food: () => { name: string } | undefined): Promise<number> {
    let given = 0;
    let misses = 0;
    while (!isPetTame(bot, creature) && given < MOST_MOUTHFULS && misses < MOST_MISSES && bot.entities[creature.id] && !bot.interrupt_code) {
        const stack = food();
        if (!stack) break;
        // Held out from the start: a cat comes to what it sees in a hand, and runs from whoever walks at it empty-handed.
        const held = bot.inventory.items().find(candidate => candidate.name === stack.name);
        if (held && bot.heldItem?.name !== held.name) await bot.equip(held, 'hand');
        if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5) {
            await bricks.goTo(bot, { entity: creature, within: 2 });
            if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5 && bot.entity.position.distanceTo(creature.position) <= TEMPT_FROM) {
                // Near enough to be seen with it: stand still, food in hand, and let it come.
                await bot.lookAt(creature.position.offset(0, creature.height * 0.6, 0), true);
                for (let waited = 0; waited < TEMPT_MS && bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5; waited += 250) await wait(250);
            }
            if (bot.entity.position.distanceTo(creature.position) > bricks.REACH - 0.5) {
                misses++;
                continue;
            }
        }
        const used = await bricks.useOnEntity(bot, stack.name, creature);
        if (!used.ok) {
            misses++;
            continue;
        }
        given++;
        // Hearts or smoke come a moment after the mouthful.
        for (let waited = 0; waited < 1000 && !isPetTame(bot, creature); waited += 200) await wait(200);
    }
    return given;
}

// ---- sit, or follow ----------------------------------------------------------------

/** How far the bot looks for room to jump, under leaves or a roof. */
const JUMP_ROOM_WITHIN = 6;

/** Jump, and wait for the parrots to get down: a fall of half a block makes them. */
async function jump(bot: CompanionBot): Promise<boolean> {
    bot.setControlState('jump', true);
    await wait(300);
    bot.setControlState('jump', false);
    for (let waited = 0; waited < 2000 && shoulderParrots(bot) > 0; waited += 100) await wait(100);
    return shoulderParrots(bot) === 0;
}

/** Get the parrots off the shoulders: a jump where the bot stands, else where nothing is over its head. */
async function shakeOff(bot: CompanionBot): Promise<void> {
    if (await jump(bot)) return;
    const air = (x: number, y: number, z: number) => bot.blockAt(new Vec3(x, y, z))?.boundingBox === 'empty';
    const { x: fx, y: fy, z: fz } = bot.entity.position.floored();
    let best: { x: number; y: number; z: number; d: number } | null = null;
    for (let dx = -JUMP_ROOM_WITHIN; dx <= JUMP_ROOM_WITHIN; dx++) {
        for (let dz = -JUMP_ROOM_WITHIN; dz <= JUMP_ROOM_WITHIN; dz++) {
            for (let dy = -2; dy <= 2; dy++) {
                const [x, y, z] = [fx + dx, fy + dy, fz + dz];
                const d = Math.abs(dx) + Math.abs(dz) + Math.abs(dy);
                if (best && best.d <= d) continue;
                if (bot.blockAt(new Vec3(x, y - 1, z))?.boundingBox !== 'block' || !air(x, y, z) || !air(x, y + 1, z) || !air(x, y + 2, z)) continue;
                best = { x, y, z, d };
            }
        }
    }
    if (!best) return;
    await bricks.goTo(bot, { cell: { x: best.x, y: best.y, z: best.z }, within: 0 });
    // Walking there may have been enough: a step down shakes them off as well.
    if (shoulderParrots(bot) > 0) await jump(bot);
}

/** How far off a pet is gone to, to be told to sit or to follow. */
const ORDER_RANGE = 32;
/** Clicks on one pet before it is given up: each one turns it over, from sitting to standing or back. */
const MOST_CLICKS = 3;
/** How far from the player's eyes a pet may be to be the one they look at, and how far off the line of their eyes. */
const LOOKED_AT_WITHIN = 24;
const LOOK_SLACK = 0.6;

/** How long a parrot in the air is given to land: the game only takes an order from one that stands. */
const LANDING_MS = 8_000;

/** Standing on a block: the game does not tell it of another creature, so it is read from where its feet are. */
function landed(bot: CompanionBot, pet: Entity): boolean {
    const { y } = pet.position;
    const below = bot.blockAt(pet.position.offset(0, -0.1, 0));
    return below !== null && below.boundingBox === 'block' && y - Math.floor(y) < 0.1;
}

/** Sit a pet down, or stand it up to follow: a click with an empty hand, as a player does, until it is as wanted. */
async function seat(bot: CompanionBot, pet: Entity, sit: boolean): Promise<boolean> {
    for (let clicks = 0; isSitting(bot, pet) !== sit && clicks < MOST_CLICKS && bot.entities[pet.id] && !bot.interrupt_code; clicks++) {
        if (bot.entity.position.distanceTo(pet.position) > bricks.REACH - 0.5) {
            const walked = await bricks.goTo(bot, { entity: pet, within: 2 });
            if (!walked.ok) return false;
        }
        // A parrot flying round its owner comes down beside one who stands still.
        if (pet.name === 'parrot') {
            for (let waited = 0; waited < LANDING_MS && !landed(bot, pet) && bot.entities[pet.id]; waited += 200) await wait(200);
            if (bot.entity.position.distanceTo(pet.position) > bricks.REACH - 0.5) continue;
        }
        if (!(await bricks.useOnEntity(bot, null, pet)).ok) return false;
        for (let waited = 0; waited < 1000 && isSitting(bot, pet) !== sit; waited += 100) await wait(100);
    }
    return isSitting(bot, pet) === sit;
}

/** The pet the player looks at: the one nearest the line of their eyes, if any is close to it. */
function lookedAt(bot: CompanionBot, player: string, pets: readonly Entity[]): Entity | undefined {
    const who = bot.players[player]?.entity;
    if (!who) return undefined;
    const eyes = who.position.offset(0, who.height ?? 1.62, 0);
    // Mineflayer's angles: a yaw of 0 looks north (towards -z), a positive pitch looks up.
    const sight = new Vec3(-Math.sin(who.yaw) * Math.cos(who.pitch), Math.sin(who.pitch), -Math.cos(who.yaw) * Math.cos(who.pitch));
    let best: { pet: Entity; off: number } | undefined;
    for (const pet of pets) {
        const to = pet.position.offset(0, (pet.height ?? 0.8) / 2, 0).minus(eyes);
        const along = to.dot(sight);
        if (along <= 0 || along > LOOKED_AT_WITHIN) continue;
        // How far the pet stands from the line of the eyes, against its own size.
        const off = to.minus(sight.scaled(along)).norm();
        if (off <= LOOK_SLACK + (pet.width ?? 0.6) / 2 && (!best || off < best.off)) best = { pet, off };
    }
    return best?.pet;
}

/**
 * Tell the bot's own pets of a kind (all of them when `kind` is null) to sit, or to stand up and follow it: the one the player
 * looks at when they look at one of them, else all of them in sight. Not found when the bot has none such in sight.
 */
export async function orderPets(bot: CompanionBot, kind: MobName | null, sit: boolean, player: string | null): Promise<FailureCode | undefined> {
    const parrots = kind === null || kind === 'parrot' ? shoulderParrots(bot) : 0;
    // A parrot on a shoulder follows already; to sit, it has to get down first: a jump does it, where there is room to jump.
    if (parrots > 0 && sit) await shakeOff(bot);
    const mine = ownPets(bot, ORDER_RANGE).filter(pet => kind === null || pet.name === kind);
    if (mine.length === 0 && parrots > 0 && !sit) {
        skills.log(bot, `My parrot is on my shoulder: it follows me already.`);
        return undefined;
    }
    if (mine.length === 0) {
        skills.log(bot, `I have no ${kind ?? 'pet'} of my own in sight.`);
        return 'not_found';
    }
    const pointed = player ? lookedAt(bot, player, mine) : undefined;
    const told = pointed ? [pointed] : mine;
    let done = 0;
    for (const pet of told) {
        if (bot.interrupt_code) return undefined;
        if (await seat(bot, pet, sit)) done++;
    }
    const what = `${told.length === 1 ? `my ${told[0]?.name}` : `${done} of my ${told.length} pets`}`;
    skills.log(bot, done === told.length ? `Told ${what} to ${sit ? 'sit' : 'follow me'}.` : `Could not reach ${what} to tell it to ${sit ? 'sit' : 'follow me'}.`);
    return done === 0 ? 'unreachable' : undefined;
}
