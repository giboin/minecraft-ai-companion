import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Assets } from './item_image.ts';
import { type Picture, readPng, writePng } from './png.ts';

// The game draws a block in the bags as a small model seen from above and aside, not as one of its textures: a fence
// is two posts and two bars of planks, a stair a step. What is drawn here is that model, from its own elements, at
// the angle its `display.gui` gives, with the shade the game gives each side.

type Triple = [number, number, number];
type Face = { uv?: number[]; texture: string; tintindex?: number };
type Element = { from: Triple; to: Triple; faces: Record<string, Face | undefined> };
type Model = {
    parent?: string;
    textures?: Record<string, unknown>;
    elements?: Element[];
    display?: { gui?: { rotation?: Triple; translation?: Triple; scale?: Triple } };
};

const SIZE = 64;
// A face lit from above is the brightest, the one turned left a little less, the right one less again: the game's light
// on an item in a slot.
const SHADE = { up: 1, down: 0.5, left: 0.8, right: 0.6 };
// What the game tints by the biome is drawn with the colour of a plains biome.
const GRASS = '#91bd59';
const FOLIAGE: Array<[RegExp, string]> = [[/^birch_/, '#80a755'], [/^spruce_/, '#619961'], [/leaves|vine/, '#77ab2f']];

/** The model the game shows an item with, merged with its parents, when it is built of elements like a block. */
function blockModel(assets: Assets, name: string): Model | undefined {
    for (const candidate of [`${name}_inventory`, name]) {
        let key: string | undefined = candidate;
        const chain: Model[] = [];
        const names: string[] = [];
        while (key && assets.blocksModels[key] && chain.length < 16) {
            const model: Model = assets.blocksModels[key] as Model;
            chain.push(model);
            names.push(key);
            key = model.parent?.replace(/^minecraft:/, '').replace(/^block\//, '');
        }
        if (chain.length === 0) continue;
        // Drawn as a block only when the chain comes to the game's `block`: a cross, a torch or a ladder is flat.
        if (!names.includes('block') && key !== 'block') return undefined;
        const merged: Model = {};
        for (const model of [...chain].reverse()) {
            merged.textures = { ...merged.textures, ...model.textures };
            merged.elements = model.elements ?? merged.elements;
            merged.display = { gui: model.display?.gui ?? merged.display?.gui };
        }
        return merged.elements?.length ? merged : undefined;
    }
    return undefined;
}

function texturePath(assets: Assets, textures: Record<string, unknown>, reference: string): string | undefined {
    let value: unknown = reference;
    for (let depth = 0; typeof value === 'string' && value.startsWith('#') && depth < 8; depth++) value = textures[value.slice(1)];
    if (value && typeof value === 'object') value = (value as { sprite?: unknown }).sprite;
    if (typeof value !== 'string' || value.startsWith('#')) return undefined;
    const [folder, file] = value.replace(/^minecraft:/, '').split('/');
    return join(assets.directory, folder === 'item' ? 'items' : 'blocks', `${file}.png`);
}

function rotate([x, y, z]: Triple, [rx, ry, rz]: Triple): Triple {
    const rad = Math.PI / 180;
    // The order the game applies them in: about z, then y, then x.
    const [cz, sz] = [Math.cos(rz * rad), Math.sin(rz * rad)];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    const [cy, sy] = [Math.cos(ry * rad), Math.sin(ry * rad)];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    const [cx, sx] = [Math.cos(rx * rad), Math.sin(rx * rad)];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    return [x, y, z];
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

const rendered = new Map<string, Buffer | null>();

/** The image of an item drawn as the game draws a block in the bags, or undefined when it is not drawn as a block. */
export async function renderedImage(assets: Assets, name: string): Promise<Buffer | undefined> {
    const key = `${assets.directory}:${name}`;
    if (rendered.has(key)) return rendered.get(key) ?? undefined;
    let image: Buffer | undefined;
    try {
        image = await render(assets, name);
    } catch {
        image = undefined;
    }
    rendered.set(key, image ?? null);
    return image;
}

async function render(assets: Assets, name: string): Promise<Buffer | undefined> {
    const model = blockModel(assets, name);
    if (!model?.elements) return undefined;
    const gui = model.display?.gui ?? {};
    const rotation = gui.rotation ?? [30, 225, 0];
    const scale = gui.scale ?? [0.625, 0.625, 0.625];
    const translation = gui.translation ?? [0, 0, 0];
    const unit = SIZE / 16;
    const project = (point: Triple): Triple => {
        const centred: Triple = [(point[0] - 8) * scale[0], (point[1] - 8) * scale[1], (point[2] - 8) * scale[2]];
        const [x, y, z] = rotate(centred, rotation);
        return [SIZE / 2 + (x + translation[0]) * unit, SIZE / 2 - (y + translation[1]) * unit, z];
    };
    const tint = colour(FOLIAGE.find(([pattern]) => pattern.test(name))?.[1] ?? GRASS);
    const textures = new Map<string, Picture | undefined>();
    const faces: Array<{ depth: number; draw: (out: Picture) => void }> = [];

    for (const element of model.elements) {
        for (const [side, face] of Object.entries(element.faces)) {
            const three = face && corners(side, element.from, element.to);
            const path = face && texturePath(assets, model.textures ?? {}, face.texture);
            if (!face || !three || !path) continue;
            const normal = rotate(NORMALS[side], rotation);
            if (normal[2] <= 1e-6) continue;
            if (!textures.has(path)) textures.set(path, existsSync(path) ? readPng(readFileSync(path)) : undefined);
            const texture = textures.get(path);
            const [u1, v1, u2, v2] = face.uv ?? defaultUv(side, element.from, element.to);
            if (!texture || u1 === u2 || v1 === v2) continue;
            const [a, b, c] = three;
            const at = (u: number, v: number): Triple => {
                const du = (u - u1) / (u2 - u1);
                const dv = (v - v1) / (v2 - v1);
                return [0, 1, 2].map(i => a[i] + du * (b[i] - a[i]) + dv * (c[i] - a[i])) as Triple;
            };
            const [umin, umax, vmin, vmax] = [Math.min(u1, u2), Math.max(u1, u2), Math.min(v1, v2), Math.max(v1, v2)];
            const origin = project(at(umin, vmin));
            const across = project(at(umax, vmin));
            const down = project(at(umin, vmax));
            const centre = project(at((umin + umax) / 2, (vmin + vmax) / 2));
            const shade = side === 'up' ? SHADE.up : side === 'down' ? SHADE.down : normal[0] < 0 ? SHADE.left : SHADE.right;
            const light: Triple = face.tintindex === undefined ? [shade, shade, shade] : [tint[0] * shade, tint[1] * shade, tint[2] * shade];
            faces.push({ depth: centre[2], draw: out => paint(out, texture, light, [origin, across, down], [umin, umax, vmin, vmax]) });
        }
    }
    if (faces.length === 0) return undefined;
    const out: Picture = { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4) };
    for (const face of faces.sort((one, other) => one.depth - other.depth)) face.draw(out);
    return writePng(out);
}

const NORMALS: Record<string, Triple> = {
    north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0],
};

