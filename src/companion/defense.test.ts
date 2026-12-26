// The one decision about monsters, and what surrounds it: walking round them, and stopping
// after dying twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vec3 } from 'vec3';
import { installHands, permitted, Refused } from './bricks/hands.ts';
import { BURROW, enforceCaution } from './bricks/rules.ts';
import type { BrickBot } from './bricks/types.ts';
import { DEATHS_TOO_MANY, DEATHS_WINDOW_MS, recentDeaths } from './companion.ts';
import { blowOf, respond, type Situation } from './defense.ts';
import { menaceOf } from './threats.ts';
import { isAngry, provokedBy, watchAnger } from './bricks/anger.ts';
import { EventEmitter } from 'node:events';
import { isHostile } from '../utils/mcdata.js';

enforceCaution();

const fit: Situation = { health: 20, armor: 0, weapon: 5, threats: [] };
const at = (kind: string, distance: number) => ({ kind, distance });
const decide = (situation: Partial<Situation>) => respond({ ...fit, ...situation });

test('nothing near, nothing to do; a monster far off is not yet the business of a healthy bot', () => {
    assert.deepEqual(decide({}), { do: 'nothing' });
    assert.deepEqual(decide({ threats: [at('zombie', 20)] }), { do: 'nothing' });
    assert.deepEqual(decide({ threats: [at('zombie', 10)] }), { do: 'nothing' });
});

test('a wither about is walked away from, never dug in from: it breaks what is around it; asked to kill it, its fight owns it', () => {
    assert.equal(decide({ armor: 15, threats: [at('wither', 14)] }).do, 'retreat');
    assert.equal(decide({ armor: 15, threats: [at('wither', 14)], owned: ['wither'] }).do, 'nothing');
});

test('armed and in good health, one or two ordinary monsters are fought', () => {
    assert.equal(decide({ threats: [at('zombie', 3)] }).do, 'fight');
    assert.equal(decide({ threats: [at('zombie', 3), at('spider', 5)] }).do, 'fight');
    assert.deepEqual(decide({ threats: [at('zombie', 3)] }), { do: 'fight', within: 8, why: 'zombie within reach, armed' });
});

test('hurt, a fight it wins before it is down is fought: the zombie at its heels would strike its back all the way', () => {
    // In diamond with a diamond sword, a zombie goes down in three blows that cost the bot less than one heart.
    const diamond = { armor: 20, weapon: 7, shield: true };
    assert.equal(decide({ ...diamond, health: 5, threats: [at('zombie', 2)] }).do, 'fight');
    assert.equal(decide({ ...diamond, health: 5, threats: [at('zombie', 2)], undiggable: true }).do, 'fight');
    // Not two, nor bare of armor, nor so low that one more blow than reckoned is the end.
    assert.notEqual(decide({ ...diamond, health: 5, threats: [at('zombie', 4), at('zombie', 5)] }).do, 'fight');
    assert.notEqual(decide({ health: 7, weapon: 6, threats: [at('zombie', 2)], undiggable: true }).do, 'fight');
    assert.notEqual(decide({ ...diamond, health: 3, threats: [at('zombie', 4)] }).do, 'fight');
    // What shoots, or lingers after its blow, is no duel.
    assert.notEqual(decide({ ...diamond, health: 5, threats: [at('skeleton', 6)] }).do, 'fight');
});

test('bare-handed, or with a tool for a weapon, the bot digs in', () => {
    assert.deepEqual(decide({ weapon: 1, threats: [at('zombie', 3)] }), { do: 'shelter', why: 'zombie around and no weapon' });
    assert.equal(decide({ weapon: 3, threats: [at('zombie', 3)] }).do, 'shelter');
    // And without waiting for it to arrive: digging in takes time.
    assert.equal(decide({ weapon: 1, threats: [at('zombie', 11)] }).do, 'shelter');
    assert.equal(decide({ weapon: 1, threats: [at('zombie', 16)] }).do, 'shelter');
    assert.equal(decide({ weapon: 1, threats: [at('zombie', 20)] }).do, 'nothing');
});

