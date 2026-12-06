import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { nameRefusal, moveBotFolder } from './agent_name.ts';

test('a player name of the game is accepted', () => {
    assert.equal(nameRefusal('max_2', ['andy']), null);
});

test('a name the game refuses is refused', () => {
    for (const name of ['ab', 'a name', 'seventeen_letters', 'éva', '', 42]) {
        assert.equal(nameRefusal(name, [])?.reason, 'name_invalid', String(name));
    }
});

test('a name another agent has is refused, whatever its case', () => {
    assert.equal(nameRefusal('Andy', ['andy'])?.reason, 'name_taken');
});

test('the memory moves to the new name, and an old folder of that name is kept aside', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    mkdirSync(path.join(root, 'andy'));
    writeFileSync(path.join(root, 'andy', 'companion.json'), 'andy');
    mkdirSync(path.join(root, 'max'));
    writeFileSync(path.join(root, 'max', 'companion.json'), 'old max');

    moveBotFolder('andy', 'max', root);

    assert.equal(readFileSync(path.join(root, 'max', 'companion.json'), 'utf8'), 'andy');
    const kept = readdirSync(root).find(name => name.startsWith('max.old-'));
    assert.equal(readFileSync(path.join(root, kept!, 'companion.json'), 'utf8'), 'old max');
});

test('an agent with no memory yet moves nothing', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    moveBotFolder('andy', 'max', root);
    assert.deepEqual(readdirSync(root), []);
});

test('a change of case keeps the memory where it is', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    mkdirSync(path.join(root, 'andy'));
    writeFileSync(path.join(root, 'andy', 'companion.json'), 'andy');

    moveBotFolder('andy', 'Andy', root);

    assert.deepEqual(readdirSync(root), ['Andy']);
    assert.equal(readFileSync(path.join(root, 'Andy', 'companion.json'), 'utf8'), 'andy');
});
