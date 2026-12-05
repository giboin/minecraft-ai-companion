// Writes `turns.json`: what `validateTurn` of TypeScript answers to a list of turns, each in a fake
// game and a context described as data, so that `validate.rs` can be put in the same game, given the
// same turn, and held to the same answer: the tasks, or the REJECTED lines, character for character.
// Run from the root of the repository: `node companion-rs/crates/tasks/fixtures/validate/write.ts`.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { data, FakeContainers, FakeGame } from '../../../../../src/companion/fake_game.ts';
import { DEFAULT_LIBRARY, loadLibrary } from '../../../../../src/companion/patterns/library.ts';
import type { Pattern } from '../../../../../src/companion/patterns/schema.ts';
import type { PlaceFound } from '../../../../../src/companion/places.ts';
import type { Turn } from '../../../../../src/companion/schema.ts';
import type { Position, Seed } from '../../../../../src/companion/types.ts';
import { validateTurn, type ValidationContext } from '../../../../../src/companion/validate.ts';

const library = loadLibrary(DEFAULT_LIBRARY, data);

// Test data, as in patterns.test.ts: a pattern with a script that gets something, one with parameters nobody can guess.
const TAUGHT: Pattern[] = [
    { format: 1, name: 'gather_eggs', doc: 'Pick up an egg a chicken laid.', steps: [{ type: 'script', ensures: { has: 'egg' }, do: ['pickup'] }] },
    {
        format: 1,
        name: 'paddock',
        doc: 'A pen for one kind of animal.',
        params: { animal: { choices: ['cow', 'sheep'], doc: 'Which animal is kept there.' }, count: { min: 2, max: 8 }, size: { default: 5, min: 3, max: 9 } },
        steps: [{ type: 'do', pattern: 'pen', args: { width: '=size', length: '=size' } }],
    },
    {
        format: 1,
        name: 'plaza',
        doc: 'A low wall with a post.',
        structures: { wall: { boxes: [{ block: 'cobblestone', from: [0, 0, 0], to: [11, 0, 0] }, { block: 'cobblestone', from: [0, 0, 11], to: [0, 3, 11] }] } },
        steps: [{ type: 'structure', name: 'wall' }],
    },
];
const taught = new Map<string, Pattern>([...library.patterns, ...TAUGHT.map(pattern => [pattern.name, pattern] as const)]);

/** The game of a case, as data: what is set on a new `FakeGame`. */
interface Game {
    inv?: Record<string, number>;
    visible?: string[];
    groundLevel?: number;
    placed?: Record<string, string>;
    /** Boxes of one block, both corners included: [x0, y0, z0, x1, y1, z1, block]. */
    filled?: [number, number, number, number, number, number, string][];
    ambient?: number;
    dimension?: string;
    herds?: Record<string, { adults: number; young: number; led: number }>;
    here?: Position;
    way?: 'north' | 'south' | 'east' | 'west';
    ledTo?: Position;
    noPlayer?: boolean;
    perceived?: Position[] | null;
}

/** The context of a case, as data. */
interface Context {
    player?: string | null;
    knownPlaces?: string[];
    hasRoom?: boolean;
    patterns?: 'library' | 'taught';
    /** The searches the player agreed to; left out, any search is accepted. */
    agreed?: string[];
    containers?: { block: string; at: Position; dimension: string; items: Record<string, number> }[];
    forbidden?: string[];
    seedKinds?: string[];
    placeAt?: Record<string, Position>;
    /** What a finder of places answers to each name, and the portals it knows by dimension. */
    found?: Record<string, PlaceFound>;
    portals?: Record<string, Position[]>;
}

