import type { Entity } from 'prismarine-entity';
import { type Vec3, Vec3 as Vec3Class } from 'vec3';
import * as skills from '../../agent/library/skills.js';
import { type Crop, footSide, ofPlant, SIDES, sownBack } from '../crops.ts';
import * as bricks from '../bricks/index.ts';
import type { FailureCode, ItemName, MobName, Position } from '../types.ts';
import { type CompanionBot, SCAN_RANGE, cropsAt, held, markUnreachable } from './shared.ts';
import { walk } from './sail.ts';
import { HUNT_RANGE } from './hunt.ts';
import { PEN_BLOCK, several } from '../livestock.ts';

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
        const found = cropsAt(bot, crop, 'ripe', SCAN_RANGE).find(found => !skipped.has(found.toString()));
        if (!found) break;
        const position = lowestCut(bot, crop, found);
        const cell = { x: position.x, y: position.y, z: position.z };
        // Walking first: nothing is broken or built on the way to a field, and its earth is walked round when it can be.
        // A plant out of reach on foot (a fungus up a cliff) is climbed to, as a player would: the rules keep fields whole.
        const onFoot = await walk(bot, { cell, within: 3 }, bricks.LIGHT_FOOTED);
        if (!onFoot.ok && !bot.interrupt_code) await walk(bot, { cell, within: 3 });
        if (bot.interrupt_code) break;
        // What is picked by hand is picked: the plant stays, and bears again.
        if (crop.picked) {
            const before = held(bot, crop.gives);
            const picked = await bricks.activateBlock(bot, cell);
            await bricks.wait(bot, 300);
            for (let round = 0; round < 3 && !bot.interrupt_code; round++) if (!(await bricks.pickUp(bot, 6)).ok) break;
            if (!picked.ok || held(bot, crop.gives) === before) {
                skipped.add(position.toString());
                failures++;
            } else {
                reaped++;
                failures = 0;
            }
            continue;
        }
        const broken = await bricks.breakBlock(bot, cell);
        if (!broken.ok) {
            skipped.add(position.toString());
            if (broken.why === 'out_of_reach') markUnreachable(bot, found);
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
        // What hangs on a side goes back against its hold.
        const hold = SIDES.map(([dx, dz]) => ({ x: cell.x + dx, y: cell.y, z: cell.z + dz })).find(side => crop.beside?.includes(bricks.blockAt(bot, side) ?? ''));
        const takes = hold !== undefined || (ground !== null && crop.ground.includes(ground));
        if (takes && sownBack(crop) && bricks.blockAt(bot, cell) === 'air' && held(bot, crop.seed) > 0) await bricks.placeBlock(bot, crop.seed, cell, undefined, hold);
    }
    const left = cropsAt(bot, crop, 'growing', SCAN_RANGE).length;
    skills.log(bot, `Harvested ${reaped} ${crop.block}, got ${held(bot, crop.gives) - start} ${crop.gives}. ${left} still growing.`);
}

/**
 * Where a stack is cut: right above its foot, whatever block of it was seen. What stands on the cut
 * comes down with it (what hangs under it, for a vine growing down), as a player takes a whole
 * cane or a whole length of kelp in one stroke instead of block by block from the top.
 */
function lowestCut(bot: CompanionBot, crop: Crop, from: Vec3): Vec3 {
    if (crop.ripe !== 'stacked') return from;
    const step = footSide(crop);
    const named = (at: Vec3) => bot.blockAt(at)?.name;
    let at = from;
    // One more toward the foot as long as that one is also cut, that is, stands on the plant itself.
    for (let next = at.offset(0, step, 0); ofPlant(crop, named(next)) && ofPlant(crop, named(next.offset(0, step, 0))); next = next.offset(0, step, 0)) at = next;
    return at;
}

// ---- livestock ---------------------------------------------------------------------

/** The creatures of a kind within range of a point (of the bot when null), nearest first, grown and young apart. */
/**
 * What bounds the ground of a spot: a fence, a wall, a gate (open or not: an animal led in
 * through an open gate is in once past it, not while it stands in the gateway or outside).
 */