test('outnumbered, it digs in; armor counts by its points, a better blade a little', () => {
    // Three on their way are already too many, before the first one is within reach.
    assert.equal(decide({ threats: [at('zombie', 14), at('zombie', 15), at('zombie', 16)] }).do, 'shelter');
    const three = [at('zombie', 3), at('zombie', 4), at('zombie', 5)];
    assert.equal(decide({ threats: three }).do, 'shelter');
    // A whole set of leather is seven points, of iron fifteen.
    assert.equal(decide({ threats: three, armor: 7 }).do, 'shelter');
    assert.equal(decide({ threats: three, armor: 15 }).do, 'fight');
    assert.equal(decide({ threats: three, weapon: 7 }).do, 'shelter');
    assert.equal(decide({ threats: three, armor: 7, weapon: 8 }).do, 'fight');
    // A vindicator alone is more than two zombies.
    assert.equal(decide({ threats: [at('vindicator', 3)] }).do, 'shelter');
    assert.equal(decide({ threats: [at('vindicator', 3)], armor: 20 }).do, 'fight');
});

test('hurt, any monster in the neighbourhood sends it to ground, armed or not', () => {
    assert.deepEqual(decide({ health: 5, threats: [at('zombie', 10)] }), { do: 'shelter', why: 'health is down to 5 with a zombie around' });
    assert.deepEqual(decide({ health: 5, threats: [at('zombie', 20)] }), { do: 'nothing' });
    // Armed and hurt, one zombie still far off is not yet a reason to dig in.
    assert.deepEqual(decide({ health: 5, threats: [at('zombie', 15)] }), { do: 'nothing' });
});

test('what blows up is kept at a distance, unless a shield meets its blast', () => {
    assert.deepEqual(decide({ threats: [at('creeper', 4)] }), { do: 'retreat', distance: 12, why: 'a creeper is 4 blocks away' });
    assert.equal(decide({ health: 4, weapon: 1, threats: [at('creeper', 6), at('zombie', 2)] }).do, 'retreat');
    // Further off, it is one more thing to weigh: too much for a sword alone.
    assert.equal(decide({ threats: [at('creeper', 9)] }).do, 'shelter');
    // With a shield and a blade, in health, a creeper is struck as a player strikes it: run from, it follows, and blows up behind.
    assert.equal(decide({ shield: true, threats: [at('creeper', 4)] }).do, 'fight');
    assert.equal(decide({ shield: true, armor: 20, weapon: 7, threats: [at('creeper', 4), at('zombie', 5)] }).do, 'fight');
    // Not hurt, nor bare-handed, nor among more than it takes on, nor a witch, whose poison no shield stops.
    assert.equal(decide({ shield: true, health: 6, threats: [at('creeper', 4)] }).do, 'retreat');
    assert.equal(decide({ shield: true, weapon: 1, threats: [at('creeper', 4)] }).do, 'retreat');
    assert.equal(decide({ shield: true, threats: [at('creeper', 4), at('zombie', 5), at('zombie', 6)] }).do, 'retreat');
    assert.equal(decide({ shield: true, threats: [at('witch', 4)] }).do, 'retreat');
});

test('with a bow, what is not to be stood next to is shot from afar, and still run from when it comes close', () => {
    assert.deepEqual(decide({ bow: true, threats: [at('creeper', 9)] }), { do: 'fight', within: 10, why: 'creeper within reach, armed' });
    // A bow and no blade: the creeper alone is still a fight from afar.
    assert.equal(decide({ bow: true, weapon: 1, threats: [at('creeper', 11)] }).do, 'fight');
    assert.equal(decide({ bow: true, threats: [at('creeper', 5)] }).do, 'retreat');
    // What is too big for an arrow is no lighter for one: within the reach of its charge, it is run from.
    // A ravager outruns the bot: dug in from, not run from.
    assert.equal(decide({ bow: true, threats: [at('ravager', 10)] }).do, 'shelter');
    assert.equal(decide({ bow: true, threats: [at('ravager', 15)] }).do, 'shelter');
    // A shield and a bow: a skeleton and a zombie together are one fight, not a reason to dig in.
    assert.equal(decide({ threats: [at('skeleton', 10), at('zombie', 11)] }).do, 'shelter');
    assert.equal(decide({ bow: true, shield: true, threats: [at('skeleton', 10), at('zombie', 11)] }).do, 'fight');
    // A shooter that fires from further than a monster is noticed is shot back at, with a bow; without one it is still too far.
    assert.equal(decide({ bow: true, threats: [at('skeleton', 16)] }).do, 'fight');
    assert.equal(decide({ threats: [at('skeleton', 16)] }).do, 'nothing');
    // What walks up is shot on its way in.
    assert.equal(decide({ bow: true, threats: [at('zombie', 10)] }).do, 'fight');
});

