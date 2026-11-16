import type { Entity } from 'prismarine-entity';
import pathfinder from 'mineflayer-pathfinder';
import * as skills from '../../agent/library/skills.js';
import * as world from '../../agent/library/world.js';
import { isHostile } from '../../utils/mcdata.js';
import type { FailureCode, ItemName } from '../types.ts';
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

/** Hold position until interrupted. Reflexes stay on: a bot that stays still defends itself. */
export async function stay(bot: CompanionBot): Promise<void> {
    while (!bot.interrupt_code) await wait(500);
}

// ---- store ------------------------------------------------------------------------

/** Put up to `count` of an item into nearby containers, moving on to the next one when one is full. */
export async function store(bot: CompanionBot, item: ItemName, count: number): Promise<FailureCode | undefined> {
    const containers = containersInRange(bot);
    if (containers.length === 0) {
        skills.log(bot, 'Could not find a chest nearby.');
        return 'no_chest';
    }
    let left = count;
    let stored = 0;
    for (const position of containers) {
        if (left <= 0 || bot.interrupt_code) break;
        const block = bot.blockAt(position);
        if (!block) continue;
        await skills.goToPosition(bot, position.x, position.y, position.z, 2);
        if (bot.interrupt_code) break;
        const container = await bot.openContainer(block);
        try {
            for (const stack of bot.inventory.items().filter(s => s.name === item)) {
                if (left <= 0) break;
                const amount = Math.min(stack.count, left);
                try {
                    await container.deposit(stack.type, null, amount);
                } catch {
                    break; // no room left in this container
                }
                left -= amount;
                stored += amount;
            }
        } finally {
            container.close();
        }
    }
    if (stored === 0 && !bot.interrupt_code) {
        skills.log(bot, `No room for ${item} in the nearby chests.`);
        return 'chest_full';
    }
    skills.log(bot, `Stored ${stored} ${item}.`);
    return undefined;
}
