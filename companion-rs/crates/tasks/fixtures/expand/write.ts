// Writes `expanded.json`: what `expand` of TypeScript makes of a list of calls, with every question it
// asked its `resolve` (the `resolveTask` of validate.ts, in a blank world) and the answer it got.
// `expand.rs` is given the same calls and the same answers, and has to ask the same questions and
// come to the same tasks. Run from the root of the repository:
// `node companion-rs/crates/tasks/fixtures/expand/write.ts`.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { data } from '../../../../../src/companion/fake_game.ts';
import { BLANK_WORLD } from '../../../../../src/companion/patterns/blank_world.ts';
import { bind, expand, missingParams, STEP_TYPES } from '../../../../../src/companion/patterns/expand.ts';
import { DEFAULT_LIBRARY, loadLibrary } from '../../../../../src/companion/patterns/library.ts';
import type { Arg, Pattern } from '../../../../../src/companion/patterns/schema.ts';
import { resolveTask } from '../../../../../src/companion/validate.ts';

const library = loadLibrary(DEFAULT_LIBRARY, data);

// The fixtures of patterns.test.ts: patterns that exist only to exercise the mechanics.
const FIXTURES: Pattern[] = [
    {
        format: 1,
        name: 'lookout',
        doc: 'A small cobblestone watchtower, three blocks high, with torches on top.',
        structures: {
            tower: {
                legend: { S: 'cobblestone', T: 'torch', o: 'keep' },
                layers: [['SSS', 'S S', 'SSS'], ['SSS', 'S S', 'SSS'], ['SSS', 'S S', 'SSS'], ['SSS', 'SSS', 'SSS'], ['T T', ' o ', 'T T']],
                marks: { top: 'o' },
            },
        },
        steps: [{ type: 'structure', name: 'tower' }],
    },
    {
        format: 1,
        name: 'roofed_well',
        doc: 'A pit three deep ringed with cobblestone, under a plank roof on four posts.',
        structures: {
            pit: { base: -3, boxes: [{ block: 'air', from: [1, 0, 1], to: [1, 2, 1] }] },
            ring: { legend: { C: 'cobblestone', F: 'fence' }, layers: [['CCC', 'C C', 'CCC'], ['F F', '   ', 'F F']], marks: { water: [1, -2, 1] } },
            scaffold: { base: 2, boxes: [{ block: 'dirt', from: [1, -2, 1], to: [1, -1, 1] }] },
            roof: { base: 2, boxes: [{ block: 'planks', from: [0, 0, 0], to: [2, 0, 2] }] },
            cleanup: { base: 2, boxes: [{ block: 'air', from: [1, -2, 1], to: [1, -1, 1] }] },
        },
        steps: ['pit', 'ring', 'scaffold', 'roof', 'cleanup'].map(name => ({ type: 'structure', name })),
    },
    {
        format: 1,
        name: 'stone_age',
        doc: 'Stone pickaxe, axe and sword, then a furnace.',
        steps: ['stone_pickaxe', 'stone_axe', 'stone_sword', 'furnace'].map(item => ({ type: 'obtain', item, count: 1 })),
    },
    {
        format: 1,
        name: 'settle',
        doc: 'Stone tools, then a small stone house with a chest inside.',
        params: { size: { default: 5, min: 4, max: 9 } },
        steps: [
            { type: 'do', pattern: 'stone_age' },
            { type: 'build', shape: 'hollow_box', block: 'cobblestone', width: '=size', length: '=size', height: 4 },
            { type: 'build', shape: 'single', block: 'chest', at: 'inside' },
        ],
    },
    {
        format: 1,
        name: 'gather_eggs',
        doc: 'Pick up an egg a chicken laid.',
        steps: [{ type: 'script', ensures: { has: 'egg' }, do: ['pickup'] }],
    },
    // And those of this port, for what the tests of TypeScript only reach through the checker.
    {
        format: 1,
        name: 'paddock',
        doc: 'A pen for one kind of animal.',
        params: { animal: { choices: ['cow', 'sheep'], doc: 'Which animal is kept there.' }, count: { min: 2, max: 8 }, size: { default: 5, min: 3, max: 9 } },
        steps: [{ type: 'do', pattern: 'pen', args: { width: '=size', length: '=size' } }],
    },
    { format: 1, name: 'loop', doc: 'Calls itself.', steps: [{ type: 'do', pattern: 'loop' }] },
];
const patterns = new Map<string, Pattern>([...library.patterns, ...FIXTURES.map(pattern => [pattern.name, pattern] as const)]);
const known = (name: string): Pattern => patterns.get(name)!;
const pen = { type: 'structure', name: 'pen' };
const coop = (steps: object[], more: object = {}): Pattern => ({ ...known('pen'), ...more, steps } as Pattern);

