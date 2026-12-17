import assert from 'node:assert/strict';
import test from 'node:test';
import { Vec3 } from 'vec3';
import type { CompanionBot } from './shared.ts';
import { trialSpawners, wakeTrialSpawner } from './spawner.ts';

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
