// The rules of caution against a stub of the game: what each refuses, what it lets through,
// and that it holds whoever asks. What the game then really does is only seen in a live world.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { installHands, permitted, Refused, refusals } from './hands.ts';
import { belongings, icecap, breachesOf, walkPropsOf, breakingOut, building, BURROW, CLEARING, DESCENT, enforceCaution, HAZARD, keepOwnBlocks, PORTAL, SPAWNER } from './rules.ts';
import type { BrickBot } from './types.ts';

enforceCaution();

/** What each block does to light, as the game data has it: the rules read light worked out from the blocks. */
const OPTICS = Object.fromEntries(Object.values(minecraftData('1.21.6').blocksByName).map(({ name, emitLight, filterLight }) => [name, { emitLight, filterLight }]));

const EMPTY = new Set(['air', 'cave_air', 'water', 'lava', 'torch', 'rail']);

/** A bot standing at 0,64,0 on stone, in a world of air unless said otherwise. */
function world(blocks: Record<string, string> = {}) {
    const calls: string[] = [];
    const map = new Map(Object.entries({ '0,63,0': 'stone', ...blocks }));
    // The light the chunk came with: nothing may read it. Only `sky` shapes the world, as rock overhead.
    const light = { block: 0, sky: 15 };
    const keyOf = (p: Vec3) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
    const blockAt = (p: Vec3) => {
        // "water:7": a block with a level, the end of a stream.
        // No sky light: rock overhead, well above anything a test puts down.
        const [name = 'air', level] = (map.get(keyOf(p)) ?? (light.sky === 0 && p.y >= 70 ? 'stone' : 'air')).split(':');
        const properties = level === undefined ? {} : { level: Number(level) };
        return { name, position: p.floored(), boundingBox: EMPTY.has(name) ? 'empty' : 'block', shapes: EMPTY.has(name) ? [] : [[0, 0, 0, 1, 1, 1]], light: light.block, skyLight: light.sky, getProperties: () => properties };
    };
    const items: { name: string; count: number }[] = [];
    const refusedByGame = new Set<string>();
    const bot = {
        interrupt_code: false,
        output: '',
        entity: { position: new Vec3(0.5, 64, 0.5), onGround: true, isInWater: false },
        heldItem: null as { name: string } | null,
        registry: { blocksByName: { ...OPTICS, stone: { id: 1, boundingBox: 'block' }, cobblestone: { id: 2, boundingBox: 'block' }, torch: { id: 3, boundingBox: 'empty', emitLight: 14 }, tnt: { id: 4, boundingBox: 'block' }, magma_block: { id: 5 }, cactus: { id: 6 }, end_portal: { id: 7, boundingBox: 'empty' } } },
        inventory: { items: () => items },
        blockAt,
        /** The blocks of the map of these kinds near a point, as the game's search finds them. */
        findBlocks: ({ matching, maxDistance, point }: { matching: number[]; maxDistance: number; point: Vec3 }) => {
            const ids: Record<string, number> = { stone: 1, cobblestone: 2, torch: 3, tnt: 4 };
            return [...map.entries()]
                .filter(([, name]) => matching.includes(ids[name] ?? -1))
                .map(([key]) => new Vec3(...(key.split(',').map(Number) as [number, number, number])))
                .filter(position => position.distanceTo(point) <= maxDistance);
        },
        equip: async (stack: { name: string }) => {
            bot.heldItem = stack;
        },
        dig: async (block: { name: string; position: Vec3 }) => {
            calls.push(`dig ${block.name}`);
            map.set(keyOf(block.position), 'air');
        },
        placeBlock: async (against: { position: Vec3 }, face: Vec3) => {
            calls.push(`place ${bot.heldItem?.name}`);
            // The game settles some placements without the block (the bot stood in the cell): nothing comes.
            if (!refusedByGame.has(keyOf(against.position.plus(face)))) map.set(keyOf(against.position.plus(face)), bot.heldItem?.name ?? 'air');
        },
        activateBlock: async (block: { name: string }) => void calls.push(`activate ${block.name}`),
        activateItem: () => void calls.push(`use ${bot.heldItem?.name}`),
        attack: (entity: { name?: string }) => void calls.push(`attack ${entity.name}`),
        pathfinder: {
            goal: 'somewhere' as string | null,
            setGoal(goal: null) {
                this.goal = goal;
            },
            setMovements() {},
        },
    };
    const typed = bot as unknown as BrickBot & typeof bot;
    installHands(typed);
    const at = (x: number, y: number, z: number) => blockAt(new Vec3(x, y, z));
    /** Dig a block and say which rule refused, or null when it went through. */
    const dig = async (x: number, y: number, z: number): Promise<string | null> => {
        try {
            // From an arm's length away when it is further than that: the walk up to a block is not what these are about.
            const stood = typed.entity.position;
            if (Math.hypot(x + 0.5 - stood.x, z + 0.5 - stood.z) > 4) typed.entity.position = new Vec3(x - 1.5, stood.y, z + 0.5);
            try {
                await typed.dig(at(x, y, z) as never);
            } finally {
                typed.entity.position = stood;
            }
            return null;
        } catch (err) {
            assert.ok(err instanceof Refused, String(err));
            return err.message;
        }
    };
    const place = async (item: string, against: [number, number, number], face: [number, number, number]): Promise<string | null> => {
        bot.heldItem = { name: item };
        try {
            await typed.placeBlock(at(...against) as never, new Vec3(...face));
            return null;
        } catch (err) {
            assert.ok(err instanceof Refused, String(err));
            return err.message;
        }
    };
    /** Take something in hand. */
    const hold = (name: string) => {
        bot.heldItem = { name };
    };
    return { bot: typed, calls, map, items, light, dig, place, at, hold, refusedByGame };
}

test('footing: the block stood on is not dug, the ones around it are', async () => {
    const { dig, bot, calls } = world({ '1,63,0': 'stone', '1,62,0': 'stone', '0,62,0': 'stone', '0,61,0': 'stone' });
    assert.equal(await dig(0, 63, 0), 'footing: I am standing on that stone');
    assert.equal(await dig(1, 63, 0), null);
    // Deeper in the same column is not the block that carries the bot.
    assert.equal(await dig(0, 62, 0), null);
    // In the air (falling, swimming) nothing is stood on.
    bot.entity.onGround = false;
    assert.equal(await dig(0, 63, 0), null);
    assert.deepEqual(calls, ['dig stone', 'dig stone', 'dig stone']);
});

