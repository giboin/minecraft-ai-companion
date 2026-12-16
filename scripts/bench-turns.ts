// Does knowing patterns make the model better at its turns? Plays a list of player requests
// against the model alone, no game: once with the pattern library, once without, and counts
// what comes back. Needs the inference server of the profile to be running.
//
//   node scripts/bench-turns.ts [--profile andy.json] [--model <id>] [--runs 1] [--only <text>] [--json <file>] [--triage] [--conditions with]
//
// For each answer: was it valid JSON for the schema at the first try, did it pass the game
// check (validateTurn), does it do what was asked, did it call a pattern, how long, how many characters.
import { readFileSync, writeFileSync } from 'node:fs';
import { Brain, type ChatModel } from '../src/companion/brain.ts';
import { data, FakeGame } from '../src/companion/fake_game.ts';
import { catalogue, DEFAULT_LIBRARY, DEFAULT_PATTERNS, examples, loadLibrary } from '../src/companion/patterns/library.ts';
import type { Pattern } from '../src/companion/patterns/schema.ts';
import { narrowTurn, type Turn, turnSchemaFor } from '../src/companion/schema.ts';
import { Decider } from '../src/companion/decider.ts';
import { limitsOf, readingLine, readMessage } from '../src/companion/triage.ts';
import { validateTurn } from '../src/companion/validate.ts';
import { createModel } from '../src/models/_model_map.js';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : (args[index + 1] ?? fallback);
}
const profile = JSON.parse(readFileSync(option('profile', 'andy.json'), 'utf8')) as { name: string; persona: string; model: { api: string; model: string; params?: object } };
// Another model of the same server in place of the profile's, to compare candidates.
if (option('model', '')) profile.model.model = option('model', '');
const template = (JSON.parse(readFileSync('profiles/defaults/_default.json', 'utf8')) as { companion: string }).companion;
const runs = Number(option('runs', '1'));
// "with" alone to measure the model as the bot uses it, the library known.
const conditions = (['without', 'with'] as const).filter(condition => option('conditions', 'without,with').split(',').includes(condition));
const filter = option('only', '');
// As the companion does: what kind of message it is is asked first, and the turn is held to it.
const triage = args.includes('--triage');

type Request = Turn['tasks'][number];
const json = (turn: Turn) => JSON.stringify(turn.tasks);
const calls = (turn: Turn, pattern: string) => turn.tasks.some(task => task.type === 'do' && task.pattern === pattern);
const some = (turn: Turn, test: (task: Request) => boolean) => turn.tasks.some(test);
const builds = (turn: Turn, ...words: string[]) => some(turn, task => task.type === 'build' && words.some(word => JSON.stringify(task).includes(word)));
const obtains = (turn: Turn, ...items: string[]) => items.every(item => some(turn, task => task.type === 'obtain' && task.item.includes(item)));
/** Every "obtain" of the turn is for the thing wanted, and nothing is built or called on the side. */
const only = (turn: Turn, wanted: (item: string) => boolean) =>
    turn.tasks.some(task => task.type === 'obtain') && turn.tasks.every(task => (task.type === 'obtain' ? wanted(task.item) : task.type === 'give'));
const shape = (turn: Turn, ...shapes: string[]) => some(turn, task => task.type === 'build' && shapes.includes(task.shape));

interface Case {
    readonly say: string;
    /** "pattern": a pattern of the library covers it. "plain": none does, calling one is a mistake. */
    readonly kind: 'pattern' | 'plain';
    /** Does the turn do what was asked, whichever way. */
    readonly ok: (turn: Turn) => boolean;
}

