import type { Entity } from 'prismarine-entity';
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
// to the cat. Tame, it sits where it is; the game knows whose it is, so nothing is remembered here.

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
            skills.log(bot, `The ${kind} is mine${given > 1 ? ` after ${given} mouthfuls` : ''}; it sits where it is.`);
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