test('flood: lava above, beside or under a block keeps it in place, unless water touches the block too', async () => {
    assert.equal(await world({ '3,64,0': 'stone', '4,64,0': 'lava' }).dig(3, 64, 0), 'flood: there is lava behind that stone');
    assert.equal(await world({ '3,64,0': 'stone', '3,65,0': 'lava' }).dig(3, 64, 0), 'flood: there is lava behind that stone');
    // Under it: what is mined, and maybe the bot, would fall in.
    assert.equal(await world({ '3,64,0': 'stone', '3,63,0': 'lava' }).dig(3, 64, 0), 'flood: there is lava under that stone');
    // Water beside it gets into the gap first: how a lake of lava is quenched and its obsidian mined.
    assert.equal(await world({ '3,64,0': 'obsidian', '4,64,0': 'lava', '2,64,0': 'water' }).dig(3, 64, 0), null);
    assert.equal(await world({ '3,64,0': 'obsidian', '3,63,0': 'lava', '3,64,1': 'water' }).dig(3, 64, 0), null);
    // The spent end of a stream, seven blocks from its source, runs into no gap: no help.
    assert.equal(await world({ '3,64,0': 'obsidian', '3,63,0': 'lava', '3,64,1': 'water:7' }).dig(3, 64, 0), 'flood: there is lava under that obsidian');
    // Obsidian with no lava about (the frame of a portal taken down): mined like any block.
    assert.equal(await world({ '3,64,0': 'obsidian', '3,65,0': 'nether_portal', '4,64,0': 'obsidian' }).dig(3, 64, 0), null);
});

test('flood: water is only kept out when it would pour down from above the feet', async () => {
    // At feet level, water beside the block: a wet floor, nothing more.
    assert.equal(await world({ '3,64,0': 'stone', '4,64,0': 'water' }).dig(3, 64, 0), null);
    // Higher than the feet: it comes down on the bot.
    assert.equal(await world({ '3,65,0': 'stone', '4,65,0': 'water' }).dig(3, 65, 0), 'flood: there is water behind that stone, above me');
    assert.equal(await world({ '3,65,0': 'stone', '3,66,0': 'water' }).dig(3, 65, 0), 'flood: there is water behind that stone, above me');
    // A torch holds no water back (what reaches it washes it away): taken back from a farm's wet room, it lets nothing in.
    assert.equal(await world({ '3,65,0': 'torch', '4,65,0': 'water' }).dig(3, 65, 0), null);
    // Already swimming: water is not news.
    const wet = world({ '3,65,0': 'stone', '3,66,0': 'water' });
    wet.bot.entity.isInWater = true;
    assert.equal(await wet.dig(3, 65, 0), null);
});

test('cave-in: nothing is dug overhead under sand or gravel', async () => {
    assert.equal(await world({ '0,66,0': 'stone', '0,67,0': 'gravel' }).dig(0, 66, 0), 'cave-in: gravel would come down on me');
    assert.equal(await world({ '0,66,0': 'stone', '0,67,0': 'red_sand' }).dig(0, 66, 0), 'cave-in: red_sand would come down on me');
    // Not over the bot: it falls beside it.
    assert.equal(await world({ '2,66,0': 'stone', '2,67,0': 'gravel' }).dig(2, 66, 0), null);
    // Stone above stays where it is.
    assert.equal(await world({ '0,66,0': 'stone', '0,67,0': 'stone' }).dig(0, 66, 0), null);
});

test('settle: a dig under gravel ends once the gravel has come down, any other at once', async () => {
    const { bot, map, dig } = world({ '1,64,0': 'stone', '1,65,0': 'gravel', '1,66,0': 'gravel', '2,64,0': 'stone', '2,65,0': 'stone' });
    // The game as it goes, a tick at a time: the gravel over the hole turns into a body that falls, then lands in the hole.
    const entities: Record<number, { name: string; position: Vec3 }> = {};
    let ticks = 0;
    const game = [
        () => {
            map.set('1,65,0', 'air');
            entities[1] = { name: 'falling_block', position: new Vec3(1.5, 65, 0.5) };
        },
        () => void (entities[1]!.position = new Vec3(1.5, 64.6, 0.5)),
        () => {
            delete entities[1];
            map.set('1,64,0', 'gravel');
            // The one above it comes down in turn, onto the first.
            map.set('1,66,0', 'air');
            map.set('1,65,0', 'gravel');
        },
    ];
    Object.assign(bot, {
        entities,
        waitForTicks: async (n: number) => {
            for (let i = 0; i < n; i++) game[ticks++]?.();
        },
    });
    assert.equal(await dig(1, 64, 0), null);
    assert.equal(map.get('1,64,0'), 'gravel');
    assert.equal(ticks, 3);
    // Stone over the hole: nothing to wait for.
    assert.equal(await dig(2, 64, 0), null);
    assert.equal(ticks, 3);
});

test("belongings: a chest, a bed, a door are left alone, except the bot's own", async () => {
    const { dig, place } = world({ '3,64,0': 'chest', '4,64,0': 'red_bed', '5,64,0': 'oak_door', '6,64,0': 'cobblestone', '2,63,2': 'stone' });
    assert.equal(await dig(3, 64, 0), 'belongings: that chest is not mine to break');
    assert.equal(await dig(4, 64, 0), 'belongings: that red_bed is not mine to break');
    assert.equal(await dig(5, 64, 0), 'belongings: that oak_door is not mine to break');
    assert.equal(await dig(6, 64, 0), null);
    // A crafting table the bot puts down is taken back freely; once taken back, the spot is nobody's.
    assert.equal(await place('crafting_table', [2, 63, 2], [0, 1, 0]), null);
    assert.equal(await dig(2, 64, 2), null);
});

test('spawners: a spawner is broken only by a dig meant for it', async () => {
    const { dig, bot } = world({ '3,64,0': 'spawner', '4,64,0': 'trial_spawner' });
    assert.equal(await dig(3, 64, 0), 'spawners: that spawner cannot be put back once broken');
    assert.equal(await dig(4, 64, 0), 'spawners: that trial_spawner cannot be put back once broken');
    assert.equal(await permitted(bot, SPAWNER, () => dig(3, 64, 0)), null);
});

test('belongings: what the bot put down stays its own after a restart', async () => {
    const { dig, place, bot } = world({ '3,64,0': 'crafting_table', '2,63,2': 'stone' });
    const kept: string[][] = [];
    keepOwnBlocks(bot, { load: () => ['3,64,0'], save: keys => void kept.push([...keys]) });
    assert.equal(await dig(3, 64, 0), null);
    assert.deepEqual(kept.at(-1), []);
    assert.equal(await place('crafting_table', [2, 63, 2], [0, 1, 0]), null);
    assert.deepEqual(kept.at(-1), ['2,64,2']);
});