function holdsIn(bot: CompanionBot, x: number, y: number, z: number): boolean {
    const block = bot.blockAt(new Vec3Class(x, y, z));
    if (!block) return true;
    return PEN_BLOCK.test(block.name) || block.boundingBox === 'block';
}

/** The cells reached on foot from a cell, within `within` blocks of `spot`, without going through what keeps animals in. As "x,z". */
function flood(bot: CompanionBot, from: Position, spot: Position, within: number): Set<string> {
    const region = new Set<string>([`${from.x},${from.z}`]);
    const queue: Position[] = [from];
    for (let cell = queue.shift(); cell; cell = queue.shift()) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const x = cell.x + dx;
            const z = cell.z + dz;
            if (region.has(`${x},${z}`) || Math.max(Math.abs(x - spot.x), Math.abs(z - spot.z)) > within) continue;
            // Level, a step up, or a step down, with room for the body. Never onto or over what keeps
            // animals in: the top of a fence is air, but nothing gets over a fence.
            const fenced = (level: number) => PEN_BLOCK.test(bot.blockAt(new Vec3Class(x, level, z))?.name ?? '');
            const y = [cell.y, cell.y + 1, cell.y - 1].find(
                level => !holdsIn(bot, x, level, z) && !holdsIn(bot, x, level + 1, z) && !fenced(level - 1) && !(level > cell.y && fenced(cell.y)),
            );
            if (y === undefined) continue;
            region.add(`${x},${z}`);
            queue.push({ x, y, z });
        }
    }
    return region;
}

/**
 * The ground that belongs with a spot: the cells reached from it on foot, within `within` blocks,
 * without going through a fence, a wall or a gate (a step up or down is fine). In the open, all the
 * cells around; in a pen, its inside and nothing beyond the fence. A spot on the fence or the gate
 * itself stands for the side it closes in: the smaller of the grounds on either side. `inside` is
 * a cell of that ground, to walk to. Ground as "x,z".
 */
export function groundOf(bot: CompanionBot, spot: Position, within: number): Set<string> {
    return groundAndInside(bot, spot, within).ground;
}

export function groundAndInside(bot: CompanionBot, spot: Position, within: number): { ground: Set<string>; inside: Position } {
    if (!holdsIn(bot, spot.x, spot.y, spot.z)) return { ground: flood(bot, spot, spot, within), inside: spot };
    let best: { ground: Set<string>; inside: Position } | null = null;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const side = { x: spot.x + dx, y: spot.y, z: spot.z + dz };
        if (holdsIn(bot, side.x, side.y, side.z) || holdsIn(bot, side.x, side.y + 1, side.z)) continue;
        const ground = flood(bot, side, spot, within);
        if (!best || ground.size < best.ground.size) best = { ground, inside: side };
    }
    return best ?? { ground: new Set([`${spot.x},${spot.z}`]), inside: spot };
}

/**
 * Animals of a kind, grown and young: around the bot within `within`, or with `near`, on the
 * ground of that spot (see `groundOf`): those across a fence are not in the pen, however close.
 */
export function creaturesNear(bot: CompanionBot, mob: MobName, near: Position | null, within: number): { adults: Entity[]; young: Entity[] } {
    const centre = near ? new Vec3Class(near.x + 0.5, near.y, near.z + 0.5) : bot.entity.position;
    const ground = near ? groundOf(bot, near, within) : null;
    const found = Object.values(bot.entities)
        .filter(entity => entity !== bot.entity && entity.name === mob && entity.position.distanceTo(centre) <= within)
        .filter(entity => !ground || ground.has(`${Math.floor(entity.position.x)},${Math.floor(entity.position.z)}`))
        .sort((a, b) => a.position.distanceTo(centre) - b.position.distanceTo(centre));
    const young = (entity: Entity) => bricks.isYoung(bot, entity);
    return { adults: found.filter(entity => !young(entity)), young: found.filter(young) };
}

