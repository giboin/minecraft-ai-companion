// What the engine knows of the game, read once from the game data.
import type { GameData } from '../types.ts';
import type { Drop, Knowledge, Mob, Recipe } from './model.ts';

// What minecraft-data does not say: how tough the animals are.
const ANIMAL_HEALTH: Readonly<Record<string, number>> = { cow: 10, mooshroom: 10, pig: 10, sheep: 8, chicken: 4, rabbit: 3 };
const DEFAULT_HEALTH = 10;

const WEAPONS: Readonly<Record<string, number>> = {
    wooden_sword: 4,
    stone_sword: 5,
    iron_sword: 6,
    diamond_sword: 7,
    netherite_sword: 8,
};

// What the smelting skill accepts as fuel, with the number of items one unit smelts.
const FUELS: readonly { readonly match: (item: string) => boolean; readonly smelts: number }[] = [
    { match: item => item === 'coal' || item === 'charcoal', smelts: 8 },
    { match: item => item.endsWith('_planks') || /^(?!stripped_).*_log$/.test(item), smelts: 1.5 },
];

// Where a miner goes for each ore. The deepslate variant of an ore is looked for at the same place.
// Rock itself is on the list: under grass and dirt it is reached by going down, not by walking around.
// Lava is there too: it lies in lakes at the bottom of the world, and is what obsidian is made from.
const DIG_LEVELS: Readonly<Record<string, number>> = { stone: 40, deepslate: -10, lava: -52 };

// Drops the game data leaves out because they are a matter of luck.
const CHANCE_DROPS: readonly { readonly block: string; readonly item: string }[] = [{ block: 'gravel', item: 'flint' }];

const ORE_LEVELS: Readonly<Record<string, number>> = {
    coal_ore: 48,
    copper_ore: 44,
    iron_ore: 16,
    lapis_ore: 0,
    gold_ore: -16,
    redstone_ore: -56,
    diamond_ore: -52,
};

// What is worth eating, with how much of the hunger bar it fills. Raw chicken is left out: it poisons.
const FOODS: Readonly<Record<string, number>> = {
    cooked_beef: 8,
    cooked_porkchop: 8,
    cooked_mutton: 6,
    cooked_chicken: 6,
    cooked_rabbit: 5,
    bread: 5,
    baked_potato: 5,
    apple: 4,
    beef: 3,
    porkchop: 3,
    mutton: 2,
    rabbit: 3,
};

const cache = new WeakMap<GameData, Knowledge>();

export function knowledgeOf(data: GameData): Knowledge {
    let know = cache.get(data);
    if (!know) {
        know = build(data);
        cache.set(data, know);
    }
    return know;
}

function build(data: GameData): Knowledge {
    const recipes: Recipe[] = [];
    const drops: Drop[] = [];
    const mobDrops: Record<string, Record<string, number>> = {};
    const smelting: Record<string, readonly string[]> = {};
    const fuels: Record<string, number> = {};
    const passable = new Set<string>();
    for (const item of data.itemNames()) {
        for (const recipe of data.recipes(item)) {
            recipes.push({ item, count: recipe.resultCount, ingredients: recipe.ingredients, table: recipe.needsTable });
        }
        for (const source of data.blockSources(item)) drops.push({ block: source.block, item, tools: source.tools });
        for (const source of data.mobSources(item)) (mobDrops[source.mob] ??= {})[item] = source.yield;
        const inputs = data.smeltInputs(item);
        if (inputs.length > 0) smelting[item] = inputs;
        const fuel = FUELS.find(entry => entry.match(item));
        if (fuel) fuels[item] = fuel.smelts;
        if (data.isBlock(item) && data.isWalkThrough(item)) passable.add(item);
    }
    for (const drop of CHANCE_DROPS) if (data.isBlock(drop.block) && data.hasItem(drop.item)) drops.push({ ...drop, tools: [] });
    const mobs: Record<string, Mob> = {};
    for (const [kind, dropped] of Object.entries(mobDrops)) mobs[kind] = { health: ANIMAL_HEALTH[kind] ?? DEFAULT_HEALTH, drops: dropped };
    const weapons = Object.fromEntries(Object.entries(WEAPONS).filter(([item]) => data.hasItem(item)));
    const underground: Record<string, number> = {};
    for (const [ore, level] of Object.entries(ORE_LEVELS)) {
        for (const block of [ore, `deepslate_${ore}`]) if (data.isBlock(block)) underground[block] = level;
    }
    for (const [block, level] of Object.entries(DIG_LEVELS)) if (data.isBlock(block)) underground[block] = level;
    const foods = Object.fromEntries(Object.entries(FOODS).filter(([item]) => data.hasItem(item)));
    return { recipes, drops, mobs, weapons, smelting, foods, fuels, underground, passable };
}

// ---- lookups ---------------------------------------------------------------------

export interface Index {
    readonly recipes: ReadonlyMap<string, readonly number[]>;
    readonly drops: ReadonlyMap<string, readonly Drop[]>;
    /** Block -> the tools able to harvest it. */
    readonly tools: ReadonlyMap<string, readonly string[]>;
    /** Item -> the animals that drop it. */
    readonly hunted: ReadonlyMap<string, readonly string[]>;
}

const indexes = new WeakMap<Knowledge, Index>();

/** The game has thousands of recipes: look them up by item instead of scanning them. */
export function indexOf(know: Knowledge): Index {
    let index = indexes.get(know);
    if (!index) {
        const recipes = new Map<string, number[]>();
        const drops = new Map<string, Drop[]>();
        const tools = new Map<string, readonly string[]>();
        const hunted = new Map<string, string[]>();
        const push = <V>(map: Map<string, V[]>, at: string, value: V): void => {
            const list = map.get(at);
            if (list) list.push(value);
            else map.set(at, [value]);
        };
        know.recipes.forEach((recipe, i) => push(recipes, recipe.item, i));
        for (const drop of know.drops) {
            push(drops, drop.item, drop);
            tools.set(drop.block, drop.tools);
        }
        for (const [kind, mob] of Object.entries(know.mobs)) for (const item of Object.keys(mob.drops)) push(hunted, item, kind);
        index = { recipes, drops, tools, hunted };
        indexes.set(know, index);
    }
    return index;
}

/** Pickaxes that last: a wooden or golden one wears out long before a room is dug. */
export function sturdyTools(tools: readonly string[]): readonly string[] {
    const sturdy = tools.filter(tool => !/^(wooden|golden)_/.test(tool));
    return sturdy.length > 0 ? sturdy : tools;
}
