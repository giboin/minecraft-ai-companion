import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Memory } from './memory.ts';

const file = () => join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
const at = { x: 3, y: 64, z: 4 };

test('what the bot saw in a chest, and the rules it was given, survive a restart', () => {
    const path = file();
    const first = new Memory(path);
    first.opened({ block: 'chest', at, dimension: 'overworld', items: { diamond: 5 } });
    first.opened({ block: 'ender_chest', at: { x: 9, y: 64, z: 9 }, dimension: 'overworld', items: { gold_ingot: 2 } });
    first.addRule({ item: 'diamond', area: null, allowed: false });
    const second = new Memory(path);
    assert.deepEqual(second.containers('overworld').map(record => record.items), [{ diamond: 5 }, { gold_ingot: 2 }]);
    assert.equal(second.mayTake({ block: 'chest', at, dimension: 'overworld' }, 'diamond'), false);
    assert.equal(second.mayTake({ block: 'chest', at, dimension: 'overworld' }, 'bread'), true);
    assert.deepEqual(second.containers('the_nether'), []);
});

test('the same words said again replace the rule, they do not pile up', () => {
    const memory = new Memory(file());
    memory.addRule({ item: 'diamond', area: null, allowed: false });
    memory.addRule({ item: 'diamond', area: null, allowed: true });
    assert.equal(memory.mayTake({ block: 'chest', at, dimension: 'overworld' }, 'diamond'), true);
});

test('with the chests closed, what the bot put down itself is still its own', () => {
    const memory = new Memory(file(), { chestsOpen: false });
    assert.equal(memory.mayTake({ block: 'chest', at, dimension: 'overworld' }, 'bread'), false);
    memory.saveOwnBlocks(['3,64,4']);
    assert.equal(memory.mayTake({ block: 'chest', at, dimension: 'overworld' }, 'bread'), true);
});

test('a file written before containers were remembered still loads', () => {
    const path = file();
    writeFileSync(path, JSON.stringify({ facts: { louis: ['likes bread'] }, landmarks: [], offered: [], counter: 0, journal: [], room: null, executor: { queue: [], stance: { kind: 'free' } }, own: [] }));
    const memory = new Memory(path);
    assert.deepEqual(memory.facts('louis'), ['likes bread']);
    assert.deepEqual(memory.containers('overworld'), []);
    assert.equal(memory.mayTake({ block: 'chest', at, dimension: 'overworld' }, 'bread'), true);
});

test('a chest gone is forgotten, and kept so', () => {
    const path = file();
    const memory = new Memory(path);
    memory.opened({ block: 'chest', at, dimension: 'overworld', items: { bread: 1 } });
    memory.gone(at, 'overworld');
    assert.deepEqual(new Memory(path).containers('overworld'), []);
});

test('what the loop was in the middle of survives a restart, and a file written before it was kept still loads', () => {
    const path = file();
    const owed = [
        { outcome: 'done', task: { type: 'give', items: 'all', count: null, player: 'louis' } },
        { outcome: 'blocked', task: { type: 'obtain', items: ['slime_ball'], count: 1 }, reason: 'scarce', subject: 'slime_ball', detail: '' },
    ] as const;
    // A file of before: nothing died, nothing was offered, nothing is owed.
    writeFileSync(path, JSON.stringify({ facts: { louis: ['likes bread'] }, executor: { queue: [], stance: { kind: 'free' } }, own: [] }));
    const first = new Memory(path);
    assert.deepEqual([first.deaths(), first.searchAgreed('carrot'), first.unreported()], [[], false, []]);
    assert.deepEqual(first.facts('louis'), ['likes bread']);

    first.saveDeaths([1000, 2000]);
    first.offerSearch('carrot');
    first.saveUnreported(owed);
    // Told of it, and not heard from since: not agreed to yet, whichever process asks.
    assert.equal(new Memory(path).searchAgreed('carrot'), false);
    first.playerSpoke();
    first.offerSearch('slime_ball');
    const second = new Memory(path);
    assert.deepEqual(second.deaths(), [1000, 2000]);
    assert.deepEqual([second.searchAgreed('carrot'), second.searchAgreed('slime_ball')], [true, false]);
    assert.deepEqual(second.unreported(), owed);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).searches, [{ item: 'carrot', agreed: true }, { item: 'slime_ball', agreed: false }]);

    // A normal launch drops what belonged to the queue and the conversation; the deaths count by the clock.
    second.startAfresh();
    const third = new Memory(path);
    assert.deepEqual([third.deaths(), third.searchAgreed('carrot'), third.unreported()], [[1000, 2000], false, []]);
    assert.deepEqual(third.facts('louis'), ['likes bread']);
});

test('a spot the player called an xp farm is known as one after a restart', () => {
    const path = file();
    new Memory(path).set('ferme', at, { dimension: 'the_end', biome: null }, 'player', 'xp_farm');
    const memory = new Memory(path);
    assert.deepEqual(memory.known('xp_farm', 'the_end'), [at]);
    assert.deepEqual(memory.known('xp_farm', 'overworld'), []);
    assert.deepEqual(memory.get('ferme'), at);
});

test('how an xp farm is worked is kept with its spot, and found from where the bot stands at it', () => {
    const path = file();
    const use = [{ do: 'press' as const }, { do: 'wait' as const, seconds: 6 }, { do: 'strike' as const, with: 'hand' as const }, { do: 'press' as const }];
    new Memory(path).set('ferme', at, { dimension: 'overworld', biome: null }, 'player', 'xp_farm', use);
    const memory = new Memory(path);
    assert.deepEqual(memory.machine({ ...at, x: at.x + 0.5 }, 'overworld'), use);
    assert.equal(memory.machine({ ...at, x: at.x + 10 }, 'overworld'), undefined);
    assert.equal(memory.machine(at, 'the_nether'), undefined);
});

test('a normal launch keeps a post the bot was told to mind, and lets go of a player it followed', () => {
    const path = file();
    const post = { kind: 'stay' as const, at: { x: 6100, y: 35, z: 146 }, dimension: 'overworld' };
    const memory = new Memory(path);
    memory.saveExecutorState({ queue: [], stance: post });
    memory.startAfresh();
    assert.deepEqual(new Memory(path).executorState().stance, post);
    memory.saveExecutorState({ queue: [], stance: { kind: 'follow', player: 'louis' } });
    memory.startAfresh();
    assert.deepEqual(new Memory(path).executorState().stance, { kind: 'free' });
});
