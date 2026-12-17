import { takeFromPack } from './ride.ts';
import type { Entity } from 'prismarine-entity';
import pathfinder from 'mineflayer-pathfinder';
import * as skills from '../../agent/library/skills.js';
import * as world from '../../agent/library/world.js';
import { isHostile } from '../../utils/mcdata.js';
import { Vec3 } from 'vec3';
import * as bricks from '../bricks/index.ts';
import { CONTAINER_BLOCKS } from '../chests.ts';
import { kindOfStack } from '../potions.ts';
import type { ContainerSeen, FailureCode, ItemName, Position } from '../types.ts';
import { type CompanionBot, containersInRange, goals, wait } from './shared.ts';

// ---- guard / stay -----------------------------------------------------------------

const GUARD_RADIUS = 8;
const GUARD_FOLLOW_DISTANCE = 3;

/** Follow a player and kill hostile mobs that come close to them. Runs until interrupted. */
export async function guard(bot: CompanionBot, player: string): Promise<FailureCode | undefined> {
    if (!bot.players[player]?.entity) {
        skills.log(bot, `Could not find ${player}.`);
        return 'player_not_found';
    }
    skills.log(bot, `Guarding ${player}.`);
    while (!bot.interrupt_code) {
        const target = bot.players[player]?.entity;
        if (!target) {
            // Out of sight: stand by until the player comes back.
            bot.pathfinder.setGoal(null);
            await wait(1000);
            continue;
        }
        const threat = world.getNearestEntityWhere(
            bot,
            (entity: Entity) =>
                isHostile(entity) &&
                (entity.position.distanceTo(target.position) <= GUARD_RADIUS ||
                    entity.position.distanceTo(bot.entity.position) <= GUARD_RADIUS),
            GUARD_RADIUS * 3,
        );
        if (threat) {
            bot.pathfinder.setGoal(null);
            await skills.attackEntity(bot, threat, true);
            continue;
        }
        bot.pathfinder.setMovements(new pathfinder.Movements(bot));
        bot.pathfinder.setGoal(new goals.GoalFollow(target, GUARD_FOLLOW_DISTANCE), true);
        await wait(500);
    }
    bot.pathfinder.setGoal(null);
    return undefined;
}

/** How far from the spot it keeps to the bot may be pushed (a mob, water) before it walks back. */
const STRAYED = 1.5;

/**
 * Hold position until interrupted, or keep to `at`: walked back to whenever the bot finds itself off it. Reflexes stay on: a bot
 * that stays still defends itself.
 */
export async function stay(bot: CompanionBot, at?: Position): Promise<void> {
    while (!bot.interrupt_code) {
        const { x, y, z } = bot.entity.position;
        if (at && Math.hypot(x - (at.x + 0.5), y - at.y, z - (at.z + 0.5)) > STRAYED) await bricks.goTo(bot, { cell: at, within: 0 });
        await wait(500);
    }
}

// ---- containers -------------------------------------------------------------------

/** What these gestures tell of the containers they open, and ask before they take something out. */
export interface ContainerHooks {
    /** A container was opened: this is what it holds now. */
    seen(seen: ContainerSeen): void;
    /** The container the plan counted on is gone. */
    gone(at: Position, dimension: string): void;
    /** May this item be taken out of that container (see chests.ts)? */
    may(container: { block: string; at: Position; dimension: string }, item: string): boolean;
}

const dimensionOf = (bot: CompanionBot): string => String((bot as unknown as { game?: { dimension?: string } }).game?.dimension ?? 'overworld').replace(/^minecraft:/, '');
const vec = (at: Position) => new Vec3(at.x, at.y, at.z);
const sameCell = (a: Position, b: Position) => a.x === b.x && a.y === b.y && a.z === b.z;

/** What an open container holds, by item. */
function contentsOf(container: { containerItems(): { name: string; count: number }[] }): Record<string, number> {
    const items: Record<string, number> = {};
    for (const stack of container.containerItems()) {
        const kind = kindOfStack(stack);
        items[kind] = (items[kind] ?? 0) + stack.count;
    }
    return items;
}

/**
 * Put up to `count` of an item into containers, moving on to the next one when one is full.
 * With `at` the bot walks to that container first (one it remembers, or an ender chest); without,
 * it uses those around it. What each one holds afterwards is told to the hooks.
 */
