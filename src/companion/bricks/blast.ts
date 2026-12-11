// What a blast does to the bot: the game's own reckoning of an explosion, kept here so that a rule can tell, before a bed is
// set off where it blows up (the nether, the End), whether the bot lives through it. Pure arithmetic over the game's rules,
// and one reading of the world: which rays from the blast to the body are stopped by a block.
import { Vec3 } from 'vec3';
import type { BrickBot } from './types.ts';

/** The blast of a bed set off outside the overworld. */
export const BED_POWER = 5;

/** Armor points and toughness of each piece, as the game counts them. */
const PIECES: Readonly<Record<string, readonly [helmet: number, chestplate: number, leggings: number, boots: number, toughness: number]>> = {
    leather: [1, 3, 2, 1, 0],
    golden: [2, 5, 3, 1, 0],
    chainmail: [2, 5, 4, 1, 0],
    iron: [2, 6, 5, 2, 0],
    diamond: [3, 8, 6, 3, 2],
    netherite: [3, 8, 6, 3, 3],
};
const SLOT_OF = { helmet: 0, chestplate: 1, leggings: 2, boots: 3 } as const;

/** What the pieces worn add up to. */
export function armorOf(worn: readonly string[]): { points: number; toughness: number } {
    let points = 0;
    let toughness = 0;
    for (const item of worn) {
        if (item === 'turtle_helmet') points += 2;
        const match = /^(\w+?)_(helmet|chestplate|leggings|boots)$/.exec(item);
        const piece = match ? PIECES[match[1]!] : undefined;
        if (!match || !piece) continue;
        points += piece[SLOT_OF[match[2] as keyof typeof SLOT_OF]];
        toughness += piece[4];
    }
    return { points, toughness };
}

/**
 * The damage a blast of `power` deals at `distance` blocks from its middle (to the feet) to a body of which `exposure` is in its
 * sight (0 to 1), before armor: the game's formula, at the normal difficulty.
 */
export function blastDamage(distance: number, exposure: number, power: number): number {
    const reach = power * 2;
    if (distance >= reach) return 0;
    const impact = (1 - distance / reach) * exposure;
    return Math.floor(((impact * impact + impact) / 2) * 7 * reach + 1);
}

/** What armor leaves of a blow. */
export function afterArmor(damage: number, { points, toughness }: { points: number; toughness: number }): number {
    return damage * (1 - Math.min(20, Math.max(points / 5, points - damage / (2 + toughness / 4))) / 25);
}

/**
 * How much of a body standing at `feet` the blast at `centre` sees: rays from points spread over its box to the middle of the
 * blast, as the game casts them, counted when no block stops them. `stops` says whether a block lies on the way.
 */
export function exposure(feet: Vec3, centre: Vec3, stops: (from: Vec3, to: Vec3) => boolean, width = 0.6, height = 1.8): number {
    const [sx, sy] = [1 / (width * 2 + 1), 1 / (height * 2 + 1)];
    const offset = (1 - Math.floor(1 / sx) * sx) / 2;
    let seen = 0;
    let all = 0;
    for (let x = 0; x <= 1; x += sx) {
        for (let y = 0; y <= 1; y += sy) {
            for (let z = 0; z <= 1; z += sx) {
                const point = new Vec3(feet.x - width / 2 + x * width + offset, feet.y + y * height, feet.z - width / 2 + z * width + offset);
                if (!stops(point, centre)) seen++;
                all++;
            }
        }
    }
    return all === 0 ? 0 : seen / all;
}

type Raycast = (from: Vec3, direction: Vec3, range: number) => { position: Vec3 } | null;

/**
 * The health a blast of `power` at `centre` would take from the bot, were it standing at `feet` (where it stands by default),
 * wearing what it wears. Blocks at the cells of `ignore` (what blows up, gone by then) stop nothing.
 */
export function blastOn(bot: BrickBot, centre: Vec3, power: number, feet: Vec3 = bot.entity.position, ignore: readonly Vec3[] = []): number {
    const world = bot.world as unknown as { raycast?: Raycast };
    const stops = (from: Vec3, to: Vec3): boolean => {
        if (!world.raycast) return false;
        const way = to.minus(from);
        const length = way.norm();
        if (length === 0) return false;
        const hit = world.raycast(from, way.scaled(1 / length), length);
        return hit !== null && !ignore.some(cell => cell.floored().equals(hit.position.floored()));
    };
    const worn = [5, 6, 7, 8].flatMap(slot => bot.inventory.slots[slot]?.name ?? []);
    const raw = blastDamage(feet.distanceTo(centre), exposure(feet, centre, stops), power);
    return afterArmor(raw, armorOf(worn));
}