function gameOf(setup: Game): FakeGame {
    const game = new FakeGame();
    if (setup.inv) game.inv = { ...setup.inv };
    for (const kind of setup.visible ?? []) game.visible.add(kind);
    if (setup.groundLevel !== undefined) game.groundLevel = setup.groundLevel;
    for (const [key, block] of Object.entries(setup.placed ?? {})) game.placed.set(key, block);
    for (const [x0, y0, z0, x1, y1, z1, block] of setup.filled ?? []) for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) game.placed.set(`${x},${y},${z}`, block);
    if (setup.ambient !== undefined) game.ambient = setup.ambient;
    if (setup.dimension !== undefined) game.dimension = setup.dimension;
    for (const [mob, herd] of Object.entries(setup.herds ?? {})) game.herds[mob] = { ...herd };
    if (setup.here) game.here = setup.here;
    if (setup.way) game.way = setup.way;
    if (setup.ledTo) game.ledTo = setup.ledTo;
    if (setup.noPlayer) game.player = null;
    if (setup.perceived !== undefined) game.perceived = setup.perceived;
    return game;
}

function contextOf(setup: Context, game: FakeGame, offered: string[]): ValidationContext {
    const containers = setup.containers ? new FakeContainers() : undefined;
    for (const seen of setup.containers ?? []) containers?.opened(seen);
    for (const item of setup.forbidden ?? []) containers?.addRule({ item, area: null, allowed: false });
    const seed: Seed | undefined = setup.seedKinds ? { kinds: () => setup.seedKinds!, locate: () => null, biome: () => null } : undefined;
    return {
        data,
        world: game,
        player: setup.player === undefined ? 'louis' : setup.player,
        knownPlaces: setup.knownPlaces ?? [],
        hasRoom: setup.hasRoom ?? false,
        ...(setup.patterns ? { patterns: setup.patterns === 'library' ? library.patterns : taught } : {}),
        ...(setup.agreed ? { searches: { agreed: item => setup.agreed!.includes(item), offered: item => void offered.push(item) } } : {}),
        ...(containers ? { containers } : {}),
        ...(seed ? { seed } : {}),
        ...(setup.placeAt ? { placeAt: name => setup.placeAt![name] } : {}),
        ...(setup.found || setup.portals
            ? { places: { find: name => setup.found?.[name] ?? { kind: 'none', known: setup.knownPlaces ?? [] }, known: (kind, dimension) => (kind === 'nether_portal' ? (setup.portals?.[dimension] ?? []) : []) } }
            : {}),
    };
}

const cases: unknown[] = [];
function record(name: string, game: Game, context: Context, tasks: object[], stance: Turn['stance'] = 'keep') {
    const turn = { queue: 'replace', tasks, stance, remember: [], reply: '' } as unknown as Turn;
    const offered: string[] = [];
    const validation = validateTurn(turn, contextOf(context, gameOf(game), offered));
    cases.push({ name, game, context, turn, validation, offered });
}

const obtain = (item: string, count: number | null = 1) => ({ type: 'obtain', item, count });
const build = (shape: string, block: string | null, more: object = {}) => ({ type: 'build', shape, block, width: null, length: null, height: null, at: null, direction: null, boxes: [], ...more });
const field = (block: string) => build('floor', block, { width: 3, length: 3 });
const call = (pattern: string, args: object, more: object = {}) => ({ type: 'do', pattern, args, at: null, direction: null, site: null, terrain: null, ...more });
const dig = (more: object = {}) => ({ type: 'dig', width: 3, length: 4, height: 3, depth: 5, at: null, direction: null, ...more });
const farmer: Game = { inv: { wooden_hoe: 1, wheat_seeds: 9, water_bucket: 1, carrot: 9 }, groundLevel: 64 };
const open: Game = { groundLevel: 64 };