test('what shoots is dealt with from further off than what has to walk up', () => {
    assert.equal(decide({ threats: [at('skeleton', 10)] }).do, 'fight');
    assert.equal(decide({ weapon: 1, threats: [at('skeleton', 10)] }).do, 'shelter');
    assert.equal(decide({ threats: [at('zombie', 10)] }).do, 'nothing');
});

test('what is harmless until provoked is neither fought nor run from', () => {
    assert.deepEqual(decide({ weapon: 1, health: 4, threats: [at('enderman', 2), at('zombified_piglin', 3)] }), { do: 'nothing' });
    assert.equal(menaceOf('some_new_monster').manner, 'melee');
});

test('what is only angry when hit is not an enemy for the old skills either', () => {
    for (const kind of ['enderman', 'zombified_piglin', 'allay']) assert.equal(isHostile({ name: kind, type: kind === 'allay' ? 'mob' : 'hostile' }), false, kind);
    for (const kind of ['zombie', 'guardian', 'evoker']) assert.equal(isHostile({ name: kind, type: 'hostile' }), true, kind);
    // An animal that strikes back is an enemy once it has struck, and only then.
    const bear = { name: 'polar_bear', type: 'animal' } as { name: string; type: string; angryUntil?: number };
    assert.equal(isHostile(bear), false);
    bear.angryUntil = Date.now() + 60_000;
    assert.equal(isHostile(bear), true);
});

test('the hostile mobs the table was missing are weighed, not taken for ordinary ones', () => {
    // Its vexes go through walls: no hole is dug from it. Armed, it is gone for; bare-handed, run from.
    assert.equal(decide({ threats: [at('evoker', 5)] }).do, 'fight');
    assert.equal(decide({ weapon: 1, threats: [at('evoker', 5)] }).do, 'retreat');
    assert.equal(decide({ threats: [at('guardian', 8)] }).do, 'fight');
    assert.equal(decide({ threats: [at('elder_guardian', 8)] }).do, 'shelter');
});

test('a neutral mob that has struck is fought like any other, and weighed as it is', () => {
    assert.equal(decide({ threats: [{ kind: 'zombified_piglin', distance: 2, angry: true }] }).do, 'fight');
    assert.equal(decide({ weapon: 1, threats: [{ kind: 'zombified_piglin', distance: 2, angry: true }] }).do, 'shelter');
    assert.equal(decide({ threats: [{ kind: 'zombified_piglin', distance: 2 }] }).do, 'nothing');
});

test('the neutral mobs beside the bot when it is hurt turn angry, unless an ordinary monster stands there too', () => {
    const at = (x: number, name: string, type = 'hostile') => ({ name, type, position: new Vec3(x, 64, 0) });
    const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: { 1: at(2, 'zombified_piglin'), 2: at(20, 'enderman'), 3: at(1, 'allay', 'mob') } };
    assert.deepEqual(provokedBy(bot as never), ['zombified_piglin']);
    assert.equal(isAngry(bot.entities[1]), true);
    assert.equal(isAngry(bot.entities[2]), false);
    assert.equal(isHostile(bot.entities[1] as never), true);
    const crowded = { entity: bot.entity, entities: { 1: at(2, 'zombified_piglin'), 2: at(3, 'zombie') } };
    assert.deepEqual(provokedBy(crowded as never), []);
});

