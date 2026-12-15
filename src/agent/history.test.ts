import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSummary } from './history.js';

test('a summary is prose, never a turn written as JSON nor the answer of a failed call', () => {
    assert.ok(isSummary('The player asked for wood. I got 10 oak logs.'));
    assert.ok(!isSummary('{"queue":"append","tasks":[],"reply":"hi"}'));
    assert.ok(!isSummary('  [1, 2]'));
    assert.ok(!isSummary('My brain disconnected, try again.'));
    assert.ok(!isSummary(''));
    assert.ok(!isSummary(undefined));
});
