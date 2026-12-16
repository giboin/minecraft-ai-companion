// What a schematic holds, read off the file: a Sponge .schem (versions 1 to 3, WorldEdit and most tools since 1.13)
// or a Litematica .litematic (one or several regions). Both come down to one grid: its size, a palette of block states
// and one index into it per cell, (y * length + z) * width + x, x east and z south as in the game. What the blocks
// hold (a sign's text, a chest's contents) is not read: the player decided the bot builds the blocks only.
import { gunzipSync } from 'node:zlib';
import nbt from 'prismarine-nbt';

export interface BlockState {
    readonly name: string;
    readonly properties: Readonly<Record<string, string>>;
}

export interface Grid {
    readonly format: 'sponge1' | 'sponge2' | 'sponge3' | 'litematic';
    /** The game's own number for the version the file was saved in: old names are renamed by it. */
    readonly dataVersion: number | null;
    /** Width (x), height (y), length (z). */
    readonly size: readonly [number, number, number];
    readonly palette: readonly BlockState[];
    readonly cells: Uint32Array;
    readonly name?: string;
}

/** The cells a file may hold before it is refused: far beyond what a pattern builds, short of what would hang the reader. */
const MAX_CELLS = 4_000_000;

/** "minecraft:oak_stairs[facing=east,half=top]": its name and properties. */
export function parseState(text: string): BlockState {
    const open = text.indexOf('[');
    const id = open < 0 ? text : text.slice(0, open);
    const properties: Record<string, string> = {};
    if (open >= 0) {
        for (const pair of text.slice(open + 1, text.lastIndexOf(']')).split(',')) {
            const [key, value] = pair.split('=');
            if (key?.trim()) properties[key.trim()] = (value ?? '').trim();
        }
    }
    return { name: id.replace(/^minecraft:/, ''), properties };
}

/** Sponge: one varint per cell. */
function varints(bytes: ArrayLike<number>, count: number): Uint32Array {
    const out = new Uint32Array(count);
    let i = 0;
    for (let n = 0; n < count; n++) {
        let value = 0;
        let shift = 0;
        let byte: number;
        do {
            if (i >= bytes.length) throw new Error(`the block data ends after ${n} of ${count} cells`);
            byte = bytes[i++]! & 0xff;
            value |= (byte & 0x7f) << shift;
            shift += 7;
            if (shift > 35) throw new Error('a varint of the block data runs too long');
        } while (byte & 0x80);
        out[n] = value >>> 0;
    }
    return out;
}

/** prismarine-nbt gives a long as [high, low], two signed 32-bit numbers. */
const toBig = (long: readonly [number, number]): bigint => (BigInt.asUintN(32, BigInt(long[0])) << 32n) | BigInt.asUintN(32, BigInt(long[1]));

/** Litematica: so many bits per cell, the lowest first, a cell's bits running over from one long into the next. */
function unpack(longs: readonly (readonly [number, number])[], count: number, paletteSize: number): Uint32Array {
    const bits = Math.max(2, Math.ceil(Math.log2(paletteSize)));
    const mask = (1n << BigInt(bits)) - 1n;
    const words = longs.map(toBig);
    if (words.length * 64 < count * bits) throw new Error(`the region holds ${words.length} longs of block data, ${Math.ceil((count * bits) / 64)} are needed`);
    const out = new Uint32Array(count);
    for (let n = 0; n < count; n++) {
        const start = n * bits;
        const word = Math.floor(start / 64);
        const offset = start % 64;
        let value = words[word]! >> BigInt(offset);
        if (offset + bits > 64) value |= words[word + 1]! << BigInt(64 - offset);
        out[n] = Number(value & mask);
    }
    return out;
}

const checkSize = (size: readonly number[]) => {
    if (size.some(side => !Number.isInteger(side) || side <= 0)) throw new Error(`a size of ${size.join(' x ')} is no size`);
    const count = size.reduce((product, side) => product * side, 1);
    if (count > MAX_CELLS) throw new Error(`${size.join(' x ')} is ${count} cells: far too big to build`);
    return count;
};

