import minecraftData from 'minecraft-data';
import { EXPLORER_MAP_NAMES, isExplorerMapName } from './charts.ts';
import { isPotionName, POTION_NAMES } from './potions.ts';
import { own, type BlockSource, type GameData, type ItemName, type MobSource, type Recipe } from './types.ts';

// minecraft-data has no furnace recipes, so the useful ones are listed here.
const SMELTING: Readonly<Record<ItemName, readonly ItemName[]>> = {
    iron_ingot: ['raw_iron'],
    gold_ingot: ['raw_gold'],
    copper_ingot: ['raw_copper'],
    glass: ['sand', 'red_sand'],
    stone: ['cobblestone'],
    smooth_stone: ['stone'],
    brick: ['clay_ball'],
    nether_brick: ['netherrack'],
    netherite_scrap: ['ancient_debris'],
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
// A wither skeleton's skull is never laid down by the world: one standing was put there by a player, and is no way to get one.
// Nor are the sponges of a monument's rooms (an elder guardian's is the way to them), a heavy core (an ominous vault gives it) or a wither rose (the wither
// leaves it where it kills): explored for, they were promised and never found.
const EXCLUDED_SOURCE_BLOCKS = new Set(['sponge', 'wet_sponge', 'heavy_core', 'wither_rose', 'campfire', 'soul_campfire', 'ender_chest', 'redstone_wire', 'tripwire', 'farmland', 'dirt_path', 'wither_skeleton_skull', 'wither_skeleton_wall_skull']);
const EXCLUDED_SOURCE_PREFIXES = ['potted_', 'wall_', 'infested_'];
// A craftable block that the world lays down too, where it is found: the hay bales of a village, nine wheat each (AltoClef
// fed itself on them). Without it, bread with no field ripe was "sow one first", a stack of hay in sight.
const GENERATED_TOO = new Set(['hay_block']);

type RecipeItem = minecraftData.RecipeItem;
type BlockDrop = minecraftData.Block['drops'][number];

/** An item of a recipe is written several ways: a bare id, [id, metadata], or { id, metadata, count }. */
function cellId(cell: RecipeItem): number | null {
    if (cell === null || typeof cell === 'number') return cell;
    if (Array.isArray(cell)) return cell[0] ?? null;
    return cell.id;
}

function resultCount(result: RecipeItem): number {
    return result !== null && typeof result === 'object' && !Array.isArray(result) ? (result.count ?? 1) : 1;
}

/** A block drop is an id, or an id with counts around it. */
function dropId(drop: BlockDrop): number {
    if (typeof drop === 'number') return drop;
    return typeof drop.drop === 'number' ? drop.drop : drop.drop.id;
}

/** The ids of the game's creatures (animals, monsters, villagers...), not its projectiles, vehicles or displays. */
export function creatureIds(version: string): string[] {
    const data = minecraftData(version);
    const kinds = new Set(['mob', 'animal', 'ambient', 'hostile', 'water_creature', 'passive']);
    return (data?.entitiesArray ?? []).filter(entity => kinds.has(entity.type)).map(entity => entity.name);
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
        for (const raw of rawRecipes) {
            const ingredients: Record<ItemName, number> = {};
            let needsTable: boolean;
            let cells: RecipeItem[];
            if ('inShape' in raw) {
                const rows: readonly RecipeItem[][] = raw.inShape;
                needsTable = rows.length > 2 || rows.some(row => row.length > 2);
                cells = rows.flat();
            } else {
                cells = raw.ingredients ?? [];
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
            recipes.push({ result, resultCount: resultCount(raw.result), ingredients, needsTable });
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
        for (const dropped of block.drops ?? []) {
            const drop = itemName(dropId(dropped));
            if (!drop) continue;
            // A craftable block that drops itself (planks, crafting table, chest, coal block)
            // was put there by someone: breaking it is not a way to "find" one.
            if (drop === block.name && recipesByItem.has(drop) && !GENERATED_TOO.has(drop)) continue;
            const loot = data.blockLoot?.[block.name]?.drops.find(
                d => d.item === drop && !d.silkTouch,
            );
            const source: BlockSource = { block: block.name, tools, yield: Math.max(1, loot?.stackSizeRange?.[0] ?? 1) };
            const list = sourcesByItem.get(drop);
            if (list) list.push(source);
            else sourcesByItem.set(drop, [source]);
        }
    }

    const mobsByItem = new Map<ItemName, MobSource[]>();
    for (const mob of HUNTABLE_MOBS) {
        for (const drop of data.entityLoot?.[mob]?.drops ?? []) {
            if (!own(data.itemsByName, drop.item) || (drop.dropChance ?? 1) < MIN_DROP_CHANCE) continue;
            const source: MobSource = { mob, yield: Math.max(1, drop.stackSizeRange?.[0] ?? 1) };
            const list = mobsByItem.get(drop.item);
            if (list) list.push(source);
            else mobsByItem.set(drop.item, [source]);
        }
    }

    // A potion is named by what it holds (potions.ts), an explorer map by where it leads (charts.ts): those names are items for
    // whoever asks, the game's own `potion` and `filled_map` too.
    const names = [...data.itemsArray.map(item => item.name), ...POTION_NAMES, ...EXPLORER_MAP_NAMES];
    const named = (name: string) => isPotionName(name) || isExplorerMapName(name);
    const none: readonly never[] = [];

    return {
        // The tables of minecraft-data are objects, and the name asked about may be the model's: see `own`.
        hasItem: name => own(data.itemsByName, name) !== undefined || named(name),
        itemNames: () => names,
        stackSize: item => own(data.itemsByName, item)?.stackSize ?? (named(item) ? 1 : 64),
        isBlock: item => own(data.blocksByName, item) !== undefined,
        isWalkThrough: block => own(data.blocksByName, block)?.boundingBox === 'empty',
        recipes: item => recipesByItem.get(item) ?? none,
        blockSources: item => sourcesByItem.get(item) ?? none,
        mobSources: item => mobsByItem.get(item) ?? none,
        smeltInputs: item => (own(data.itemsByName, item) ? own(SMELTING, item) ?? none : none),
        enchantments: () =>
            (data.enchantmentsArray ?? []).map(entry => {
                const raw = entry as { name: string; category?: string; treasureOnly?: boolean; discoverable?: boolean; curse?: boolean; maxLevel?: number };
                return { name: raw.name, category: raw.category ?? '', table: raw.treasureOnly !== true && raw.discoverable !== false, ...(raw.curse === true ? { curse: true } : {}), ...(raw.maxLevel ? { max: raw.maxLevel } : {}) };
            }),
        repairWith: item => (own(data.itemsByName, item) as { repairWith?: readonly string[] } | undefined)?.repairWith ?? none,
        enchantCategories: item => (own(data.itemsByName, item) as { enchantCategories?: readonly string[] } | undefined)?.enchantCategories ?? none,
    };
}
