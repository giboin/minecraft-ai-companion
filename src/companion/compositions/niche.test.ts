import assert from 'node:assert/strict';
import test from 'node:test';
import { Vec3 } from 'vec3';
import { findNiche } from './shelter.ts';
import type { CompanionBot } from './shared.ts';

/** A flat world with a wall from x = 1 on, of whatever the test says. */
function world(wall: string, tools: string[]) {
    const bot = {
        entity: { position: new Vec3(0.5, 64, 0.5) },
        inventory: { items: () => tools.map(name => ({ name })) },
        blockAt: (p: Vec3) => {
            const name = p.y < 64 ? 'stone' : p.x >= 1 ? wall : 'air';
            return { name, boundingBox: name === 'air' ? 'empty' : 'block', position: p };
        },
    };
    return bot as unknown as CompanionBot;
}

test('a wall of rock beside the bot is a niche: two deep, two high, from where it stands', () => {
    const found = findNiche(world('stone', ['iron_pickaxe']));
    assert.ok(found);
    assert.deepEqual(found.inside, { x: 2, y: 64, z: 0 });
    assert.equal(found.dig.length, 4);
});

test('no pickaxe, no niche in rock; earth will do by hand', () => {
    assert.equal(findNiche(world('stone', [])), null);
    assert.ok(findNiche(world('dirt', [])));
});

test('a wall of sand is no niche: it would fall in', () => {
    assert.equal(findNiche(world('sand', ['iron_pickaxe'])), null);
});

test('open ground is no niche', () => {
    assert.equal(findNiche(world('air', ['iron_pickaxe'])), null);
});