interface Options {
    at?: string | null;
    direction?: 'north' | 'south' | 'east' | 'west' | null;
    exact?: boolean;
    terrain?: 'none' | 'clear' | 'level';
    places?: string[];
}
const cases: unknown[] = [];
function record(name: string, pattern: Pattern, args: Record<string, Arg> = {}, options: Options = {}) {
    const calls: unknown[] = [];
    const expansion = expand(pattern, args, {
        data,
        library: patterns,
        at: options.at ?? null,
        direction: options.direction ?? null,
        ...(options.exact ? { exact: true } : {}),
        ...(options.terrain ? { terrain: options.terrain } : {}),
        ...(options.places ? { places: options.places } : {}),
        resolve: (request, places) => {
            const answer = resolveTask(request, { data, world: BLANK_WORLD, player: 'louis', knownPlaces: places, hasRoom: true });
            calls.push({ request, places: [...places], answer });
            return answer;
        },
    });
    cases.push({ name, pattern, args, at: options.at ?? null, direction: options.direction ?? null, exact: options.exact ?? false, terrain: options.terrain ?? null, places: options.places ?? [], calls, expansion });
}

// ---- the calls of patterns.test.ts ------------------------------------------------
record('field', known('field'));
record('field of carrots', known('field'), { crop: 'Carrots', width: 3 });
record('field of kelp', known('field'), { crop: 'kelp' });
record('field wide', known('field'), { width: 'wide' });
record('field dry', known('field'), { irrigate: false });
record('field dry, said no', known('field'), { irrigate: 'no' });
record('field watered, said 1', known('field'), { irrigate: 1 });
record('field maybe', known('field'), { irrigate: 'maybe' });
record('field of width true', known('field'), { width: true });
record('field of carrots, north', known('field'), { crop: 'carrots', width: 3, length: 3 }, { direction: 'north' });
record('nether portal', known('nether_portal'), { width: 5, height: null });
record('pen 3 by 3', known('pen'), { width: 3, length: 3 });
record('pen wrong', known('pen'), { width: 20, size: 2 });
record('settle', known('settle'), { size: 7 });
record('fell and replant', known('fell_and_replant'), { trees: 2 });
record('pen 3 by 3, north', known('pen'), { width: 3, length: 3 }, { direction: 'north' });
record('roofed well', known('roofed_well'), {}, { direction: 'north' });
record('pen, north', known('pen'), {}, { direction: 'north' });
record('lookout, north', known('lookout'), {}, { direction: 'north' });
record('pen, right there', known('pen'), {}, { direction: 'north', exact: true });
record(
    'fenced field',
    {
        format: 1,
        name: 'fenced_field',
        doc: 'Three by three of wheat around a block of water, fenced, with a gate.',
        structures: {
            field: {
                boxes: [
                    { block: 'fence', from: [-2, 0, 1], to: [2, 0, 5] },
                    { block: 'air', from: [-1, 0, 2], to: [1, 1, 4] },
                    { block: 'wheat', from: [-1, 0, 2], to: [1, 0, 4] },
                    { block: 'water', from: [0, -1, 3], to: [0, -1, 3] },
                    { block: 'air', from: [0, 0, 3], to: [0, 0, 3] },
                    { block: 'fence_gate', from: [0, 0, 1], to: [0, 0, 1] },
                ],
            },
        },
        steps: [{ type: 'structure', name: 'field' }],
    },
    {},
    { direction: 'north' },
);
record('gated', { format: 1, name: 'gated', doc: 'A gate.', structures: { s: { boxes: [{ block: 'oak_fence_gate', from: [0, 0, 0], to: [0, 0, 0], facing: 'forward' }] } }, steps: [{ type: 'structure', name: 's' }] }, {}, { direction: 'east' });
record('paddock', known('paddock'), { animal: 'cow', count: 4 });
record('paddock, nothing said', known('paddock'), { animal: null, size: null });
record('paddock, a sheep said its own way', known('paddock'), { animal: ' SHEEP ', count: 2, size: 3 });
record('giant tree', known('giant_tree'), { sapling: 'spruce_sapling' });
record('giant tree of nothing', known('giant_tree'));
record('gather eggs', known('gather_eggs'));

