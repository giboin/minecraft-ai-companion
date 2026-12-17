// From the structures of a pattern to cells in the frame of the build: [right, up, forward],
// the builder standing at the origin and looking forward. Together they are centred on the
// builder's axis and start one block ahead, so the bot never stands inside what it builds.
// They share that frame: a cell written at the same coordinates in two structures is the same cell.
import { orientationOf, placements, settable } from '../bricks/orientation.ts';
import { own } from '../types.ts';
import { type Env, evaluate, fillIn, nameOf } from './expr.ts';
import { invalid } from '../problems.ts';
import { AIR, type Diagnostic, type Expr, type Heading, KEEP, type Structure } from './schema.ts';

export type Triple = readonly [number, number, number];

export interface LocalCell {
    readonly at: Triple;
    readonly block: string;
    readonly facing?: Heading;
    /** As written in the pattern: directions as if forward were north. */
    readonly state?: Readonly<Record<string, string>>;
    /** Put only where the cell is open: what stands there solid is left (a wall where a cave opens). */
    readonly only?: 'open';
    /** The box that put it there, by its place in the list; left out for the layers. */
    readonly box?: number;
}

export interface LaidOut {
    readonly structures: Readonly<Record<string, readonly LocalCell[]>>;
    readonly marks: Readonly<Record<string, Triple>>;
    readonly problems: readonly Diagnostic[];
}

interface Raw {
    x: number;
    y: number;
    z: number;
    block: string;
    facing?: Heading;
    state?: Readonly<Record<string, string>>;
    only?: 'open';
    /** The box that put it there, by its place in the list; null for the layers. */
    box: number | null;
}

interface OneStructure {
    readonly cells: ReadonlyMap<string, Raw>;
    /** Where each legend character of the layers stands. */
    readonly seen: ReadonlyMap<string, readonly [number, number, number][]>;
    readonly base: number;
}

const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** The cells of one structure in its own coordinates (the base added to the height), with what put each there. */
function layOne(root: string, structure: Structure, env: Env, problems: Diagnostic[]): OneStructure {
    const number = (expr: Expr, path: string): number => {
        const result = evaluate(expr, env);
        if (result.ok) return result.value;
        problems.push(invalid(path, result.error));
        return 0;
    };
    /** A block, or "=name" for the one a choice parameter holds. */
    const blockOf = (written: string, path: string): string => {
        if (written.includes('{')) {
            const filled = fillIn(written, env);
            if (!filled.ok) problems.push(invalid(path, `${filled.error}: braces hold the name of a parameter with "choices"`));
            return filled.ok ? filled.value : KEEP;
        }
        if (!written.startsWith('=')) return written;
        const named = nameOf(written, env);
        const chosen = typeof named === 'string' ? named : null;
        if (chosen === null) problems.push(invalid(path, `"${written}" names no choice parameter: a block is written as its name, or "=param" for a parameter with "choices"`));
        return chosen ?? KEEP;
    };
    const base = structure.base === undefined ? 0 : number(structure.base, `${root}/base`);
    const legend: Record<string, string> = { ' ': KEEP };
    for (const [char, written] of Object.entries(structure.legend ?? {})) legend[char] = blockOf(written, `${root}/legend/${char}`);
    const cells = new Map<string, Raw>();
    const seen = new Map<string, [number, number, number][]>();

    (structure.layers ?? []).forEach((layer, level) => {
        const width = layer[0]?.length ?? 0;
        const y = level + base;
        layer.forEach((row, index) => {
            const path = `${root}/layers/${level}/${index}`;
            if (row.length !== width) problems.push(invalid(path, `this row is ${row.length} wide, the first row of the layer is ${width} wide`));
            // The first row is the far side: it gets the largest "forward".
            const z = layer.length - 1 - index;
            [...row].forEach((char, x) => {
                const block = legend[char];
                if (block === undefined) return void problems.push({ path, code: 'unknown_name', name: char, expected: 'legend_key', known: Object.keys(structure.legend ?? {}), message: `"${char}" is not in the legend` });
                seen.set(char, [...(seen.get(char) ?? []), [x, y, z]]);
                if (block !== KEEP) cells.set(keyOf(x, y, z), { x, y, z, block, box: null });
            });
        });
    });

    (structure.boxes ?? []).forEach((box, index) => {
        const path = `${root}/boxes/${index}`;
        const block = blockOf(box.block, `${path}/block`);
        if (box.facing && block !== KEEP && orientationOf(block) === null) problems.push(invalid(`${path}/facing`, `${block} is not a block the game turns when it is put down: leave "facing" out`));
        const state = box.state && Object.keys(box.state).length > 0 ? box.state : undefined;
        if (state && block !== KEEP && block !== AIR) {
            const unset = Object.keys(state).filter(property => !(property in settable(state, block)));
            if (unset.length > 0) problems.push(invalid(`${path}/state`, `${unset.join(', ')} follow${unset.length === 1 ? 's' : ''} from the blocks around, not from how it is put down: leave ${unset.length === 1 ? 'it' : 'them'} out`));
            else if (box.facing && state.facing) problems.push(invalid(`${path}/state/facing`, 'the facing is said twice: keep "facing" or the one of "state"'));
            else if (placements(block, state).length === 0) problems.push(invalid(`${path}/state`, `${block} cannot be put down standing ${JSON.stringify(state)}`));
        }
        const from = box.from.map((expr, axis) => number(expr, `${path}/from/${axis}`));
        const to = box.to.map((expr, axis) => number(expr, `${path}/to/${axis}`));
        const span = (axis: number) => [Math.min(from[axis]!, to[axis]!), Math.max(from[axis]!, to[axis]!)] as const;
        const [[x0, x1], [y0, y1], [z0, z1]] = [span(0), span(1), span(2)];
        // A box gone wrong must not freeze the checker: the size limit is enforced on the result anyway.
        if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 100_000) return void problems.push(invalid(path, 'this box is far too big'));
        for (let y = y0 + base; y <= y1 + base; y++) {
            for (let z = z0; z <= z1; z++) {
                for (let x = x0; x <= x1; x++) {
                    if (block === KEEP) cells.delete(keyOf(x, y, z));
                    else cells.set(keyOf(x, y, z), { x, y, z, block, ...(box.facing ? { facing: box.facing } : {}), ...(state ? { state } : {}), ...(box.only ? { only: box.only } : {}), box: index });
                }
            }
        }
    });
    return { cells, seen, base };
}