// ---- obtain ----
record('obtain: an item nobody knows', {}, {}, [obtain('unobtainium')]);
record('obtain: a name close to others', {}, {}, [obtain('milk')]);
record('obtain: a count of nothing', {}, {}, [obtain('torch', 0)]);
record('obtain: the usual counts', {}, {}, [obtain('torch', null), obtain('stone_pickaxe', null), obtain('cobblestone', null)]);
record('obtain: an ore, not what it gives', {}, { patterns: 'taught' }, [obtain('iron_ore')]);
record('obtain: what a pattern gets', {}, { patterns: 'taught' }, [obtain('egg')]);
record('obtain: what nothing gets', {}, {}, [obtain('egg')]);
record('obtain: bedrock', {}, { patterns: 'taught' }, [obtain('bedrock')]);
record('obtain: what lacks something else', {}, {}, [obtain('saddle')]);
record('obtain: a saddle in a chest', {}, { containers: [{ block: 'chest', at: { x: 5, y: 64, z: 5 }, dimension: 'overworld', items: { saddle: 1 } }] }, [obtain('saddle')]);
record('obtain: a saddle kept out of reach', {}, { containers: [{ block: 'chest', at: { x: 5, y: 64, z: 5 }, dimension: 'overworld', items: { saddle: 1 } }], forbidden: ['saddle'] }, [obtain('saddle')]);
record('obtain: a spawn egg', { visible: ['short_grass'] }, { patterns: 'library' }, [obtain('cow_spawn_egg')]);
record('obtain: a spawn egg, a pen known', { visible: ['wheat:ripe'] }, { knownPlaces: ['pen.center'] }, [obtain('sheep_spawn_egg')]);
record('obtain: a spawn egg of nothing kept', {}, {}, [obtain('zombie_spawn_egg')]);
record('obtain: bread, wheat ripe', { ...farmer, visible: ['wheat:ripe'] }, {}, [obtain('bread')]);
record('obtain: bread, wheat growing', { ...farmer, visible: ['wheat:growing'] }, {}, [obtain('bread')]);
record('obtain: bread, nothing sown', farmer, {}, [obtain('bread')]);
record('obtain: bread, nothing sown, a field taught', farmer, { patterns: 'library' }, [obtain('bread')]);
record('obtain: bread, sown in this turn', farmer, {}, [field('wheat'), obtain('bread')]);
record('obtain: a melon slice, sown in this turn', { inv: { wooden_hoe: 1, melon_seeds: 9, water_bucket: 1 }, groundLevel: 64 }, {}, [field('melons'), obtain('melon_slice')]);
record('obtain: a pumpkin, stems growing', { groundLevel: 64, visible: ['pumpkin_stem:growing'] }, {}, [obtain('pumpkin', 2)]);
record('obtain: a carrot is far to seek', {}, { agreed: [] }, [obtain('carrot', 4)]);
record('obtain: what is made of something far to seek', {}, {}, [obtain('slime_block')]);
record('obtain: what the End holds', {}, {}, [obtain('dragon_egg')]);
record('obtain: what is made of what the Nether holds', {}, {}, [obtain('comparator'), obtain('netherite_ingot'), obtain('nether_wart')]);
record('obtain: in the nether, what the overworld holds', { dimension: 'the_nether' }, {}, [obtain('carrot'), obtain('nether_wart')]);
record('obtain: a family, and a colour asked for', { inv: { gray_wool: 3 } }, {}, [obtain('bed'), obtain('white_bed')]);

// ---- search ----
record('search: agreed to by nobody asking', {}, {}, [{ type: 'search', item: 'carrot', count: 4 }, { type: 'search', item: 'slime_ball', count: null }]);
record('search: not agreed to yet', {}, { agreed: [] }, [{ type: 'search', item: 'slime_ball', count: 1 }]);
record('search: agreed to', {}, { agreed: ['slime_ball'] }, [{ type: 'search', item: 'slime_ball', count: 1 }, { type: 'search', item: 'carrot', count: 1 }]);
record('search: what is found around', {}, {}, [{ type: 'search', item: 'oak_log', count: 4 }]);
record('search: what is out of reach', {}, {}, [{ type: 'search', item: 'nether_wart', count: 1 }, { type: 'search', item: 'dragon_egg', count: 1 }]);
record('search: what cannot be had', {}, {}, [{ type: 'search', item: 'trident', count: 1 }, { type: 'search', item: 'unobtainium', count: 1 }, { type: 'search', item: 'carrot', count: 0 }]);

