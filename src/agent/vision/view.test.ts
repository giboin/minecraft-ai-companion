import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { describeView, type ViewBot } from './view.ts';

// A flat floor of stone with one crafting table three blocks ahead (south, +z, yaw 0 in the Notchian sense of mineflayer's yaw π).
function bot(over: Partial<ViewBot> = {}): ViewBot {
    const position = new Vec3(0.5, 0, 0.5);
    return {
        entity: { position, yaw: Math.PI, pitch: -0.2, height: 1.6 },
        world: {
            raycast(from, direction, range) {
                // Walk the ray in small steps; the floor is the plane y = -1 .. 0, the table the block at (0, 0, 3).
                for (let step = 0.25; step <= range; step += 0.25) {
                    const at = from.plus(direction.scaled(step));
                    const block = new Vec3(Math.floor(at.x), Math.floor(at.y), Math.floor(at.z));
                    if (block.x === 0 && block.y === 0 && block.z === 3) return { name: 'crafting_table', position: block };
                    if (block.y < 0) return { name: 'stone', position: block };
                }
                return null;
            },
        },
        entities: {},
        ...over,
    };
}

test('what is rare in view is named before the floor that fills it', () => {
    const [blocks] = describeView(bot());
    assert.match(blocks!, /^Blocks in view: crafting_table \(\d+ m\), stone \(\d+ m\)\.$/);
});

test('a creature in front is listed with its side, one behind is not', () => {
    const ahead = { name: 'pig', position: new Vec3(0.5, 0, 4.5) };
    const behind = { name: 'cow', position: new Vec3(0.5, 0, -4.5) };
    const lines = describeView(bot({ entities: { 1: ahead, 2: behind } }));
    const creatures = lines.find(line => line.startsWith('Creatures in view'));
    assert.match(creatures!, /pig \(4 m, ahead\)/);
    assert.doesNotMatch(creatures!, /cow/);
});

test('an empty sky says nothing', () => {
    const empty = bot({ world: { raycast: () => null } });
    assert.deepEqual(describeView(empty), []);
});
