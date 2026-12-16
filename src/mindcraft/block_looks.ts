import type { Assets } from './item_image.ts';

// What a structure looks like once built, for a client that draws it: each block as the game builds it from its block
// state and its model (a fence is a post and the bars towards its neighbours, a stair a step turned the way it faces),
// given as faces already turned and placed in the cell, each with the texture it shows. The client only draws them.

type Triple = [number, number, number];
type Pair = [number, number];
type Face = { uv?: number[]; texture: string; tintindex?: number; cullface?: string; rotation?: number };
type Element = {
    from: Triple;
    to: Triple;
    rotation?: { origin: Triple; axis: 'x' | 'y' | 'z'; angle: number };
    faces: Record<string, Face | undefined>;
};
type Model = { parent?: string; textures?: Record<string, unknown>; elements?: Element[] };
type Apply = { model: string; x?: number; y?: number };
type When = Record<string, string | boolean> | { OR: When[] } | { AND: When[] };
type BlockState = {
    variants?: Record<string, Apply | Apply[]>;
    multipart?: Array<{ apply: Apply | Apply[]; when?: When }>;
};
export type LookAssets = Assets & { blocksStates: Record<string, BlockState | undefined> };

/** The way a pattern writes it: forward is north, the game's -z. */
type Direction = 'forward' | 'back' | 'left' | 'right' | 'up' | 'down';

export interface LookFace {
    /** Corners in the cell, in the pattern's axes (right, up, forward), from 0 to 1, in the order of `uv`. */
    corners: [Triple, Triple, Triple, Triple];
    /** Where each corner takes its texture, from 0 to 16 across and down the texture. */
    uv: [Pair, Pair, Pair, Pair];
    /** `block/oak_planks`: the image the texture route serves. */
    texture: string;
    /** The colour the game paints over a grey texture (grass, leaves), as '#rrggbb'. */
    tint: string | null;
    /** A face that the neighbour that way hides when that neighbour is a full block. */
    hiddenBy: Direction | null;
}

export interface Look {
    faces: LookFace[];
    /** A full block that hides the faces of its neighbours against it. */
    full: boolean;
}

export interface LookCell {
    x: number;
    y: number;
    z: number;
    block: string;
    facing?: string | null;
    state?: Record<string, string> | null;
}

const GAME_SIDE: Record<string, Triple> = {
    north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0],
};
const FACING_TO_GAME: Record<string, string> = { forward: 'north', back: 'south', left: 'west', right: 'east' };
// The neighbour a side looks at, in the pattern's axes.
const NEIGHBOUR: Record<string, Triple> = { north: [0, 0, 1], south: [0, 0, -1], east: [1, 0, 0], west: [-1, 0, 0] };
// What the game tints by the biome is drawn with the colour of a plains biome.
const GRASS = '#91bd59';
const FOLIAGE: Array<[RegExp, string]> = [[/^birch_/, '#80a755'], [/^spruce_/, '#619961'], [/leaves|vine/, '#77ab2f']];
// Blocks of one kind join their neighbours of the same kind, and full blocks.
const JOINS: Array<[RegExp, RegExp]> = [
    [/_fence$/, /_fence(_gate)?$/],
    [/_wall$/, /_wall$|_fence_gate$/],
    [/(_pane|^iron_bars)$/, /_pane$|^iron_bars$/],
];
// Full cubes the eye sees through: their neighbours' faces stay drawn.
const SEE_THROUGH = /glass|leaves|ice$|slime|honey|spawner|barrier/;

