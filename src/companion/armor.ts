// What to wear. Armor is put on as soon as it is carried: nothing else makes use of it. One rule
// of the nether on top: piglins leave alone whoever wears a piece of gold, so a golden piece that
// is carried goes on (boots first: they give the least up), and then stays on. And one of the End: its endermen are many, and
// turn on whoever meets their eyes; a carved pumpkin worn on the head hides the eyes, so one that is carried goes on there and stays.
import type { Inventory } from './types.ts';

/** Worst to best. */
const TIERS = ['leather', 'golden', 'chainmail', 'iron', 'diamond', 'netherite'] as const;
/** Where each piece goes, in the order a slot is looked at: the piece that gives gold up the least first. */
export const SLOTS = { boots: 'feet', leggings: 'legs', helmet: 'head', chestplate: 'torso' } as const;
export type Slot = (typeof SLOTS)[keyof typeof SLOTS] | 'off-hand';

export interface Piece {
    readonly item: string;
    readonly slot: Slot;
}

/** Worn on the head, it keeps the endermen from turning on the bot when it looks at them. */
const PUMPKIN = 'carved_pumpkin';

const PIECE = /^(leather|golden|chainmail|iron|diamond|netherite)_(helmet|chestplate|leggings|boots)$/;

/** The armor points of each piece, as the game counts them (twenty for a whole set of diamond), by tier then piece. */
const POINTS: Readonly<Record<(typeof TIERS)[number], Readonly<Record<keyof typeof SLOTS, number>>>> = {
    leather: { helmet: 1, chestplate: 3, leggings: 2, boots: 1 },
    golden: { helmet: 2, chestplate: 5, leggings: 3, boots: 1 },
    chainmail: { helmet: 2, chestplate: 5, leggings: 4, boots: 1 },
    iron: { helmet: 2, chestplate: 6, leggings: 5, boots: 2 },
    diamond: { helmet: 3, chestplate: 8, leggings: 6, boots: 3 },
    netherite: { helmet: 3, chestplate: 8, leggings: 6, boots: 3 },
};

/** The armor points of what is worn, 0 to 20: what a blow is softened by, where the number of pieces made leather worth diamond. */
export function armorPoints(worn: Inventory): number {
    return Object.keys(worn).reduce((sum, item) => {
        const found = parse(item);
        return sum + (found ? POINTS[TIERS[found.tier]!][found.piece] : item === 'turtle_helmet' ? 2 : 0);
    }, 0);
}

function parse(item: string): { tier: number; piece: keyof typeof SLOTS } | null {
    const found = PIECE.exec(item);
    return found ? { tier: TIERS.indexOf(found[1] as (typeof TIERS)[number]), piece: found[2] as keyof typeof SLOTS } : null;
}

/**
 * The next piece to put on, null when the bot is dressed as well as it can be. One at a time: each
 * is a gesture, and what is worn changes what comes next. `carried` is the bags, `worn` the slots
 * of armor, `nether` that the piglins matter.
 */
export function nextPiece(carried: Inventory, worn: Inventory, nether: boolean, end = false): Piece | null {
    const wearing = Object.keys(worn).flatMap(item => {
        const found = parse(item);
        return found ? [{ item, ...found }] : [];
    });
    const spare = Object.entries(carried).flatMap(([item, n]) => {
        const found = parse(item);
        return found && n > 0 ? [{ item, ...found }] : [];
    });
    // A shield in the off-hand, for the fire of the nether and the arrows of the overworld (compositions/shield.ts raises it).
    if ((carried.shield ?? 0) > 0 && !(worn.shield ?? 0)) return { item: 'shield', slot: 'off-hand' };
    const masked = end && (worn[PUMPKIN] ?? 0) > 0;
    if (end && !masked && (carried[PUMPKIN] ?? 0) > 0) return { item: PUMPKIN, slot: 'head' };
    const golden = (tier: number) => TIERS[tier] === 'golden';
    // Gold first, when none is worn: it is what the piglins look at.
    if (nether && !wearing.some(piece => golden(piece.tier))) {
        const gold = spare.filter(piece => golden(piece.tier)).sort((a, b) => Object.keys(SLOTS).indexOf(a.piece) - Object.keys(SLOTS).indexOf(b.piece))[0];
        if (gold) return { item: gold.item, slot: SLOTS[gold.piece] };
    }
    for (const name of Object.keys(SLOTS) as (keyof typeof SLOTS)[]) {
        const on = wearing.find(piece => piece.piece === name);
        // The one piece of gold that keeps the piglins calm is not traded for something better.
        const kept = nether && on !== undefined && golden(on.tier) && wearing.filter(piece => golden(piece.tier)).length === 1;
        if (kept || (masked && SLOTS[name] === 'head')) continue;
        const best = spare.filter(piece => piece.piece === name).sort((a, b) => b.tier - a.tier)[0];
        if (best && (!on || best.tier > on.tier)) return { item: best.item, slot: SLOTS[name] };
    }
    return null;
}