test('work: a walk goes round what the bot built, and breaks what a walk of its own put up', async () => {
    const { place, bot, at } = world({ '2,63,2': 'stone', '3,63,2': 'stone' });
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [], exclusionAreasBreak: [] as ((block: unknown) => number)[] };
    bot.pathfinder.setMovements(movements as never);
    const cost = (x: number, y: number, z: number) => movements.exclusionAreasBreak.reduce((sum, rule) => sum + rule(at(x, y, z)), 0);
    // A repeater of a farm's circuit, put down on purpose: its walks broke it on the way to the lights and the water.
    assert.equal(await place('repeater', [2, 63, 2], [0, 1, 0]), null);
    assert.equal(cost(2, 64, 2), 1000);
    // A block the path-finder stood up to climb on is the walk's own to break.
    const asWalk = new Function('place', 'return place("cobblestone", [3, 63, 2], [0, 1, 0]);\n//# sourceURL=node_modules/mineflayer-pathfinder/index.js') as (put: typeof place) => Promise<string | null>;
    assert.equal(await asWalk(place), null);
    assert.equal(cost(3, 64, 2), 0);
});

test("belongings: a walk through the walls goes round a dispenser that is nobody's to break", () => {
    const { bot, at } = world({ '2,63,2': 'dispenser', '9,63,9': 'stone' });
    // The rule alone: others price the rock of this world for their own reasons.
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [], exclusionAreasBreak: [] as ((block: unknown) => number)[] };
    belongings.movements?.(bot, movements as never);
    const cost = (x: number, y: number, z: number) => movements.exclusionAreasBreak.reduce((sum, rule) => sum + rule(at(x, y, z)), 0);
    assert.ok(cost(2, 63, 2) >= 1000);
    assert.equal(cost(9, 63, 9), 0);
});

test('icecap: water under ice is dear to a walk, open water is not, and a body out of breath goes either way', () => {
    const { bot, at } = world({ '2,63,2': 'water', '2,64,2': 'water', '2,65,2': 'ice', '5,63,5': 'water', '5,64,5': 'water' });
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [] as ((block: unknown) => number)[], exclusionAreasPlace: [], exclusionAreasBreak: [] };
    icecap.movements?.(bot, movements as never);
    const cost = (x: number, y: number, z: number) => movements.exclusionAreasStep.reduce((sum, rule) => sum + rule(at(x, y, z)), 0);
    assert.ok(cost(2, 63, 2) > 0);
    assert.equal(cost(5, 63, 5), 0);
    breakingOut.add(movements);
    assert.equal(cost(2, 63, 2), 0);
});

test('work: the rock of a pattern\'s site is dear to a walk, what the build digs is not', () => {
    const { bot, at } = world({ '2,63,2': 'stone', '2,62,2': 'stone', '9,63,9': 'stone', '9,62,9': 'stone', '3,63,2': 'stone', '3,62,2': 'stone' });
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [], exclusionAreasBreak: [] as ((block: unknown) => number)[] };
    bot.pathfinder.setMovements(movements as never);
    const cost = (x: number, y: number, z: number) => movements.exclusionAreasBreak.reduce((sum, rule) => sum + rule(at(x, y, z)), 0);
    const [inside, outside, dug] = [cost(2, 63, 2), cost(9, 63, 9), cost(3, 63, 2)];
    building(bot, [{ x: 3, y: 63, z: 2, block: 'air' }], { min: { x: 0, y: 60, z: 0 }, max: { x: 5, y: 66, z: 5 } });
    // A walk of a farm's circuit dug through the rock round its pit, and its mobs came down among the repeaters.
    assert.equal(cost(2, 63, 2) - inside, 40);
    assert.equal(cost(9, 63, 9) - outside, 0);
    assert.equal(cost(3, 63, 2) - dug, 0);
    building(bot, null);
    // Once the farm stands, a walk to its spawner's torches dug from the kill spot to the pit, and the mobs came out on the bot:
    // as dear as before, under what the path-finder drops (100 a move): shut in a pocket of it, the bot found no way out.
    assert.equal(cost(2, 63, 2) - inside, 40);
    assert.equal(cost(3, 63, 2) - dug, 40);
});

test('work: the sites of the patterns built are kept, and gone round after a restart', () => {
    const site = { min: { x: 0, y: 60, z: 0 }, max: { x: 5, y: 66, z: 5 } };
    const saved: unknown[] = [];
    const first = world({ '2,63,2': 'stone' });
    keepOwnBlocks(first.bot, { load: () => [], save: () => {}, loadSites: () => [], saveSites: sites => void saved.push(sites) });
    building(first.bot, [{ x: 3, y: 63, z: 2, block: 'air' }], site);
    building(first.bot, [{ x: 3, y: 64, z: 2, block: 'air' }], site);
    // Remembered with the cells its builds dug: its ways.
    assert.deepEqual(saved, [[{ ...site, open: ['3,63,2'] }], [{ ...site, open: ['3,63,2', '3,64,2'] }]]);
    const { bot, at } = world({ '2,63,2': 'stone' });
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [], exclusionAreasBreak: [] as ((block: unknown) => number)[] };
    bot.pathfinder.setMovements(movements as never);
    const cost = () => movements.exclusionAreasBreak.reduce((sum, rule) => sum + rule(at(2, 63, 2)), 0);
    const before = cost();
    keepOwnBlocks(bot, { load: () => [], save: () => {}, loadSites: () => [site] });
    assert.equal(cost() - before, 40);
});

test('work: the rock of a site a walk digs through is kept to be shut, what a gesture digs is not', async () => {
    const { bot, dig, place } = world({ '2,64,2': 'stone', '3,64,2': 'stone', '9,64,9': 'stone', '3,63,3': 'stone' });
    building(bot, [{ x: 4, y: 64, z: 2, block: 'air' }], { min: { x: 0, y: 60, z: 0 }, max: { x: 5, y: 66, z: 5 } });
    building(bot, null);
    const asWalk = new Function('dig', 'return dig(2, 64, 2);\n//# sourceURL=node_modules/mineflayer-pathfinder/index.js') as (d: typeof dig) => Promise<string | null>;
    assert.equal(await asWalk(dig), null);
    assert.equal(await dig(3, 64, 2), null);
    assert.equal(await (new Function('dig', 'return dig(9, 64, 9);\n//# sourceURL=node_modules/mineflayer-pathfinder/index.js') as typeof asWalk)(dig), null);
    // A walk of a farm's lights opened its pit onto the room of its circuit.
    assert.deepEqual([...breachesOf(bot)], [['2,64,2', 'stone']]);
    // A step a walk put up, and a walk took down: no rock of the site. Shut again, it went back into a farm's stairs.
    const walk = <T>(body: string) => new Function('place', 'dig', `return ${body};\n//# sourceURL=node_modules/mineflayer-pathfinder/index.js`) as (p: typeof place, d: typeof dig) => Promise<T>;
    assert.equal(await walk<string | null>('place("cobblestone", [3, 63, 3], [0, 1, 0])')(place, dig), null);
    assert.equal(await walk<string | null>('dig(3, 64, 3)')(place, dig), null);
    assert.deepEqual([...breachesOf(bot)].map(([at]) => at), ['2,64,2']);
});