// ---- give, store, come, goto, mark ----
record('give and store', { inv: { dirt: 3 } }, { knownPlaces: ['home'] }, [{ type: 'give', item: 'dirt', count: 2 }, { type: 'give', item: ' All ', count: null }, { type: 'store', item: 'everything', count: null, into: null }, { type: 'store', item: 'dirt', count: 1, into: 'Home' }, { type: 'store', item: 'planks', count: null, into: ' player ' }]);
record('give and store: what is wrong', {}, {}, [{ type: 'give', item: 'dirt', count: 0 }, { type: 'give', item: 'dirtt', count: 1 }, { type: 'store', item: 'dirt', count: 1, into: 'nowhere' }]);
record('give, store, come: nobody is talking', {}, { player: null }, [{ type: 'give', item: 'dirt', count: 1 }, { type: 'store', item: 'dirt', count: 1, into: 'player' }, { type: 'come' }, { type: 'store', item: 'dirt', count: 1, into: null }]);
record('store: the player out of sight', { noPlayer: true }, {}, [{ type: 'store', item: 'dirt', count: 1, into: 'player' }]);
record('store: no ender chest known', {}, { containers: [] }, [{ type: 'store', item: 'diamond', count: 2, into: 'ender' }]);
record('store: an ender chest known', {}, { containers: [{ block: 'ender_chest', at: { x: 1, y: 64, z: 1 }, dimension: 'overworld', items: {} }] }, [{ type: 'store', item: 'diamond', count: 2, into: 'Ender Chest' }]);
record('store: an ender chest, no memory of chests', {}, {}, [{ type: 'store', item: 'diamond', count: 2, into: 'ender' }]);
record('come, explore, mark', {}, {}, [{ type: 'come' }, { type: 'explore' }, { type: 'mark', place: ' The Base ' }, { type: 'goto', place: 'the base' }, { type: 'mark', place: '  ' }]);
record('goto: a place nobody knows', {}, {}, [{ type: 'goto', place: 'the mine' }]);
record('goto: a place nobody knows, others known', {}, { knownPlaces: ['home', 'pen.center'] }, [{ type: 'goto', place: 'the mine' }]);
record('goto: a place found by the way it is said', {}, { found: { 'the base': { kind: 'one', key: 'home', dimension: 'overworld' } } }, [{ type: 'goto', place: 'the base' }]);
record('goto: a place in another world', {}, { found: { 'the fortress': { kind: 'one', key: 'fortress', dimension: 'the_nether' } } }, [{ type: 'goto', place: 'the fortress' }]);
record('goto: a name of several places', {}, { found: { home: { kind: 'many', candidates: ['home (plains, 12 blocks)', 'home_2 (desert, 300 blocks)'] } } }, [{ type: 'goto', place: 'home' }]);
record('goto: the nether, a portal in sight', { visible: ['nether_portal'] }, {}, [{ type: 'goto', place: 'the nether' }, { type: 'goto', place: 'The_Nether' }]);
record('goto: the nether, a portal remembered', {}, { portals: { overworld: [{ x: 50, y: 64, z: 50 }] } }, [{ type: 'goto', place: 'nether' }]);
record('goto: the nether, no portal', {}, {}, [{ type: 'goto', place: 'the nether' }]);
record('goto: the nether, already there', { dimension: 'the_nether' }, {}, [{ type: 'goto', place: 'le nether' }, { type: 'goto', place: 'overworld' }]);

