import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Memory } from './memory.ts';
import { findPlace, landmarkKindOf, placesView, sitesOf } from './places.ts';
import type { Landmark, Position } from './types.ts';

const OVERWORLD = { dimension: 'overworld', biome: null } as const;
let order = 0;
const landmark = (kind: string, at: Position, extra: Partial<Landmark> = {}): Landmark => ({
    id: extra.name ?? `${kind}_${++order}`,
    kind,
    at,
    dimension: 'overworld',
    biome: 'plains',
    source: kind === 'mark' ? 'player' : 'built',
    since: new Date(++order * 1000).toISOString(),
    ...extra,
});
const at = (x: number, z: number, y = 64): Position => ({ x, y, z });

/** A base by a lake, a farm next door, and a second base far away in the snow. */
function world(): Landmark[] {
    order = 0;
    return [
        landmark('bed', at(0, 0)),
        landmark('chest', at(3, 0)),
        landmark('nether_portal', at(10, 5)),
        landmark('field', at(60, 0), { detail: 'wheat' }),
        landmark('pen', at(70, 4)),
        landmark('bed', at(500, 500), { biome: 'snowy_plains' }),
        landmark('chest', at(502, 500), { biome: 'snowy_plains' }),
    ];
}

test('a block means something when the table says so', () => {
    assert.equal(landmarkKindOf('red_bed'), 'bed');
    assert.equal(landmarkKindOf('barrel'), 'chest');
    assert.equal(landmarkKindOf('carrots'), 'field');
    assert.equal(landmarkKindOf('oak_fence_gate'), 'pen');
    assert.equal(landmarkKindOf('cobblestone'), null);
});

test('landmarks close together make a site, whose kind comes from what it holds', () => {
    const sites = sitesOf(world());
    assert.deepEqual(sites.map(site => site.kind).sort(), ['base', 'base', 'farm']);
    const home = sites.find(site => site.landmarks.some(member => member.kind === 'nether_portal'))!;
    // Its key comes from its oldest landmark, so it stays put as the site grows.
    assert.equal(home.key, 'base@bed_1');
    assert.equal(home.landmarks.length, 3);
});

test('a site far away is one line; the one the bot stands in is spelled out', () => {
    const sites = sitesOf(world());
    const view = placesView(sites, at(1, 1), OVERWORLD);
    assert.equal(view.far.length, 2);
    assert.match(view.far.join('|'), /farm@field_\d+ \(a farm in plains: wheat field, pen\)/);
    assert.match(view.here ?? '', /^base@bed_1 \(a base in plains: bed, chest, nether portal\)\. Its spots: bed_1 \(bed\), chest_\d+ \(chest\), nether_portal_\d+ \(nether portal\)$/);
    assert.equal(placesView(sites, at(300, 300), OVERWORLD).here, null);
});

test('a player names a place in many ways', () => {
    const sites = sitesOf(world());
    const far = at(60, 2);
    // "the farm", "le champ", "the portal": one of each, whatever words are used.
    assert.deepEqual(findPlace('the farm', sites, far, OVERWORLD), { kind: 'one', key: 'farm@field_7', dimension: 'overworld' });
    assert.deepEqual(findPlace('le champ', sites, far, OVERWORLD), { kind: 'one', key: 'field_7', dimension: 'overworld' });
    assert.deepEqual(findPlace('the nether portal', sites, far, OVERWORLD), { kind: 'one', key: 'nether_portal_5', dimension: 'overworld' });
    // Two bases: the player has to say which, told apart by their biome and their distance.
    const home = findPlace('home', sites, far, OVERWORLD);
    assert.equal(home.kind, 'many');
    assert.match(home.kind === 'many' ? home.candidates.join('|') : '', /^base@bed_1 \(a base in plains.*, \d+ blocks away\)\|base@bed_\d+ \(a base in snowy plains/);
    // Standing in one of them, "the chest" is the one at hand.
    assert.deepEqual(findPlace('le coffre', sites, at(1, 1), OVERWORLD), { kind: 'one', key: 'chest_3', dimension: 'overworld' });
    assert.equal(findPlace('the mine', sites, far, OVERWORLD).kind, 'none');
});

test('a name the player gave names the whole site', () => {
    const landmarks = [...world(), landmark('mark', at(2, 1), { name: 'chez_nous' })];
    const sites = sitesOf(landmarks);
    assert.deepEqual(sites.find(site => site.kind === 'base' && site.names.length > 0)?.names, ['chez_nous']);
    // Now named, "home" is no longer a choice between two: the name is how the player said it.
    assert.deepEqual(findPlace('chez nous', sites, at(300, 300), OVERWORLD), { kind: 'one', key: 'chez_nous', dimension: 'overworld' });
    assert.deepEqual(findPlace('nous', sites, at(300, 300), OVERWORLD), { kind: 'one', key: 'chez_nous', dimension: 'overworld' });
});

test('a place in another dimension is found, and said to be there', () => {
    const sites = sitesOf([landmark('nether_portal', at(0, 0), { dimension: 'the_nether', biome: 'nether_wastes' })]);
    const found = findPlace('portal', sites, at(0, 0), OVERWORLD);
    assert.equal(found.kind === 'one' && found.dimension, 'the_nether');
    assert.match(placesView(sites, at(0, 0), OVERWORLD).far[0] ?? '', /, in the nether\)$/);
});

test('memory: old named places and rooms are carried over, built things merge, a site is offered once', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'places-')), 'companion.json');
    const room = { room: { width: 3, length: 3, height: 3, depth: 0 }, site: { origin: at(0, 0), facing: 'north' }, dug: [] };
    writeFileSync(path, JSON.stringify({ places: { home: at(1, 2) }, rooms: [room, room] }));
    const memory = new Memory(path);
    assert.deepEqual(memory.get('home'), at(1, 2));
    assert.deepEqual(memory.last(), room);

    const plains = { dimension: 'overworld', biome: 'plains' };
    memory.note('chest', at(5, 5), plains);
    memory.note('chest', at(6, 5), plains); // the other half of a double chest
    memory.note('bed', at(3, 3), plains);
    assert.equal(memory.landmarks().filter(found => found.kind === 'chest').length, 1);
    // Named "home" by the player, it is not offered to be named again.
    assert.equal(memory.siteToName(at(4, 4), plains), undefined);

    memory.note('chest', at(300, 0), plains);
    memory.note('bed', at(301, 0), plains);
    assert.equal(memory.siteToName(at(300, 1), plains)?.kind, 'base');
    assert.equal(memory.siteToName(at(300, 1), plains), undefined);
    // By its key, or by the name it is then given.
    // A site leads to one of its own spots, the most central one.
    assert.ok([300, 301].includes(memory.get('base@chest_3')?.x ?? 0));
    memory.set('Camp Nord', at(300, 2), plains);
    assert.deepEqual(new Memory(path).find('camp nord', at(0, 0), plains), { kind: 'one', key: 'camp_nord', dimension: 'overworld' });
});
