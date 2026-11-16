import type { Entity } from 'prismarine-entity';
import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import type { Crop } from '../crops.ts';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName, MobName, Position } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, cropsAt, held } from './shared.ts';
import { HUNT_RANGE } from './hunt.ts';

// ---- harvest -----------------------------------------------------------------------

const MAX_HARVEST_FAILURES = 3;

/**
 * Harvest the ripe plants of a crop until `count` more of what it gives is held, or none
 * is left ripe. Each plant is taken from beside it, what it drops is picked up, and it is
 * sown again on the spot: a field that is harvested stays a field.
 */
export async function harvest(bot: CompanionBot, crop: Crop, count: number): Promise<void> {
    const start = held(bot, crop.gives);
    const skipped = new Set<string>();
    let reaped = 0;
    let failures = 0;
    while (held(bot, crop.gives) - start < count && failures < MAX_HARVEST_FAILURES && !bot.interrupt_code) {
        const position = cropsAt(bot, crop, 'ripe', SCAN_RANGE).find(found => !skipped.has(found.toString()));
        if (!position) break;
        const cell = { x: position.x, y: position.y, z: position.z };
        // Walking only: nothing is broken or built on the way to a field, and its earth is walked round when it can be.
        await bricks.goTo(bot, { cell, within: 3 }, bricks.LIGHT_FOOTED);
        if (bot.interrupt_code) break;
        const broken = await bricks.breakBlock(bot, cell);
        if (!broken.ok) {
            skipped.add(position.toString());
            failures++;
            skills.log(bot, `Could not harvest the ${crop.block} at x:${cell.x} y:${cell.y} z:${cell.z}: ${broken.why} ${broken.detail}`);
            continue;
        }
        reaped++;
        failures = 0;
        // What it gave takes a moment to land.
        await bricks.wait(bot, 300);
        for (let round = 0; round < 6 && !bot.interrupt_code; round++) {
            if (!(await bricks.pickUp(bot, 6)).ok) break;
        }
        // Sown again, unless the rule that does it right after the harvest already has.
        // On the ground it grows on only: the cut end of a sugar cane stands on its own foot, which grows back by itself.
        const ground = bricks.blockAt(bot, { ...cell, y: cell.y - 1 });
        if (ground !== null && crop.ground.includes(ground) && bricks.blockAt(bot, cell) === 'air' && held(bot, crop.seed) > 0) await bricks.placeBlock(bot, crop.seed, cell);
    }
    const left = cropsAt(bot, crop, 'growing', SCAN_RANGE).length;
    skills.log(bot, `Harvested ${reaped} ${crop.block}, got ${held(bot, crop.gives) - start} ${crop.gives}. ${left} still growing.`);
}

// ---- livestock ---------------------------------------------------------------------

/** The creatures of a kind within range of a point (of the bot when null), nearest first, grown and young apart. */
export function creaturesNear(bot: CompanionBot, mob: MobName, near: Position | null, within: number): { adults: Entity[]; young: Entity[] } {
    const centre = near ? new Vec3Class(near.x + 0.5, near.y, near.z + 0.5) : bot.entity.position;
    const found = Object.values(bot.entities)
        .filter(entity => entity !== bot.entity && entity.name === mob && entity.position.distanceTo(centre) <= within)
        .sort((a, b) => a.position.distanceTo(centre) - b.position.distanceTo(centre));
    const isYoung = (entity: Entity) => Boolean(entity.metadata[16]);
    return { adults: found.filter(entity => !isYoung(entity)), young: found.filter(isYoung) };
}

/** Of several foods that do the same, the one carried in the largest number. */
function foodAtHand(bot: CompanionBot, foods: readonly ItemName[]): ItemName | undefined {
    return [...foods].sort((a, b) => held(bot, b) - held(bot, a)).find(food => held(bot, food) > 0);
}

/**
 * Feed grown animals of a kind so that they breed: two by two, each one fed from beside it.
 * An animal that bred a few minutes ago does not take the food, and neither does a young one.
 */
export async function breed(bot: CompanionBot, mob: MobName, foods: readonly ItemName[], pairs: number): Promise<FailureCode | undefined> {
    const food = foodAtHand(bot, foods);
    if (!food) {
        skills.log(bot, `Nothing to feed the ${mob}s with: it takes ${foods.join(' or ')}.`);
        return undefined;
    }
    let fed = 0;
    for (const animal of creaturesNear(bot, mob, null, HUNT_RANGE).adults) {
        if (fed >= pairs * 2 || held(bot, food) === 0 || bot.interrupt_code) break;
        // Walking only: a pen is entered by its gate, never through its fence.
        const walked = await bricks.goTo(bot, { entity: animal, within: 2 }, bricks.LIGHT_FOOTED);
        if (!walked.ok && animal.position.distanceTo(bot.entity.position) > 4) continue;
        const before = held(bot, food);
        await bricks.useOnEntity(bot, food, animal);
        await bricks.wait(bot, 300);
        if (held(bot, food) < before) fed++;
    }
    if (bot.interrupt_code) return undefined;
    const made = Math.floor(fed / 2);
    // None took it, or one did and has no mate that will: nothing bred.
    if (made === 0) {
        skills.log(bot, fed === 0 ? `None of the ${mob}s took the ${food}.` : `Only one ${mob} took the ${food}: the others bred a moment ago, or are too young.`);
        return 'resting';
    }
    skills.log(bot, `Fed ${fed} ${mob}(s) with ${food}: ${made} pair(s) will breed${fed % 2 === 1 ? ', one was left without a mate' : ''}. The young take a while to grow.`);
    return undefined;
}