// ---- locate, take, reserve ----
const kinds = ['slime_chunk', 'village', 'ocean_monument', 'ancient_city', 'ruined_portal', 'ruined_portal_nether'];
record('locate: the seed tools off', {}, {}, [{ type: 'locate', what: 'village', go: false, y: null }]);
record('locate: what the seed finds', {}, { seedKinds: kinds }, [{ type: 'locate', what: 'Ocean Monument', go: false, y: null }, { type: 'locate', what: 'monument', go: true, y: null }, { type: 'locate', what: 'ancient-city', go: false, y: -51 }]);
record('locate: what it does not', {}, { seedKinds: kinds }, [{ type: 'locate', what: 'unicorn_stable', go: false, y: null }, { type: 'locate', what: 'ruined', go: false, y: null }, { type: 'locate', what: 'village', go: true, y: 900 }, { type: 'locate', what: 'village', go: true, y: -200 }]);
record('take', {}, { knownPlaces: ['home'] }, [{ type: 'take', item: 'diamond', count: 3, place: 'home' }, { type: 'take', item: null, count: null, place: 'player' }, { type: 'take', item: ' ', count: null, place: 'Ender chest' }, { type: 'take', item: 'planks', count: null, place: null }]);
record('take: what is wrong', {}, { knownPlaces: ['home'] }, [{ type: 'take', item: 'diamond', count: 0, place: null }, { type: 'take', item: 'diamond', count: 1, place: 'nearest' }, { type: 'take', item: 'diamont', count: 1, place: null }]);
record('take: a place in another world', {}, { found: { 'the fortress': { kind: 'one', key: 'fortress', dimension: 'the_nether' } } }, [{ type: 'take', item: null, count: null, place: 'the fortress' }]);
record('take and reserve: the player out of sight', { noPlayer: true }, {}, [{ type: 'take', item: 'diamond', count: null, place: 'player' }, { type: 'reserve', item: null, place: 'player', allowed: false }, { type: 'reserve', item: 'diamond', place: null, allowed: false }]);
record('take and reserve: nobody is talking', {}, { player: null }, [{ type: 'take', item: null, count: null, place: 'player' }, { type: 'reserve', item: null, place: 'Player', allowed: true }, { type: 'take', item: null, count: null, place: null }]);
record('reserve', {}, { knownPlaces: ['home'] }, [{ type: 'reserve', item: 'diamond', place: null, allowed: false }, { type: 'reserve', item: null, place: 'home', allowed: true }, { type: 'reserve', item: null, place: 'player', allowed: false }]);
record('reserve: what is wrong', {}, { knownPlaces: ['home'] }, [{ type: 'reserve', item: null, place: null, allowed: false }, { type: 'reserve', item: 'unobtainium', place: null, allowed: false }, { type: 'reserve', item: 'planks', place: null, allowed: false }, { type: 'reserve', item: null, place: 'nowhere_known', allowed: false }]);

