import { POTION_OVERLAY, potionLook } from './potions.ts';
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
const GROUP_ALIASES: ReadonlyMap<string, Group> = new Map([
    ['wood', 'logs'],
    ['log', 'logs'],
    ['logs', 'logs'],
    ['tree', 'logs'],
    ['trees', 'logs'],
    ['lumber', 'logs'],
    ['plank', 'planks'],
    ['planks', 'planks'],
    ['meat', 'meat'],
    ['food', 'meat'],
    ['viande', 'meat'],
    ['nourriture', 'meat'],
]);

const ITEM_ALIASES: ReadonlyMap<string, ItemName> = new Map([
    // In survival "stone" means what you get by mining it.
    ['stone', 'cobblestone'],
    ['cobble', 'cobblestone'],
    ['workbench', 'crafting_table'],
    ['table', 'crafting_table'],
    ['pickaxe', 'wooden_pickaxe'],
    // Names from older versions and everyday speech.
    ['raw_beef', 'beef'],
    ['raw_porkchop', 'porkchop'],
    ['raw_pork', 'porkchop'],
    ['pork', 'porkchop'],
    ['raw_mutton', 'mutton'],
    ['raw_chicken', 'chicken'],
    ['raw_rabbit', 'rabbit'],
    ['steak', 'cooked_beef'],
]);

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

// ---- families -------------------------------------------------------------------
// Things that only differ by their colour or by the wood they are made of: beds, wool,
// fences, doors... Named without the colour or the wood ("bed", "fence"), they mean any of
// them, which leaves the choice to whoever knows what is at hand. Worked out from the game
// data, so a new colour or a new wood needs nothing here.

const COLOURS = ['white', 'light_gray', 'gray', 'black', 'brown', 'red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'light_blue', 'blue', 'purple', 'magenta', 'pink'];
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped'];
/** A handful of look-alikes is not a family: red and brown mushrooms are two things, not one in two colours. */
const MIN_COLOURS = 8;
const MIN_WOODS = 5;

export interface Family {
    readonly name: string;
    readonly kind: 'colour' | 'wood';
    /** Colour or wood -> the item, in the order of the game data. */
    readonly members: ReadonlyMap<string, ItemName>;
}

const familyCache = new WeakMap<GameData, ReadonlyMap<string, Family>>();

export function families(data: GameData): ReadonlyMap<string, Family> {
    let cached = familyCache.get(data);
    if (cached) return cached;
    const found = new Map<string, { kind: Family['kind']; members: Map<string, ItemName> }>();
    const sort = (kind: Family['kind'], prefixes: readonly string[]) => {
        // Longest first: "light_blue_wool" is light blue, not blue; "dark_oak_door" is dark oak.
        const ordered = [...prefixes].sort((a, b) => b.length - a.length);
        for (const item of data.itemNames()) {
            const prefix = ordered.find(candidate => item.startsWith(`${candidate}_`));
            if (!prefix) continue;
            const name = item.slice(prefix.length + 1);
            // A name that is an item of its own stays that item: "terracotta" is the plain one.
            if (data.hasItem(name)) continue;
            const key = `${kind}:${name}`;
            if (!found.has(key)) found.set(key, { kind, members: new Map() });
            found.get(key)?.members.set(prefix, item);
        }
    };
    sort('colour', COLOURS);
    sort('wood', WOODS);
    const result = new Map<string, Family>();
    for (const [key, family] of found) {
        const name = key.slice(key.indexOf(':') + 1);
        if (family.members.size < (family.kind === 'colour' ? MIN_COLOURS : MIN_WOODS) || result.has(name)) continue;
        result.set(name, { name, kind: family.kind, members: family.members });
    }
    cached = result;
    familyCache.set(data, cached);
    return cached;
}

/** The family a name designates ("bed", "fences"), undefined when it is not one. */
export function familyNamed(raw: string, data: GameData): Family | undefined {
    const name = normalize(raw);
    const all = families(data);
    return all.get(name) ?? all.get(name.replace(/s$/, '')) ?? all.get(name.replace(/es$/, ''));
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
            // A whole word of the name comes first, however long the rest: "milk" is "milk_bucket", not "mud".
            if (candidate.split('_').includes(name)) return { candidate, score: -1 };
            return { candidate, score: editDistance(name, candidate) - (contains ? 3 : 0) };
        })
        .filter(entry => entry.score <= Math.max(3, Math.floor(name.length / 3)))
        .sort((a, b) => a.score - b.score || a.candidate.length - b.candidate.length)
        .slice(0, max)
        .map(entry => entry.candidate);
}