test('work: what a walk put up in the ways of a site is a prop to take down, what it put up in the rock is not', async () => {
    const { bot, place } = world({ '4,63,2': 'stone', '1,63,1': 'stone' });
    building(bot, [{ x: 4, y: 64, z: 2, block: 'air' }], { min: { x: 0, y: 60, z: 0 }, max: { x: 5, y: 66, z: 5 } });
    building(bot, null);
    const walk = new Function('place', 'return Promise.all([place("cobblestone", [4, 63, 2], [0, 1, 0]), place("cobblestone", [1, 63, 1], [0, 1, 0])]);\n//# sourceURL=node_modules/mineflayer-pathfinder/index.js') as (p: typeof place) => Promise<unknown>;
    await walk(place);
    // In a farm's stairs, dug by its build: taken down. In a tunnel a walk cut and shut: dug out, the walks to it cut the shaft.
    assert.deepEqual(walkPropsOf(bot).map(at => `${at.x},${at.y},${at.z}`), ['4,64,2']);
});

test('work: what a walk put up out in the open in a site\'s box is a prop too: the corridor of an enderman farm', async () => {
    const { bot, place } = world({ '2,63,2': 'end_stone_bricks' });
    keepOwnBlocks(bot, { load: () => ['2,63,2'], save: () => {} });
    building(bot, [{ x: 0, y: 63, z: 0, block: 'end_stone_bricks' }], { min: { x: 0, y: 60, z: 0 }, max: { x: 5, y: 66, z: 5 } });
    building(bot, null);
    const walk = new Function('place', 'return place("cobblestone", [2, 63, 2], [0, 1, 0]);\n//# sourceURL=node_modules/mineflayer-pathfinder/index.js') as (p: typeof place) => Promise<unknown>;
    await walk(place);
    assert.deepEqual(walkPropsOf(bot).map(at => `${at.x},${at.y},${at.z}`), ['2,64,2']);
});

test('belongings: a placement the game did not carry out leaves the bot owning nothing there', async () => {
    const { place, bot, refusedByGame } = world({ '2,63,2': 'stone', '3,63,2': 'stone' });
    const kept: string[][] = [];
    keepOwnBlocks(bot, { load: () => [], save: keys => void kept.push([...keys]) });
    refusedByGame.add('2,64,2');
    assert.equal(await place('cobblestone', [2, 63, 2], [0, 1, 0]), null);
    assert.deepEqual(kept, []);
    assert.equal(await place('cobblestone', [3, 63, 2], [0, 1, 0]), null);
    assert.deepEqual(kept.at(-1), ['3,64,2']);
});

test('body: no solid block where the bot stands, a torch is fine, and climbing by jumping still works', async () => {
    const { place, bot } = world({ '1,64,0': 'stone' });
    assert.equal(await place('cobblestone', [0, 63, 0], [0, 1, 0]), 'body: I am standing where that cobblestone would go');
    // The head: against the wall beside it.
    assert.equal(await place('cobblestone', [1, 65, 0], [-1, 0, 0]), 'body: I am standing where that cobblestone would go');
    assert.equal(await place('torch', [0, 63, 0], [0, 1, 0]), null);
    // Beside the bot.
    assert.equal(await place('cobblestone', [1, 64, 0], [0, 1, 0]), null);
    // Jumping to put a block under oneself: not standing, so the feet do not count.
    bot.entity.onGround = false;
    bot.entity.position = new Vec3(0.5, 64.4, 0.5);
    assert.equal(await place('cobblestone', [0, 63, 0], [0, 1, 0]), null);
});

test('kindling: nothing that burns is put down within reach of lava or of a fire', async () => {
    // Lava two blocks away at the same level, then three blocks below: both set it alight.
    assert.equal(await world({ '3,63,0': 'stone', '5,64,0': 'lava' }).place('oak_planks', [3, 63, 0], [0, 1, 0]), 'kindling: oak_planks burns, and there is lava right by');
    assert.equal(await world({ '3,63,0': 'stone', '3,61,1': 'lava' }).place('white_wool', [3, 63, 0], [0, 1, 0]), 'kindling: white_wool burns, and there is lava right by');
    assert.equal(await world({ '3,63,0': 'stone', '4,64,0': 'fire' }).place('birch_fence', [3, 63, 0], [0, 1, 0]), 'kindling: birch_fence burns, and there is fire right by');
    // Further off, it is safe.
    assert.equal(await world({ '3,63,0': 'stone', '6,64,0': 'lava' }).place('oak_planks', [3, 63, 0], [0, 1, 0]), null);
    assert.equal(await world({ '3,63,0': 'stone', '3,60,0': 'lava' }).place('oak_planks', [3, 63, 0], [0, 1, 0]), null);
    // Stone does not burn, and neither do the woods of the nether.
    assert.equal(await world({ '3,63,0': 'stone', '4,64,0': 'lava' }).place('cobblestone', [3, 63, 0], [0, 1, 0]), null);
    assert.equal(await world({ '3,63,0': 'stone', '4,64,0': 'lava' }).place('crimson_planks', [3, 63, 0], [0, 1, 0]), null);
});

test('field: nothing goes down on tilled earth but the seed sown there', async () => {
    assert.equal(await world({ '3,63,0': 'farmland' }).place('crafting_table', [3, 63, 0], [0, 1, 0]), 'field: that is a field, no place for crafting_table');
    assert.equal(await world({ '3,63,0': 'farmland' }).place('wheat_seeds', [3, 63, 0], [0, 1, 0]), null);
    // Beside a plant, against the dirt it stands on: the cell holds the plant.
    assert.equal(await world({ '3,63,0': 'dirt', '3,64,0': 'sugar_cane', '4,64,0': 'stone' }).place('crafting_table', [4, 64, 0], [-1, 0, 0]), 'field: that is a field, no place for crafting_table');
    // Nor in the water that keeps it moist: no bridge across a field.
    assert.equal(await world({ '3,62,0': 'dirt', '3,63,0': 'water', '4,63,0': 'farmland' }).place('dirt', [3, 62, 0], [0, 1, 0]), 'field: that water keeps a field moist, no place for dirt');
    // Even before the earth right beside it is tilled: the field is what it waters.
    assert.equal(await world({ '3,62,0': 'dirt', '3,63,0': 'water', '6,63,2': 'farmland' }).place('dirt', [3, 62, 0], [0, 1, 0]), 'field: that water keeps a field moist, no place for dirt');
    // Plain ground next to a field is fine.
    assert.equal(await world({ '3,63,0': 'grass_block', '4,63,0': 'farmland' }).place('crafting_table', [3, 63, 0], [0, 1, 0]), null);
});

