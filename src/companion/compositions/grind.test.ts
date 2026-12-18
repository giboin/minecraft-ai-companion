import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atCrusher } from './grind.ts';

test('at a crusher, the weakened are finished by hand, what it left whole takes the blade, the rest wait for the button', () => {
    const none = new Set<number>();
    // Nothing weakened yet: the button, never the blade on what the crusher would bring down for free.
    assert.deepEqual(atCrusher([{ id: 1, health: 18 }, { id: 2, health: 20 }], none), { act: 'press' });
    // One at half a heart among fresh ones: struck first, or the next crushing kills it and nothing drops.
    assert.deepEqual(atCrusher([{ id: 1, health: 18 }, { id: 2, health: 1 }], none), { act: 'fist', id: 2 });
    // A baby zombie went through a crushing as it was: the blade.
    assert.deepEqual(atCrusher([{ id: 3, health: 20 }, { id: 4, health: 20 }], new Set([4])), { act: 'blade', id: 4 });
    assert.deepEqual(atCrusher([], none), { act: 'wait' });
});
