// A hand-written method: "a shelter" is nothing more than cells that must hold blocks.
// How the blocks are obtained and in which order the bot moves is the planner's business.
import { orderCells, shapeCells, toWorld, type Frame } from '../../shapes.ts';
import { all, key, type Condition, type Method } from '../model.ts';

export interface ShelterParams {
    readonly frame: Frame;
    readonly width: number;
    readonly length: number;
    readonly height: number;
    readonly block: string;
}

export const shelter: Method<ShelterParams> = {
    name: 'shelter',
    expand({ frame, width, length, height, block }): Condition {
        const shell = shapeCells({ kind: 'box', width, length, height, hollow: true }, frame, block, false);
        // A doorway, two blocks high, in the middle of the wall facing the bot.
        const door = new Set([toWorld(frame, 0, 1, 1), toWorld(frame, 0, 2, 1)].map(key));
        const cells = shell.map(cell => (door.has(key(cell)) ? { ...cell, block: 'air' } : cell));
        return all(orderCells(cells, frame.origin).map(cell => ({ kind: 'block' as const, at: { x: cell.x, y: cell.y, z: cell.z }, block: cell.block })));
    },
};
