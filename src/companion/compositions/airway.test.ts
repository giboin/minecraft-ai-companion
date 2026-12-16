// The way through the air: straight across open sky, over a wall rather than into it, through the one gap of a cavern, and as
// near as it goes when the goal is out of reach.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AirMap, type AirPoint, airway, type Airspace } from './airway.ts';

function space(solid: (x: number, y: number, z: number) => boolean | null, bottom = 0, top = 256): Airspace {
    return { solid, bottom, top };
}

/** Every point of the way, from the start, is joined to the next by free air. */
function flown(map: AirMap, from: AirPoint, points: readonly AirPoint[]): boolean {
    return [from, ...points].every((point, i, all) => i === 0 || map.clear(all[i - 1]!, point) || i === 1);
}

test('across open sky the way is one straight line to the goal', () => {
    const map = new AirMap(space(() => false));
    const way = airway(map, { x: 2, y: 100, z: 2 }, { x: 302, y: 100, z: 2 });
    assert.ok(way?.reached);
    assert.equal(way.points.length, 1);
    assert.deepEqual(way.points[0], { x: 302, y: 100, z: 2 });
});

test('a wall across the way is flown over, never through', () => {
    // A wall from the ground to 140, from z -200 to 200, at x 100..103: the way climbs over it.
    const wall = (x: number, y: number, z: number) => x >= 100 && x <= 103 && y <= 140 && Math.abs(z) <= 200;
    const map = new AirMap(space((x, y, z) => y < 64 || wall(x, y, z)));
    const from = { x: 2, y: 80, z: 2 };
    const way = airway(map, from, { x: 202, y: 80, z: 2 });
    assert.ok(way?.reached);
    assert.ok(way.points.length >= 2, 'a bend over the wall');
    assert.ok(flown(map, from, way.points));
    assert.ok(Math.max(...way.points.map(point => point.y)) > 140);
});

test('in a cavern, the way goes through its one gap', () => {
    // Rock everywhere but two chambers joined by a gap at x 60..72, y 40..52, z -8..4.
    const chamber = (x: number, y: number, z: number) => y >= 32 && y < 64 && Math.abs(z) < 40 && (x < 60 || x >= 72);
    const gap = (x: number, y: number, z: number) => x >= 56 && x < 76 && y >= 40 && y < 52 && z >= -8 && z < 4;
    const map = new AirMap(space((x, y, z) => !(chamber(x, y, z) || gap(x, y, z)), 0, 128));
    const from = { x: 10, y: 46, z: 30 };
    const way = airway(map, from, { x: 110, y: 46, z: 30 });
    assert.ok(way?.reached);
    assert.ok(flown(map, from, way.points));
    assert.ok(way.points.some(point => point.z < 8 && point.z > -12), 'it bends through the gap');
});

test('a goal shut away gives the way to the cube nearest it, not reached', () => {
    const map = new AirMap(space((x, y) => y < 64 || (x >= 100 && x <= 140 && y <= 250)));
    const way = airway(map, { x: 2, y: 80, z: 2 }, { x: 120, y: 80, z: 2 });
    assert.ok(way);
    assert.equal(way.reached, false);
    assert.ok(way.points.length > 0);
});

test('a leg towards a far column stops over it at whatever height is free', () => {
    // A mountain stands on the goal's column: the leg ends above it.
    const map = new AirMap(space((x, y, z) => y < 64 || (Math.hypot(x - 400, z) < 30 && y < 150)));
    const way = airway(map, { x: 2, y: 80, z: 2 }, { x: 400, y: 80, z: 2 }, true);
    assert.ok(way?.reached);
    const last = way.points[way.points.length - 1]!;
    assert.ok(Math.hypot(last.x - 400, last.z - 2) < 10 && last.y > 150);
});

test('what is not loaded is taken for air', () => {
    const map = new AirMap(space((x, y) => (x > 50 ? null : y < 64)));
    const way = airway(map, { x: 2, y: 80, z: 2 }, { x: 302, y: 80, z: 2 });
    assert.ok(way?.reached);
});