test('field: no bridge across a pond of kelp the bot sowed, kelp still goes in, and the sea is crossed', async () => {
    const pond = () => {
        const made = world({ '3,62,0': 'dirt', '3,63,0': 'water', '4,63,0': 'kelp', '4,62,0': 'dirt' });
        keepOwnBlocks(made.bot, { load: () => ['4,63,0'], save: () => {} });
        return made;
    };
    assert.equal(await pond().place('dirt', [3, 62, 0], [0, 1, 0]), 'field: that water keeps a field moist, no place for dirt');
    assert.equal(await pond().place('kelp', [3, 62, 0], [0, 1, 0]), null);
    // Nor is its floor dug from under the kelp: it would come off.
    assert.equal(await pond().dig(4, 62, 0), 'field: that dirt holds up the kelp I sowed');
    // Before any kelp: the water it poured, as far as that runs.
    const poured = world({ '3,62,0': 'dirt', '3,63,0': 'water', '9,63,0': 'water' });
    keepOwnBlocks(poured.bot, { load: () => ['9,63,0'], save: () => {} });
    assert.equal(await poured.place('dirt', [3, 62, 0], [0, 1, 0]), 'field: that water keeps a field moist, no place for dirt');
    // The sea's kelp: nobody's pond.
    assert.equal(await world({ '4,62,0': 'dirt', '4,63,0': 'kelp' }).dig(4, 62, 0), null);
    assert.equal(await world({ '3,62,0': 'dirt', '3,63,0': 'water', '4,63,0': 'kelp' }).place('dirt', [3, 62, 0], [0, 1, 0]), null);
});

test('allies: a blow at a player or a villager does not land, and the brick can tell', () => {
    const { bot, calls } = world();
    bot.attack({ name: 'zombie', type: 'hostile', position: new Vec3(1, 64, 0) } as never);
    bot.attack({ name: 'player', type: 'player', username: 'louis', position: new Vec3(1, 64, 0) } as never);
    bot.attack({ name: 'villager', type: 'mob', position: new Vec3(1, 64, 0) } as never);
    bot.attack({ name: 'wolf', type: 'animal', position: new Vec3(1, 64, 0) } as never);
    assert.deepEqual(calls, ['attack zombie']);
    assert.equal(refusals(bot).count, 3);
    assert.equal(refusals(bot).last?.message, 'allies: a wolf is not to be hurt');
});

test('sweep: a sword is not swung where its sweep would catch a calm enderman or a player; an angry one, an axe or a blow from a jump is no matter', () => {
    const { bot, calls, hold } = world();
    const creature = (id: number, name: string, x: number, extra: object = {}) => ({ id, name, type: name === 'player' ? 'player' : 'hostile', position: new Vec3(x, 64, 0.5), width: 0.6, height: name === 'enderman' ? 2.9 : 1.8, ...extra });
    const zombie = creature(1, 'zombie', 2);
    const entities: Record<number, object> = { 1: zombie, 2: creature(2, 'enderman', 3) };
    Object.assign(bot, { entities, getControlState: () => false });
    hold('diamond_sword');
    bot.attack(zombie as never);
    assert.equal(refusals(bot).last?.message, 'sweep: the sweep of the sword would catch a calm enderman');
    // An axe does not sweep, nor a sword in the air.
    hold('diamond_axe');
    bot.attack(zombie as never);
    hold('diamond_sword');
    bot.entity.onGround = false;
    bot.attack(zombie as never);
    bot.entity.onGround = true;
    // Struck already, it is an enemy: the sweep may catch it.
    hold('diamond_sword');
    entities[2] = creature(2, 'enderman', 3, { angryUntil: Date.now() + 10_000 });
    bot.attack(zombie as never);
    // Two blocks past the zombie, it is out of the sweep's box.
    entities[2] = creature(2, 'enderman', 4.5);
    bot.attack(zombie as never);
    // Nor is a player ever caught by it.
    entities[2] = creature(2, 'player', 2.8, { username: 'louis' });
    bot.attack(zombie as never);
    assert.equal(refusals(bot).last?.message, 'sweep: the sweep of the sword would catch louis');
    assert.deepEqual(calls, ['attack zombie', 'attack zombie', 'attack zombie', 'attack zombie']);
});

test('hazard: fire, lava and explosives only when it was asked for', async () => {
    const { bot, place, calls, at, hold } = world({ '2,63,0': 'obsidian' });
    assert.equal(await place('tnt', [2, 63, 0], [0, 1, 0]), 'hazard: tnt is only used when it was asked for');
    hold('flint_and_steel');
    await assert.rejects(bot.activateBlock(at(2, 63, 0) as never), /hazard: flint_and_steel is only used when it was asked for/);
    hold('lava_bucket');
    bot.activateItem();
    assert.deepEqual(calls, []);
    // The same, as part of a gesture that was asked for.
    await permitted(bot, HAZARD, async () => {
        bot.activateItem();
        hold('flint_and_steel');
        await bot.activateBlock(at(2, 63, 0) as never);
    });
    assert.deepEqual(calls, ['use lava_bucket', 'activate obsidian']);
    // And refused again once it is over; a bucket of water was never the question.
    hold('water_bucket');
    bot.activateItem();
    hold('lava_bucket');
    bot.activateItem();
    assert.deepEqual(calls, ['use lava_bucket', 'activate obsidian', 'use water_bucket']);
});