/** Of several foods that do the same, the one carried in the largest number. */
function foodAtHand(bot: CompanionBot, foods: readonly ItemName[]): ItemName | undefined {
    return [...foods].sort((a, b) => held(bot, b) - held(bot, a)).find(food => held(bot, food) > 0);
}

/**
 * Feed grown animals of a kind so that they breed: two by two, each one fed from beside it.
 * An animal that bred a few minutes ago does not take the food, and neither does a young one.
 */
export async function breed(
    bot: CompanionBot,
    mob: MobName,
    foods: readonly ItemName[],
    pairs: number,
    near?: { readonly at: Position; readonly within: number },
): Promise<FailureCode | undefined> {
    const food = foodAtHand(bot, foods);
    if (!food) {
        skills.log(bot, `Nothing to feed the ${several(mob)} with: it takes ${foods.join(' or ')}.`);
        return undefined;
    }
    let fed = 0;
    const feed = async (animal: Entity): Promise<boolean> => {
        // Walking only: a pen is entered by its gate, never through its fence.
        const walked = await walk(bot, { entity: animal, within: 2 }, bricks.LIGHT_FOOTED);
        if (!walked.ok && animal.position.distanceTo(bot.entity.position) > 4) return false;
        const before = held(bot, food);
        await bricks.useOnEntity(bot, food, animal);
        await bricks.wait(bot, 300);
        return held(bot, food) < before;
    };
    // Two by two, the mates close to each other: fed far apart, they never find each other.
    const left = [...creaturesNear(bot, mob, near?.at ?? null, near?.within ?? HUNT_RANGE).adults];
    while (fed < pairs * 2 && left.length >= 2 && held(bot, food) >= 2 && !bot.interrupt_code) {
        const first = left.sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position)).shift()!;
        left.sort((a, b) => a.position.distanceTo(first.position) - b.position.distanceTo(first.position));
        const mate = left[0]!;
        if (mate.position.distanceTo(first.position) > MATE_REACH) continue;
        if (!(await feed(first))) continue;
        fed++;
        left.shift();
        if (await feed(mate)) fed++;
    }
    if (bot.interrupt_code) return undefined;
    const made = Math.floor(fed / 2);
    // None took it, or one did and has no mate that will: nothing bred.
    if (made === 0) {
        skills.log(bot, fed === 0 ? `None of the ${several(mob)} took the ${food}.` : `Only one ${mob} took the ${food}: the others bred a moment ago, or are too young.`);
        return 'resting';
    }
    skills.log(bot, `Fed ${fed} ${mob}(s) with ${food}: ${made} pair(s) will breed${fed % 2 === 1 ? ', one was left without a mate' : ''}. The young take a while to grow.`);
    return undefined;
}

/** How far apart two animals fed together still find each other to breed. */
const MATE_REACH = 8;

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
 * they stay, walks back out, and shuts the gates around the spot behind it: all of them, those
 * found open too, since an open gate lets out what was just led in.
 */