/** A potion's name in the order of its label (potions.ts): "fire_resistance_potion" is "potion_of_fire_resistance". */
function potionAsLabelled(name: string): string {
    const plural = name.replace(/^(splash_|lingering_)?potions_of_/, '$1potion_of_').replace(/_potions$/, '_potion');
    const after = /^(long_|strong_)?(.+?)_(splash_|lingering_)?potion$/.exec(plural);
    return after ? `${after[3] ?? ''}potion_of_${after[1] ?? ''}${after[2]}` : plural;
}

// ---- ladders ---------------------------------------------------------------------
// What is made in tiers, worst to best: a piece of armor by the points the game gives it (copper and gold below iron),
// a tool by what it mines and how long it lasts. "iron_chestplate or better" is any chestplate from iron up: what
// a player means by "at least iron", and what the planner then gets the cheapest way.

const LADDERS: readonly { readonly tiers: readonly string[]; readonly kinds: readonly string[] }[] = [
    { tiers: ['leather', 'copper', 'golden', 'chainmail', 'iron', 'diamond', 'netherite'], kinds: ['helmet', 'chestplate', 'leggings', 'boots'] },
    { tiers: ['wooden', 'golden', 'stone', 'copper', 'iron', 'diamond', 'netherite'], kinds: ['pickaxe', 'shovel', 'axe', 'hoe', 'sword'] },
];
const ARMOR = LADDERS[0]!;

/** "iron_chestplate or better", "at least iron chestplate": the tier written, the rest of the name. */
const AT_LEAST = [/^(.+)_or_(?:better|above|higher)$/, /^at_least_(.+)$/];

/** The items from this one up its ladder, in the game; null when it is on none. */
function andBetter(item: string, data: GameData): ItemName[] | null {
    for (const { tiers, kinds } of LADDERS) {
        const tier = tiers.findIndex(candidate => kinds.some(kind => item === `${candidate}_${kind}`));
        if (tier < 0) continue;
        const kind = item.slice(tiers[tier]!.length + 1);
        return tiers.slice(tier).map(better => `${better}_${kind}`).filter(better => data.hasItem(better));
    }
    return null;
}

/** "iron_chestplate or better" for a list that is one piece from its tier up its ladder; null for any other list. */
export function ladderLabel(items: readonly string[], data?: GameData): string | null {
    const [first] = items;
    if (!first || items.length < 2) return null;
    for (const { tiers, kinds } of LADDERS) {
        const kind = kinds.find(candidate => first.endsWith(`_${candidate}`));
        const tier = kind ? tiers.indexOf(first.slice(0, -kind.length - 1)) : -1;
        if (!kind || tier < 0) continue;
        const up = tiers.slice(tier).map(better => `${better}_${kind}`).filter(better => !data || data.hasItem(better));
        if (items.every(item => up.includes(item))) return `${first} or better`;
    }
    return null;
}

/**
 * A whole armor ("iron armor", "at least iron armor"): not an item but four, one per piece, each written as `obtain`
 * takes it. Null when the name is not a set of armor.
 */
export function armorPieces(raw: string): string[] | null {
    const name = normalize(raw);
    const bare = AT_LEAST.map(form => form.exec(name)?.[1]).find(found => found !== undefined);
    const set = /^(\w+?)_(?:armor|armour|set_of_armor)$/.exec(bare ?? name);
    if (!set || !ARMOR.tiers.includes(set[1]!)) return null;
    return ARMOR.kinds.map(kind => `${set[1]}_${kind}${bare !== undefined ? ' or better' : ''}`);
}

