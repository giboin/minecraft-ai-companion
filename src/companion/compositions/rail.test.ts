// A line of rails followed from one of its rails to both its ends, round a bend and up a slope.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { railLine } from './rail.ts';
import type { CompanionBot } from './shared.ts';

function world(rails: Record<string, string>): CompanionBot {
    return {
        blockAt: (at: { x: number; y: number; z: number }) => {
            const shape = rails[`${at.x},${at.y},${at.z}`];
            return shape ? { name: 'rail', getProperties: () => ({ shape }) } : { name: 'air', getProperties: () => ({}) };
        },
    } as unknown as CompanionBot;
}

test('a line is followed both ways from the rail the bot gets on, round a bend and up a slope', () => {
    const bot = world({
        '0,64,0': 'east_west',
        '1,64,0': 'east_west',
        '2,64,0': 'ascending_east',
        '3,65,0': 'south_west',
        '3,65,1': 'north_south',
        '-1,64,0': 'east_west',
    });
    const { rails, at } = railLine(bot, { x: 1, y: 64, z: 0 });
    const keys = rails.map(cell => `${cell.x},${cell.y},${cell.z}`);
    // From one end to the other, whichever way round, the rail the bot gets on at its place in it.
    const line = ['-1,64,0', '0,64,0', '1,64,0', '2,64,0', '3,65,0', '3,65,1'];
    assert.deepEqual(keys[0] === line[0] ? keys : [...keys].reverse(), line);
    assert.equal(keys[at], '1,64,0');
});