test('the game names who struck: the dragon\'s breath blames no enderman beside the bot, an enderman\'s blow blames that one', () => {
    const at = (x: number, name: string) => ({ name, type: 'hostile', position: new Vec3(x, 64, 0) });
    const bot = Object.assign(new EventEmitter(), { health: 20, entity: { position: new Vec3(0, 64, 0) }, entities: { 1: at(2, 'enderman'), 2: at(3, 'enderman'), 3: at(30, 'ender_dragon') } });
    watchAnger(bot as never);
    bot.emit('entityHurt', bot.entity, bot.entities[3]);
    bot.health = 14;
    bot.emit('health');
    assert.equal(isAngry(bot.entities[1]), false);
    bot.emit('entityHurt', bot.entity, bot.entities[2]);
    bot.health = 7;
    bot.emit('health');
    assert.equal(isAngry(bot.entities[1]), false);
    assert.equal(isAngry(bot.entities[2]), true);
});

test('a screaming enderman is angry with the bot only with its head turned to it: one that screams at the dragon is calm to it', () => {
    // The bot at the origin; the yaw of a look towards -z is 0, as the bot's own.
    const bot = Object.assign(new EventEmitter(), { health: 20, entity: { position: new Vec3(0, 64, 0) }, entities: {} });
    watchAnger(bot as never);
    const screaming = (x: number, z: number, headYaw: number) => ({ name: 'enderman', type: 'hostile', position: new Vec3(x, 64, z), yaw: headYaw, headYaw, metadata: Object.assign([], { 17: true }) });
    // Ten blocks south of the bot, looking north at it.
    assert.equal(isAngry(screaming(0, 10, 0)), true);
    // The same, looking east (at the dragon, say).
    assert.equal(isAngry(screaming(0, 10, -Math.PI / 2)), false);
    // Looking at the bot from too far to matter yet.
    assert.equal(isAngry(screaming(0, 40, 0)), false);
    // Not screaming at all.
    assert.equal(isAngry({ ...screaming(0, 10, 0), metadata: [] }), false);
});

test('the fight reaches as far as the shooter that set it off', () => {
    assert.deepEqual(decide({ threats: [at('skeleton', 11)] }), { do: 'fight', within: 12, why: 'skeleton within reach, armed' });
    assert.equal((decide({ threats: [at('zombie', 3)] }) as { within: number }).within, 8);
});

test('an angry enderman: a wall to dig into if there is one, else struck first; a calm one is left alone', () => {
    const angry = { kind: 'enderman', distance: 9, angry: true };
    assert.deepEqual(decide({ niche: true, threats: [angry] }), { do: 'shelter', why: 'an angry enderman is 9 blocks away', tall: true });
    assert.equal(decide({ niche: true, weapon: 1, threats: [angry] }).do, 'shelter');
    assert.deepEqual(decide({ niche: false, threats: [angry] }), { do: 'fight', within: 10, why: 'an angry enderman is 9 blocks away, and no wall to dig into: strike first' });
    // Bare-handed, with nothing to strike with: the general rules, which hide.
    assert.equal(decide({ niche: false, weapon: 1, threats: [angry] }).do, 'shelter');
    assert.equal(decide({ threats: [{ kind: 'enderman', distance: 3 }] }).do, 'nothing');
    // The nether has no such cover: it is left by the portal, as for anything else.
    assert.equal(decide({ world: 'the_nether', portal: 20, niche: true, threats: [angry] }).do, 'withdraw');
});

test('the scream of an enderman turned to the bot is its anger, for the old skills as well', () => {
    watchAnger(Object.assign(new EventEmitter(), { health: 20, entity: { position: new Vec3(0, 64, 0) }, entities: {} }) as never);
    const calm = { name: 'enderman', type: 'hostile', position: new Vec3(0, 64, 5), yaw: 0, metadata: [] as unknown[] };
    const screaming = { ...calm, metadata: [...Array(17).fill(null), true] as unknown[] };
    assert.equal(isHostile(calm as never), false);
    assert.equal(isHostile(screaming as never), true);
});

test('dying twice in a few minutes trips the breaker; an old death does not count', () => {
    const now = 1_000_000_000;
    assert.equal(recentDeaths([], now).length, 1);
    assert.ok(recentDeaths([now - 60_000], now).length >= DEATHS_TOO_MANY);
    assert.equal(recentDeaths([now - DEATHS_WINDOW_MS - 1], now).length, 1);
});

// ---- the rules that go with it ------------------------------------------------------------

