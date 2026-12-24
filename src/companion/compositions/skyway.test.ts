import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { bridgeAnchor } from './skyway.ts';

test('a bridge no column holds is taken up from the floor it was laid off, the nearest one: the walkway at the top of a ladder', () => {
    // A bridge at y 101 from z 391 to 398, an elbow to x 400; the walkway it was laid off at z 390, x 396 to 404.
    const bridge = new Set(['402,391', '402,392', '402,393', '402,394', '402,395', '401,395', '400,395']);
    const walkway = (at: Vec3) => at.y === 101 && at.z === 390 && at.x >= 396 && at.x <= 404;
    const ours = (at: Vec3) => at.y === 101 && bridge.has(`${at.x},${at.z}`);
    assert.deepEqual(bridgeAnchor(new Vec3(400, 101, 395), ours, walkway, new Vec3(400, 60, 400)), new Vec3(402, 101, 390));
    // Nothing beside it to stand on: none.
    assert.equal(bridgeAnchor(new Vec3(400, 101, 395), ours, () => false, new Vec3(400, 60, 400)), null);
});