function modelOf(assets: Assets, reference: string): Model | undefined {
    let key: string | undefined = reference.replace(/^minecraft:/, '').replace(/^block\//, '');
    const chain: Model[] = [];
    while (key && assets.blocksModels[key] && chain.length < 16) {
        const model = assets.blocksModels[key] as Model;
        chain.push(model);
        key = model.parent?.replace(/^minecraft:/, '').replace(/^block\//, '');
    }
    if (chain.length === 0) return undefined;
    const merged: Model = {};
    for (const model of chain.reverse()) {
        merged.textures = { ...merged.textures, ...model.textures };
        merged.elements = model.elements ?? merged.elements;
    }
    return merged;
}

function textureName(textures: Record<string, unknown>, reference: string): string | undefined {
    let value: unknown = reference;
    for (let depth = 0; typeof value === 'string' && value.startsWith('#') && depth < 8; depth++) value = textures[value.slice(1)];
    if (value && typeof value === 'object') value = (value as { sprite?: unknown }).sprite;
    if (typeof value !== 'string' || value.startsWith('#')) return undefined;
    return value.replace(/^minecraft:/, '');
}

function matches(when: When | undefined, props: Record<string, string>): boolean {
    if (!when) return true;
    if ('OR' in when && Array.isArray(when.OR)) return when.OR.some(each => matches(each, props));
    if ('AND' in when && Array.isArray(when.AND)) return when.AND.every(each => matches(each, props));
    return Object.entries(when as Record<string, string | boolean>).every(([key, value]) =>
        String(value).split('|').includes(props[key] ?? ''),
    );
}

/** The models a block shows with these properties; a property the variants name and the cell does not is any value. */
function applied(state: BlockState, props: Record<string, string>): Apply[] {
    const first = (apply: Apply | Apply[]): Apply | undefined => (Array.isArray(apply) ? apply[0] : apply);
    if (state.variants) {
        const entries = Object.entries(state.variants);
        const fits = (key: string) =>
            key === '' || key.split(',').every(pair => {
                const [name, value] = pair.split('=');
                return props[name] === undefined || props[name] === value;
            });
        // The variant that agrees with the most properties the cell gives.
        const score = (key: string) => (key === '' ? 0 : key.split(',').filter(pair => props[pair.split('=')[0]] !== undefined).length);
        const best = entries.filter(([key]) => fits(key)).sort((one, other) => score(other[0]) - score(one[0]))[0];
        const apply = best && first(best[1]);
        return apply ? [apply] : [];
    }
    return (state.multipart ?? []).filter(part => matches(part.when, props)).flatMap(part => first(part.apply) ?? []);
}

function turnX([x, y, z]: Triple, degrees: number): Triple {
    const radians = (degrees * Math.PI) / 180;
    const [cos, sin] = [Math.round(Math.cos(radians) * 1e9) / 1e9, Math.round(Math.sin(radians) * 1e9) / 1e9];
    return [x, y * cos + z * sin, -y * sin + z * cos];
}

function turnY([x, y, z]: Triple, degrees: number): Triple {
    const radians = (degrees * Math.PI) / 180;
    const [cos, sin] = [Math.round(Math.cos(radians) * 1e9) / 1e9, Math.round(Math.sin(radians) * 1e9) / 1e9];
    return [x * cos - z * sin, y, x * sin + z * cos];
}

function turnElement(point: Triple, rotation: Element['rotation']): Triple {
    if (!rotation || !rotation.angle) return point;
    const [ox, oy, oz] = rotation.origin;
    const radians = (rotation.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    const [x, y, z] = [point[0] - ox, point[1] - oy, point[2] - oz];
    const turned: Triple =
        rotation.axis === 'x' ? [x, y * cos - z * sin, y * sin + z * cos]
            : rotation.axis === 'y' ? [x * cos + z * sin, y, -x * sin + z * cos]
                : [x * cos - y * sin, x * sin + y * cos, z];
    return [turned[0] + ox, turned[1] + oy, turned[2] + oz];
}

/** Three corners of a face in the model: at (u1, v1), (u2, v1) and (u1, v2) of its texture. */
function corners(side: string, [x1, y1, z1]: Triple, [x2, y2, z2]: Triple): [Triple, Triple, Triple] | undefined {
    switch (side) {
        case 'north': return [[x2, y2, z1], [x1, y2, z1], [x2, y1, z1]];
        case 'south': return [[x1, y2, z2], [x2, y2, z2], [x1, y1, z2]];
        case 'west': return [[x1, y2, z1], [x1, y2, z2], [x1, y1, z1]];
        case 'east': return [[x2, y2, z2], [x2, y2, z1], [x2, y1, z2]];
        case 'up': return [[x1, y2, z1], [x2, y2, z1], [x1, y2, z2]];
        case 'down': return [[x1, y1, z2], [x2, y1, z2], [x1, y1, z1]];
        default: return undefined;
    }
}

function defaultUv(side: string, [x1, y1, z1]: Triple, [x2, y2, z2]: Triple): number[] {
    if (side === 'up' || side === 'down') return [x1, z1, x2, z2];
    if (side === 'east' || side === 'west') return [z1, 16 - y2, z2, 16 - y1];
    return [x1, 16 - y2, x2, 16 - y1];
}

/** A point of the game's model (0 to 16, z to the south) in the cell of the pattern (0 to 1, forward to the north). */
function inCell([x, y, z]: Triple): Triple {
    return [x / 16, y / 16, 1 - z / 16];
}

function directionOf([x, y, z]: Triple): Direction | null {
    if (y > 0.5) return 'up';
    if (y < -0.5) return 'down';
    if (x > 0.5) return 'right';
    if (x < -0.5) return 'left';
    if (z < -0.5) return 'forward';
    if (z > 0.5) return 'back';
    return null;
}

function facesOf(assets: Assets, apply: Apply, block: string): LookFace[] {
    const model = modelOf(assets, apply.model);
    const tint = FOLIAGE.find(([pattern]) => pattern.test(block))?.[1] ?? GRASS;
    const turn = (point: Triple): Triple => {
        const centred: Triple = [point[0] - 8, point[1] - 8, point[2] - 8];
        const turned = turnY(turnX(centred, apply.x ?? 0), apply.y ?? 0);
        return [turned[0] + 8, turned[1] + 8, turned[2] + 8];
    };
    return (model?.elements ?? []).flatMap(element =>
        Object.entries(element.faces).flatMap(([side, face]): LookFace[] => {
            const three = face && corners(side, element.from, element.to);
            const texture = face && textureName(model?.textures ?? {}, face.texture);
            if (!face || !three || !texture) return [];
            const [a, b, c] = three.map(point => turnElement(point, element.rotation)) as [Triple, Triple, Triple];
            const d: Triple = [b[0] + c[0] - a[0], b[1] + c[1] - a[1], b[2] + c[2] - a[2]];
            const [u1, v1, u2, v2] = face.uv ?? defaultUv(side, element.from, element.to);
            const uvs: Pair[] = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]];
            const quarter = (((face.rotation ?? 0) / 90) % 4 + 4) % 4;
            const uv = [...uvs.slice(quarter), ...uvs.slice(0, quarter)] as LookFace['uv'];
            const cull = face.cullface && GAME_SIDE[face.cullface];
            const culled = cull && turnY(turnX(cull, apply.x ?? 0), apply.y ?? 0);
            return [{
                corners: [a, b, d, c].map(point => inCell(turn(point))) as LookFace['corners'],
                uv,
                texture,
                tint: face.tintindex === undefined ? null : tint,
                hiddenBy: culled ? directionOf([culled[0], culled[1], culled[2]]) : null,
            }];
        }),
    );
}

function isFull(assets: Assets, applies: Apply[], block: string): boolean {
    if (SEE_THROUGH.test(block) || applies.length !== 1) return false;
    const elements = modelOf(assets, applies[0].model)?.elements ?? [];
    return elements.some(element => element.from.every(value => value === 0) && element.to.every(value => value === 16));
}

/** The properties the game would give the block in that cell: its facing, and the joins to its neighbours. */
function propertiesOf(cell: LookCell, block: string, state: BlockState, at: (x: number, y: number, z: number) => string | undefined, fullAt: (name: string) => boolean): Record<string, string> {
    const props: Record<string, string> = { ...(cell.state ?? {}) };
    if (cell.facing && FACING_TO_GAME[cell.facing]) props.facing = FACING_TO_GAME[cell.facing];
    const join = JOINS.find(([kind]) => kind.test(block));
    if (!join) return props;
    // A wall's side is low or tall, a fence's true or false: the value its block state uses.
    const joined = JSON.stringify(state).includes('"low"') ? 'low' : 'true';
    const apart = joined === 'low' ? 'none' : 'false';
    for (const [side, [dx, dy, dz]] of Object.entries(NEIGHBOUR)) {
        if (props[side] !== undefined) continue;
        const neighbour = at(cell.x + dx, cell.y + dy, cell.z + dz);
        props[side] = neighbour && (join[1].test(neighbour) || fullAt(neighbour)) ? joined : apart;
    }
    if (joined === 'low' && props.up === undefined) props.up = 'true';
    return props;
}

/**
 * The look of each cell of a structure: `looks` holds each look once, `cells` the key of the look of each cell, in
 * the order given. `named` gives the block a written name stands for ("fence": a fence of one wood).
 */
export function structureLooks(assets: LookAssets, cells: readonly LookCell[], named: (name: string) => string): { looks: Record<string, Look>; cells: Array<string | null> } {
    const blocks = new Map(cells.map(cell => [`${cell.x},${cell.y},${cell.z}`, named(cell.block)]));
    const at = (x: number, y: number, z: number) => blocks.get(`${x},${y},${z}`);
    const fullness = new Map<string, boolean>();
    const fullAt = (name: string) => {
        if (!fullness.has(name)) {
            const state = assets.blocksStates[name];
            fullness.set(name, state ? isFull(assets, applied(state, {}), name) : false);
        }
        return fullness.get(name) ?? false;
    };
    const looks: Record<string, Look> = {};
    const keys = cells.map(cell => {
        const block = named(cell.block);
        const state = assets.blocksStates[block];
        if (!state || block === 'air') return null;
        const props = propertiesOf(cell, block, state, at, fullAt);
        const key = `${block}[${Object.entries(props).sort().map(([name, value]) => `${name}=${value}`).join(',')}]`;
        if (!looks[key]) {
            const applies = applied(state, props);
            looks[key] = { faces: applies.flatMap(apply => facesOf(assets, apply, block)), full: isFull(assets, applies, block) };
        }
        return looks[key].faces.length > 0 ? key : null;
    });
    return { looks, cells: keys };
}
