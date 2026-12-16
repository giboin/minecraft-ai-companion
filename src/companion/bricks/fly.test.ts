// The look a glider takes, tried in the physics the bot flies by: straight at the point across open sky, a rocket lit when the
// glide slows or must climb, a wall ahead flown round or over, and the parachute over the block it lands on.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import prismarineBlock from 'prismarine-block';
import { Vec3 } from 'vec3';
import { chooseLook, type SimBody, type Sky } from './fly.ts';

const require = createRequire(import.meta.url);
const { Physics, PlayerState } = require('prismarine-physics');

const VERSION = '1.21.6';
const data = minecraftData(VERSION);
const Block = prismarineBlock(VERSION);

function world(solid: (x: number, y: number, z: number) => boolean) {
    return {
        getBlock: (position: Vec3) => {
            const at = position.floored();
            const block = new Block(data.blocksByName[solid(at.x, at.y, at.z) ? 'stone' : 'air']!.id, 0, 0);
            block.position = at;
            return block;
        },
    };
}

/** A glider at `at`, going at `velocity`, wings worn, in a world where `solid` says what is rock. */
function sky(solid: (x: number, y: number, z: number) => boolean, at: Vec3, velocity: Vec3, rocket = 0): Sky {
    const blocks = world(solid);
    const physics = Physics(data, blocks);
    const slots: unknown[] = [];
    slots[6] = { name: 'elytra' };
    const player = {
        entity: { position: at, velocity, onGround: false, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: true, yaw: 0, pitch: 0, effects: {} },
        jumpTicks: 0,
        jumpQueued: false,
        fireworkRocketDuration: rocket,
        version: VERSION,
        inventory: { slots },
    };
    const keys = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false };
    return { body: () => new PlayerState(player, keys) as SimBody, step: body => physics.simulatePlayer(body, blocks) };
}

/** Where a look held for `ticks` takes the glider, and whether it hits rock on the way. */
function hold(space: Sky, look: { yaw: number; pitch: number; rocket: boolean }, ticks: number) {
    const body = space.body();
    body.yaw = look.yaw;
    body.pitch = look.pitch;
    if (look.rocket) body.fireworkRocketDuration = 20;
    let hit = false;
    for (let tick = 0; tick < ticks; tick++) {
        space.step(body);
        hit ||= body.isCollidedHorizontally || body.onGround;
    }
    return { at: body.pos, hit };
}

const open = () => false;
const NORTH = new Vec3(0, 0, -1.5);

test('across open sky, the look is at the point, and no rocket burns while the glide keeps its pace', () => {
    const look = chooseLook(sky(open, new Vec3(0.5, 100, 0.5), NORTH), { aim: { x: 0.5, y: 100, z: -300 }, landing: null, canRocket: true });
    assert.ok(Math.abs(look.yaw) < 0.01, `north is yaw 0, got ${look.yaw}`);
    assert.equal(look.rocket, false);
});

test('a glide that slowed, or a point high above, lights a rocket; without one carried, the look stays level', () => {
    const slow = chooseLook(sky(open, new Vec3(0.5, 100, 0.5), new Vec3(0, 0, -0.5)), { aim: { x: 0.5, y: 100, z: -300 }, landing: null, canRocket: true });
    assert.equal(slow.rocket, true);
    const climb = chooseLook(sky(open, new Vec3(0.5, 100, 0.5), NORTH), { aim: { x: 0.5, y: 160, z: -100 }, landing: null, canRocket: true });
    assert.equal(climb.rocket, true);
    assert.ok(climb.pitch > 0.3);
    const dry = chooseLook(sky(open, new Vec3(0.5, 100, 0.5), NORTH), { aim: { x: 0.5, y: 160, z: -100 }, landing: null, canRocket: false });
    assert.equal(dry.rocket, false);
    assert.ok(dry.pitch <= 0);
});

test('a wall ahead is flown round or over, never into', () => {
    // A wall across the way, 25 blocks north, from the ground to 110.
    const wall = (x: number, y: number, z: number) => z <= -25 && z >= -28 && y <= 110 && Math.abs(x) < 60;
    const space = sky(wall, new Vec3(0.5, 100, 0.5), NORTH);
    const look = chooseLook(space, { aim: { x: 0.5, y: 100, z: -300 }, landing: null, canRocket: true });
    assert.equal(hold(space, look, 30).hit, false);
});

test('near the block to land on, the body sinks under its parachute, softer close to the ground', () => {
    const landing = { x: 10, y: 63, z: -10 };
    const high = chooseLook(sky(open, new Vec3(0.5, 100, 0.5), NORTH), { aim: { x: 10.5, y: 64, z: -9.5 }, landing, canRocket: true });
    const low = chooseLook(sky(open, new Vec3(0.5, 68, 0.5), NORTH), { aim: { x: 10.5, y: 64, z: -9.5 }, landing, canRocket: true });
    assert.equal(high.rocket, false);
    assert.ok(high.pitch > low.pitch && low.pitch > 0);
    // Turned towards the block: north-east of the body, so between north (0) and east (-pi/2).
    assert.ok(high.yaw < 0 && high.yaw > -Math.PI / 2);
});