// ---- what the checker's tests reach in expand -------------------------------------
record('a step that is no step', coop([pen, { type: 'dance' }]));
record('a step with no type', coop([pen, { name: 'pen' }]));
record('a step only the player may ask', coop([pen, { type: 'take', item: 'bread', count: 1, place: null }, { type: 'reserve', item: null, place: null, allowed: true }]));
record('a field too many', coop([pen, { type: 'obtain', item: 'wheat_seeds', amount: 4 }]));
record('a count in words', coop([pen, { type: 'obtain', item: 'wheat_seeds', count: 'four' }]));
record('an item misspelt', coop([pen, { type: 'obtain', item: 'weat_seeds' }]));
record('what cannot be had', coop([pen, { type: 'obtain', item: 'bedrock' }]));
record('a wall without height', coop([pen, { type: 'build', shape: 'wall', block: 'cobblestone', width: 5 }]));
record('a count of nothing', coop([pen, { type: 'obtain', item: 'wheat_seeds', count: '=width - 3' }]), { width: 3, length: 3 });
record('a count worked out', coop([pen, { type: 'obtain', item: 'wheat_seeds', count: '=(width + length) * 2 - 1' }, { type: 'obtain', item: 'bread', count: 2.0 }]), { width: 4 });
record('a formula gone wrong', coop([pen, { type: 'obtain', item: 'torch', count: '=width +' }, { type: 'obtain', item: 'torch', count: '=height' }]));
record('a choice is no number', { ...known('field'), steps: [{ type: 'obtain', item: 'torch', count: '=crop + 1' }] } as Pattern);
record('a flag is no number', { ...known('field'), steps: [{ type: 'obtain', item: 'torch', count: '=irrigate + 1' }] } as Pattern);
record('a structure that is none', coop([{ type: 'structure', name: 'barn' }]));
record('a structure step with more', coop([{ type: 'structure', name: 'pen', at: 'home' }]));
record('no structure at all', { format: 1, name: 'bare', doc: 'Nothing.', steps: [{ type: 'structure', name: 'barn' }, { type: 'goto', place: '@door' }] });
record('a mark that is none', coop([pen, { type: 'goto', place: '@door' }]));
record('a mark before it is built', coop([{ type: 'goto', place: '@gate' }, pen]));
record('a mark once built', coop([pen, { type: 'goto', place: '@gate' }, { type: 'herd', animal: 'cow', count: 2, to: '@center' }, { type: 'breed', animal: 'cow', count: null }]));
record('a pattern called with what it has not', coop([pen, { type: 'do', pattern: 'lookout', args: { height: 3 } }]));
record('a pattern nobody knows', coop([pen, { type: 'do', pattern: 'pigsty' }]));
record('a pattern that calls itself', known('loop'));
record('a pattern called right there', coop([{ type: 'do', pattern: 'lookout', site: 'exact', terrain: 'level', at: 'home', direction: 'east' }, { type: 'do', pattern: 'lookout', terrain: 'none' }, pen]), {}, { places: ['home'], exact: true });
record('asked for at a place, levelled', known('pen'), { width: 4 }, { at: 'home', direction: 'west', terrain: 'level', places: ['home'] });
record('asked for at a place nobody knows', known('pen'), {}, { at: 'nowhere' });
record('right there, the ground left alone', known('roofed_well'), {}, { exact: true, terrain: 'none' });
record('a spot marked then gone to', { format: 1, name: 'camp', doc: 'A spot.', steps: [{ type: 'mark', place: 'camp' }, { type: 'goto', place: 'camp' }, { type: 'come' }, { type: 'explore' }, { type: 'dig', width: 3, length: 3, height: 2 }, { type: 'give', item: 'bread' }, { type: 'store', item: 'dirt', count: 3 }, { type: 'search', item: 'diamond' }, { type: 'locate', what: 'village', go: false }] });
record('a build beside the structures', coop([pen, { type: 'build', shape: 'wall', block: 'cobblestone', width: 9, height: 3 }, { type: 'build', shape: 'single', block: 'torch' }, { type: 'build', shape: 'floor', block: 'cobblestone', width: 3, length: 3, at: '@center' }, { type: 'build', shape: 'light_space' }]));
record('a build alone', { format: 1, name: 'wall', doc: 'A wall.', params: { wide: { default: 5, min: 1, max: 9 } }, steps: [{ type: 'build', shape: 'wall', block: 'cobblestone', width: '=wide', height: 3 }, { type: 'build', shape: 'boxes', boxes: [{ block: 'dirt', from: [0, 0, '=wide'], to: ['=wide - 1', 0, '=wide'] }] }] }, { wide: 3 }, { exact: true });