/** Turn a free-form name into the game item(s) it designates. */
export function resolveItem(raw: string, data: GameData): ItemResolution {
    const name = normalize(raw);
    // A tier and up: "iron_chestplate or better".
    for (const form of AT_LEAST) {
        const found = form.exec(name);
        if (!found) continue;
        const one = resolveItem(found[1]!, data);
        const ladder = one.ok && one.items.length === 1 ? andBetter(one.items[0]!, data) : null;
        if (ladder) return { ok: true, items: ladder };
    }
    const group = GROUP_ALIASES.get(name);
    if (group) return { ok: true, items: groups(data)[group] };
    const alias = ITEM_ALIASES.get(name);
    if (alias && data.hasItem(alias)) return { ok: true, items: [alias] };
    if (data.hasItem(name)) return { ok: true, items: [name] };
    // A potion as players say it: "fire resistance potion", "potions of healing", "long swiftness splash potion".
    const potion = potionAsLabelled(name);
    if (potion !== name && data.hasItem(potion)) return { ok: true, items: [potion] };
    // "sticks" -> "stick", "torches" -> "torch"
    for (const singular of [name.replace(/s$/, ''), name.replace(/es$/, '')]) {
        if (singular !== name && data.hasItem(singular)) return { ok: true, items: [singular] };
    }
    // "bed", "fence": any colour, any wood.
    const family = familyNamed(name, data);
    if (family) return { ok: true, items: [...family.members.values()] };
    return { ok: false, suggestions: suggestItems(name, data) };
}

// ---- vocabulary ------------------------------------------------------------------
// Every name an item may be written with in a task, for an editor that offers them: the game's own, and the words
// above that stand for several (a group, a family, a tier and up), each with the items it stands for.

export interface NameForMany {
    readonly name: string;
    /** `variants`: any of them, alike but for a wood, a colour or a kind (a group, a family); `tier`: the first, or better. */
    readonly kind: 'variants' | 'tier';
    readonly items: readonly ItemName[];
}

export interface ItemVocabulary {
    /** A potion is drawn as its bottle (`look.bottle`) with the liquid (`overlay`) tinted `look.tint` over it. */
    readonly items: readonly { readonly name: ItemName; readonly block: boolean; readonly look: { readonly bottle: string; readonly tint: string } | null }[];
    readonly overlay: string;
    readonly many: readonly NameForMany[];
}

/** One word per group: the others are the same group said otherwise ("logs", "tree", "viande"). */
const GROUP_WORDS: Readonly<Record<Group, string>> = { logs: 'wood', planks: 'planks', meat: 'meat' };

export function itemVocabulary(data: GameData): ItemVocabulary {
    const items = data.itemNames().map(name => ({ name, block: data.isBlock(name), look: potionLook(name) }));
    const grouped = groups(data);
    const fromGroups = (Object.keys(GROUP_WORDS) as Group[]).map(group => ({ name: GROUP_WORDS[group], kind: 'variants' as const, items: grouped[group] }));
    const fromFamilies = [...families(data).values()].map(family => ({ name: family.name, kind: 'variants' as const, items: [...family.members.values()] }));
    const fromLadders = LADDERS.flatMap(({ tiers, kinds }) =>
        kinds.flatMap(kind => tiers.slice(0, -1).map(tier => `${tier}_${kind}`)),
    ).flatMap(item => {
        const up = data.hasItem(item) ? andBetter(item, data) : null;
        return up && up.length > 1 ? [{ name: `${item} or better`, kind: 'tier' as const, items: up }] : [];
    });
    // A group's word comes before a family of the same name, as `resolveItem` reads it: "wood" is any log, not oak_wood.
    const many = new Map<string, NameForMany>();
    for (const entry of [...fromGroups, ...fromFamilies, ...fromLadders]) {
        if (entry.items.length > 1 && !data.hasItem(entry.name) && !many.has(entry.name)) many.set(entry.name, entry);
    }
    return { items, overlay: POTION_OVERLAY, many: [...many.values()] };
}
