import { Vec3 as Vec3Class } from 'vec3';
import type { Position } from '../types.ts';
import { type CompanionBot, NEIGHBOURS, isLiquid } from './shared.ts';

// ---- dig -------------------------------------------------------------------------

/** True for a block that still has to be dug out: solid, and not something that cannot be broken. */
export function isDiggable(bot: CompanionBot, cell: Position): boolean {
    const block = bot.blockAt(new Vec3Class(cell.x, cell.y, cell.z));
    return block !== null && block.boundingBox === 'block' && block.name !== 'bedrock';
}

// ---- perception ------------------------------------------------------------------

const ROOF_SEARCH = 8;

/**
 * The enclosed space around a position, as the bot perceives it: the walk-through blocks
 * connected to it that have a roof over them. Out in the open nothing has a roof, so the
 * result is empty; a cave or a room comes back whole. Null when it exceeds `limit` blocks.
 */
export function openSpace(bot: CompanionBot, from: Position, limit: number): Position[] | null {
    const at = (cell: Position) => bot.blockAt(new Vec3Class(cell.x, cell.y, cell.z));
    const walkThrough = (cell: Position) => {
        const block = at(cell);
        return block !== null && block.boundingBox === 'empty' && !isLiquid(block);
    };
    // A canopy is no roof: under the trees of a forest, the bot is out in the open.
    const roofed = (cell: Position) => {
        for (let dy = 1; dy <= ROOF_SEARCH; dy++) {
            const block = at({ ...cell, y: cell.y + dy });
            if (block?.boundingBox === 'block' && !block.name.endsWith('_leaves')) return true;
        }
        return false;
    };
    const inside = (cell: Position) => walkThrough(cell) && roofed(cell);

    const start = [from, { ...from, y: from.y + 1 }].find(inside);
    if (!start) return [];
    const seen = new Set<string>([`${start.x},${start.y},${start.z}`]);
    const space: Position[] = [start];
    for (let index = 0; index < space.length; index++) {
        const cell = space[index]!;
        for (const [dx, dy, dz] of NEIGHBOURS) {
            const next = { x: cell.x + dx, y: cell.y + dy, z: cell.z + dz };
            const key = `${next.x},${next.y},${next.z}`;
            if (seen.has(key) || !inside(next)) continue;
            seen.add(key);
            space.push(next);
            if (space.length > limit) return null;
        }
    }
    return space;
}