// ---- animals ----
const cows = (adults: number): Game => ({ herds: { cow: { adults, young: 0, led: 0 } }, visible: ['wheat:ripe'] });
record('breed: two pairs of five cows', cows(5), {}, [{ type: 'breed', animal: 'cow', count: 8 }, { type: 'breed', animal: 'Cows', count: null }]);
record('breed: one cow', cows(1), {}, [{ type: 'breed', animal: 'cow', count: null }]);
record('breed: what is wrong', cows(4), {}, [{ type: 'breed', animal: 'wolf', count: null }, { type: 'breed', animal: 'cow', count: 0 }]);
record('breed: wheat growing', { herds: { cow: { adults: 2, young: 0, led: 0 } }, visible: ['wheat:growing'] }, {}, [{ type: 'breed', animal: 'cow', count: null }]);
record('breed: no wheat', { herds: { cow: { adults: 2, young: 0, led: 0 } }, visible: ['short_grass'] }, {}, [{ type: 'breed', animal: 'cow', count: null }]);
record('breed: pigs, carrots far to seek', { herds: { pig: { adults: 2, young: 0, led: 0 } } }, {}, [{ type: 'breed', animal: 'pig', count: null }]);
record('breed: in a pen known', { herds: { sheep: { adults: 2, young: 0, led: 2 } }, ledTo: { x: 10, y: 64, z: 10 }, inv: { wheat: 2 } }, { knownPlaces: ['pen.center'], placeAt: { 'pen.center': { x: 10, y: 64, z: 10 } } }, [{ type: 'breed', animal: 'sheep', count: null }]);
record('herd: chickens to a pen', { herds: { chicken: { adults: 3, young: 0, led: 0 } }, visible: ['short_grass'] }, { knownPlaces: ['pen.center'] }, [{ type: 'herd', animal: 'chicken', count: null, to: 'pen.center' }, { type: 'herd', animal: 'chickens', count: 3, to: 'the barn' }]);
record('herd: what is wrong', {}, { knownPlaces: ['pen.center'] }, [{ type: 'herd', animal: 'wolf', count: 2, to: 'pen.center' }, { type: 'herd', animal: 'cow', count: 0, to: 'pen.center' }]);
record('herd: nowhere to go, nothing to lead with', { visible: ['short_grass'] }, {}, [{ type: 'herd', animal: 'sheep', count: 4, to: 'pen.center' }]);
record('herd: nowhere to go, a pen taught', { visible: ['short_grass'] }, { patterns: 'library' }, [{ type: 'herd', animal: 'sheep', count: 4, to: 'pen.center' }]);
record('herd: then bred where they are led', { visible: ['wheat:ripe'] }, { knownPlaces: ['pen.center'] }, [{ type: 'herd', animal: 'cow', count: 2, to: 'pen.center' }, { type: 'breed', animal: 'cow', count: null }]);
record('a farm in one turn', { visible: ['short_grass'] }, { patterns: 'library' }, [call('pen', { width: null, length: null }), call('field', { crop: 'wheat', width: null, length: null, irrigate: null }), { type: 'herd', animal: 'sheep', count: 2, to: 'pen.center' }, { type: 'breed', animal: 'sheep', count: null }]);
record('a field after the animals', { visible: ['short_grass'] }, { knownPlaces: ['pen.center'] }, [{ type: 'herd', animal: 'sheep', count: 2, to: 'pen.center' }, field('wheat')]);

// ---- build ----
record('build: the shapes', { inv: { cobblestone: 64 } }, { hasRoom: true }, [
    build('single', 'torch'),
    build('wall', 'cobblestone', { width: 5, height: 3, direction: 'east' }),
    build('floor', 'cobblestone', { width: 3, length: 4 }),
    build('pillar', 'cobblestone', { height: 4 }),
    build('hole', null, { width: 2, length: 2, height: 3 }),
    build('box', 'cobblestone', { width: 3, length: 3, height: 3 }),
    build('hollow_box', 'cobblestone', { width: 5, length: 5, height: 4 }),
    build('frame', 'obsidian', { width: 4, height: 5 }),
    build('fill_space', null, { at: 'room' }),
    build('light_space', null, { at: 'The Room' }),
]);
record('build: boxes', { inv: { cobblestone: 64 } }, {}, [build('boxes', null, { boxes: [{ block: 'cobblestone', from: [0, 0, 1], to: [2, 0, 1] }, { block: 'air', from: [1, 0, 1], to: [1, 0, 1] }, { block: 'water', from: [1, -1, 2], to: [1, -1, 2] }, { block: 'carrot', from: [0, 0, 3], to: [0, 0, 3] }] })]);
record('build: what is wrong with a shape', {}, {}, [
    build('wall', 'cobblestone', { width: 5 }),
    build('floor', 'cobblestone', { length: 5 }),
    build('wall', null, { width: 5, height: 2 }),
    build('wall', 'air', { width: 5, height: 2 }),
    build('wall', 'stick', { width: 5, height: 2 }),
    build('wall', 'cobblestome', { width: 5, height: 2 }),
    build('wall', 'cobblestone', { width: 50, height: 2 }),
    build('boxes', null),
    build('boxes', null, { boxes: [{ block: 'stick', from: [0, 0, 1], to: [0, 0, 1] }] }),
    build('boxes', null, { boxes: [{ block: 'cobblestone', from: [0, 0, 1], to: [0, 0, 40] }] }),
]);
record('build: where', { visible: ['chest'] }, { knownPlaces: ['home'] }, [build('single', 'torch', { at: 'player' }), build('single', 'torch', { at: 'Louis' }), build('single', 'torch', { at: 'home' }), build('single', 'torch', { at: 'chest' }), build('single', 'torch', { at: 'Here' }), build('single', 'torch', { at: 'spruce_log' })]);
record('build: where nobody knows', {}, {}, [build('single', 'torch', { at: 'room' }), build('single', 'torch', { at: 'the mine' })]);
record('build: at a place of several', {}, { found: { home: { kind: 'many', candidates: ['home (plains, 12 blocks)', 'home_2 (desert, 300 blocks)'] } } }, [build('single', 'torch', { at: 'home' })]);
record('build: at the player, nobody talking', {}, { player: null }, [build('single', 'torch', { at: 'me' })]);
record('build: light here, in the open', {}, {}, [build('light_space', null)]);
record('build: light here, too large', { perceived: null }, {}, [build('light_space', null)]);
record('build: light here, in a cave', { perceived: [{ x: 0, y: 64, z: 0 }] }, {}, [build('light_space', null)]);
record('build: a bed of the wool carried', { inv: { gray_wool: 3, oak_planks: 3, crafting_table: 1 } }, {}, [build('single', 'bed')]);
record('build: a bed of nothing carried', {}, {}, [build('single', 'bed')]);
record('build: fields by the names of what they give', farmer, {}, [field('carrot'), field('sugar cane'), field('nether_wart'), field('Wheat')]);
record('build: a shelter, then inside and outside', {}, { patterns: 'library' }, [build('hollow_box', 'cobblestone', { width: 5, length: 5, height: 4 }), build('single', 'chest', { at: 'inside' }), call('field', { crop: 'wheat', width: 3, length: 3, irrigate: null }, { at: 'outside' })]);
record('build: fire and water', {}, {}, [build('single', 'fire'), build('single', 'water')]);