function stub(entities: { type: string; at: [number, number, number] }[] = []) {
    const calls: string[] = [];
    const bot = {
        interrupt_code: false,
        output: '',
        entity: { position: new Vec3(0.5, 64, 0.5), onGround: true },
        registry: { blocksByName: {} },
        entities: Object.fromEntries(entities.map((entity, id) => [id, { id, type: entity.type, position: new Vec3(...entity.at) }])),
        blockAt: (p: Vec3) => ({ name: p.y < 64 ? 'dirt' : 'air', position: p.floored(), boundingBox: p.y < 64 ? 'block' : 'empty' }),
        dig: async (block: { position: Vec3 }) => void calls.push(`dig ${block.position.y}`),
        pathfinder: { setMovements() {} },
    };
    const typed = bot as unknown as BrickBot & typeof bot;
    installHands(typed);
    return { bot: typed, calls };
}

test('digging in is the one case where the block underfoot may be dug', async () => {
    const { bot, calls } = stub();
    const under = bot.blockAt(new Vec3(0, 63, 0));
    await assert.rejects(bot.dig(under as never), Refused);
    await permitted(bot, BURROW, async () => {
        await bot.dig(under as never);
    });
    await assert.rejects(bot.dig(under as never), Refused);
    assert.deepEqual(calls, ['dig 63']);
});

test('a path goes round the monsters of the moment, and forgets those that have gone', () => {
    const { bot } = stub([{ type: 'hostile', at: [10, 64, 0] }, { type: 'animal', at: [0, 64, 10] }]);
    const movements = { maxDropDown: 4, infiniteLiquidDropdownDistance: true, allowParkour: true, blocksToAvoid: new Set<number>(), exclusionAreasStep: [] as ((block: { position: Vec3 }) => number)[] };
    bot.pathfinder.setMovements(movements as never);
    const cost = (x: number, z: number) => movements.exclusionAreasStep.reduce((sum, step) => sum + step({ position: new Vec3(x, 64, z) }), 0);
    assert.equal(cost(8, 0), 6);
    assert.equal(cost(0, 8), 0);
    assert.equal(cost(20, 0), 0);
    // The monster gone, the next path owes it nothing.
    bot.entities = {};
    bot.pathfinder.setMovements(movements as never);
    assert.equal(cost(8, 0), 0);
});

test('a ghast is left to the reflex that strikes its fireballs back, until the bot is hurt; then leaving beats digging in, in the nether', () => {
    const ghast = { threats: [at('ghast', 15)] };
    assert.deepEqual(decide(ghast), { do: 'nothing' });
    assert.deepEqual(decide({ ...ghast, world: 'the_nether', portal: 30 }), { do: 'nothing' });
    // Hurt: out through a portal when one is known, else running; never into a hole that burns.
    assert.equal(decide({ ...ghast, world: 'the_nether', portal: 30, health: 5 }).do, 'withdraw');
    assert.equal(decide({ ...ghast, world: 'the_nether', portal: null, health: 5 }).do, 'retreat');
    assert.equal(decide({ ...ghast, health: 5 }).do, 'shelter');
    // Next to something else, that is what is weighed.
    assert.equal(decide({ world: 'the_nether', portal: 12, threats: [at('hoglin', 5), at('hoglin', 6), at('ghast', 15)] }).do, 'withdraw');
});

test('a piglin is a threat to one who wears no gold, and none to one who does', () => {
    assert.equal(decide({ threats: [at('piglin', 3)] }).do, 'fight');
    assert.equal(decide({ threats: [at('piglin', 3)], worn: ['golden_boots'] }).do, 'nothing');
    // The brute does not care for gold.
    assert.notEqual(decide({ threats: [at('piglin_brute', 3)], worn: ['golden_boots'] }).do, 'nothing');
});

test('in the nether with no portal known, armed, shooters are struck rather than run from; bare-handed, the retreat stands', () => {
    const blazes = [at('blaze', 8), at('blaze', 10)];
    const armed = decide({ world: 'the_nether', portal: null, weapon: 6, threats: blazes });
    assert.equal(armed.do, 'fight');
    assert.equal(decide({ world: 'the_nether', portal: null, weapon: 1, threats: blazes }).do, 'retreat');
    assert.equal(decide({ world: 'the_nether', portal: 20, weapon: 6, threats: blazes }).do, 'withdraw');
    // Not a ghast (the reflex's business) nor melee mobs: those keep their retreat.
    assert.equal(decide({ world: 'the_nether', portal: null, weapon: 6, threats: [at('hoglin', 5), at('hoglin', 6), at('hoglin', 7)] }).do, 'retreat');
});

