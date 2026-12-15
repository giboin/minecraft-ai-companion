// The way back up, worked out before a block is dug: a small path-finder over the cells round the
// block, that walks the way the bot walks when it digs nothing and puts nothing down. Only a block
// that is the floor of a cell one walks through can take a way away; there, the walks that went
// through that cell are tried again with the block gone. A dig that leaves one of them unclimbable
// is the one that cuts the way back (a staircase dug under, a hole two deep one cannot jump out of).
//
// Only what is close counts: the walk stays in a box round the block, so the answer is cheap enough
// for the path-finder to ask it of every block it plans to break. A way round that leaves the box is
// no way round here: a detour that long is no step of a staircase.

/** How far the bot lets itself fall, from the cell of its feet to the block it lands on. Three blocks do no harm. */
export const MAX_DROP = 3;

/** What a cell holds, as far as walking in it goes; null when the world there is not known. */
export type CellView = (x: number, y: number, z: number) => { readonly name: string; readonly boundingBox: string } | null;

interface Cell {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

/** How far round the dug block the walk looks for a way round, each way. */
const BOX = 6;
/** Cells a walk looks at before it gives up: the box holds fewer, it is only a guard. */
const MAX_VISITED = 4000;

const SIDES: readonly Cell[] = [
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
];

/** What the body moves up and down in without a floor: water swum up, a ladder or a vine climbed. */
const CLIMBED = /^(water|bubble_column|ladder|vine|scaffolding|twisting_vines(_plant)?|weeping_vines(_plant)?|cave_vines(_plant)?)$/;

/**
 * What a tree is made of. Up in one (dropped onto it, climbed for its wood), there is nothing unknown under the block one
 * stands on: more of the tree, then the ground it grew from. A player comes down it block by block, breaking what is under
 * the feet, and nobody needs a way back up to its crown: a tree is no floor of a way back.
 */
export const TREE = /_log$|_leaves$|_wood$|^mangrove_roots$/;

/** A block one cannot step onto, a block and a half high: what keeps animals in keeps a walker off its top as well. */
const TALL = /_fence$|_fence_gate$|_wall$/;

const keyOf = (c: Cell) => `${c.x},${c.y},${c.z}`;
const at = (c: Cell, dx: number, dy: number, dz: number): Cell => ({ x: c.x + dx, y: c.y + dy, z: c.z + dz });

/** The world as a walker sees it, with some blocks taken away. */
class Walk {
    private readonly view: CellView;
    private readonly gone: ReadonlySet<string>;
    private readonly centre: Cell;

    constructor(view: CellView, gone: ReadonlySet<string>, centre: Cell) {
        this.view = view;
        this.gone = gone;
        this.centre = centre;
    }

    private inBox(c: Cell): boolean {
        return Math.abs(c.x - this.centre.x) <= BOX && Math.abs(c.y - this.centre.y) <= BOX && Math.abs(c.z - this.centre.z) <= BOX;
    }

    /** The body goes through it. What is not known is no way: a walk never counts on it. */
    open(c: Cell): boolean {
        if (this.gone.has(keyOf(c))) return true;
        const block = this.view(c.x, c.y, c.z);
        return block !== null && block.boundingBox === 'empty' && block.name !== 'lava';
    }

    /** It carries a body standing on it. */
    solid(c: Cell): boolean {
        if (this.gone.has(keyOf(c))) return false;
        const block = this.view(c.x, c.y, c.z);
        return block?.boundingBox === 'block' && !TALL.test(block.name);
    }

    climbed(c: Cell): boolean {
        if (this.gone.has(keyOf(c))) return false;
        const block = this.view(c.x, c.y, c.z);
        return block !== null && CLIMBED.test(block.name);
    }

    /** A body can be there: room for it, and something to stand on or hold to. */
    standable(c: Cell): boolean {
        return this.open(c) && this.open(at(c, 0, 1, 0)) && (this.solid(at(c, 0, -1, 0)) || this.climbed(c));
    }

    /** Where a body let go in this cell ends up: the first cell it can stand in below, a short fall at most. Null for a longer one. */
    landing(c: Cell): Cell | null {
        for (let depth = 0; depth <= MAX_DROP; depth++) {
            const below = at(c, 0, -depth, 0);
            if (!this.open(below)) return null;
            if (this.standable(below)) return below;
        }
        return null;
    }

    /** One step from a cell: across, a block up, down a short fall, or up and down what is climbed. */
    moves(c: Cell): Cell[] {
        const next: Cell[] = [];
        const headroom = this.open(at(c, 0, 2, 0));
        for (const side of SIDES) {
            const beside = at(c, side.x, 0, side.z);
            if (this.standable(beside)) next.push(beside);
            else if (this.open(beside) && this.open(at(beside, 0, 1, 0))) {
                const landed = this.landing(beside);
                if (landed) next.push(landed);
            }
            const up = at(beside, 0, 1, 0);
            if (headroom && this.standable(up)) next.push(up);
        }
        if (this.climbed(c) && this.standable(at(c, 0, 1, 0))) next.push(at(c, 0, 1, 0));
        if (this.climbed(c) || this.climbed(at(c, 0, -1, 0))) {
            if (this.standable(at(c, 0, -1, 0))) next.push(at(c, 0, -1, 0));
        }
        return next.filter(cell => this.inBox(cell));
    }

