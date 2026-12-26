// Explorer maps, as the companion names them. The game has one item, `filled_map`, and a cartographer sells some that lead to a
// structure: the item's name (`item_name`, a key of the language files) tells which, and its `map_decorations` hold the mark of the
// structure with its coordinates, which the server sends with the stack (measured on 26.1: a trial explorer map of a journeyman
// cartographer, its mark at the x and z of the chambers). A player reads the same mark off the map in hand. Everything above the
// hands knows these maps by the names of the wiki (`trial_explorer_map`), the hands find the stack a name means (`kindOfStack`).

/**
 * The explorer maps a cartographer sells (26.1, out of the villager trade rebalance since 1.21.5), each with the key of its name,
 * the type of the mark it bears, the structure of the seed tools it leads to, and its offer: emeralds and a compass, at the
 * cartographer's level that brings it. A cartographer whose level has the offer has it two times in three
 * (the master always), and only when a structure of the kind lies within its reach.
 */
export const EXPLORER_MAPS = {
    trial_explorer_map: { title: 'filled_map.trial_chambers', mark: 'trial_chambers', structure: 'trial_chambers', emeralds: 12, level: 'journeyman' },
    ocean_explorer_map: { title: 'filled_map.monument', mark: 'monument', structure: 'ocean_monument', emeralds: 13, level: 'journeyman' },
    woodland_explorer_map: { title: 'filled_map.mansion', mark: 'mansion', structure: 'woodland_mansion', emeralds: 14, level: 'master' },
} as const;

export type ExplorerMap = keyof typeof EXPLORER_MAPS;

/** What an explorer map is bought with besides the emeralds. */
export const MAP_BOUGHT_WITH = 'compass';
/** Who sells them. */
export const MAP_SELLER = 'cartographer';

export const EXPLORER_MAP_NAMES: readonly ExplorerMap[] = Object.keys(EXPLORER_MAPS) as ExplorerMap[];
export const isExplorerMapName = (name: string): name is ExplorerMap => name in EXPLORER_MAPS;

/** The explorer map that leads to a structure of the seed tools' names, if a cartographer sells one. */
export const mapTo = (structure: string): ExplorerMap | undefined => EXPLORER_MAP_NAMES.find(map => EXPLORER_MAPS[map].structure === structure);

interface Component {
    readonly type: string;
    readonly data?: unknown;
}

interface StackLike {
    readonly name: string;
    readonly components?: readonly Component[];
}

/** An NBT value as prismarine reads it: `{ type, value }`, compounds nested. */
const nbt = (value: unknown, ...path: string[]): unknown => {
    let at = value;
    for (const key of path) {
        const compound = (at as { value?: Record<string, unknown> } | undefined)?.value;
        at = compound?.[key];
    }
    return (at as { value?: unknown } | undefined)?.value;
};

const component = (stack: StackLike, type: string): unknown => stack.components?.find(entry => entry.type === type)?.data;

/** The explorer map a stack is, by its name; undefined for any other stack, a map the player drew included. */
export function explorerMapOf(stack: StackLike): ExplorerMap | undefined {
    if (stack.name !== 'filled_map') return undefined;
    const title = nbt(component(stack, 'item_name'), 'translate');
    return EXPLORER_MAP_NAMES.find(map => EXPLORER_MAPS[map].title === title);
}

/** Where the structure an explorer map leads to lies, read off its mark; null for a stack that is none, or bears no mark. */
export function chartedBy(stack: StackLike): { readonly structure: string; readonly x: number; readonly z: number } | null {
    const map = explorerMapOf(stack);
    if (!map) return null;
    const marks = (component(stack, 'map_decorations') as { value?: Record<string, unknown> } | undefined)?.value ?? {};
    for (const mark of Object.values(marks)) {
        const type = nbt(mark, 'type');
        const x = nbt(mark, 'x');
        const z = nbt(mark, 'z');
        if (type === `minecraft:${EXPLORER_MAPS[map].mark}` && typeof x === 'number' && typeof z === 'number') return { structure: EXPLORER_MAPS[map].structure, x: Math.floor(x), z: Math.floor(z) };
    }
    return null;
}