// Scripts.
const script = (ensures: object, lines: string[]) => ({ type: 'script', ensures, do: lines });
record('a script that plays no brick', coop([pen, script({ has: 'egg' }, ['dance wildly'])]));
record('a script that ensures nothing', coop([pen, { type: 'script', do: ['pickup'] }]));
record('a script with more', coop([pen, { type: 'script', ensures: { has: 'egg' }, do: ['pickup'], label: 'eggs' }]));
record('a script before the structure', coop([script({ block: '@gate', is: ['oak_fence_gate'] }, ['activate @gate']), pen]));
record('a script of marks', coop([pen, script({ block: '@gate', is: ['fence_gate', 'air', 'no_such_block'] }, ['goto @center', 'activate @gate then @gate', 'say bonjour à tous @center et @nobody, a@gate', '  write @gate @here', 'sayé @nobody', 'goto @nobody', 'look @center﻿@gate']), script({ creatures: ' Mooshroom Cow', near: '@center', within: '=width - 1', count: '=length' }, ['wait 5']), script({ creatures: 'chicken', near: '@coop' }, ['wait 5']), script({ has: 'eggg', count: '=width +' }, ['pickup']), script({ has: 'wood', count: 3 }, ['pickup'])]));
record('a script of marks, all known', coop([pen, script({ block: '@gate', is: ['fence_gate', 'air', 'no_such_block'] }, ['goto @center', 'activate @gate then @gate', 'say bonjour à tous @center et @nobody, a@gate', '  write @gate @here', 'sayé @nobody', 'look\u00a0@center\ufeff@gate']), script({ creatures: ' Mooshroom Cow', near: '@center', within: '=width - 1', count: '=length' }, ['wait 5']), script({ has: 'wood', count: 3 }, ['pickup'])]));
record('steps of many kinds', { format: 1, name: 'camp', doc: 'A spot.', steps: [{ type: 'mark', place: 'camp' }, { type: 'goto', place: 'camp' }, { type: 'come' }, { type: 'explore' }, { type: 'give', item: 'bread' }, { type: 'store', item: 'dirt', count: 3 }] });

// Arguments.
record('arguments in the order of JavaScript', known('pen'), { size: 2, '10': 1, width: 'wide', '2': null, '1': true, length: 99 });
record('a number where a choice goes', known('field'), { crop: 5, irrigate: 5, width: 'Wheat', length: false });
record('a choice said with spaces', known('field'), { crop: ' Sugar  Cane ', irrigate: ' YES ' });
record('a choice said with a dash', known('field'), { crop: 'sweet-berries', irrigate: '0' });

const binds = [
    [known('field'), {}],
    [known('field'), { crop: 'Sugar Cane', width: 15, irrigate: 'FALSE' }],
    [known('paddock'), { count: 9 }],
    [known('paddock'), { animal: 'cow', count: null }],
    [known('lookout'), { height: 3 }],
].map(([pattern, args]) => ({ pattern, args, bound: bind(pattern as Pattern, args as Record<string, Arg>), missing: missingParams(pattern as Pattern, args as Record<string, Arg>) }));

// One case a line: a change of one shows as one line.
const lines = (list: readonly unknown[]) => `[\n${list.map(one => JSON.stringify(one)).join(',\n')}\n]`;
writeFileSync(join(import.meta.dirname, 'expanded.json'), `{"library":${lines([...patterns.values()])},\n"stepTypes":${JSON.stringify(STEP_TYPES)},\n"binds":${lines(binds)},\n"cases":${lines(cases)}}\n`);
console.log(`${cases.length} cases, ${cases.filter(one => (one as { expansion: { ok: boolean } }).expansion.ok).length} of them expanded`);