// ---- patterns ----
record('do: a pen, then to its centre', {}, { patterns: 'library' }, [call(' Pen ', { width: 7, length: 5 }, { direction: 'north' }), { type: 'goto', place: 'pen.center' }]);
record('do: a pattern nobody knows', {}, { patterns: 'library' }, [call('pigsty', {})]);
record('do: no pattern taught', {}, {}, [call('pen', {})]);
record('do: wrong arguments', {}, { patterns: 'library' }, [call('pen', { width: 20, size: 2 })]);
record('do: at a place nobody knows', {}, { patterns: 'library' }, [call('pen', {}, { at: 'nowhere' })]);
record('do: a parameter nobody gave', {}, { patterns: 'taught' }, [call('paddock', { animal: null, count: 4, size: null }), call('paddock', {}), call('paddock', { animal: 'cow', count: 4 })]);
record('do: mushrooms in daylight', { groundLevel: 64, inv: { brown_mushroom: 4 }, ambient: 15 }, { patterns: 'library' }, [call('field', { crop: 'brown_mushroom', width: 3, length: 3, irrigate: null }, { direction: 'north' })]);
record('do: mushrooms in a cave', { groundLevel: 64, inv: { brown_mushroom: 4 } }, { patterns: 'library' }, [call('field', { crop: 'brown_mushroom', width: 3, length: 3, irrigate: null }, { direction: 'north' })]);
record('do: right on what is planted', { groundLevel: 64, inv: { jungle_sapling: 4 }, placed: { '0,64,-1': 'spruce_sapling' } }, { patterns: 'library' }, [call('giant_tree', { sapling: 'jungle_sapling' }, { direction: 'north', site: 'exact' })]);
record('do: beside what is planted', { groundLevel: 64, inv: { jungle_sapling: 4 }, placed: { '0,64,-1': 'spruce_sapling' } }, { patterns: 'library' }, [call('giant_tree', { sapling: 'jungle_sapling' }, { direction: 'north' })]);
record('do: too much to remove', { groundLevel: 64, filled: [[-5, 64, -12, 6, 67, -1, 'stone']] }, { patterns: 'taught' }, [call('plaza', {}, { direction: 'north', site: 'exact' })]);
record('do: beside what is in the way', { groundLevel: 64, filled: [[-5, 64, -12, 6, 67, -1, 'stone']] }, { patterns: 'taught' }, [call('plaza', {}, { direction: 'north' })]);
record('do: water every way', { groundLevel: 64, filled: [[-24, 63, -24, 24, 63, 24, 'water']] }, { patterns: 'library' }, [call('pen', { width: 3, length: 3 }, { direction: 'north' })]);
record('do: exactly on what this turn builds', {}, { patterns: 'library' }, [call('pen', { width: null, length: null }), call('field', { crop: 'wheat', width: null, length: null, irrigate: null }, { at: 'pen.center', site: 'exact' })]);
record('do: a nether portal, levelled', { groundLevel: 64 }, { patterns: 'library' }, [call('nether_portal', { width: null, height: null }, { terrain: 'level', direction: 'west' })]);
record('do: trees felled and sown back', { visible: ['oak_log'] }, { patterns: 'library' }, [call('fell_and_replant', { trees: 2 })]);