test('a blaze: hidden from when there is cover and no fire resistance, struck when it is close, fought like any mob when fireproof', () => {
    const base = { world: 'the_nether', portal: null, weapon: 6, threats: [at('blaze', 10)] };
    assert.equal(decide({ ...base, cover: true }).do, 'cover');
    // Next to the bot, the sword is what is for.
    assert.equal(decide({ ...base, cover: true, threats: [at('blaze', 3)] }).do, 'fight');
    // Fireproof: the cover is not asked for.
    assert.equal(decide({ ...base, cover: true, fireproof: true }).do, 'fight');
    // No cover to be had: the earlier rules stand.
    assert.equal(decide({ ...base, cover: false }).do, 'fight');
    assert.equal(decide({ ...base, cover: false, weapon: 1 }).do, 'retreat');
});

test('the prey is no danger while there is no more of it than can be handled; a pack of it is', () => {
    const one = [at('zombie', 4)];
    const three = [at('zombie', 3), at('zombie', 4), at('zombie', 5)];
    assert.equal(decide({ threats: one, hunting: ['zombie'] }).do, 'nothing');
    assert.equal(decide({ threats: three, hunting: ['zombie'] }).do, 'shelter');
    assert.equal(decide({ threats: three, hunting: ['zombie'], armor: 20 }).do, 'nothing');
});

test('a polar bear by its cub is walked away from before it charges, and fought or hidden from once it has struck', () => {
    const mother = { kind: 'polar_bear', distance: 12, guarding: true };
    assert.equal(decide({ threats: [mother] }).do, 'retreat');
    // Far enough, it is let be; alone, it is left alone.
    assert.deepEqual(decide({ threats: [{ ...mother, distance: 17 }] }), { do: 'nothing' });
    assert.deepEqual(decide({ threats: [{ kind: 'polar_bear', distance: 4 }] }), { do: 'nothing' });
    // Once it struck, an enemy like any other: fought armed, hidden from bare-handed.
    assert.equal(decide({ threats: [{ ...mother, distance: 4, angry: true }] }).do, 'fight');
    assert.equal(decide({ weapon: 1, threats: [{ ...mother, distance: 4, angry: true }] }).do, 'shelter');
});

test('on horseback a monster is ridden past, unless it is already beside the bot or the bot is hurt', () => {
    // Bare-handed, three monsters at ten blocks make a bot on foot dig in; on a horse it rides on.
    const three = [at('zombie', 10), at('skeleton', 12), at('spider', 9)];
    assert.equal(decide({ weapon: 1, threats: three }).do, 'shelter');
    assert.deepEqual(decide({ weapon: 1, threats: three, mounted: true }), { do: 'nothing' });
    assert.equal(decide({ weapon: 1, threats: [at('zombie', 3)], mounted: true }).do, 'shelter');
    assert.equal(decide({ weapon: 1, health: 5, threats: three, mounted: true }).do, 'shelter');
});

test('a wall is no cover from a warden: kept beyond the reach of its boom, never fought, never dug in from', () => {
    assert.deepEqual(decide({ threats: [at('warden', 12)] }), { do: 'retreat', distance: 21, why: 'a warden is 12 blocks away' });
    // Beyond its reach but on its way: walked away from all the same, rather than a hole it would hear.
    assert.equal(decide({ threats: [at('warden', 17)] }).do, 'retreat');
    assert.equal(decide({ health: 4, threats: [at('warden', 17)] }).do, 'retreat');
    assert.equal(decide({ armor: 20, weapon: 8, shield: true, bow: true, threats: [at('warden', 17)] }).do, 'retreat');
});