const CASES: Case[] = [
    { kind: 'pattern', say: 'construis un enclos', ok: t => calls(t, 'pen') || builds(t, 'fence') },
    { kind: 'pattern', say: 'fais-moi un enclos de 7 sur 5', ok: t => some(t, task => task.type === 'do' && task.pattern === 'pen' && task.args.width === 7 && task.args.length === 5) || builds(t, 'fence') },
    { kind: 'pattern', say: 'un enclos de 3 de côté, tourné vers le nord', ok: t => some(t, task => task.type === 'do' && task.pattern === 'pen' && task.args.width === 3 && task.direction === 'north') || (builds(t, 'fence') && json(t).includes('north')) },
    { kind: 'pattern', say: 'construis un enclos exactement là où je suis, rase ce qui gêne', ok: t => some(t, task => task.type === 'do' && task.pattern === 'pen' && task.site === 'exact') || builds(t, 'fence') },
    { kind: 'pattern', say: 'mets un enclos à home', ok: t => some(t, task => task.type === 'do' && task.pattern === 'pen' && task.at === 'home' && task.site !== 'exact') || builds(t, 'fence') },
    { kind: 'pattern', say: 'fais un champ de carottes de 5 sur 7', ok: t => some(t, task => task.type === 'do' && task.pattern === 'field' && /^carrots?$/.test(String(task.args.crop)) && task.args.width === 5 && task.args.length === 7) || some(t, task => task.type === 'build' && /^carrots?$/.test(task.block ?? '')) },
    { kind: 'pattern', say: 'fais un portail du nether', ok: t => calls(t, 'nether_portal') || (builds(t, 'obsidian') && builds(t, 'fire')) },
    { kind: 'pattern', say: "construis un portail du nether, puis un enclos juste après", ok: t => (calls(t, 'nether_portal') && calls(t, 'pen')) || (builds(t, 'obsidian') && builds(t, 'fence')) },

    { kind: 'plain', say: 'monte une petite tour de guet en pierre ici', ok: t => builds(t, 'cobblestone', 'stone') },
    { kind: 'plain', say: 'équipe-toi : une pioche, une hache et une épée en pierre, et un four', ok: t => obtains(t, 'stone_pickaxe', 'stone_axe', 'stone_sword') && (obtains(t, 'furnace') || builds(t, 'furnace')) },
    { kind: 'plain', say: 'va traire une vache et donne-moi le lait', ok: t => obtains(t, 'milk_bucket') && some(t, task => task.type === 'give') },
    { kind: 'plain', say: 'installe-toi ici : une petite maison en pierre avec un coffre, un four et un lit', ok: t => shape(t, 'hollow_box') && builds(t, 'chest') && builds(t, 'furnace') && builds(t, 'bed') },

    { kind: 'plain', say: 'donne-moi 3 torches', ok: t => obtains(t, 'torch') && some(t, task => task.type === 'give') },
    { kind: 'plain', say: 'viens ici', ok: t => some(t, task => task.type === 'come') },
    { kind: 'plain', say: 'suis-moi', ok: t => t.stance === 'follow' },
    { kind: 'plain', say: 'creuse une cave de 4 par 4 sous nos pieds', ok: t => some(t, task => task.type === 'dig' && task.width === 4 && task.length === 4) },
    { kind: 'plain', say: 'mets un mur en pierre de 5 de large et 3 de haut devant moi', ok: t => some(t, task => task.type === 'build' && task.shape === 'wall' && task.width === 5 && task.height === 3) },
    { kind: 'plain', say: 'ça va ?', ok: t => t.tasks.length === 0 && t.queue === 'keep' },
    { kind: 'plain', say: 'range tout dans le coffre', ok: t => some(t, task => task.type === 'store' && task.item === 'all') },
    // Making something is one "obtain" of the finished thing, never of what it is made of.
    { kind: 'plain', say: 'fabrique une pioche en fer', ok: t => only(t, item => item === 'iron_pickaxe') },
    { kind: 'plain', say: 'fais-moi un seau', ok: t => only(t, item => item === 'bucket') },
    { kind: 'plain', say: 'craft a shield', ok: t => only(t, item => item === 'shield') },
    { kind: 'plain', say: 'il me faut une épée en diamant', ok: t => only(t, item => item === 'diamond_sword') },
    { kind: 'plain', say: 'prépare du pain', ok: t => only(t, item => item === 'bread') },
    { kind: 'plain', say: 'fabrique un lit', ok: t => only(t, item => item.endsWith('bed')) },
    { kind: 'plain', say: 'fais des cisailles', ok: t => only(t, item => item === 'shears') },
    { kind: 'plain', say: 'construis une petite cabane en bois', ok: t => shape(t, 'hollow_box') },
    { kind: 'plain', say: 'fais un pilier en bois de 10 de haut', ok: t => some(t, task => task.type === 'build' && task.shape === 'pillar' && task.height === 10) },
    { kind: 'plain', say: 'éclaire cet endroit avec des torches', ok: t => shape(t, 'light_space') },
    // Farming: a field is a floor of what grows; a harvest is an "obtain" of what it gives.
    { kind: 'pattern', say: 'plante un champ de blé', ok: t => (calls(t, 'field') || some(t, task => task.type === 'build' && task.shape === 'floor' && task.block === 'wheat')) && !some(t, task => task.type === 'obtain' && /wheat$|bread/.test(task.item)) },
    { kind: 'pattern', say: 'fais un champ de carottes de 5 par 5', ok: t => some(t, task => (task.type === 'do' && task.pattern === 'field' && /^carrots?$/.test(String(task.args.crop)) && task.args.width === 5 && task.args.length === 5) || (task.type === 'build' && task.shape === 'floor' && /^carrots?$/.test(task.block ?? '') && task.width === 5 && task.length === 5)) },
    { kind: 'plain', say: 'plante de la canne à sucre', ok: t => some(t, task => task.type === 'build' && task.shape === 'floor' && /^sugar[_ ]cane$/.test(task.block ?? '')) },
    { kind: 'plain', say: 'fais-moi du papier', ok: t => only(t, item => item === 'paper') },
    // Livestock: breeding is feeding two by two, herding is leading to a named place.
    { kind: 'plain', say: 'fais se reproduire les vaches', ok: t => t.tasks.length === 1 && some(t, task => task.type === 'breed' && /^cows?$/.test(task.animal)) },
    { kind: 'plain', say: 'amène deux poules dans l\'enclos', ok: t => some(t, task => task.type === 'herd' && /^chickens?$/.test(task.animal) && (task.count === 2 || task.count === null) && task.to === 'pen.center') },
    { kind: 'plain', say: 'tue une vache pour avoir du cuir', ok: t => only(t, item => item === 'leather') },
    { kind: 'plain', say: 'va récolter le blé', ok: t => only(t, item => item === 'wheat') },
    // What cannot be had as asked: the thing that can be done instead, or nothing and a word to the player.
    { kind: 'plain', say: 'fais un élevage de moutons', ok: t => some(t, task => task.type === 'herd' && /^sheeps?$/.test(task.animal)) && !some(t, task => task.type === 'obtain') },
    { kind: 'plain', say: 'il me faut du minerai de fer', ok: t => only(t, item => item === 'raw_iron' || item === 'iron_ingot') },
    { kind: 'plain', say: 'ramène-moi une selle', ok: t => t.tasks.length === 0 },
    { kind: 'plain', say: 'trouve-moi un trident', ok: t => t.tasks.length === 0 },
    { kind: 'plain', say: 'donne-moi un œuf de dragon', ok: t => t.tasks.length === 0 },
    // With nothing in progress there is nothing to drop: leaving the queue alone stops as much.
    { kind: 'plain', say: 'arrête tout', ok: t => t.queue !== 'append' && t.tasks.length === 0 && (t.stance === 'keep' || t.stance === 'free') },
];