/** How far ahead of an animal the bot lets itself get before waiting for it. */
const LEAD = 6;
const HERD_NEAR = 4;
const LEG_TIMEOUT_MS = 180_000;
const GATE_REACH = 8;

/** The fence gates around a point that stand open. */
function openGates(bot: CompanionBot, around: Position): Vec3[] {
    const ids = Object.values(bot.registry.blocksByName).filter(block => block.name.endsWith('_fence_gate')).map(block => block.id);
    return bot
        .findBlocks({ matching: ids, maxDistance: GATE_REACH, count: 16, point: new Vec3Class(around.x, around.y, around.z) })
        .filter(position => String(bot.blockAt(position)?.getProperties().open) === 'true');
}

/**
 * Lead animals of a kind to a spot, one after the other: they follow whoever holds what they
 * eat. The bot keeps to their pace, waits for them at the spot, puts the food away so that
 * they stay, walks back out, and shuts behind it the gates it found shut.
 */
export async function herd(bot: CompanionBot, mob: MobName, foods: readonly ItemName[], count: number, to: Position): Promise<void> {
    const food = foodAtHand(bot, foods);
    if (!food) {
        skills.log(bot, `Nothing to lead the ${mob}s with: it takes ${foods.join(' or ')}.`);
        return;
    }
    const from = bot.entity.position.floored();
    const wereOpen = new Set(openGates(bot, to).map(String));
    const there = () => {
        const { adults, young } = creaturesNear(bot, mob, to, HERD_NEAR);
        return adults.length + young.length;
    };
    const tried = new Set<number>();
    while (there() < count && !bot.interrupt_code) {
        const centre = new Vec3Class(to.x + 0.5, to.y, to.z + 0.5);
        const { adults, young } = creaturesNear(bot, mob, null, HUNT_RANGE);
        const animal = [...adults, ...young].find(candidate => !tried.has(candidate.id) && candidate.position.distanceTo(centre) > HERD_NEAR);
        console.log(`[herd] ${there()}/${count} there, ${adults.length} grown and ${young.length} young ${mob} around, ${animal ? `leading one from ${animal.position.floored()}` : 'none left to lead'}`);
        if (!animal) break;
        tried.add(animal.id);
        await bricks.hold(bot, food);
        await bricks.goTo(bot, { entity: animal, within: 3 }, bricks.LIGHT_FOOTED);
        // To the spot, at the animal's pace: the walk is dropped whenever it falls behind, and taken up again once it has caught up.
        const started = Date.now();
        while (!bot.interrupt_code && Date.now() - started < LEG_TIMEOUT_MS && bot.entities[animal.id] !== undefined) {
            if (bot.entity.position.distanceTo(centre) <= 1.5) break;
            const behind = () => animal.position.distanceTo(bot.entity.position) > LEAD;
            const watch = setInterval(() => {
                if (behind()) bricks.halt(bot);
            }, 250);
            try {
                await bricks.goTo(bot, { cell: to, within: 1 }, bricks.LIGHT_FOOTED);
            } finally {
                clearInterval(watch);
            }
            await bricks.wait(bot, () => !behind() || bot.entities[animal.id] === undefined, 8000);
            if (behind()) break; // it lost interest: the next one
        }
        // Let it come all the way in.
        await bricks.wait(bot, () => animal.position.distanceTo(centre) <= HERD_NEAR || bot.entities[animal.id] === undefined, 10_000);
        console.log(`[herd] bot at ${bot.entity.position.floored()}, the ${mob} at ${animal.position.floored()}, ${animal.position.distanceTo(centre).toFixed(1)} from the spot`);
    }
    // Food out of the hand, or they follow the bot back out.
    const other = bot.inventory.items().find(stack => !foods.includes(stack.name));
    if (other) await bricks.hold(bot, other.name);
    await bricks.goTo(bot, { cell: { x: from.x, y: from.y, z: from.z }, within: 1 }, bricks.LIGHT_FOOTED);
    for (const gate of openGates(bot, to)) {
        if (wereOpen.has(String(gate)) || bot.interrupt_code) continue;
        const cell = { x: gate.x, y: gate.y, z: gate.z };
        await bricks.goTo(bot, { cell, within: 3 }, bricks.LIGHT_FOOTED);
        await bricks.activateBlock(bot, cell);
    }
    skills.log(bot, `${there()} ${mob}(s) at x:${to.x} y:${to.y} z:${to.z}.`);
}
