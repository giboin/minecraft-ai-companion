import assert from 'node:assert/strict';
import test from 'node:test';
import { Vec3 } from 'vec3';
import type { CompanionBot } from './shared.ts';
import { spawnsIn, trialSpawners, wakeTrialSpawner } from './spawner.ts';

/** Trial spawners as the game sends them: what each makes in its block entity, its state in its properties. */
function chambers(spawners: readonly { at: [number, number, number]; mob: string; state: string }[]) {
    const cells = spawners.map(spawner => ({ ...spawner, cell: new Vec3(...spawner.at) }));
    const bot = {
        registry: { blocksByName: { trial_spawner: { id: 7 } } },
        findBlocks: () => cells.map(spawner => spawner.cell),
        blockAt: (p: Vec3) => {
            const spawner = cells.find(found => found.cell.equals(p));
            return spawner ? { name: 'trial_spawner', getProperties: () => ({ trial_spawner_state: spawner.state }), blockEntity: { spawn_data: { entity: { id: `minecraft:${spawner.mob}` } } } } : null;
        },
    };
    return bot as unknown as CompanionBot;
}

test('the trial spawners of a creature are told apart by what they make, and those beaten by their state', () => {
    const bot = chambers([
        { at: [0, -20, 0], mob: 'husk', state: 'waiting_for_players' },
        { at: [5, -20, 0], mob: 'breeze', state: 'cooldown' },
        { at: [9, -20, 0], mob: 'breeze', state: 'active' },
    ]);
    assert.deepEqual(
        trialSpawners(bot, ['breeze']).map(spawner => [spawner.at.x, spawner.beaten]),
        [
            [5, true],
            [9, false],
        ],
    );
});

test('every trial spawner of the creature beaten: the search says so instead of walking off; none of them: it searches as before', async () => {
    const beaten = chambers([
        { at: [5, -20, 0], mob: 'breeze', state: 'cooldown' },
        { at: [9, -20, 0], mob: 'breeze', state: 'ejecting_reward' },
    ]);
    assert.equal(await wakeTrialSpawner(beaten, ['breeze'], () => undefined), 'spent');
    assert.equal(await wakeTrialSpawner(chambers([{ at: [0, -20, 0], mob: 'husk', state: 'cooldown' }]), ['breeze'], () => undefined), null);
});

test('a spawner makes something only where it stands: two cells of air over a full block', () => {
    // A room one block high over stone, a cell of air over a drop, and a cell where a zombie fits.
    const blocks: Record<string, string> = { '0,0,0': 'stone', '0,2,0': 'stone', '1,0,0': 'stone', '2,0,0': 'air', '2,-1,0': 'air' };
    const bot = {
        blockAt: (p: Vec3) => {
            const name = blocks[`${p.x},${p.y},${p.z}`] ?? (p.y <= 0 ? 'stone' : 'air');
            return { name, boundingBox: name === 'stone' ? 'block' : 'empty' };
        },
    } as unknown as CompanionBot;
    assert.equal(spawnsIn(bot, { x: 0, y: 1, z: 0 }), false);
    assert.equal(spawnsIn(bot, { x: 2, y: 1, z: 0 }), false);
    assert.equal(spawnsIn(bot, { x: 1, y: 1, z: 0 }), true);
});