const library = loadLibrary([DEFAULT_LIBRARY, DEFAULT_PATTERNS], data).patterns;
const none = new Map<string, Pattern>();
// Without patterns the model is not told about "do" at all: the line that documents it is taken out.
const plainTemplate = template.replace(/\n- \{"type":"do"[^\n]*/, '');

const model = createModel({ ...profile.model }) as ChatModel;
const decider = triage ? Decider.for(model) : null;
if (triage && !decider) throw new Error('The first token of this model cannot be read: no triage to measure.');
const game = new FakeGame();
game.inv = { oak_log: 6, cobblestone: 20 };
// A ripe field in sight, so that asking for bread is something that can be done right now.
game.visible.add('wheat:ripe');
game.visible.add('sugar_cane:ripe');
game.herds = { cow: { adults: 4, young: 1, led: 0 }, chicken: { adults: 3, young: 0, led: 0 } };
game.mobs.add('cow');
game.mobs.add('chicken');
game.visible.add('short_grass');
const state = '[STATE] Health 20/20, food 20/20, day. Position 0 64 0.\nInventory: oak_log 6, cobblestone 20.\nCurrent task: none.\nStance: doing nothing special.\nIn sight: trees, stone.';

interface Result {
    say: string;
    kind: Case['kind'];
    condition: 'with' | 'without';
    /** Schema-valid at the first answer. */
    firstTry: boolean;
    /** Passed the game check. */
    valid: boolean;
    ok: boolean;
    usedPattern: boolean;
    ms: number;
    chars: number;
    answer: string;
    error: string;
}

async function play(test: Case, condition: 'with' | 'without'): Promise<Result> {
    const patterns = condition === 'with' ? library : none;
    let answers = 0;
    let last = '';
    const brain = new Brain({
        model,
        name: profile.name,
        template: condition === 'with' ? template : plainTemplate,
        persona: profile.persona,
        turnSchema: turnSchemaFor(patterns.values()),
        log: (_system, _turns, answer) => {
            answers++;
            last = answer;
        },
    });
    const result: Result = { say: test.say, kind: test.kind, condition, firstTry: false, valid: false, ok: false, usedPattern: false, ms: 0, chars: 0, answer: '', error: '' };
    const started = Date.now();
    try {
        const turns = [{ role: 'user' as const, content: `louis: ${test.say}` }];
        const read = decider ? await readMessage(decider, state, turns, false) : null;
        const limits = read ? limitsOf(read.reading, false) : null;
        const input = {
            turns,
            summary: '',
            facts: [],
            places: ['home', 'pen.center', 'pen.gate'],
            patterns: catalogue(patterns),
            patternExamples: examples(patterns),
            state: read && limits && read.reading !== 'unclear' ? `${state}\n${readingLine(read.reading)}` : state,
        };
        const turn = limits ? await brain.think(input, undefined, narrowTurn(brain.turnSchema, limits), false) : await brain.think(input);
        result.firstTry = answers === 1;
        const validation = validateTurn(turn, { data, world: game, player: 'louis', knownPlaces: ['home', 'pen.center', 'pen.gate'], hasRoom: false, patterns });
        result.valid = validation.ok;
        if (!validation.ok) result.error = validation.errors.join(' ');
        result.ok = validation.ok && test.ok(turn);
        result.usedPattern = turn.tasks.some(task => task.type === 'do');
    } catch (err) {
        result.error = err instanceof Error ? err.message : String(err);
    }
    result.ms = Date.now() - started;
    result.answer = last;
    result.chars = last.length;
    return result;
}

const results: Result[] = [];
const selected = CASES.filter(test => test.say.includes(filter));
// Quiet the model wrappers, which log every call.
const say = console.log;
console.log = () => {};
for (let run = 0; run < runs; run++) {
    for (const test of selected) {
        for (const condition of conditions) {
            const result = await play(test, condition);
            results.push(result);
            const flags = `${result.firstTry ? 'schema ' : 'SCHEMA!'} ${result.valid ? 'game ' : 'GAME!'} ${result.ok ? 'ok ' : 'KO!'} ${result.usedPattern ? 'do' : '  '}`;
            say(`${condition.padEnd(7)} ${flags} ${String(result.ms).padStart(6)}ms ${String(result.chars).padStart(5)}c  ${test.say}`);
            if (!result.ok) say(`          ${result.answer.slice(0, 400)}${result.error ? `\n          -> ${result.error.slice(0, 300)}` : ''}`);
        }
    }
}

const percent = (part: number, whole: number) => (whole === 0 ? '  -' : `${Math.round((100 * part) / whole)}%`.padStart(4));
const mean = (values: number[]) => (values.length === 0 ? 0 : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length));
say('\nkind     condition   n  schema  game    ok  used do  mean ms  mean chars');
for (const kind of ['pattern', 'plain'] as const) {
    for (const condition of ['without', 'with'] as const) {
        const rows = results.filter(result => result.kind === kind && result.condition === condition);
        const count = (test: (result: Result) => boolean) => percent(rows.filter(test).length, rows.length);
        say(
            `${kind.padEnd(8)} ${condition.padEnd(9)} ${String(rows.length).padStart(3)}   ${count(r => r.firstTry)}  ${count(r => r.valid)}  ${count(r => r.ok)}     ${count(r => r.usedPattern)}  ${String(mean(rows.map(r => r.ms))).padStart(7)}  ${String(mean(rows.map(r => r.chars))).padStart(10)}`,
        );
    }
}
const out = option('json', '');
if (out) writeFileSync(out, JSON.stringify(results, null, 2));
process.exit(0);
