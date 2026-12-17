// A schematic made into a pattern the player can ask for by name. The blocks are written as boxes, each with its state
// (stairs upside down, a log across), the directions as if the builder looked north; the pattern is cut into structures
// of whole layers, bottom up, each one a build the bot takes on at once. Each wood and each colour of the file becomes a
// parameter, the file's own by default, so that "the same in spruce" is one word of the player's. What the bot cannot
// put down (a piston's head, flowing water, a block of a later version) is left out and said.
import { placements, settable } from '../bricks/orientation.ts';
import { knowledgeOf, POWER_SOURCES } from '../engine/knowledge.ts';
import { BUILD_LIMITS } from '../shapes.ts';
import type { GameData } from '../types.ts';
import { checkPattern } from './check.ts';
import { type Grid, readSchematic } from './schematic.ts';
import type { Diagnostic, Param, Pattern, Structure } from './schema.ts';

/** Names of blocks of an older version, in today's words; those that only apply before a version carry its number. */
const RENAMED: readonly { readonly from: string; readonly to: string; readonly before?: number }[] = [
    // 1.13 called the smooth stone slab a stone slab; 1.14 (data version 1952) gave it its name and made a new stone slab.
    { from: 'stone_slab', to: 'smooth_stone_slab', before: 1952 },
    { from: 'sign', to: 'oak_sign' },
    { from: 'wall_sign', to: 'oak_wall_sign' },
    { from: 'grass_path', to: 'dirt_path' },
    { from: 'grass', to: 'short_grass' },
    { from: 'chain', to: 'iron_chain' },
];

/** Nothing to build: air, and the void a structure block leaves as it is. */
const EMPTY = new Set(['air', 'cave_air', 'void_air', 'structure_void']);

