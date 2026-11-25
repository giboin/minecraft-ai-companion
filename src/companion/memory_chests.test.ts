import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
