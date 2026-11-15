import minecraftData from 'minecraft-data';
import type { BlockSource, GameData, ItemName, MobSource, Recipe } from './types.ts';

// minecraft-data has no furnace recipes, so the useful ones are listed here.
const SMELTING: Readonly<Record<ItemName, readonly ItemName[]>> = {
    iron_ingot: ['raw_iron'],
    gold_ingot: ['raw_gold'],
    copper_ingot: ['raw_copper'],
    glass: ['sand', 'red_sand'],
    stone: ['cobblestone'],
    smooth_stone: ['stone'],
    brick: ['clay_ball'],
    charcoal: [
        'oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log',
        'dark_oak_log', 'mangrove_log', 'cherry_log',
    ],
    cooked_beef: ['beef'],
    cooked_porkchop: ['porkchop'],
    cooked_chicken: ['chicken'],
    cooked_mutton: ['mutton'],
    cooked_rabbit: ['rabbit'],
    cooked_cod: ['cod'],
    cooked_salmon: ['salmon'],
    baked_potato: ['potato'],
    dried_kelp: ['kelp'],
};

// Animals the bot is allowed to kill for their drops. Nothing tamed, ridden or hostile.
const HUNTABLE_MOBS = ['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom'];
// Drops too rare to plan on.
const MIN_DROP_CHANCE = 0.5;

// Blocks whose drop is real but that must never be broken to get it:
// they are placed by players or are not found lying around.
const EXCLUDED_SOURCE_BLOCKS = new Set(['campfire', 'soul_campfire', 'ender_chest', 'redstone_wire', 'tripwire', 'farmland', 'dirt_path']);
const EXCLUDED_SOURCE_PREFIXES = ['potted_', 'wall_', 'infested_'];

type RecipeCell = number | null | { id: number };

function cellId(cell: RecipeCell): number | null {
    if (cell === null) return null;
    return typeof cell === 'number' ? cell : cell.id;
}

/** GameData built straight from minecraft-data, usable without a running bot. */
export function createGameData(version: string): GameData {
    const data = minecraftData(version);
    if (!data) throw new Error(`minecraft-data has no data for version ${version}`);

    const itemName = (id: number): ItemName | null => data.items[id]?.name ?? null;

    const recipesByItem = new Map<ItemName, Recipe[]>();
    for (const [resultId, rawRecipes] of Object.entries(data.recipes ?? {})) {
        const result = itemName(Number(resultId));
        if (!result) continue;
        const recipes: Recipe[] = [];
        for (const raw of rawRecipes as any[]) {
            const ingredients: Record<ItemName, number> = {};
            let needsTable: boolean;
            let cells: RecipeCell[];
            if (raw.inShape) {
                const rows = raw.inShape as RecipeCell[][];
                needsTable = rows.length > 2 || rows.some(row => row.length > 2);
                cells = rows.flat();
            } else {
                cells = (raw.ingredients ?? []) as RecipeCell[];
                needsTable = cells.length > 4;
            }
            let valid = true;
            for (const cell of cells) {
                const id = cellId(cell);
                if (id === null || id < 0) continue;
                const name = itemName(id);
                if (!name) {
                    valid = false;
                    break;
                }
                ingredients[name] = (ingredients[name] ?? 0) + 1;
            }
            if (!valid || Object.keys(ingredients).length === 0) continue;
            recipes.push({ result, resultCount: raw.result?.count ?? 1, ingredients, needsTable });
        }
        if (recipes.length > 0) recipesByItem.set(result, recipes);
    }

    const sourcesByItem = new Map<ItemName, BlockSource[]>();
    for (const block of data.blocksArray) {
        if (!block.diggable) continue;
        if (EXCLUDED_SOURCE_BLOCKS.has(block.name)) continue;
        if (EXCLUDED_SOURCE_PREFIXES.some(prefix => block.name.startsWith(prefix))) continue;
        const tools = Object.keys(block.harvestTools ?? {})
            .map(id => itemName(Number(id)))
            .filter((name): name is ItemName => name !== null);
        for (const dropId of (block.drops ?? []) as number[]) {
            const drop = itemName(dropId);
            if (!drop) continue;
            // A craftable block that drops itself (planks, crafting table, chest, coal block)
            // was put there by someone: breaking it is not a way to "find" one.
            if (drop === block.name && recipesByItem.has(drop)) continue;
            const loot = data.blockLoot?.[block.name]?.drops.find(
                (d: any) => d.item === drop && !d.silkTouch,
            );
            const source: BlockSource = { block: block.name, tools, yield: Math.max(1, loot?.stackSizeRange?.[0] ?? 1) };
            const list = sourcesByItem.get(drop);
            if (list) list.push(source);
            else sourcesByItem.set(drop, [source]);
        }
    }

    const mobsByItem = new Map<ItemName, MobSource[]>();
    for (const mob of HUNTABLE_MOBS) {
        for (const drop of (data.entityLoot?.[mob]?.drops ?? []) as any[]) {
            if (!data.itemsByName[drop.item] || (drop.dropChance ?? 1) < MIN_DROP_CHANCE) continue;
            const source: MobSource = { mob, yield: Math.max(1, drop.stackSizeRange?.[0] ?? 1) };
            const list = mobsByItem.get(drop.item);
            if (list) list.push(source);
            else mobsByItem.set(drop.item, [source]);
        }
    }

    const names = data.itemsArray.map(item => item.name);
    const none: readonly never[] = [];

    return {
        hasItem: name => data.itemsByName[name] !== undefined,
        itemNames: () => names,
        stackSize: item => data.itemsByName[item]?.stackSize ?? 64,
        isBlock: item => data.blocksByName[item] !== undefined,
        isWalkThrough: block => data.blocksByName[block]?.boundingBox === 'empty',
        recipes: item => recipesByItem.get(item) ?? none,
        blockSources: item => sourcesByItem.get(item) ?? none,
        mobSources: item => mobsByItem.get(item) ?? none,
        smeltInputs: item => (data.itemsByName[item] ? SMELTING[item] ?? none : none),
    };
}
