// What is worth little and fills the bags: the rubble of a dig, the ground of the nether and the End, leaves. Each line says
// how many are kept (blocks to bridge, pillar and close a hole with); what is past that goes when the bags run short of room.
// Used by the tunnel, between its steps, and by the engine, between any two steps. The list is AltoClef's junk (StorageHelper,
// Settings: 64 building blocks kept) brought to the blocks of 26.1.

/** Item, then how many are kept. */
export const JUNK: Readonly<Record<string, number>> = {
    cobblestone: 64,
    dirt: 32,
    cobbled_deepslate: 0,
    deepslate: 0,
    stone: 0,
    diorite: 0,
    granite: 0,
    andesite: 0,
    tuff: 0,
    gravel: 0,
    calcite: 0,
    netherrack: 0,
    basalt: 0,
    blackstone: 0,
    soul_sand: 0,
    soul_soil: 0,
    end_stone: 0,
    rotten_flesh: 0,
    poisonous_potato: 0,
};

/** Below this many free slots, the junk goes. */
export const FREE_SLOTS = 6;

/** How many of an item can go, out of `held`: none when it is not junk. */
export function spareJunk(item: string, held: number): number {
    const keep = JUNK[item];
    return keep === undefined ? 0 : Math.max(0, held - keep);
}
