// A blast reckoned as the game reckons it: what decides whether a bed is set off outside the overworld.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { afterArmor, armorOf, BED_POWER, blastDamage, exposure } from './blast.ts';

test('a bed set off at arm\'s length kills a bare body, and leaves one in full diamond standing', () => {
    assert.equal(blastDamage(0, 1, BED_POWER), 71);
    const near = blastDamage(4.5, 1, BED_POWER);
    assert.equal(near, 30);
    assert.ok(near >= 20, 'bare: dead');
    const diamond = armorOf(['diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots']);
    assert.deepEqual(diamond, { points: 20, toughness: 8 });
    assert.equal(afterArmor(near, diamond), 15);
    // In iron, the same blast still kills.
    assert.ok(afterArmor(near, armorOf(['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots'])) > 20);
    // Out of its reach, nothing.
    assert.equal(blastDamage(10, 1, BED_POWER), 0);
});

test('a wall between the blast and the body takes the blast away', () => {
    const feet = new Vec3(0.5, 64, 0.5);
    const centre = new Vec3(3.5, 64.5, 0.5);
    assert.equal(exposure(feet, centre, () => false), 1);
    assert.equal(exposure(feet, centre, () => true), 0);
    // A wall one block high: only the rays from the upper body get over it.
    const half = exposure(feet, centre, from => from.y < 65);
    assert.ok(half > 0.3 && half < 0.7, `${half}`);
    assert.equal(blastDamage(3, 0, BED_POWER), 1);
});