// ---- dig ----
record('dig: at the surface', { ...open, here: { x: 0, y: 64, z: 0 } }, {}, [dig({ depth: 0 })]);
record('dig: deep enough', { ...open, here: { x: 0, y: 64, z: 0 } }, {}, [dig({ depth: 5, at: 'player' }), dig({ depth: 5 })]);
record('dig: water beside', { here: { x: 0, y: 40, z: 0 }, placed: { '0,40,-5': 'water' } }, {}, [dig({ depth: 0, direction: 'north' })]);
record('dig: lava every way', { here: { x: 0, y: 40, z: 0 }, placed: { '0,40,-5': 'lava', '0,40,5': 'lava', '5,40,0': 'lava', '-5,40,0': 'lava' } }, {}, [dig({ depth: 0, direction: 'north' })]);
record('dig: under the leaves', { groundLevel: 64, here: { x: 0, y: 70, z: 0 }, filled: [[-3, 67, -12, 3, 67, 0, 'birch_leaves']] }, {}, [dig({ depth: 6, direction: 'north' })]);
record('dig: a room that is none', {}, {}, [dig({ width: 40 }), dig({ height: 1 }), dig({ at: 'the mine' })]);
record('dig: at a place known', { here: { x: 0, y: 40, z: 0 } }, { knownPlaces: ['home'], placeAt: { home: { x: 100, y: 30, z: 100 } } }, [dig({ depth: 0, at: 'home' }), dig({ depth: 0, at: 'chest' })]);

// ---- the turn ----
// A table written as an object answers for what every object inherits: such a word is a name nobody knows, like any other.
record('names every object answers to', {}, { patterns: 'library' }, [obtain('constructor'), obtain('__proto__'), { type: 'goto', place: 'constructor' }, { type: 'goto', place: '__proto__' }, build('single', 'Constructor'), call('pen', { constructor: 5 }), field('')]);
record('the turn: more than ten tasks', {}, {}, Array.from({ length: 12 }, () => ({ type: 'explore' })));
record('the turn: stances', {}, {}, [], 'follow');
record('the turn: guard', {}, {}, [{ type: 'come' }], 'guard');
record('the turn: free', {}, {}, [], 'free');
record('the turn: stay', {}, {}, [], 'stay');
record('the turn: follow nobody', {}, { player: null }, [{ type: 'explore' }], 'follow');
record('the turn: what was fine is kept', {}, {}, [{ type: 'explore' }, obtain('unobtainium'), { type: 'mark', place: 'camp' }, { type: 'goto', place: 'camp' }]);

const lines = (list: readonly unknown[]) => `[\n${list.map(one => JSON.stringify(one)).join(',\n')}\n]`;
writeFileSync(join(import.meta.dirname, 'turns.json'), `{"taught":${lines(TAUGHT)},\n"cases":${lines(cases)}}\n`);
const refused = cases.filter(one => !(one as { validation: { ok: boolean } }).validation.ok).length;
console.log(`${cases.length} turns, ${refused} of them refused`);