export async function store(bot: CompanionBot, item: ItemName, count: number, at: Position | null = null, hooks?: ContainerHooks, only = false): Promise<FailureCode | undefined> {
    const dimension = dimensionOf(bot);
    if (at) {
        const block = bot.blockAt(vec(at));
        if (!block || !CONTAINER_BLOCKS.includes(block.name)) hooks?.gone(at, dimension);
        else await skills.goToPosition(bot, at.x, at.y, at.z, 2);
    }
    const around = containersInRange(bot).map(found => ({ x: found.x, y: found.y, z: found.z }));
    // `only`: the chest was chosen, ender or any other: nothing goes into the ones beside it.
    const containers = at ? (only ? [at] : [at, ...around.filter(found => !sameCell(found, at))]) : around;
    if (containers.length === 0) {
        skills.log(bot, 'Could not find a chest nearby.');
        return 'no_chest';
    }
    let left = count;
    let stored = 0;
    let found = 0;
    for (const position of containers) {
        if (left <= 0 || bot.interrupt_code) break;
        const block = bot.blockAt(vec(position));
        if (!block || !CONTAINER_BLOCKS.includes(block.name)) continue;
        found++;
        await skills.goToPosition(bot, position.x, position.y, position.z, 2);
        if (bot.interrupt_code) break;
        const container = await bot.openContainer(block);
        try {
            // Looked up in the container's window, whose slot numbers the shift-click of a potion goes by.
            for (const stack of container.items().filter(s => kindOfStack(s as never) === item)) {
                if (left <= 0) break;
                const amount = Math.min(stack.count, left);
                try {
                    // A potion is told by what it holds, not by its item: moved stack by stack, or any potion would go.
                    if (stack.name === item) await container.deposit(stack.type, null, amount);
                    else await bot.clickWindow(stack.slot, 0, 1);
                } catch {
                    break; // no room left in this container
                }
                left -= amount;
                stored += amount;
            }
            hooks?.seen({ block: block.name, at: position, dimension, items: contentsOf(container) });
        } finally {
            container.close();
        }
    }
    if (found === 0 && !bot.interrupt_code) return 'chest_gone';
    if (stored === 0 && !bot.interrupt_code) {
        skills.log(bot, `No room for ${item} in the nearby chests.`);
        return 'chest_full';
    }
    skills.log(bot, `Stored ${stored} ${item}.`);
    return undefined;
}

/**
 * Walk to a container and take up to `count` of an item out of it. A rule that says no is
 * answered before anything is opened. A container that holds less than was counted on is not a
 * failure: what it holds is told to the hooks, and the next plan is worked out from that.
 */
export async function take(bot: CompanionBot, item: ItemName | null, count: number, at: Position, hooks?: ContainerHooks, told = false): Promise<FailureCode | undefined> {
    const dimension = dimensionOf(bot);
    const block = bot.blockAt(vec(at));
    // No container there, but a pack: the bot's own donkey, which the plan counted on like a chest.
    if ((!block || !CONTAINER_BLOCKS.includes(block.name)) && item !== null) {
        const fromPack = await takeFromPack(bot, item, count, at);
        if (fromPack !== null) return fromPack;
    }
    if (!block || !CONTAINER_BLOCKS.includes(block.name)) {
        hooks?.gone(at, dimension);
        skills.log(bot, 'The chest I counted on is not there any more.');
        return 'chest_gone';
    }
    // The player pointed at this chest in person: it is theirs to open to the bot, whatever was said before.
    if (item !== null && !told && hooks && !hooks.may({ block: block.name, at, dimension }, item)) {
        skills.log(bot, `I may not take ${item} out of that ${block.name}.`);
        return 'reserved';
    }
    await skills.goToPosition(bot, at.x, at.y, at.z, 2);
    if (bot.interrupt_code) return undefined;
    const container = await bot.openContainer(block);
    let taken = 0;
    try {
        for (const stack of item === null ? [] : container.containerItems().filter(s => kindOfStack(s as never) === item)) {
            if (taken >= count) break;
            const amount = Math.min(stack.count, count - taken);
            try {
                if (stack.name === item) await container.withdraw(stack.type, null, amount);
                else await bot.clickWindow(stack.slot, 0, 1);
            } catch {
                break; // no room left in the bags
            }
            taken += amount;
        }
        hooks?.seen({ block: block.name, at, dimension, items: contentsOf(container) });
    } finally {
        container.close();
    }
    skills.log(bot, item === null ? `Looked into the ${block.name}.` : taken > 0 ? `Took ${taken} ${item} from the ${block.name}.` : `There was no ${item} in the ${block.name}.`);
    return undefined;
}
