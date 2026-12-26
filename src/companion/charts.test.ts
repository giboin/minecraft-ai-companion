import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartedBy, explorerMapOf, mapTo } from './charts.ts';
import { namesFrom } from './names.ts';
import { kindOfStack } from './potions.ts';

// The stack a journeyman cartographer sold on 26.1, its components as prismarine-item read them.
const bought = {
    name: 'filled_map',
    components: [
        { type: 'map_id', data: 0 },
        {
            type: 'map_decorations',
            data: { type: 'compound', value: { '+': { type: 'compound', value: { rotation: { type: 'float', value: 180 }, x: { type: 'double', value: 9888 }, z: { type: 'double', value: 288 }, type: { type: 'string', value: 'minecraft:trial_chambers' } } } } },
        },
        { type: 'map_color', data: 12741452 },
        { type: 'item_name', data: { type: 'compound', value: { translate: { type: 'string', value: 'filled_map.trial_chambers' } } } },
    ],
};

test('a trial explorer map is named by where it leads, and its mark read', () => {
    assert.equal(explorerMapOf(bought), 'trial_explorer_map');
    assert.equal(kindOfStack(bought), 'trial_explorer_map');
    assert.deepEqual(chartedBy(bought), { structure: 'trial_chambers', x: 9888, z: 288 });
});

test('a map the player drew is no explorer map, and leads nowhere', () => {
    const drawn = { name: 'filled_map', components: [{ type: 'map_id', data: 3 }] };
    assert.equal(kindOfStack(drawn), 'filled_map');
    assert.equal(chartedBy(drawn), null);
    assert.equal(kindOfStack({ name: 'compass' }), 'compass');
});

test('each structure a cartographer charts has its map', () => {
    assert.equal(mapTo('trial_chambers'), 'trial_explorer_map');
    assert.equal(mapTo('ocean_monument'), 'ocean_explorer_map');
    assert.equal(mapTo('woodland_mansion'), 'woodland_explorer_map');
    assert.equal(mapTo('village'), undefined);
});

test("an explorer map goes by the name the player's game gives it", () => {
    const names = namesFrom('fr_fr', { 'filled_map.trial_chambers': 'Carte de chambres des épreuves' }, []);
    assert.equal(names.of('trial_explorer_map'), 'Carte de chambres des épreuves');
    assert.deepEqual(names.find('achète une carte de chambres des épreuves'), ['trial_explorer_map']);
});
