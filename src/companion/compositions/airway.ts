// ---- the way through the air -------------------------------------------------------------
//
// A glide is planned as a player with wings reads the land ahead: through open air, well clear of
// rock, and high over it rather than along it. The air is cut into cubes a few blocks wide (a glider
// goes forty blocks a second, so a block is too fine a grain to plan in, and the cube keeps the way off
// the walls by itself); a search goes from cube to free cube towards the goal, a cube beside rock costing
// more than one in the open, and the cubes found are pulled straight into the few points the wings head
// for. Ideas of nether-pathfinder's (a search through coarse cells of air, open space favoured, the
// way then straightened), written anew for the bot's own world reading.
//
// What is not loaded is taken for air: the bot flies towards it, and the way is planned again as the
// world loads ahead (the steering, bricks/fly.ts, sees what is in the way before it gets there).

/** What the planner needs to know of the world: which blocks stop a body, and how high the world goes. */
export interface Airspace {
    /** True for a block a body runs into, false for air, water or a flower; null where the world is not loaded. */
    solid(x: number, y: number, z: number): boolean | null;
    /** The lowest and highest heights a body may fly at (the floor and roof of the nether, the world's limits). */
    readonly bottom: number;
    readonly top: number;
}

export interface AirPoint {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

/** The side of a cube of air, in blocks. */
export const CUBE = 4;
/** What a cube next to rock costs on top of its length, for each of its neighbours that is rock: the open is favoured. */
const CLOSE_TO_ROCK = 0.6;
/** Cubes looked at, at most, for one way: a few hundred milliseconds, unless a budget of time stops it sooner. */
const MAX_CUBES = 20_000;
/** Leaning on the distance left: a way a little longer than the shortest, found much sooner. */
const GREED = 2;
/** How high over the goal the search may stop, in cubes, when only the goal's column matters. */
const COLUMN_SLACK = 64;

type Cube = readonly [number, number, number];
const keyOf = (cx: number, cy: number, cz: number) => `${cx},${cy},${cz}`;
const cubeOf = (point: AirPoint): Cube => [Math.floor(point.x / CUBE), Math.floor(point.y / CUBE), Math.floor(point.z / CUBE)];
const middleOf = ([cx, cy, cz]: Cube): AirPoint => ({ x: cx * CUBE + CUBE / 2, y: cy * CUBE + CUBE / 2, z: cz * CUBE + CUBE / 2 });

/** The cubes known to be free or not, kept from one way to the next: the world above ground changes little in a flight. */
export class AirMap {
    private readonly known = new Map<string, boolean>();
    private readonly space: Airspace;
    constructor(space: Airspace) {
        this.space = space;
    }

    get bottom(): number {
        return this.space.bottom;
    }
    get top(): number {
        return this.space.top;
    }

    /** Whether a body may be anywhere in this cube: no block in it stops one. A cube partly unloaded is free and not kept. */
    free(cx: number, cy: number, cz: number): boolean {
        if (cy * CUBE < this.space.bottom || (cy + 1) * CUBE > this.space.top) return false;
        const key = keyOf(cx, cy, cz);
        const kept = this.known.get(key);
        if (kept !== undefined) return kept;
        let unknown = false;
        for (let x = cx * CUBE; x < (cx + 1) * CUBE; x++) {
            for (let z = cz * CUBE; z < (cz + 1) * CUBE; z++) {
                for (let y = cy * CUBE; y < (cy + 1) * CUBE; y++) {
                    const solid = this.space.solid(x, y, z);
                    if (solid === null) {
                        unknown = true;
                        // A column that is not loaded is not loaded at any height: the rest of it says nothing either.
                        break;
                    }
                    if (solid) {
                        this.known.set(key, false);
                        return false;
                    }
                }
            }
        }
        if (!unknown) this.known.set(key, true);
        return true;
    }