export async function herd(bot: CompanionBot, mob: MobName, foods: readonly ItemName[], count: number, spot: Position): Promise<void> {
    // A spot on the gate or the fence: they are led to the side it closes in, not into the gateway.
    const to = groundAndInside(bot, spot, HERD_NEAR).inside;
    const food = foodAtHand(bot, foods);
    if (!food) {
        skills.log(bot, `Nothing to lead the ${several(mob)} with: it takes ${foods.join(' or ')}.`);
        return;
    }
    const from = bot.entity.position.floored();
    const there = () => {
        const { adults, young } = creaturesNear(bot, mob, to, HERD_NEAR);
        return adults.length + young.length;
    };
    const tried = new Set<number>();
    while (there() < count && !bot.interrupt_code) {
        const centre = new Vec3Class(to.x + 0.5, to.y, to.z + 0.5);
        const { adults, young } = creaturesNear(bot, mob, null, HUNT_RANGE);
        const { ground } = groundAndInside(bot, to, HERD_NEAR);
        const inside = (entity: Entity) => ground.has(`${Math.floor(entity.position.x)},${Math.floor(entity.position.z)}`) && entity.position.distanceTo(centre) <= HERD_NEAR;
        const animal = [...adults, ...young].find(candidate => !tried.has(candidate.id) && !inside(candidate));
        console.log(`[herd] ${there()}/${count} there, ${adults.length} grown and ${young.length} young ${mob} around, ${animal ? `leading one from ${animal.position.floored()}` : 'none left to lead'}`);
        if (!animal) break;
        tried.add(animal.id);
        await bricks.hold(bot, food);
        await walk(bot, { entity: animal, within: 3 }, bricks.LIGHT_FOOTED);
        // Into the far end of the ground from where the animal comes: it stops a block or two short
        // of whoever it follows, and stopping in the gateway would leave it outside.
        const [fx = to.x, fz = to.z] = [...ground]
            .map(cell => cell.split(',').map(Number))
            .sort((a, b) => Math.hypot(b[0]! - animal.position.x, b[1]! - animal.position.z) - Math.hypot(a[0]! - animal.position.x, a[1]! - animal.position.z))[0] ?? [];
        const deep = { x: fx, y: to.y, z: fz };
        const deepCentre = new Vec3Class(deep.x + 0.5, deep.y, deep.z + 0.5);
        // To the spot, at the animal's pace: the walk is dropped whenever it falls behind, and taken up again once it has caught up.
        const started = Date.now();
        while (!bot.interrupt_code && Date.now() - started < LEG_TIMEOUT_MS && bot.entities[animal.id] !== undefined) {
            if (bot.entity.position.distanceTo(deepCentre) <= 1) break;
            const behind = () => animal.position.distanceTo(bot.entity.position) > LEAD;
            const watch = setInterval(() => {
                if (behind()) bricks.halt(bot);
            }, 250);
            try {
                await walk(bot, { cell: deep, within: 0 }, bricks.LIGHT_FOOTED);
            } finally {
                clearInterval(watch);
            }
            await bricks.wait(bot, () => !behind() || bot.entities[animal.id] === undefined, 8000);
            if (behind()) break; // it lost interest: the next one
        }
        // Let it come all the way in.
        await bricks.wait(bot, () => inside(animal) || bot.entities[animal.id] === undefined, 10_000);
        console.log(`[herd] bot at ${bot.entity.position.floored()}, the ${mob} at ${animal.position.floored()}, ${animal.position.distanceTo(centre).toFixed(1)} from the spot`);
    }
    // Food out of the hand, or they follow the bot back out.
    const other = bot.inventory.items().find(stack => !foods.includes(stack.name));
    if (other) await bricks.hold(bot, other.name);
    // Out through the gate and shut it at once, from just outside: on the way back to where the bot
    // came from, an open gate lets out what was just led in.
    const { ground } = groundAndInside(bot, to, HERD_NEAR);
    for (const gate of openGates(bot, to)) {
        if (bot.interrupt_code) break;
        const cell = { x: gate.x, y: gate.y, z: gate.z };
        const outside = [[1, 0], [-1, 0], [0, 1], [0, -1]]
            .map(([dx, dz]) => ({ x: gate.x + dx!, y: gate.y, z: gate.z + dz! }))
            .find(side => !ground.has(`${side.x},${side.z}`) && bot.blockAt(new Vec3Class(side.x, side.y, side.z))?.boundingBox === 'empty');
        await walk(bot, { cell: outside ?? cell, within: outside ? 0 : 3 }, bricks.LIGHT_FOOTED);
        await bricks.activateBlock(bot, cell);
    }
    // Back where it came from, if no gate was on the way.
    if (openGates(bot, to).length === 0 && ground.has(`${Math.floor(bot.entity.position.x)},${Math.floor(bot.entity.position.z)}`)) {
        await walk(bot, { cell: { x: from.x, y: from.y, z: from.z }, within: 1 }, bricks.LIGHT_FOOTED);
    }
    skills.log(bot, `${there()} ${mob}(s) at x:${to.x} y:${to.y} z:${to.z}.`);
}