/** What the game puts down by itself, or nobody can: the second half of a block, a piston's head, a portal. */
const NOT_PUT = /^(piston_head|moving_piston|nether_portal|end_portal|end_gateway|bubble_column|fire|soul_fire|frosted_ice|lava)$/;

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped'] as const;
const COLORS = ['white', 'light_gray', 'gray', 'black', 'brown', 'red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'light_blue', 'blue', 'purple', 'magenta', 'pink'] as const;
const MATERIALS = [
    { kind: 'wood', list: WOODS },
    { kind: 'color', list: COLORS },
] as const;

/** A block that changes with a material needs this many others of its kind to exist, or it is kept as the file has it (red sandstone is no colour). */
const FEWEST_OTHERS = 3;

/** The most structures a pattern has room for: its steps. */
const MAX_PARTS = 32;

export interface Imported {
    readonly pattern: Pattern;
    /** Blocks put down, as the file holds them. */
    readonly cells: number;
    /** Old names put in today's words, with how many cells. */
    readonly renamed: Readonly<Record<string, number>>;
    /** Left out, with why and how many cells. */
    readonly leftOut: Readonly<Record<string, number>>;
    /** Properties of a state the bot does not know how to put down, left out of it, with how many cells. */
    readonly statesDropped: Readonly<Record<string, number>>;
}

interface Cell {
    readonly x: number;
    readonly z: number;
    readonly block: string;
    readonly state: Readonly<Record<string, string>>;
}

const count = (into: Record<string, number>, key: string) => {
    into[key] = (into[key] ?? 0) + 1;
};

export function importSchematic(grid: Grid, name: string, data: GameData, source: string): Imported | { readonly error: string } {
    const know = knowledgeOf(data);
    const known = (block: string) => data.isBlock(block) || know.placedWith[block] !== undefined || block === 'water';
    const renamed: Record<string, number> = {};
    const leftOut: Record<string, number> = {};
    const statesDropped: Record<string, number> = {};

    // Each entry of the palette once: its name today, the state the bot can put it down in, or why it is left out.
    type Resolved = { skip: string; block?: undefined } | { skip?: undefined; block: string; state: Record<string, string>; renamedFrom: string | null; lost: string[] };
    const resolved = grid.palette.map((entry): Resolved | null => {
        if (EMPTY.has(entry.name)) return null;
        let block = entry.name;
        // A name kept today for something else is renamed by the version alone; any other only when today's game lacks it.
        const rename = RENAMED.find(rule => rule.from === block && (rule.before === undefined ? !known(block) : (grid.dataVersion ?? 0) < rule.before));
        if (rename) block = rename.to;
        const props = entry.properties;
        if (props.half === 'upper' || props.part === 'head') return { skip: `${block} (its other half, put down with the first)` };
        if (block === 'water' && props.level !== undefined && props.level !== '0') return { skip: 'water (flowing: it comes from the sources)' };
        if (NOT_PUT.test(block)) return { skip: `${block} (not put down by hand)` };
        if (!known(block)) return { skip: `${block} (no such block in this version)` };
        // What putting it down sets, but the lower half of a door or a chest's other half, which follow from the rest.
        const wanted: Record<string, string> = { ...settable(props, block) };
        if (wanted.half === 'lower') delete wanted.half;
        if (wanted.type === 'single' || wanted.type === 'left' || wanted.type === 'right') delete wanted.type;
        if (block === 'water') for (const key of Object.keys(wanted)) delete wanted[key];
        let state = wanted;
        // A state the table does not know how to get: one property after the other is let go of, until one way is left.
        while (Object.keys(state).length > 0 && placements(block, state).length === 0) {
            const drop = Object.keys(state).find(key => placements(block, Object.fromEntries(Object.entries(state).filter(([other]) => other !== key))).length > 0) ?? Object.keys(state)[0]!;
            state = Object.fromEntries(Object.entries(state).filter(([key]) => key !== drop));
        }
        const lost = Object.keys(wanted).filter(key => !(key in state));
        return { block, state, renamedFrom: block !== entry.name ? entry.name : null, lost: lost.map(key => `${block} ${key}=${wanted[key]}`) };
    });

    const [width, height, length] = grid.size;
    const layers: Cell[][] = [];
    // What powers a machine waits for the whole of it: in a part of its own, the last, when the machine takes several builds.
    const sources: Cell[][] = [];
    let total = 0;
    for (let y = 0; y < height; y++) {
        const layer: Cell[] = [];
        for (let z = 0; z < length; z++) {
            for (let x = 0; x < width; x++) {
                const entry = resolved[grid.cells[(y * length + z) * width + x]!];
                if (!entry) continue;
                if (entry.skip !== undefined) {
                    count(leftOut, entry.skip);
                    continue;
                }
                if (entry.renamedFrom) count(renamed, `${entry.renamedFrom} > ${entry.block}`);
                for (const lost of entry.lost) count(statesDropped, lost);
                (POWER_SOURCES.has(entry.block) ? (sources[y] ??= []) : layer).push({ x, z, block: entry.block, state: entry.state });
            }
        }
        layers.push(layer);
        total += layer.length + (sources[y]?.length ?? 0);
    }
    if (total === 0) return { error: 'the file holds no block the bot can put down' };

    const params = materials([...layers, ...sources].flat().map(cell => cell?.block).filter(block => block !== undefined), known);
    const templated = (block: string) => params.template.get(block) ?? block;

    // Whole layers, bottom up, as many as one build takes; a layer bigger than that is cut across its rows.
    const parts: Cell[][][] = [];
    let part: Cell[][] = [];
    let held = 0;
    const flush = () => {
        if (part.length > 0) parts.push(part);
        part = [];
        held = 0;
    };
    layers.forEach((layer, y) => {
        if (held + layer.length > BUILD_LIMITS.cells) flush();
        if (layer.length <= BUILD_LIMITS.cells) {
            part[y] = layer;
            held += layer.length;
            return;
        }
        for (let start = 0; start < layer.length; ) {
            // Whole rows only: a row cut in two would make two boxes of one.
            let end = Math.min(layer.length, start + BUILD_LIMITS.cells);
            while (end < layer.length && end > start && layer[end]!.z === layer[end - 1]!.z) end--;
            if (end === start) end = Math.min(layer.length, start + BUILD_LIMITS.cells);
            part[y] = layer.slice(start, end);
            held = end - start;
            start = end;
            flush();
        }
    });
    flush();
    // One build only: what powers it goes into it, put down last all the same (the working order of a build).
    if (parts.length <= 1) sources.forEach((cells, y) => cells && ((parts[0] ??= [])[y] = [...(parts[0]![y] ?? []), ...cells]));
    else if (sources.length > 0) parts.push(sources);
    if (parts.length > MAX_PARTS) return { error: `${total} blocks: a pattern builds ${MAX_PARTS} parts of ${BUILD_LIMITS.cells} blocks at most` };

    const structures: Record<string, Structure> = {};
    parts.forEach((slabs, index) => {
        structures[`part_${index + 1}`] = { boxes: slabs.flatMap((cells, y) => (cells ? boxesOf(cells, y, length, templated) : [])) };
    });
    const what = grid.name && grid.name.trim() !== '' ? `${grid.name.trim()}, from ${source}` : source;
    const doc = `Built from ${what}: ${width} by ${length}, ${height} high, ${total} blocks.`.slice(0, 200);
    const pattern: Pattern = {
        format: 1,
        name,
        doc,
        ...(Object.keys(params.params).length > 0 ? { params: params.params } : {}),
        structures,
        steps: Object.keys(structures).map(structure => ({ type: 'structure', name: structure })),
    };
    return { pattern, cells: total, renamed, leftOut, statesDropped };
}

/**
 * Boxes for one layer, in the frame of a pattern: right is east (x), forward is north (z backwards), so that a state's
 * directions, written as the game writes them, are those of a builder looking north. Runs along a row first, then runs
 * of the same span, block and state in the rows behind join them.
 */
function boxesOf(cells: readonly Cell[], y: number, length: number, templated: (block: string) => string): Structure['boxes'] & object {
    type Run = { block: string; state: Readonly<Record<string, string>>; key: string; x0: number; x1: number; z0: number; z1: number };
    const rows = new Map<number, Run[]>();
    for (const cell of cells) {
        const row = rows.get(cell.z) ?? [];
        const key = `${cell.block}${JSON.stringify(cell.state)}`;
        const last = row.at(-1);
        if (last && last.key === key && last.x1 === cell.x - 1) last.x1 = cell.x;
        else row.push({ block: cell.block, state: cell.state, key, x0: cell.x, x1: cell.x, z0: cell.z, z1: cell.z });
        rows.set(cell.z, row);
    }
    const done: Run[] = [];
    let open: Run[] = [];
    for (const z of [...rows.keys()].sort((a, b) => a - b)) {
        const next: Run[] = [];
        for (const run of rows.get(z)!) {
            const above = open.find(box => box.z1 === z - 1 && box.key === run.key && box.x0 === run.x0 && box.x1 === run.x1);
            if (above) {
                above.z1 = z;
                next.push(above);
                open = open.filter(box => box !== above);
            } else next.push(run);
        }
        done.push(...open);
        open = next;
    }
    done.push(...open);
    const forward = (z: number) => length - 1 - z;
    return done.map(box => ({
        block: templated(box.block),
        from: [box.x0, y, forward(box.z1)],
        to: [box.x1, y, forward(box.z0)],
        ...(Object.keys(box.state).length > 0 ? { state: { ...box.state } } : {}),
    }));
}

/**
 * The woods and colours of the file, each a parameter: its blocks are written "{wood}_stairs", the file's own wood by
 * default, and only the woods every one of them is made in are offered.
 */
function materials(blocks: readonly string[], known: (block: string) => boolean): { params: Record<string, Param>; template: Map<string, string> } {
    const params: Record<string, Param> = {};
    const template = new Map<string, string>();
    for (const { kind, list } of MATERIALS) {
        // Each block made of one of them, by the one it is made of.
        const byMaterial = new Map<string, Set<string>>();
        for (const block of new Set(blocks)) {
            // The longest first: dark oak is not oak.
            const material = [...list].sort((a, b) => b.length - a.length).find(name => new RegExp(`(^|_)${name}(_|$)`).test(block));
            if (!material) continue;
            const swap = (other: string) => block.replace(new RegExp(`(^|_)${material}(_|$)`), `$1${other}$2`);
            if (list.filter(other => other !== material && known(swap(other))).length < FEWEST_OTHERS) continue;
            byMaterial.set(material, (byMaterial.get(material) ?? new Set()).add(block));
        }
        for (const [material, made] of byMaterial) {
            const swap = (block: string, other: string) => block.replace(new RegExp(`(^|_)${material}(_|$)`), `$1${other}$2`);
            const choices = list.filter(other => [...made].every(block => known(swap(block, other))));
            if (choices.length < 2) continue;
            const param = byMaterial.size === 1 ? kind : `${material}_${kind}`;
            params[param] = { default: material, choices: [...choices], doc: `The ${kind} where the file has ${material.replaceAll('_', ' ')}.` };
            for (const block of made) template.set(block, swap(block, `{${param}}`));
        }
    }
    return { params, template };
}

/** A file read, made into a pattern and checked as any pattern is: what to write, or what is wrong. */
export async function importFile(
    file: Buffer,
    options: { readonly name: string; readonly source: string; readonly data: GameData; readonly library: ReadonlyMap<string, Pattern>; readonly doc?: string },
): Promise<Imported | { readonly error: string; readonly problems?: readonly Diagnostic[] }> {
    if (!/^[a-z][a-z0-9_]*$/.test(options.name) || options.name.length > 40) return { error: `"${options.name}" is no pattern name: lowercase letters, digits and _, a letter first, 40 at most` };
    let grid: Grid;
    try {
        grid = await readSchematic(file);
    } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
    }
    const made = importSchematic(grid, options.name, options.data, options.source);
    if ('error' in made) return made;
    // What the build is and when to make it is for the model to read: the player says it better than the sizes of the file.
    const doc = options.doc?.trim();
    const imported = doc ? { ...made, pattern: { ...made.pattern, doc } } : made;
    const problems = checkPattern(imported.pattern, { data: options.data, library: options.library });
    return problems.length > 0 ? { error: 'the pattern made of it does not hold', problems } : imported;
}
