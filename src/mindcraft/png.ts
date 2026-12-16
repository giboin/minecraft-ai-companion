import { deflateSync, inflateSync } from 'node:zlib';

// Just enough of PNG to read the game's textures and write an icon, without a native module: the bot bundle cannot
// count on one. What it reads: not interlaced, grey or palette of 1 to 8 bits, grey with alpha, RGB or RGBA of 8 bits.

/** An image as rows of RGBA bytes. */
export interface Picture { width: number; height: number; data: Uint8Array }

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function readPng(file: Buffer): Picture | undefined {
    if (!file.subarray(0, 8).equals(SIGNATURE)) return undefined;
    let width = 0, height = 0, depth = 0, kind = 0, interlace = 0;
    let palette = Buffer.alloc(0), alphas = Buffer.alloc(0);
    const parts: Buffer[] = [];
    for (let at = 8; at + 8 <= file.length;) {
        const length = file.readUInt32BE(at);
        const type = file.toString('ascii', at + 4, at + 8);
        const body = file.subarray(at + 8, at + 8 + length);
        if (type === 'IHDR') [width, height, depth, kind, interlace] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8], body[9], body[12]];
        else if (type === 'PLTE') palette = body;
        else if (type === 'tRNS') alphas = body;
        else if (type === 'IDAT') parts.push(body);
        at += 12 + length;
    }
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind];
    if (!channels || interlace !== 0 || (depth !== 8 && kind !== 0 && kind !== 3)) return undefined;
    const raw = inflateSync(Buffer.concat(parts));
    const bits = channels * depth;
    const stride = Math.ceil((width * bits) / 8);
    const step = Math.max(1, bits / 8);
    const rows = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; x++) {
            const left = x >= step ? rows[y * stride + x - step] : 0;
            const up = y > 0 ? rows[(y - 1) * stride + x] : 0;
            const corner = x >= step && y > 0 ? rows[(y - 1) * stride + x - step] : 0;
            const guess = left + up - corner;
            const nearest = Math.abs(guess - left) <= Math.abs(guess - up) && Math.abs(guess - left) <= Math.abs(guess - corner)
                ? left : Math.abs(guess - up) <= Math.abs(guess - corner) ? up : corner;
            const predicted = [0, left, up, (left + up) >> 1, nearest][filter] ?? 0;
            rows[y * stride + x] = (line[x] + predicted) & 0xff;
        }
    }
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const out = (y * width + x) * 4;
            const sample = (channel: number) => {
                if (depth === 8) return rows[y * stride + x * channels + channel];
                const bit = x * depth;
                return (rows[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
            };
            if (kind === 3) {
                const index = sample(0);
                data.set([palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2], index < alphas.length ? alphas[index] : 255], out);
            } else if (kind === 0 || kind === 4) {
                // Without an alpha channel, `tRNS` names the one grey, or the one colour, that is transparent.
                const value = sample(0);
                const grey = depth === 8 ? value : Math.round((value * 255) / ((1 << depth) - 1));
                const clear = kind === 0 && alphas.length >= 2 && value === alphas.readUInt16BE(0);
                data.set([grey, grey, grey, kind === 4 ? sample(1) : clear ? 0 : 255], out);
            } else {
                const clear = kind === 2 && alphas.length >= 6
                    && sample(0) === alphas.readUInt16BE(0) && sample(1) === alphas.readUInt16BE(2) && sample(2) === alphas.readUInt16BE(4);
                data.set([sample(0), sample(1), sample(2), kind === 6 ? sample(3) : clear ? 0 : 255], out);
            }
        }
    }
    return { width, height, data };
}

const CRC = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function chunk(type: string, body: Buffer): Buffer {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'ascii');
    let crc = 0xffffffff;
    for (const byte of Buffer.concat([head.subarray(4), body])) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([head, body, tail]);
}

export function writePng({ width, height, data }: Picture): Buffer {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 6, 0, 0, 0], 8);
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
    return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