test('vexes fly through walls: an armed bot strikes them rather than dig in, a bare-handed one walks off', () => {
    const raid = [at('evoker', 10), at('vex', 5), at('vex', 6), at('vex', 7)];
    assert.equal(decide({ threats: raid }).do, 'fight');
    assert.equal(decide({ weapon: 1, threats: raid }).do, 'retreat');
    // Zombies alone: the hole is cover, as ever.
    assert.equal(decide({ weapon: 1, threats: [at('zombie', 10), at('zombie', 11)] }).do, 'shelter');
});

test('in the water no hole is a shelter: more guardians than can be handled are swum away from, beyond their beam', () => {
    const monument = [at('guardian', 8), at('guardian', 10), at('guardian', 14)];
    assert.equal(decide({ threats: monument }).do, 'shelter');
    assert.deepEqual(decide({ submerged: true, threats: monument }), { do: 'retreat', distance: 20, why: 'guardian around: 6 to take on, 2 is what I can handle, in the water, where no hole is a shelter' });
    // An elder's beam takes twelve: two of them are more than a full bar, so it is kept away from, and the bot mends to full first.
    assert.deepEqual(decide({ submerged: true, threats: [at('elder_guardian', 12)] }), { do: 'retreat', distance: 19, why: 'health is 20, two blows of the elder_guardian 12 blocks away, in the water, where no hole is a shelter', mendTo: 20 });
    assert.equal(decide({ submerged: true, weapon: 1, threats: monument }).do, 'retreat');
    // Hurt, even one is swum away from; one alone and healthy is a fight.
    assert.equal(decide({ submerged: true, health: 6, threats: [at('guardian', 8)] }).do, 'retreat');
    assert.equal(decide({ submerged: true, threats: [at('guardian', 8)] }).do, 'fight');
});

test('hurt in the water among drowned, the bot gets out onto the bank, where they do not follow by day', () => {
    const tridents = [at('drowned_with_trident', 6), at('drowned_with_trident', 9)];
    const out = decide({ submerged: true, health: 7, threats: tridents });
    assert.equal(out.do, 'retreat');
    assert.equal(out.do === 'retreat' && out.ashore, true);
    // On the bank too: no hole dug in the sand under their throws.
    assert.equal((d => d.do === 'retreat' && d.ashore)(decide({ health: 7, threats: tridents })), true);
    // A guardian among them does not keep to the water's edge the same way: swum away from, as before.
    const mixed = decide({ submerged: true, health: 7, threats: [...tridents, at('guardian', 8)] });
    assert.equal(mixed.do === 'retreat' && mixed.ashore, undefined);
    // Healthy, one drowned with a trident is fought; its two throws are what the bot leaves at.
    assert.equal(decide({ submerged: true, threats: [at('drowned_with_trident', 6)] }).do, 'fight');
});

test('hurt, what shoots counts as far as it shoots: a guardian thirteen blocks off is swum away from', () => {
    assert.equal(decide({ health: 5, submerged: true, threats: [at('guardian', 13)] }).do, 'retreat');
    // A zombie that far off is not yet a danger, hurt or not.
    assert.deepEqual(decide({ health: 5, threats: [at('zombie', 13)] }), { do: 'nothing' });
});

test('in a raid, an armed bot stands and fights the raiders rather than dig in; hurt, it still gets out of it', () => {
    // In iron armor: a vindicator's blow is eight and a half through it.
    const raid = [at('vindicator', 5), at('pillager', 9), at('vindicator', 11)];
    assert.equal(decide({ armor: 15, threats: [...raid, at('pillager', 7), at('pillager', 8)] }).do, 'shelter');
    assert.equal(decide({ armor: 15, raid: true, threats: raid }).do, 'fight');
    assert.equal(decide({ armor: 15, raid: true, weapon: 1, threats: raid }).do, 'shelter');
    assert.equal(decide({ armor: 15, raid: true, health: 5, threats: raid }).do, 'shelter');
    // Bare of armor, two of its blows are more than a full bar: it is not stood up to.
    assert.equal(decide({ raid: true, threats: [at('vindicator', 5)] }).do, 'shelter');
});