test('careful walk: short drops, no leap into water, no jump over a gap, nothing that burns underfoot', () => {
    const { bot } = world();
    const movements = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    // (No list of steps to keep off: the rule about tilled earth has nothing to add itself to, and says nothing.)
    bot.pathfinder.setMovements(movements as never);
    // A cactus is also something that grows: the way never goes through one by breaking it.
    assert.deepEqual({ ...movements, blocksToAvoid: [...movements.blocksToAvoid], blocksCantBreak: [...movements.blocksCantBreak] }, { maxDropDown: 3, infiniteLiquidDropdownDistance: false, allowParkour: false, blocksToAvoid: [5, 6, 7], blocksCantBreak: [6] });
    // Stricter rules than these are left as they are.
    const strict = { maxDropDown: 1, infiniteLiquidDropdownDistance: false, allowParkour: false, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    bot.pathfinder.setMovements(strict as never);
    assert.equal(strict.maxDropDown, 1);
});

test('portals: no walk steps into one but the walk that goes through it', async () => {
    const { bot } = world();
    const walk = () => ({ blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() });
    const anyWalk = walk();
    bot.pathfinder.setMovements(anyWalk as never);
    assert.ok(anyWalk.blocksToAvoid.has(7));
    const through = walk();
    await permitted(bot, PORTAL, async () => bot.pathfinder.setMovements(through as never));
    assert.ok(!through.blocksToAvoid.has(7));
});

test('thrift: a block put down to step on costs more than a step, whoever hands over the rules', () => {
    const { bot } = world();
    const movements = { placeCost: 1, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    bot.pathfinder.setMovements(movements as never);
    assert.equal(movements.placeCost, 4);
    // A walk that already counts it dearer is left as it is.
    const dearer = { placeCost: 9, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    bot.pathfinder.setMovements(dearer as never);
    assert.equal(dearer.placeCost, 9);
});

test('afloat: a block put into the water or onto it costs a way more than wading there', () => {
    const { bot, at } = world({ '2,63,0': 'water', '2,62,0': 'dirt', '4,63,0': 'dirt' });
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [] as ((block: unknown) => number)[] };
    bot.pathfinder.setMovements(movements as never);
    const cost = (x: number, y: number, z: number) => movements.exclusionAreasPlace.reduce((sum, place) => sum + place(at(x, y, z)), 0);
    // The cell of water filled in to hop onto, and the cell above it, walked over a block laid on the water.
    assert.equal(cost(2, 63, 0), 40);
    assert.equal(cost(2, 64, 0), 40);
    // On dry ground a block is put down as before.
    assert.equal(cost(4, 64, 0), 0);
    // The same rules handed over again are not charged twice.
    bot.pathfinder.setMovements(movements as never);
    assert.equal(cost(2, 63, 0), 40);
});

test('afloat: the way is not dug where water would follow, except out of the water to breathe', () => {
    const { bot } = world({ '2,63,0': 'water', '2,62,0': 'sand', '5,63,0': 'stone' });
    const moves = [
        { x: 2, y: 62, z: 0, toBreak: [new Vec3(2, 62, 0)], toPlace: [] },
        { x: 5, y: 63, z: 0, toBreak: [new Vec3(5, 63, 0)], toPlace: [] },
        { x: 1, y: 64, z: 0, toBreak: [], toPlace: [] },
    ];
    const walk = () => ({ blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [], getNeighbors: (_node: unknown) => moves });
    const careful = walk();
    bot.pathfinder.setMovements(careful as never);
    // The sand under the water stays: boring through the bed of a lake is no way across it.
    assert.deepEqual(careful.getNeighbors(null).map(move => move.x), [5, 1]);
    const drowning = walk();
    breakingOut.add(drowning);
    bot.pathfinder.setMovements(drowning as never);
    assert.deepEqual(drowning.getNeighbors(null).map(move => move.x), [2, 5, 1]);
});

test('footing: the last block under the edge of the body is not dug, its middle over a cell dug before', async () => {
    // The middle over 0,63,0 (air), the edge over 1,63,0: a bot on its bridge, forty blocks up, dug that one and fell.
    const { dig, bot } = world({ '0,63,0': 'air', '1,63,0': 'cobblestone', '2,63,0': 'cobblestone' });
    bot.entity.position = new Vec3(0.8, 64, 0.5);
    assert.equal(await dig(1, 63, 0), 'footing: I am standing on that cobblestone');
    // On two blocks, either one may go: the other still carries the bot.
    const both = world({ '0,63,0': 'stone', '1,63,0': 'stone', '1,62,0': 'stone', '0,62,0': 'stone' });
    both.bot.entity.position = new Vec3(0.8, 64, 0.5);
    assert.equal(await both.dig(1, 63, 0), null);
});

test('footing: on top of a pillar the bot digs from under its feet, there being no stepping aside', async () => {
    // Standing at 64 on a block of dirt, itself on stone.
    const pillar = world({ '0,63,0': 'dirt', '0,62,0': 'stone' });
    // Nothing beside it on any side: there is nowhere to step aside to, it comes down it.
    assert.equal(await pillar.dig(0, 63, 0), null);
    // Ground beside it, and it is a block like any other: not from under the feet.
    const ground = world({ '0,63,0': 'dirt', '1,63,0': 'dirt', '0,62,0': 'stone' });
    assert.equal(await ground.dig(0, 63, 0), 'footing: I am standing on that dirt');
    // Unless the bot put it there itself.
    ground.map.set('0,63,0', 'air');
    ground.items.push({ name: 'dirt', count: 1 });
    assert.equal(await ground.place('dirt', [0, 62, 0], [0, 1, 0]), null);
    assert.equal(await ground.dig(0, 63, 0), null);
    // Over a void, never: the fall is not one block.
    const ledge = world({ '0,63,0': 'dirt' });
    assert.equal(await ledge.dig(0, 63, 0), 'footing: I am standing on that dirt');
    // Its own block, coming down its column whose foot is gone: the descent weighed the fall.
    ledge.map.set('0,63,0', 'air');
    ledge.map.set('0,60,0', 'stone');
    ledge.items.push({ name: 'dirt', count: 1 });
    ledge.map.set('0,62,0', 'dirt');
    assert.equal(await ledge.place('dirt', [0, 62, 0], [0, 1, 0]), null);
    ledge.map.set('0,62,0', 'air');
    assert.equal(await ledge.dig(0, 63, 0), 'footing: I am standing on that dirt');
    assert.equal(await permitted(ledge.bot, DESCENT, () => ledge.dig(0, 63, 0)), null);
});

test('footing: up in a tree the bot comes down it from under its feet, a block of tree at a time', async () => {
    // Standing on leaves among leaves, the trunk under them.
    const crown = world({ '0,63,0': 'spruce_leaves', '1,63,0': 'spruce_leaves', '-1,63,0': 'spruce_leaves', '0,62,0': 'spruce_log' });
    assert.equal(await crown.dig(0, 63, 0), null);
    // Over the air under the canopy, the fall is not one block: no.
    const edge = world({ '0,63,0': 'spruce_leaves', '1,63,0': 'spruce_leaves' });
    assert.equal(await edge.dig(0, 63, 0), 'footing: I am standing on that spruce_leaves');
});

test('reach: nothing is broken from further than an arm reaches, the game would refuse it without a word', async () => {
    const tall = world({ '0,70,0': 'stone', '0,69,0': 'stone', '2,64,0': 'stone' });
    tall.hold('iron_pickaxe');
    // Eyes at 65.6: the underside of a block at 69 is 3.4 away, that of one at 72 is 6.4.
    tall.map.set('0,72,0', 'stone');
    assert.equal(await tall.dig(0, 69, 0), null);
    assert.match((await tall.dig(0, 72, 0)) ?? '', /^reach: that stone is out of reach, 6\.4 blocks away$/);
});

test('torch: digging in the dark underground puts one down at the feet, and gives the tool back', async () => {
    const dark = world({ '2,64,0': 'stone' });
    dark.light.sky = 0;
    dark.items.push({ name: 'torch', count: 5 });
    dark.hold('iron_pickaxe');
    assert.equal(await dark.dig(2, 64, 0), null);
    assert.deepEqual(dark.calls, ['dig stone', 'place torch']);
    assert.equal(dark.map.get('0,64,0'), 'torch');
    assert.equal(dark.bot.heldItem?.name, 'iron_pickaxe');

    // A placement the game does not answer (a zombie in the cell): the dig still went through, and the tool comes back.
    const crowded = world({ '2,64,0': 'stone' });
    crowded.light.sky = 0;
    crowded.items.push({ name: 'torch', count: 5 });
    crowded.hold('iron_pickaxe');
    crowded.bot.placeBlock = async () => {
        throw new Error('Server did not answer the placement');
    };
    assert.equal(await crowded.dig(2, 64, 0), null);
    assert.equal(crowded.bot.heldItem?.name, 'iron_pickaxe');

    // In a gallery, on its wall at head height rather than under the feet.
    const gallery = world({ '2,64,0': 'stone', '0,65,1': 'stone', '0,64,1': 'stone' });
    gallery.light.sky = 0;
    gallery.items.push({ name: 'torch', count: 5 });
    gallery.hold('iron_pickaxe');
    await gallery.dig(2, 64, 0);
    assert.equal(gallery.map.get('0,65,0'), 'torch');
    assert.equal(gallery.map.get('0,64,0'), undefined);

    // Under the sky at night, in the light, or with no torch: nothing.
    const night = world({ '2,64,0': 'stone' });
    night.items.push({ name: 'torch', count: 5 });
    await night.dig(2, 64, 0);
    const lit = world({ '2,64,0': 'stone', '0,64,2': 'torch' });
    lit.light.sky = 0;
    lit.items.push({ name: 'torch', count: 5 });
    await lit.dig(2, 64, 0);
    const none = world({ '2,64,0': 'stone' });
    none.light.sky = 0;
    await none.dig(2, 64, 0);
    assert.deepEqual([night.calls, lit.calls, none.calls], [['dig stone'], ['dig stone'], ['dig stone']]);

    // The nether: nothing spawns there for want of light, so no torch.
    const nether = world({ '2,64,0': 'stone' });
    nether.light.sky = 0;
    nether.items.push({ name: 'torch', count: 5 });
    (nether.bot as unknown as { game: { dimension: string } }).game = { dimension: 'the_nether' };
    await nether.dig(2, 64, 0);
    assert.deepEqual(nether.calls, ['dig stone']);

    // A torch taken up, or rock dug overhead to climb: the cell of the feet is wanted, no torch goes back in it.
    const climbing = world({ '0,64,0': 'torch', '0,66,0': 'stone' });
    climbing.light.sky = 0;
    climbing.items.push({ name: 'torch', count: 5 });
    await climbing.dig(0, 64, 0);
    await climbing.dig(0, 66, 0);
    assert.deepEqual(climbing.calls, ['dig torch', 'dig stone']);
});

test('the same act refused three times in a row calls off the walk that keeps asking for it', async () => {
    const { bot, dig } = world();
    assert.equal(bot.pathfinder.goal, 'somewhere');
    await dig(0, 63, 0);
    await dig(0, 63, 0);
    assert.equal(bot.pathfinder.goal, 'somewhere');
    await dig(0, 63, 0);
    assert.equal(bot.pathfinder.goal, null);
});

test('village: near villagers, what their houses are built of is not taken, the log of a frame neither; a tree, a ruin and its own blocks are', async () => {
    const blocks = { '3,64,0': 'oak_planks', '4,64,0': 'oak_log', '4,65,0': 'oak_planks', '6,64,0': 'oak_log', '6,65,0': 'oak_log', '6,66,0': 'oak_leaves', '2,63,2': 'stone' };
    const near = world(blocks);
    (near.bot as unknown as { entities: object }).entities = { 1: { name: 'villager', position: new Vec3(10, 64, 10) } };
    assert.equal(await near.dig(3, 64, 0), 'village: that oak_planks is part of a village');
    assert.equal(await near.dig(4, 64, 0), 'village: that oak_log is part of a village');
    // A tree standing in the village is no house.
    assert.equal(await near.dig(6, 64, 0), null);
    // What the bot put down itself is its own to take back.
    assert.equal(await near.place('oak_planks', [2, 63, 2], [0, 1, 0]), null);
    assert.equal(await near.dig(2, 64, 2), null);
    // A build the player asked for clears its ground.
    let refused: string | null = 'not run';
    await permitted(near.bot, CLEARING, async () => {
        refused = await near.dig(3, 64, 0);
    });
    assert.equal(refused, null);
    // Nobody lives there: a ruin is fair game.
    const ruin = world(blocks);
    (ruin.bot as unknown as { entities: object }).entities = {};
    assert.equal(await ruin.dig(3, 64, 0), null);
});

test("enclosure: a fence, a wall or a gate is not broken on the way, even the bot's own; a build clearing its ground does", async () => {
    const { dig, place, bot } = world({ '3,64,0': 'oak_fence', '4,64,0': 'cobblestone_wall', '5,64,0': 'spruce_fence_gate', '2,63,2': 'stone' });
    assert.equal(await dig(3, 64, 0), 'enclosure: that oak_fence keeps animals in');
    assert.equal(await dig(4, 64, 0), 'enclosure: that cobblestone_wall keeps animals in');
    assert.equal(await dig(5, 64, 0), 'enclosure: that spruce_fence_gate keeps animals in');
    // Its own fence too: whoever cuts through a pen lets out what is in it.
    assert.equal(await place('oak_fence', [2, 63, 2], [0, 1, 0]), null);
    assert.equal(await dig(2, 64, 2), 'enclosure: that oak_fence keeps animals in');
    let refused: string | null = 'not run';
    await permitted(bot, CLEARING, async () => {
        refused = await dig(3, 64, 0);
    });
    assert.equal(refused, null);
    // The posts of an old mineshaft, where no light of the sky comes: they pen nothing in.
    const mine = world({ '3,64,0': 'oak_fence' });
    mine.light.sky = 0;
    assert.equal(await mine.dig(3, 64, 0), null);
});

test('way back: no hole is dug too deep to climb out of, whoever asks, unless digging in to hide or a shape asked for', async () => {
    // A field of stone four deep round the bot, a hole one deep in it two blocks east.
    const field = () => {
        const blocks: Record<string, string> = {};
        for (let x = -4; x <= 4; x++) for (let y = 60; y <= 63; y++) for (let z = -4; z <= 4; z++) blocks[`${x},${y},${z}`] = 'stone';
        delete blocks['2,63,0'];
        return world(blocks);
    };
    const { dig } = field();
    assert.match((await dig(2, 62, 0)) ?? '', /^way back: that stone is not dug: /);
    // Widening the hole is no deeper: dug.
    assert.equal(await dig(3, 63, 0), null);
    for (const permit of [BURROW, CLEARING]) {
        const asked = field();
        let refused: string | null = 'not run';
        await permitted(asked.bot, permit, async () => {
            refused = await asked.dig(2, 62, 0);
        });
        assert.equal(refused, null, permit);
    }
    // Nor does the path-finder plan a step that digs it.
    const planned = field();
    const moves = [
        { x: 2, y: 62, z: 0, toBreak: [new Vec3(2, 62, 0)], toPlace: [] },
        { x: 3, y: 63, z: 1, toBreak: [new Vec3(3, 63, 1)], toPlace: [] },
    ];
    const walk = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [], exclusionAreasPlace: [], getNeighbors: (_node: unknown) => moves };
    planned.bot.pathfinder.setMovements(walk as never);
    assert.deepEqual(walk.getNeighbors(null).map(move => move.z), [1]);
});

test('replant: a fungus picked is not put back, it would only be the one just picked', async () => {
    const forest = world({ '2,63,0': 'warped_nylium', '2,64,0': 'warped_fungus' });
    forest.items.push({ name: 'warped_fungus', count: 1 });
    assert.equal(await forest.dig(2, 64, 0), null);
    assert.equal(forest.map.get('2,64,0'), 'air');
    assert.ok(!forest.calls.includes('place warped_fungus'), forest.calls.join());
});

test('chasm: the floor beside the feet is not dug out over a deep drop, over firm ground it is', async () => {
    const edge = world({ '1,63,0': 'stone' });
    assert.match((await edge.dig(1, 63, 0)) ?? '', /floor over a drop/);
    const firm = world({ '1,63,0': 'stone', '1,62,0': 'stone' });
    assert.equal(await firm.dig(1, 63, 0), null);
    // Further off, it is mined from where the bot stands.
    const far = world({ '3,63,0': 'stone' });
    assert.equal(await far.dig(3, 63, 0), null);
});

test('cursed: a piece of armor with the curse of binding is not put on; one without it is', async () => {
    const { bot } = world();
    const helmet = (enchants: { name: string; lvl: number }[]) => ({ name: 'iron_helmet', count: 1, enchants });
    await assert.rejects(bot.equip(helmet([{ name: 'binding_curse', lvl: 1 }]) as never, 'head'), /curse of binding/);
    await bot.equip(helmet([{ name: 'protection', lvl: 2 }]) as never, 'head');
    // In hand it does nothing to whoever holds it.
    await bot.equip(helmet([{ name: 'binding_curse', lvl: 1 }]) as never, 'hand');
});

test('wings: gliding, nothing else goes on the chest and no rocket with stars is lit; on the ground both may', async () => {
    const { bot, calls } = world();
    const chestplate = { name: 'iron_chestplate', count: 1, enchants: [] };
    (bot.entity as { elytraFlying?: boolean }).elytraFlying = true;
    await assert.rejects(bot.equip(chestplate as never, 'torso'), /wings off/);
    await bot.equip({ name: 'elytra', count: 1, enchants: [] } as never, 'torso');
    bot.heldItem = { name: 'firework_rocket', components: [{ type: 'fireworks', data: { flight_duration: 1, explosions: [{ shape: 'star' }] } }] } as never;
    bot.activateItem();
    assert.deepEqual(calls, []);
    (bot.entity as { elytraFlying?: boolean }).elytraFlying = false;
    await bot.equip(chestplate as never, 'torso');
});

test('traps: the plate over TNT and a tripwire are not stepped on, a plate on plain ground is', () => {
    const { bot, at } = world({ '2,64,0': 'stone_pressure_plate', '2,63,0': 'cut_sandstone', '2,62,0': 'tnt', '4,64,0': 'stone_pressure_plate', '6,64,0': 'tripwire' });
    const movements = { blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>(), exclusionAreasStep: [] as ((block: unknown) => number)[], exclusionAreasPlace: [] };
    bot.pathfinder.setMovements(movements as never);
    const cost = (x: number) => movements.exclusionAreasStep.reduce((sum, step) => sum + step(at(x, 64, 0)), 0);
    assert.ok(cost(2) >= 1000);
    assert.equal(cost(4), 0);
    assert.ok(cost(6) >= 1000);
});

test('careful walk: perched where every way off is a longer drop, the bot jumps down at a cost it can bear', () => {
    // On a post four blocks over the ground: no side has a floor within three.
    const post = world({ '0,63,0': 'stone', '0,62,0': 'stone', '0,61,0': 'stone', '0,60,0': 'stone', '1,59,0': 'stone', '-1,59,0': 'stone', '0,59,1': 'stone', '0,59,-1': 'stone' });
    const high = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    post.bot.pathfinder.setMovements(high as never);
    assert.equal(high.maxDropDown, 7);
    // Hurt, it may cost less.
    (post.bot as unknown as { health: number }).health = 7;
    const hurt = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    post.bot.pathfinder.setMovements(hurt as never);
    assert.equal(hurt.maxDropDown, 5);
    // A floor within three blocks beside it: the short way is taken, no longer drop allowed.
    const low = world({ '0,63,0': 'stone', '1,61,0': 'stone' });
    const near = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    low.bot.pathfinder.setMovements(near as never);
    assert.equal(near.maxDropDown, 3);
});

test('careful walk: a roof whose every edge drops further than three blocks is a perch too; open ground is none', () => {
    const roof: Record<string, string> = { '0,63,0': 'air' };
    for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) roof[`${x},63,${z}`] = 'stone';
    for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (Math.abs(x) > 1 || Math.abs(z) > 1) roof[`${x},58,${z}`] = 'stone';
    const onRoof = world(roof);
    const movements = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    onRoof.bot.pathfinder.setMovements(movements as never);
    assert.equal(movements.maxDropDown, 7);
    // Ground all round, well beyond the reach of the look: no perch.
    const ground: Record<string, string> = {};
    for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) ground[`${x},63,${z}`] = 'stone';
    const plain = world(ground);
    const flat = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), blocksCantBreak: new Set<number>() };
    plain.bot.pathfinder.setMovements(flat as never);
    assert.equal(flat.maxDropDown, 3);
});

test('displays: an item frame is struck in the End only, where the ships of its cities hang the elytra', () => {
    const { bot, calls } = world();
    const frame = { name: 'item_frame', type: 'object', position: new Vec3(1, 64, 0) };
    bot.attack(frame as never);
    assert.deepEqual(calls, []);
    assert.match(refusals(bot).last?.message ?? '', /^displays:/);
    (bot as unknown as { game: { dimension: string } }).game = { dimension: 'the_end' };
    bot.attack(frame as never);
    assert.deepEqual(calls, ['attack item_frame']);
});
