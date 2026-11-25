// What the bot knows of the containers it has opened, and what it may take out of them. Pure:
// where this is kept is memory.ts, and who asks is the engine (perception, operators).
//
// The one thing to read about caution is `mayTake`. Nothing is taken from a chest the player
// may want to keep, and what the bot may take is decided here, in one place, not by every caller.
import type { AccessRule, ContainerRecord, ContainerSeen, Position } from './types.ts';

/** The blocks that hold items and that the bot may put into or take out of. */
export const CONTAINER_BLOCKS: readonly string[] = ['chest', 'trapped_chest', 'barrel', 'ender_chest'];
/** Every ender chest opens on the same inventory: the player's own, which here is the bot's. */
export const ENDER = 'ender_chest';
/** Past this many, the containers seen longest ago are forgotten. */
export const MAX_CONTAINERS = 120;
/** How far around a named place a rule reaches. */
export const PLACE_RADIUS = 8;
/** And around a player: "this chest" is the one at their side. */
export const PLAYER_RADIUS = 3;

export const containerId = (dimension: string, at: Position): string => `${dimension}:${at.x},${at.y},${at.z}`;
const cellKey = (at: Position): string => `${at.x},${at.y},${at.z}`;
const near = (a: Position, b: Position): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Does the rule speak of this item at this container? */
export function covers(rule: AccessRule, container: { readonly dimension: string; readonly at: Position }, item: string): boolean {
    if (rule.item !== null && rule.item !== item) return false;
    return rule.area === null || (rule.area.dimension === container.dimension && near(rule.area.at, container.at) <= rule.area.radius);
}

/**
 * May the bot take this item out of this container? What is taken for granted comes from the
 * setting: with the containers open by default everything may be taken, with them closed only
 * what the bot put down itself. An ender chest is the bot's own inventory, whichever the setting.
 * The rules then speak in the order they were given, the latest one that fits winning: "do not
 * touch the diamonds", then "the chest at home is yours" leaves the diamonds of that chest free.
 */
export function mayTake(
    rules: readonly AccessRule[],
    openByDefault: boolean,
    own: ReadonlySet<string>,
    container: { readonly block: string; readonly at: Position; readonly dimension: string },
    item: string,
): boolean {
    let allowed = openByDefault || container.block === ENDER || own.has(cellKey(container.at));
    for (const rule of rules) if (covers(rule, container, item)) allowed = rule.allowed;
    return allowed;
}

/** The two halves of a double chest are two blocks next to each other holding one inventory. */
export function otherHalf(a: { readonly block: string; readonly at: Position; readonly dimension: string }, b: { readonly block: string; readonly at: Position; readonly dimension: string }): boolean {
    return (
        a.dimension === b.dimension &&
        a.block === b.block &&
        (a.block === 'chest' || a.block === 'trapped_chest') &&
        a.at.y === b.at.y &&
        Math.abs(a.at.x - b.at.x) + Math.abs(a.at.z - b.at.z) === 1
    );
}

/**
 * The records once a container was opened: it replaces the record of the same block and of its
 * other half, which shows the same inventory and would be counted twice. The oldest records
 * past the cap are dropped.
 */
export function withOpened(records: readonly ContainerRecord[], seen: ContainerSeen, now: string): ContainerRecord[] {
    const id = containerId(seen.dimension, seen.at);
    const kept = records.filter(record => record.id !== id && !otherHalf(record, seen));
    // An ender chest keeps nothing of its own: the inventory is read from where the bot keeps that.
    kept.push({ id, block: seen.block, at: seen.at, dimension: seen.dimension, items: seen.block === ENDER ? {} : seen.items, seen: now });
    return trim(kept);
}

/** A container the bot put down: known, and empty as far as it knows. */
export function withPlaced(records: readonly ContainerRecord[], block: string, at: Position, dimension: string): ContainerRecord[] {
    const id = containerId(dimension, at);
    if (records.some(record => record.id === id)) return [...records];
    return trim([...records, { id, block, at, dimension, items: {}, seen: null }]);
}

/** Oldest first out: the ones never opened go before the ones opened, the longest unseen before the rest. */
function trim(records: ContainerRecord[]): ContainerRecord[] {
    while (records.length > MAX_CONTAINERS) {
        let oldest = 0;
        records.forEach((record, index) => {
            if ((record.seen ?? '') < (records[oldest]!.seen ?? '')) oldest = index;
        });
        records.splice(oldest, 1);
    }
    return records;
}

/** The items of a container as the planner reads them: an ender chest shows the one inventory. */
export function itemsOf(record: ContainerRecord, ender: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
    return record.block === ENDER ? ender : record.items;
}

/** How many kinds of item are listed when a chest is described: the rest is only counted. */
const LISTED = 12;

/** What a chest holds, in a line: the most numerous first, the rest counted. */
export function chestContents(items: Readonly<Record<string, number>>): string {
    const stacks = Object.entries(items).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
    if (stacks.length === 0) return 'empty';
    const shown = stacks.slice(0, LISTED).map(([item, count]) => `${count} ${item.replaceAll('_', ' ')}`);
    return stacks.length > LISTED ? `${shown.join(', ')} and ${stacks.length - LISTED} more kinds` : shown.join(', ');
}

/** A rule over the containers near a spot, and/or one item. */
export function ruleFor(item: string | null, area: { dimension: string; at: Position; radius: number } | null, allowed: boolean): AccessRule {
    return { item, area, allowed };
}
