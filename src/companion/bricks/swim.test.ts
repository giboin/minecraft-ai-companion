// The fast swim of the game, in the physics the bot walks by (patches/prismarine-physics): sprinting
// through water is about twice the pace of a stroke, and a body that swims goes the way it looks.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import prismarineBlock from 'prismarine-block';
import { Vec3 } from 'vec3';
import { airToSpare, bubblesToSurface, wayUp } from './breath.ts';
import type { BrickBot } from './types.ts';

const require = createRequire(import.meta.url);
const { Physics, PlayerState } = require('prismarine-physics');

const VERSION = '1.21.6';
const data = minecraftData(VERSION);
const Block = prismarineBlock(VERSION);
const SEA_FLOOR = 40;
const SURFACE = 80;

/** A sea from the floor up to the surface, air above it. */
function sea(type: (y: number) => string = y => (y < SEA_FLOOR ? 'stone' : y < SURFACE ? 'water' : 'air')) {
    return {
        getBlock: (position: Vec3) => {
            const block = new Block(data.blocksByName[type(Math.floor(position.y))]!.id, 0, 0);
            block.position = position.floored();
            return block;
        },
    };
}

function swimmer(at: Vec3, pitch: number, controls: Record<string, boolean>) {
    const player = {
        entity: { position: at, velocity: new Vec3(0, 0, 0), onGround: false, isInWater: false, isInLava: false, isInWeb: false, isCollidedHorizontally: false, isCollidedVertically: false, elytraFlying: false, yaw: 0, pitch, effects: {} },
        jumpTicks: 0,
        jumpQueued: false,
        fireworkRocketDuration: 0,
        version: VERSION,
        inventory: { slots: [] },
    };
    const control = { forward: true, back: false, left: false, right: false, jump: false, sprint: false, sneak: false, ...controls };
    return { player, control };
}

/** Where a body ends up after `ticks` ticks of holding these keys. */
function swim(world: ReturnType<typeof sea>, at: Vec3, pitch: number, controls: Record<string, boolean>, ticks: number) {
    const physics = Physics(data, world);
    const { player, control } = swimmer(at, pitch, controls);
    const start = at.clone();
    let swimming = false;
    for (let tick = 0; tick < ticks; tick++) {
        const state = new PlayerState(player, control);
        physics.simulatePlayer(state, world).apply(player);
        swimming = (player.entity as { swimming?: boolean }).swimming === true;
    }
    return { moved: player.entity.position.minus(start), swimming };
}

const DEEP = new Vec3(0.5, 60, 0.5);

test('sprinting through water is about twice the pace of a stroke', () => {
    const stroke = swim(sea(), DEEP, 0, { jump: false }, 60);
    const sprint = swim(sea(), DEEP, 0, { sprint: true }, 60);
    // Forward is -z at yaw 0.
    assert.ok(-sprint.moved.z > 1.8 * -stroke.moved.z, `${-sprint.moved.z} against ${-stroke.moved.z}`);
    assert.ok(sprint.swimming);
});

test('a swimming body goes the way it looks, up and down included', () => {
    const up = swim(sea(), DEEP, Math.PI / 4, { sprint: true }, 30);
    assert.ok(up.moved.y > 2, `up by ${up.moved.y}`);
    const down = swim(sea(), DEEP, -Math.PI / 4, { sprint: true }, 30);
    assert.ok(down.moved.y < -2, `down by ${down.moved.y}`);
    // Not sprinting, the look changes nothing: the body only sinks slowly.
    const stroke = swim(sea(), DEEP, Math.PI / 4, {}, 30);
    assert.ok(stroke.moved.y < 0.5, `stroke moved up by ${stroke.moved.y}`);
});

test('swimming starts with the head under water', () => {
    // On the surface the eyes are in the air: sprinting is quicker, but the body does not swim.
    const afloat = swim(sea(), new Vec3(0.5, SURFACE - 1.2, 0.5), Math.PI / 4, { sprint: true }, 1);
    assert.equal(afloat.swimming, false);
});

// ---- breath ------------------------------------------------------------------------

function diver(depth: number, bar: number, food = 20, ceiling = false): BrickBot {
    const feet = SURFACE - depth - 1.62;
    const world = sea(y => (y < SEA_FLOOR ? 'stone' : y < SURFACE ? 'water' : ceiling ? 'stone' : 'air'));
    return {
        entity: { position: new Vec3(0.5, feet, 0.5) },
        oxygenLevel: bar,
        food,
        blockAt: (position: Vec3) => {
            const block = world.getBlock(position);
            return { name: block.name, boundingBox: block.boundingBox };
        },
    } as unknown as BrickBot;
}

test('the way up is measured in water above the head', () => {
    assert.equal(wayUp(diver(1, 20)), 1);
    assert.equal(wayUp(diver(10, 20)), 10);
});

test('what is left to spend is the bar less the way up, and the bar full says nothing', () => {
    assert.equal(airToSpare(diver(10, 20)), 20);
    assert.ok(airToSpare(diver(2, 12)) > airToSpare(diver(30, 12)));
    // A hungry body cannot sprint up: the same way costs more.
    assert.ok(bubblesToSurface(diver(10, 12, 3)) > bubblesToSurface(diver(10, 12, 20)));
    // Under a ceiling the way is a pocket to look for, not a column.
    assert.ok(wayUp(diver(5, 12, 20, true)) > 5);
});