test('a ravager is no fight for a blade, raid or not: within twelve blocks it is dug in from, as it outruns the bot', () => {
    assert.deepEqual(decide({ raid: true, threats: [at('ravager', 10)] }), { do: 'shelter', why: 'a ravager is 10 blocks away, faster than I run' });
    assert.equal(decide({ raid: true, threats: [at('ravager', 10), at('pillager', 6)] }).do, 'shelter');
    // In the water there is no hole: swum away from.
    assert.equal(decide({ submerged: true, threats: [at('ravager', 10)] }).do, 'retreat');
    // Further off, in a raid, the bot holds its ground and fights the rest; out of one, it digs in from it.
    assert.equal(decide({ armor: 15, raid: true, threats: [at('ravager', 15), at('pillager', 5)] }).do, 'fight');
    assert.equal(decide({ threats: [at('ravager', 15)] }).do, 'shelter');
});

test('a blow is counted as the armor worn leaves it, but a beam of magic whatever is worn', () => {
    assert.equal(blowOf('vindicator', 0), 13);
    assert.ok(Math.abs(blowOf('vindicator', 15) - 8.58) < 0.01);
    assert.equal(blowOf('guardian', 15), 8);
    assert.equal(blowOf('zombie', 0), 0);
});

test('a raid is stood up to at twice the odds, not more; and hurt, whatever was run from, the bot mends before going back', () => {
    const horde = [at('vindicator', 5), at('vindicator', 6), at('vindicator', 7), at('pillager', 8), at('pillager', 9), at('evoker', 10)];
    // An evoker among them: no hole from its vexes, it is run from.
    assert.equal(decide({ armor: 15, raid: true, threats: horde }).do, 'retreat');
    assert.equal(decide({ armor: 15, raid: true, threats: horde.slice(0, 5) }).do, 'shelter');
    assert.deepEqual(decide({ health: 5, threats: [at('witch', 6)] }), { do: 'retreat', distance: 12, why: 'a witch is 6 blocks away', mendTo: 14 });
    assert.deepEqual(decide({ threats: [at('witch', 6)] }), { do: 'retreat', distance: 12, why: 'a witch is 6 blocks away' });
});

test('a monster within arm\'s reach leaves no time to dig in: armed, the bot strikes it', () => {
    assert.equal(decide({ armor: 15, health: 10, threats: [at('vindicator', 1)] }).do, 'fight');
    assert.equal(decide({ armor: 15, health: 10, weapon: 1, threats: [at('vindicator', 1)] }).do, 'shelter');
    assert.equal(decide({ threats: [at('zombie', 2), at('zombie', 4), at('zombie', 5)] }).do, 'fight');
});

test('where digging in failed a moment ago, an armed bot fights what it would have dug in from, a bare-handed one runs', () => {
    const crowd = [at('skeleton', 6), at('husk', 4), at('breeze', 8)];
    assert.equal(decide({ threats: crowd }).do, 'shelter');
    assert.equal(decide({ threats: crowd, undiggable: true }).do, 'fight');
    assert.equal(decide({ weapon: 1, threats: crowd, undiggable: true }).do, 'retreat');
    assert.equal(decide({ health: 7, threats: [at('husk', 2)], undiggable: true }).do, 'retreat');
});

test('hurt is counted against all that strike at once: a crowd at its side sends an armored bot away well before eight', () => {
    const crowd = [at('husk', 1.5), at('husk', 2), at('husk', 2.5), at('slime', 2)];
    assert.equal(decide({ health: 15, armor: 15, shield: true, threats: crowd }).do, 'fight');
    const hurt = decide({ health: 10, armor: 15, shield: true, threats: crowd });
    assert.equal(hurt.do, 'retreat');
    // One alone at its side is still struck at ten.
    assert.equal(decide({ health: 10, armor: 15, threats: [at('husk', 1.5)] }).do, 'fight');
});

test("the shulkers of an End city are no horde to hide from: the one in reach is fought, the towers' others left alone", () => {
    const city = [at('shulker', 9), ...[16, 20, 22, 25, 28, 30, 33, 35].map(distance => at('shulker', distance))];
    const answer = decide({ armor: 20, weapon: 7, shield: true, bow: true, threats: city });
    assert.equal(answer.do, 'fight', JSON.stringify(answer));
    assert.equal(decide({ armor: 20, weapon: 7, threats: [at('shulker', 25), at('shulker', 30)] }).do, 'nothing');
});
