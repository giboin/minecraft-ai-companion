// The table of how a block's state comes from where it is clicked and how the player looks (orientation.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clicksTo, placedStates, placements, settable, unlike } from './orientation.ts';

const sides = (block: string, state: Record<string, string>) => placements(block, state).map(way => way.side);

test('stairs face the way the player looks, and sit upside down when clicked high on a side or under a ceiling', () => {
    const [floor] = placements('oak_stairs', { facing: 'east', half: 'bottom' });
    assert.deepEqual([floor?.side, floor?.yaw], ['up', -Math.PI / 2]);
    const top = placements('oak_stairs', { facing: 'east', half: 'top' });
    assert.ok(!top.some(way => way.side === 'up'));
    assert.equal(top.find(way => way.side === 'down')?.height, 0.5);
    assert.equal(top.find(way => way.side === 'north')?.height, 0.75);
});

test('a slab on top, at the bottom, or double', () => {
    assert.deepEqual(sides('stone_slab', { type: 'top' }), ['down', 'north', 'south', 'west', 'east']);
    assert.equal(placements('stone_slab', { type: 'bottom' }).find(way => way.side === 'east')?.height, 0.25);
    assert.ok(placements('stone_slab', { type: 'double' }).every(way => way.twice === true));
});

test('a log lies along the face clicked', () => {
    assert.deepEqual(sides('oak_log', { axis: 'y' }), ['down', 'up']);
    assert.deepEqual(sides('oak_log', { axis: 'x' }), ['west', 'east']);
});

test('what hangs on a wall hangs on the block clicked, facing away from it', () => {
    assert.deepEqual(sides('ladder', { facing: 'north' }), ['north']);
    assert.deepEqual(sides('wall_torch', { facing: 'west' }), ['west']);
    assert.deepEqual(sides('end_rod', { facing: 'down' }), ['down']);
});

test('a furnace faces the player, a dispenser too, up and down as well; an anvil lies across the look', () => {
    assert.equal(placements('furnace', { facing: 'north' })[0]?.yaw, Math.PI);
    const up = placements('dispenser', { facing: 'up' })[0];
    assert.deepEqual([up?.yaw, up?.pitch], [null, -Math.PI / 2]);
    // Facing east: put down looking north, the anvil turned a quarter clockwise from the look.
    assert.equal(placements('anvil', { facing: 'east' })[0]?.yaw, 0);
});

test('a hopper points at the block clicked, never up', () => {
    assert.deepEqual(sides('hopper', { facing: 'down' }), ['down', 'up']);
    assert.deepEqual(sides('hopper', { facing: 'east' }), ['west']);
    assert.deepEqual(sides('hopper', { facing: 'up' }), []);
});

test('a button or a lever on a wall, the floor or the ceiling; a trapdoor against a wall or by the look', () => {
    assert.deepEqual(sides('stone_button', { face: 'wall', facing: 'south' }), ['south']);
    const floor = placements('lever', { face: 'floor', facing: 'west' });
    assert.deepEqual([floor.map(way => way.side), floor[0]?.yaw], [['up'], Math.PI / 2]);
    const hatch = placements('oak_trapdoor', { facing: 'north', half: 'top' });
    assert.deepEqual(hatch.map(way => way.side), ['down', 'north']);
    // Under a ceiling, by the look: towards the player.
    assert.equal(hatch[0]?.yaw, Math.PI);
});

test('a standing sign turns in sixteenths of the look, and only on a floor', () => {
    assert.deepEqual(sides('oak_sign', { rotation: '4' }), ['up']);
    assert.equal(placements('oak_sign', { rotation: '4' })[0]?.yaw, -Math.PI / 2);
    assert.deepEqual(sides('oak_sign', { rotation: '16' }), []);
});

test('what the table does not know is said so, not guessed; what follows from the neighbours is not asked', () => {
    assert.deepEqual(placements('stone', { facing: 'north' }), []);
    // A stair's shape and a fence's arms are the game's: nothing to choose, every face will do.
    assert.equal(placements('oak_stairs', { facing: 'north', shape: 'outer_left' }).length, 6);
    assert.deepEqual(unlike({ facing: 'north', shape: 'straight', half: 'top' }, { facing: 'north', shape: 'inner_left', half: 'bottom' }), ['half bottom, not top']);
});

test('what a click sets is counted in clicks, round and round; what follows from the circuit is not asked', () => {
    assert.equal(clicksTo('repeater', 'delay', '1', '4'), 3);
    assert.equal(clicksTo('repeater', 'delay', '4', '2'), 2);
    assert.equal(clicksTo('comparator', 'mode', 'compare', 'subtract'), 1);
    assert.equal(clicksTo('lever', 'powered', 'false', 'true'), 1);
    assert.equal(clicksTo('oak_door', 'open', 'false', 'true'), 1);
    // Iron opens to redstone only; a repeater's `powered` is the circuit's.
    assert.equal(clicksTo('iron_door', 'open', 'false', 'true'), null);
    assert.deepEqual(settable({ facing: 'north', delay: '3', powered: 'true', locked: 'false' }, 'repeater'), { facing: 'north', delay: '3' });
    assert.deepEqual(settable({ face: 'wall', powered: 'true' }, 'lever'), { face: 'wall', powered: 'true' });
    assert.deepEqual(unlike({ facing: 'north', delay: '3' }, { facing: 'north', delay: '1', powered: 'true' }, 'repeater'), ['delay 1, not 3']);
    assert.deepEqual(placedStates('repeater', [{ name: 'delay', values: ['1', '2', '3', '4'] }, { name: 'powered', values: ['false', 'true'] }]), { delay: ['1', '2', '3', '4'] });
});

test('a gate turned half round stands right, a stair turned round does not', () => {
    assert.deepEqual(unlike({ facing: 'east' }, { facing: 'west', open: 'false' }, 'oak_fence_gate'), []);
    assert.deepEqual(unlike({ facing: 'east' }, { facing: 'north' }, 'oak_fence_gate'), ['facing north, not east']);
    assert.deepEqual(unlike({ facing: 'east' }, { facing: 'west' }, 'oak_stairs'), ['facing west, not east']);
});

test('a torch for a wall is put looking at the wall: looked down at, the game stands it on the floor', () => {
    const [onWall] = placements('redstone_wall_torch', { facing: 'west' });
    // Clicked on the west face of the block east of it, the look level enough to the east to be the nearest direction.
    assert.equal(onWall?.side, 'west');
    assert.equal(onWall?.yaw, -Math.PI / 2);
    assert.ok(Math.abs(onWall!.pitch) < Math.PI / 4);
    // A ladder has no floor form: any look will do.
    assert.equal(placements('ladder', { facing: 'west' })[0]?.yaw, null);
});