    /**
     * Whether a body standing at `from` walks to `to`, within the box. The walk from each cell is gone on with only as
     * far as the question needs, and kept for the next: the way to a cell next door is most often a step or two, and
     * walking the whole box first, for every block the path-finder thinks of digging, held a long walk up for seconds
     * at every tick (seen in a dark forest).
     */
    reaches(from: Cell, to: Cell): boolean {
        let walk = this.walks.get(keyOf(from));
        if (!walk) this.walks.set(keyOf(from), (walk = { seen: new Set([keyOf(from)]), queue: [from], index: 0 }));
        const target = keyOf(to);
        while (!walk.seen.has(target) && walk.index < walk.queue.length && walk.seen.size < MAX_VISITED) {
            for (const next of this.moves(walk.queue[walk.index++]!)) {
                const key = keyOf(next);
                if (walk.seen.has(key)) continue;
                walk.seen.add(key);
                walk.queue.push(next);
            }
        }
        return walk.seen.has(target);
    }

    private readonly walks = new Map<string, { seen: Set<string>; queue: Cell[]; index: number }>();
}

/** The cells of the world read once for one question: a walk asks for the same cell many times over. */
function remembered(view: CellView): CellView {
    const cells = new Map<string, ReturnType<CellView>>();
    return (x, y, z) => {
        const key = `${x},${y},${z}`;
        if (cells.has(key)) return cells.get(key)!;
        const cell = view(x, y, z);
        cells.set(key, cell);
        return cell;
    };
}

/** The cells one steps into a cell from: beside it, a block lower or up to a short fall higher, and above or below what is climbed. */
function comingInto(walk: Walk, cell: Cell): Cell[] {
    const near: Cell[] = [at(cell, 0, 1, 0), at(cell, 0, -1, 0)];
    for (const side of SIDES) for (let dy = -1; dy <= MAX_DROP; dy++) near.push(at(cell, side.x, dy, side.z));
    return near.filter(from => walk.standable(from) && walk.moves(from).some(to => keyOf(to) === keyOf(cell)));
}

const said = (c: Cell) => `${c.x},${c.y},${c.z}`;

/**
 * Why digging the block at `block` would take a way back up away, or null when it takes none.
 * `alsoGone`: blocks already counted as dug (those the same step of a walk breaks with it).
 *
 * Three things are kept, round the cell the block is the floor of:
 * - every walk through that cell that goes up, or stays level, still has a way;
 * - whoever can get down into the hole it leaves can climb back out to where they came from;
 * - whoever stood on the block, and now stands lower, still reaches what was at their height.
 * A walk down is not kept: what it took away was a way down, and there is no climbing back in that.
 */
export function cutsWayBack(world: CellView, block: Cell, alsoGone: Iterable<Cell> = []): string | null {
    const view = remembered(world);
    const gone = new Set([...alsoGone].map(keyOf));
    const before = new Walk(view, gone, block);
    if (!before.solid(block) || TREE.test(view(block.x, block.y, block.z)?.name ?? '')) return null;
    const over = at(block, 0, 1, 0);
    // Not the floor of a way: nothing walks over it, nothing walks in it any less once it is gone.
    if (before.climbed(over) || !before.standable(over)) return null;
    const after = new Walk(view, new Set([...gone, keyOf(block)]), block);
    // Up in a tree is no place anyone needs a way back to: a staircase begun at its foot dropped the bot from the crown
    // into its first step, and could not be dug.
    const onTree = (c: Cell) => TREE.test(view(c.x, c.y - 1, c.z)?.name ?? '');
    const intoIt = comingInto(before, over).filter(c => !onTree(c));
    const outOf = before.moves(over).filter(c => !onTree(c));
    const reaches = (from: Cell, to: Cell) => after.reaches(from, to);
    for (const from of intoIt) {
        for (const to of outOf) {
            if (keyOf(to) === keyOf(from) || to.y < from.y) continue;
            if (!reaches(from, to)) return `it is the floor of the way from ${said(from)} up to ${said(to)}`;
        }
    }
    const bottom = after.landing(over);
    if (!bottom) return null;
    for (const from of intoIt) {
        if (reaches(from, bottom) && !reaches(bottom, from)) return `the hole it leaves at ${said(bottom)} could not be climbed out of, back to ${said(from)}`;
    }
    for (const to of outOf) {
        if (to.y >= over.y && !reaches(bottom, to)) return `standing on it, one could not get back up to ${said(to)}`;
    }
    return null;
}

/**
 * A block to dig first so that `block` no longer cuts the way back: a step out of the hole it
 * leaves, one of the walls round the cell above it. How a miner goes down after a vein: not
 * straight down a hole too deep to jump out of, a step dug beside it first. Null when none does.
 */
export function stepBeside(view: CellView, block: Cell): Cell | null {
    const over = at(block, 0, 1, 0);
    for (const side of SIDES) {
        const step = at(over, side.x, 0, side.z);
        if (view(step.x, step.y, step.z)?.boundingBox !== 'block' || view(step.x, step.y - 1, step.z)?.boundingBox !== 'block') continue;
        if (cutsWayBack(view, step) === null && cutsWayBack(view, block, [step]) === null) return step;
    }
    return null;
}
