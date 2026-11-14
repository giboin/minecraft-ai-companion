import type { GameData, ItemName } from './types.ts';

export type ItemResolution =
    | { readonly ok: true; readonly items: readonly ItemName[] }
    | { readonly ok: false; readonly suggestions: readonly ItemName[] };

type Group = 'logs' | 'planks' | 'meat';

const GROUP_PATTERNS: Readonly<Record<Group, RegExp>> = {
    logs: /^(?!stripped_)[a-z_]+_log$/,
    planks: /^[a-z_]+_planks$/,
    // Raw meat of the animals the bot hunts.
    meat: /^(beef|porkchop|mutton|chicken|rabbit)$/,
};

// Free-form words a player or a model uses for something that is not an item id.
const GROUP_ALIASES: Readonly<Record<string, Group>> = {
    wood: 'logs',
    log: 'logs',
    logs: 'logs',
    tree: 'logs',
    trees: 'logs',
    lumber: 'logs',
    plank: 'planks',
    planks: 'planks',
    meat: 'meat',
    food: 'meat',
    viande: 'meat',
    nourriture: 'meat',
};

const ITEM_ALIASES: Readonly<Record<string, ItemName>> = {
    // In survival "stone" means what you get by mining it.
    stone: 'cobblestone',
    cobble: 'cobblestone',
    workbench: 'crafting_table',
    table: 'crafting_table',
    pickaxe: 'wooden_pickaxe',
    // Names from older versions and everyday speech.
    raw_beef: 'beef',
    raw_porkchop: 'porkchop',
    raw_pork: 'porkchop',
    pork: 'porkchop',
    raw_mutton: 'mutton',
    raw_chicken: 'chicken',
    raw_rabbit: 'rabbit',
    steak: 'cooked_beef',
};

const groupCache = new WeakMap<GameData, Record<Group, readonly ItemName[]>>();

function groups(data: GameData): Record<Group, readonly ItemName[]> {
    let cached = groupCache.get(data);
    if (!cached) {
        const names = data.itemNames();
        cached = {
            logs: names.filter(name => GROUP_PATTERNS.logs.test(name)),
            planks: names.filter(name => GROUP_PATTERNS.planks.test(name)),
            meat: names.filter(name => GROUP_PATTERNS.meat.test(name)),
        };
        groupCache.set(data, cached);
    }
    return cached;
}

/** Interchangeable variants of an item (all logs, all planks), or the item alone. */
export function variantsOf(item: ItemName, data: GameData): readonly ItemName[] {
    const all = groups(data);
    for (const group of Object.values(all)) {
        if (group.includes(item)) return group;
    }
    return [item];
}

function normalize(raw: string): string {
    return raw
        .trim()
        .toLowerCase()
        .replace(/^minecraft:/, '')
        .replace(/[\s-]+/g, '_');
}

function editDistance(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++) {
            const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
            current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, substitution);
        }
        previous = current;
    }
    return previous[b.length] ?? 0;
}

/** Closest item names, for an error message. Never used to pick an item silently. */
export function suggestItems(raw: string, data: GameData, max = 3): readonly ItemName[] {
    const name = normalize(raw);
    return data
        .itemNames()
        .map(candidate => {
            const contains = candidate.includes(name) || name.includes(candidate);
            return { candidate, score: editDistance(name, candidate) - (contains ? 3 : 0) };
        })
        .filter(entry => entry.score <= Math.max(3, Math.floor(name.length / 3)))
        .sort((a, b) => a.score - b.score || a.candidate.length - b.candidate.length)
        .slice(0, max)
        .map(entry => entry.candidate);
}

/** Turn a free-form name into the game item(s) it designates. */
export function resolveItem(raw: string, data: GameData): ItemResolution {
    const name = normalize(raw);
    const group = GROUP_ALIASES[name];
    if (group) return { ok: true, items: groups(data)[group] };
    const alias = ITEM_ALIASES[name];
    if (alias && data.hasItem(alias)) return { ok: true, items: [alias] };
    if (data.hasItem(name)) return { ok: true, items: [name] };
    // "sticks" -> "stick", "torches" -> "torch"
    for (const singular of [name.replace(/s$/, ''), name.replace(/es$/, '')]) {
        if (singular !== name && data.hasItem(singular)) return { ok: true, items: [singular] };
    }
    return { ok: false, suggestions: suggestItems(name, data) };
}