/** The grid of a .schem or .litematic file, gzipped or not; throws with what is wrong when it is neither. */
export async function readSchematic(file: Buffer): Promise<Grid> {
    const raw = file[0] === 0x1f && file[1] === 0x8b ? gunzipSync(file) : file;
    const root: any = nbt.simplify((await nbt.parse(raw)).parsed);
    if (root.Regions && root.MinecraftDataVersion !== undefined) return litematic(root);
    // Version 3 puts everything under "Schematic".
    const schem = root.Schematic ?? root;
    const version: number = schem.Version ?? 1;
    const size = [schem.Width, schem.Height, schem.Length] as const;
    if (size.some(side => side === undefined)) throw new Error('not a schematic: neither a Sponge .schem nor a Litematica .litematic');
    const count = checkSize(size);
    const v3 = version >= 3;
    const listed: Record<string, number> | undefined = v3 ? schem.Blocks?.Palette : schem.Palette;
    if (!listed) throw new Error('no palette: an MCEdit .schematic from before 1.13, which names blocks by numbers, is not read');
    const palette: BlockState[] = [];
    for (const [text, index] of Object.entries(listed)) palette[index] = parseState(text);
    const cells = varints(v3 ? schem.Blocks.Data : schem.BlockData, count);
    if (cells.some(index => palette[index] === undefined)) throw new Error('a cell names a block the palette does not have');
    return { format: v3 ? 'sponge3' : version === 2 ? 'sponge2' : 'sponge1', dataVersion: schem.DataVersion ?? null, size, palette, cells, ...(schem.Metadata?.Name ? { name: String(schem.Metadata.Name) } : {}) };
}

// NBT has no types until read: every field is checked as it is used.
function litematic(root: any): Grid {
    const regions = Object.values(root.Regions) as any[];
    if (regions.length === 0) throw new Error('the file has no region');
    // A region's size may be negative along any axis: it then runs back from its position.
    const boxes = regions.map(region => {
        const { Position: p, Size: s } = region;
        const abs = [Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)] as const;
        checkSize(abs);
        const min = [s.x < 0 ? p.x + s.x + 1 : p.x, s.y < 0 ? p.y + s.y + 1 : p.y, s.z < 0 ? p.z + s.z + 1 : p.z] as const;
        return { region, abs, min };
    });
    const low = [0, 1, 2].map(axis => Math.min(...boxes.map(box => box.min[axis]!)));
    const high = [0, 1, 2].map(axis => Math.max(...boxes.map(box => box.min[axis]! + box.abs[axis]! - 1)));
    const size = [high[0]! - low[0]! + 1, high[1]! - low[1]! + 1, high[2]! - low[2]! + 1] as const;
    const palette: BlockState[] = [{ name: 'air', properties: {} }];
    const keyed = new Map<string, number>([['air{}', 0]]);
    const cells = new Uint32Array(checkSize(size));
    for (const { region, abs, min } of boxes) {
        const local: BlockState[] = (region.BlockStatePalette ?? []).map((entry: { Name: string; Properties?: Record<string, string> }) => ({ name: String(entry.Name).replace(/^minecraft:/, ''), properties: entry.Properties ?? {} }));
        if (local.length === 0) continue;
        const remap = local.map(state => {
            const key = `${state.name}${JSON.stringify(state.properties)}`;
            if (!keyed.has(key)) {
                keyed.set(key, palette.length);
                palette.push(state);
            }
            return keyed.get(key)!;
        });
        const indices = unpack(region.BlockStates, abs[0] * abs[1] * abs[2], local.length);
        for (let y = 0; y < abs[1]; y++) {
            for (let z = 0; z < abs[2]; z++) {
                for (let x = 0; x < abs[0]; x++) {
                    const index = indices[(y * abs[2] + z) * abs[0] + x]!;
                    if (local[index] === undefined) throw new Error('a cell names a block the palette does not have');
                    if (local[index].name === 'air') continue;
                    cells[((min[1] + y - low[1]!) * size[2] + (min[2] + z - low[2]!)) * size[0] + (min[0] + x - low[0]!)] = remap[index]!;
                }
            }
        }
    }
    return { format: 'litematic', dataVersion: root.MinecraftDataVersion ?? null, size, palette, cells, ...(root.Metadata?.Name ? { name: String(root.Metadata.Name) } : {}) };
}
