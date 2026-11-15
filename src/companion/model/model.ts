// Prototype of a single model for everything the bot does.
//
//   State      what the bot perceives, as plain data
//   Condition  a predicate over a state; a goal is a condition to make true
//   Action     one gesture, as plain data
//   Operator   what a kind of action needs, costs and changes (see operators.ts)
//   Method     a hand-written recipe turning a named request into a condition
//   Goal       a condition with a priority; "standing" ones are kept true forever
//
// Everything here is plain data on purpose (tagged unions, no closures) so that it ports
// one-to-one to Rust enums.

export interface Pos {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

export interface Entity {
    readonly id: number;
    readonly kind: string;
    at: Pos;
    health: number;
}

export interface State {
    at: Pos;
    health: number;
    inventory: Record<string, number>;
    /** Known cells that are not air, by "x,y,z". */
    blocks: Record<string, string>;
    entities: Entity[];
    players: Record<string, Pos>;
    /** Kinds of blocks in sight whose exact place is left to the gesture that will go and get them. */
    visible: string[];
    /** Planning only: kinds of blocks or mobs an exploration is expected to bring in sight. */
    assumed: string[];
}

export type Target = 'self' | { readonly pos: Pos } | { readonly entity: number } | { readonly player: string };

export type Atom =
    | { readonly kind: 'has'; readonly item: string; readonly count: number }
    /** The cell holds this block; "air" means it is empty. */
    | { readonly kind: 'block'; readonly at: Pos; readonly block: string }
    /** A block of this type is within arm's reach (a crafting table, a furnace). */
    | { readonly kind: 'reach'; readonly block: string }
    /** A block type or a mob kind is in sight. */
    | { readonly kind: 'sees'; readonly what: string }
    | { readonly kind: 'near'; readonly to: Target; readonly within: number }
    /** A block can be put in this cell: one of its six neighbours is solid. */
    | { readonly kind: 'support'; readonly cell: Pos }
    /** The bot stands neither in this cell nor with its head in it. */
    | { readonly kind: 'off'; readonly cell: Pos }
    /** No hostile mob within this distance of the target. */
    | { readonly kind: 'clear'; readonly of: Target; readonly within: number }
    | { readonly kind: 'health'; readonly min: number };

export type Condition = Atom | { readonly kind: 'all'; readonly of: readonly Condition[] };

export type Action =
    | { readonly op: 'craft'; readonly recipe: number; readonly times: number }
    | { readonly op: 'mine'; readonly block: string; readonly item: string; readonly count: number }
    | { readonly op: 'explore'; readonly what: string }
    | { readonly op: 'place'; readonly block: string; readonly at: Pos }
    | { readonly op: 'dig'; readonly at: Pos }
    | { readonly op: 'move'; readonly to: Target; readonly within: number }
    | { readonly op: 'retreat'; readonly from: number; readonly distance: number }
    /** `entity` is null when the mob is expected to be found by an exploration planned before. */
    | { readonly op: 'attack'; readonly kind: string; readonly entity: number | null; readonly weapon: string | null }
    | { readonly op: 'eat'; readonly food: string; readonly times: number };

// ---- static knowledge about the game ---------------------------------------------

export interface Recipe {
    readonly item: string;
    readonly count: number;
    readonly ingredients: Readonly<Record<string, number>>;
    readonly table: boolean;
}

export interface Mob {
    readonly health: number;
    /** Damage per hit; 0 for an animal that does not fight back. */
    readonly damage: number;
    readonly hostile: boolean;
    readonly drops: Readonly<Record<string, number>>;
}

export interface Knowledge {
    readonly recipes: readonly Recipe[];
    /** Block -> item it drops, with the tools able to harvest it (empty = bare hand). */
    readonly drops: readonly { readonly block: string; readonly item: string; readonly tools: readonly string[] }[];
    readonly mobs: Readonly<Record<string, Mob>>;
    /** Damage per hit; a bare hand does 1. */
    readonly weapons: Readonly<Record<string, number>>;
    /** Health given back by one item. */
    readonly foods: Readonly<Record<string, number>>;
}

export interface Goal {
    readonly name: string;
    /** The unmet goal with the highest priority is the one worked on. */
    readonly priority: number;
    readonly condition: Condition;
    /** A standing goal is never finished: it is restored each time it breaks (stay alive, guard). */
    readonly standing: boolean;
}

/** A hand-written recipe: a named request and its parameters, turned into a condition. */
export interface Method<P> {
    readonly name: string;
    expand(params: P): Condition;
}

// ---- reading a state -------------------------------------------------------------

export const REACH = 4;
export const MAX_HEALTH = 20;

export const key = (p: Pos): string => `${p.x},${p.y},${p.z}`;
export const dist = (a: Pos, b: Pos): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const blockAt = (s: State, p: Pos): string => s.blocks[key(p)] ?? 'air';
export const count = (s: State, item: string): number => s.inventory[item] ?? 0;
export const all = (of: readonly Condition[]): Condition => ({ kind: 'all', of });

export const neighbours = (p: Pos): Pos[] => [
    { ...p, y: p.y - 1 },
    { ...p, x: p.x + 1 },
    { ...p, x: p.x - 1 },
    { ...p, z: p.z + 1 },
    { ...p, z: p.z - 1 },
    { ...p, y: p.y + 1 },
];

export function parse(cell: string): Pos {
    const [x = 0, y = 0, z = 0] = cell.split(',').map(Number);
    return { x, y, z };
}

/** Where a target is, null when it is gone or out of sight. */
export function locate(target: Target, s: State): Pos | null {
    if (target === 'self') return s.at;
    if ('pos' in target) return target.pos;
    if ('entity' in target) return s.entities.find(e => e.id === target.entity)?.at ?? null;
    return s.players[target.player] ?? null;
}

export function hostilesNear(s: State, know: Knowledge, target: Target, within: number): Entity[] {
    const centre = locate(target, s);
    if (!centre) return [];
    return s.entities
        .filter(e => know.mobs[e.kind]?.hostile && dist(e.at, centre) <= within)
        .sort((a, b) => dist(a.at, centre) - dist(b.at, centre));
}

export function holds(c: Condition, s: State, know: Knowledge): boolean {
    switch (c.kind) {
        case 'all':
            return c.of.every(sub => holds(sub, s, know));
        case 'has':
            return count(s, c.item) >= c.count;
        case 'block':
            return blockAt(s, c.at) === c.block;
        case 'reach':
            return Object.entries(s.blocks).some(([cell, block]) => block === c.block && dist(parse(cell), s.at) <= REACH);
        case 'sees':
            return s.assumed.includes(c.what) || s.visible.includes(c.what) || Object.values(s.blocks).includes(c.what) || s.entities.some(e => e.kind === c.what);
        case 'near': {
            const goal = locate(c.to, s);
            // Nothing left to get near to.
            return goal === null || dist(s.at, goal) <= c.within;
        }
        case 'support':
            return neighbours(c.cell).some(p => blockAt(s, p) !== 'air');
        case 'off':
            return key(s.at) !== key(c.cell) && key({ ...s.at, y: s.at.y + 1 }) !== key(c.cell);
        case 'clear':
            return hostilesNear(s, know, c.of, c.within).length === 0;
        case 'health':
            return s.health >= c.min;
    }
}

export function atoms(c: Condition): Atom[] {
    return c.kind === 'all' ? c.of.flatMap(atoms) : [c];
}