function colour(hex: string): Triple {
    const value = Number.parseInt(hex.slice(1), 16);
    return [(value >> 16) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

/** One face drawn over the icon: each pixel it covers takes the texel under it, the face's light applied. */
function paint(out: Picture, texture: Picture, light: Triple, [origin, across, down]: Triple[], [umin, umax, vmin, vmax]: number[]): void {
    const [ax, ay] = [across[0] - origin[0], across[1] - origin[1]];
    const [dx, dy] = [down[0] - origin[0], down[1] - origin[1]];
    const determinant = ax * dy - ay * dx;
    if (Math.abs(determinant) < 1e-9) return;
    // An animated texture is a column of frames: the first one, square, stands for it.
    const pixel = texture.width / 16;
    const xs = [origin[0], across[0], down[0], across[0] + dx];
    const ys = [origin[1], across[1], down[1], across[1] + dy];
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(SIZE, Math.ceil(Math.max(...ys))); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(SIZE, Math.ceil(Math.max(...xs))); x++) {
            const [px, py] = [x + 0.5 - origin[0], y + 0.5 - origin[1]];
            const s = (px * dy - py * dx) / determinant;
            const t = (ax * py - ay * px) / determinant;
            if (s < 0 || s >= 1 || t < 0 || t >= 1) continue;
            const tx = Math.min(texture.width - 1, Math.floor((umin + s * (umax - umin)) * pixel));
            const ty = Math.min(texture.width - 1, Math.floor((vmin + t * (vmax - vmin)) * pixel));
            const from = (ty * texture.width + tx) * 4;
            const alpha = texture.data[from + 3] / 255;
            if (alpha === 0) continue;
            const to = (y * SIZE + x) * 4;
            for (let channel = 0; channel < 3; channel++) {
                const value = texture.data[from + channel] * light[channel];
                out.data[to + channel] = Math.round(value * alpha + out.data[to + channel] * (1 - alpha));
            }
            out.data[to + 3] = Math.round(255 * (alpha + (out.data[to + 3] / 255) * (1 - alpha)));
        }
    }
}