/** `anchor`: the cell of the coordinates as written that goes on the frame's origin (see the pattern's `anchor`). */
export function layOut(structures: Readonly<Record<string, Structure>>, env: Env, anchor?: readonly [number, number, number]): LaidOut {
    const problems: Diagnostic[] = [];
    const raw: Record<string, Raw[]> = {};
    const marks: Record<string, [number, number, number]> = {};

    for (const [name, structure] of Object.entries(structures)) {
        const root = `/structures/${name}`;
        const { cells, seen, base } = layOne(root, structure, env, problems);
        const number = (expr: Expr, path: string): number => {
            const result = evaluate(expr, env);
            if (result.ok) return result.value;
            problems.push(invalid(path, result.error));
            return 0;
        };

        for (const [mark, spot] of Object.entries(structure.marks ?? {})) {
            const path = `${root}/marks/${mark}`;
            if (own(marks, mark)) problems.push(invalid(path, `"${mark}" is already a mark of another structure`));
            else if (typeof spot === 'string') {
                const places = seen.get(spot) ?? [];
                if (places.length === 1) marks[mark] = places[0]!;
                else problems.push(invalid(path, `"${spot}" appears ${places.length} times in the layers, a mark needs exactly one`));
            } else {
                marks[mark] = [number(spot[0], `${path}/0`), number(spot[1], `${path}/1`) + base, number(spot[2], `${path}/2`)];
            }
        }

        if (cells.size === 0) problems.push(invalid(root, 'this structure has no block: give it layers or boxes'));
        raw[name] = [...cells.values()];
    }

    // Into the frame of the build: the anchor on the origin when there is one, else centred across and one block ahead, all structures together.
    const all = Object.values(raw).flat();
    const [minX, maxX, minZ] = all.reduce(([low, high, near], cell) => [Math.min(low, cell.x), Math.max(high, cell.x), Math.min(near, cell.z)], [Infinity, -Infinity, Infinity]);
    const shift = anchor ? -anchor[0] : all.length > 0 ? -minX - Math.floor((maxX - minX) / 2) : 0;
    const rise = anchor ? -anchor[1] : 0;
    const ahead = anchor ? -anchor[2] : all.length > 0 ? 1 - minZ : 1;
    const framed = (x: number, y: number, z: number): Triple => [x + shift, y + rise, z + ahead];

    return {
        structures: Object.fromEntries(Object.entries(raw).map(([name, cells]) => [name, cells.map(cell => ({ at: framed(cell.x, cell.y, cell.z), block: cell.block, ...(cell.facing ? { facing: cell.facing } : {}), ...(cell.state ? { state: cell.state } : {}), ...(cell.only ? { only: cell.only } : {}), ...(cell.box === null ? {} : { box: cell.box }) }))])),
        marks: Object.fromEntries(Object.entries(marks).map(([name, [x, y, z]]) => [name, framed(x, y, z)])),
        problems,
    };
}

/** What a structure is made of, air left out. */
export function materialsOf(cells: readonly LocalCell[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const cell of cells) {
        if (cell.block !== AIR) counts[cell.block] = (counts[cell.block] ?? 0) + 1;
    }
    return counts;
}

/** A cell of a structure as an editor shows it: in the structure's own coordinates, the height as its layers and boxes write it. */
export interface EditorCell {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly block: string;
    readonly facing: Heading | null;
    readonly state: Readonly<Record<string, string>> | null;
    /** The box that put it there, by its place in the list; null for the layers. */
    readonly box: number | null;
}

/**
 * One structure laid out for an editor, with these parameters: each cell with what put it there, and the marks, all in
 * the coordinates its layers and boxes are written in (not the frame of a build), so that an edit is written back as a box.
 */
export function structureCells(name: string, structure: Structure, env: Env): { cells: EditorCell[]; marks: Record<string, Triple>; base: number; problems: Diagnostic[] } {
    const problems: Diagnostic[] = [];
    const root = `/structures/${name}`;
    const { cells, seen, base } = layOne(root, structure, env, problems);
    const marks: Record<string, Triple> = {};
    for (const [mark, spot] of Object.entries(structure.marks ?? {})) {
        if (typeof spot === 'string') {
            const places = seen.get(spot) ?? [];
            if (places.length === 1) marks[mark] = [places[0]![0], places[0]![1] - base, places[0]![2]];
            continue;
        }
        const [x, y, z] = spot.map(expr => evaluate(expr, env)).map(result => (result.ok ? result.value : null));
        if (x != null && y != null && z != null) marks[mark] = [x, y, z];
    }
    return {
        cells: [...cells.values()].map(cell => ({ x: cell.x, y: cell.y - base, z: cell.z, block: cell.block, facing: cell.facing ?? null, state: cell.state ?? null, box: cell.box })),
        marks,
        base,
        problems,
    };
}