    /** Whether the straight line between two points goes through free cubes only, looked at every block of its length. */
    clear(from: AirPoint, to: AirPoint): boolean {
        const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
        const steps = Math.max(1, Math.ceil(length));
        for (let step = 0; step <= steps; step++) {
            const t = step / steps;
            const [cx, cy, cz] = cubeOf({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t });
            if (!this.free(cx, cy, cz)) return false;
        }
        return true;
    }
}

/** A way found: the points to fly through, and whether it reaches the goal or stops at the cube nearest it. */
export interface Airway {
    readonly points: readonly AirPoint[];
    readonly reached: boolean;
}

/**
 * The way through the air from `from` to `goal`. With `column` the goal is its column only, at whatever height is free (a leg
 * towards a place still far off, over land not yet seen); otherwise the cube of the goal or one beside it. Null when the bot
 * is shut in (no free cube about it). A goal out of reach, or not found within `budgetMs`, gives the way to the cube nearest
 * it, `reached` false.
 */
export function airway(map: AirMap, from: AirPoint, goal: AirPoint, column = false, budgetMs = Infinity): Airway | null {
    const deadline = Date.now() + budgetMs;
    const start = freeNear(map, cubeOf(from));
    if (!start) return null;
    const [gx, gy, gz] = cubeOf(goal);
    const left = ([cx, cy, cz]: Cube) => (column ? Math.hypot(cx - gx, cz - gz) + Math.abs(cy - gy) * 0.25 : Math.hypot(cx - gx, cy - gy, cz - gz));
    const arrived = ([cx, cy, cz]: Cube) => Math.abs(cx - gx) <= 1 && Math.abs(cz - gz) <= 1 && Math.abs(cy - gy) <= (column ? COLUMN_SLACK : 1);
    const cost = new Map<string, number>();
    const parent = new Map<string, string | null>();
    const cubes = new Map<string, Cube>();
    const open = new Heap();
    const push = (cube: Cube, from: string | null, g: number) => {
        const key = keyOf(...cube);
        const known = cost.get(key);
        if (known !== undefined && known <= g) return;
        cost.set(key, g);
        parent.set(key, from);
        cubes.set(key, cube);
        open.push(key, g + GREED * left(cube));
    };
    push(start, null, 0);
    let best = start;
    let looked = 0;
    let reached = false;
    const closed = new Set<string>();
    while (open.size > 0 && looked < MAX_CUBES) {
        const key = open.pop()!;
        // A cube pushed again at a lower cost is still in the heap at its old one.
        if (closed.has(key)) continue;
        closed.add(key);
        // In flight the physics waits on the search: a way cut short is planned on from further along.
        if (++looked % 256 === 0 && Date.now() > deadline) break;
        const cube = cubes.get(key)!;
        if (left(cube) < left(best)) best = cube;
        if (arrived(cube)) {
            best = cube;
            reached = true;
            break;
        }
        const g = cost.get(key)!;
        const [cx, cy, cz] = cube;
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                for (let dz = -1; dz <= 1; dz++) {
                    if (dx === 0 && dy === 0 && dz === 0) continue;
                    const next: Cube = [cx + dx, cy + dy, cz + dz];
                    if (!map.free(...next)) continue;
                    // A diagonal squeezed between two cubes of rock is no way for a body four blocks a tick wide of its line.
                    if ((dx !== 0 && !map.free(cx + dx, cy, cz)) || (dy !== 0 && !map.free(cx, cy + dy, cz)) || (dz !== 0 && !map.free(cx, cy, cz + dz))) continue;
                    push(next, key, g + Math.hypot(dx, dy, dz) + CLOSE_TO_ROCK * rockAround(map, next));
                }
            }
        }
    }
    const chain: AirPoint[] = [];
    for (let key: string | null = keyOf(...best); key !== null; key = parent.get(key) ?? null) chain.unshift(middleOf(cubes.get(key)!));
    // The goal itself ends a way that reached it, when it can be flown to from the last cube.
    if (reached && !column && map.clear(chain[chain.length - 1]!, goal)) chain.push(goal);
    return { points: straighten(map, [from, ...chain]).slice(1), reached };
}

/** The cube itself when it is free, else the nearest free one above it (a bot on the ground stands in the cube of its floor). */
function freeNear(map: AirMap, [cx, cy, cz]: Cube): Cube | null {
    for (let up = 0; up <= 2; up++) if (map.free(cx, cy + up, cz)) return [cx, cy + up, cz];
    return null;
}

/** How many of the six cubes beside this one are rock. */
function rockAround(map: AirMap, [cx, cy, cz]: Cube): number {
    let rock = 0;
    for (const [dx, dy, dz] of [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
    ] as const)
        if (!map.free(cx + dx, cy + dy, cz + dz)) rock++;
    return rock;
}

/** The fewest points that keep to free air: from each, the furthest one further on that a straight line reaches. */
function straighten(map: AirMap, chain: readonly AirPoint[]): AirPoint[] {
    const kept: AirPoint[] = [chain[0]!];
    let at = 0;
    while (at < chain.length - 1) {
        let to = chain.length - 1;
        while (to > at + 1 && !map.clear(chain[at]!, chain[to]!)) to--;
        kept.push(chain[to]!);
        at = to;
    }
    return kept;
}

/** The open cubes, cheapest first. */
class Heap {
    private readonly keys: string[] = [];
    private readonly costs: number[] = [];

    get size(): number {
        return this.keys.length;
    }

    push(key: string, cost: number): void {
        let at = this.keys.length;
        this.keys.push(key);
        this.costs.push(cost);
        while (at > 0) {
            const up = (at - 1) >> 1;
            if (this.costs[up]! <= cost) break;
            this.swap(at, up);
            at = up;
        }
    }

    pop(): string | undefined {
        const top = this.keys[0];
        const lastKey = this.keys.pop();
        const lastCost = this.costs.pop();
        if (this.keys.length === 0 || lastKey === undefined || lastCost === undefined) return top;
        this.keys[0] = lastKey;
        this.costs[0] = lastCost;
        let at = 0;
        for (;;) {
            const left = 2 * at + 1;
            const right = left + 1;
            let least = at;
            if (left < this.keys.length && this.costs[left]! < this.costs[least]!) least = left;
            if (right < this.keys.length && this.costs[right]! < this.costs[least]!) least = right;
            if (least === at) break;
            this.swap(at, least);
            at = least;
        }
        return top;
    }

    private swap(a: number, b: number): void {
        [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
        [this.costs[a], this.costs[b]] = [this.costs[b]!, this.costs[a]!];
    }
}
