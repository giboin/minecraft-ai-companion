// Is the model better at telling what kind of message a player sent when it is asked just that?
// Plays a list of player messages, no game, three ways:
//   brain    the turn as it was before: one schema-constrained answer, the kind read off it;
//   decider  the closed question of triage.ts alone, read through the first token (decider.ts);
//   held     both, as the companion does: the question, then the turn held to what was read,
//            or left whole to the model when the reading is not sure enough.
// Needs the inference server of the profile running, with the model loaded.
//
//   node scripts/bench-decide.ts [--profile andy.json] [--model <id>] [--only <text>] [--json <file>]
//
// The kinds offered are those the state allows: nothing to add to nor to stop when the bot is idle.
import { readFileSync, writeFileSync } from 'node:fs';
import { Brain, type ChatModel, type ChatTurn } from '../src/companion/brain.ts';
import { Decider } from '../src/companion/decider.ts';
import { data } from '../src/companion/fake_game.ts';
import { catalogue, DEFAULT_LIBRARY, DEFAULT_PATTERNS, examples, loadLibrary } from '../src/companion/patterns/library.ts';
import { narrowTurn, type Turn, turnSchemaFor } from '../src/companion/schema.ts';
import { CONFIDENT, limitsOf, type MessageKind, type MessageRead, readingLine, readMessage } from '../src/companion/triage.ts';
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
const filter = option('only', '');

type Kind = MessageKind;
type Situation = 'idle' | 'working';

const STATE: Record<Situation, string> = {
    idle: '[STATE] Health 20/20, food 20/20, day. Position 0 64 0.\nInventory: oak_log 6, cobblestone 20.\nCurrent task: none.\nStance: doing nothing special.\nIn sight: trees, stone.',
    working:
        '[STATE] Health 20/20, food 20/20, day. Position 0 64 0.\nInventory: oak_log 6, cobblestone 20.\nCurrent task: get 32 cobblestone, then: build a cobblestone wall 5 wide and 3 high.\nStance: doing nothing special.\nIn sight: trees, stone.',
};

/**
 * What was said before the message under test: while working, the order the work comes from and
 * the answer to it, as the conversation log keeps them. Without it the brain is judged on a
 * situation it never meets, a task in progress that nobody asked for.
 */
const BEFORE: Record<Situation, { role: 'user' | 'assistant'; content: string }[]> = {
    idle: [],
    working: [
        { role: 'user', content: 'louis: fais un mur en pierre de 5 de large et 3 de haut' },
        { role: 'assistant', content: '{"queue":"replace","tasks":[{"type":"obtain","item":"cobblestone","count":32},{"type":"build","shape":"wall","block":"cobblestone","width":5,"height":3,"boxes":[]}],"reply":"Un mur, c\'est parti !"}' },
    ],
};

interface Case {
    readonly say: string;
    readonly when: Situation;
    /** The kinds that are right. Several: the message can honestly be read both ways, and it is left out of the accuracy. */
    readonly kinds: readonly Kind[];
}
const one = (when: Situation, kind: Kind, ...says: string[]): Case[] => says.map(say => ({ say, when, kinds: [kind] }));

const CASES: Case[] = [
    ...one('idle', 'talk', 'salut, ça va ?', "tu as quoi dans ton inventaire ?", 'merci, c\'est parfait', "je m'appelle Louis", 'il fait nuit, fais attention aux zombies', "c'est quoi le meilleur outil pour miner du diamant ?", 'haha bien joué', 'how are you?', "j'aime bien les maisons en bois", "t'as vu le creeper tout à l'heure ?", 'tu préfères le jour ou la nuit ?', 'on est où là ?'),
    ...one('working', 'talk', 'tu en es où ?', "qu'est-ce que tu fais ?", 'ça avance bien ?', 'pourquoi tu creuses là ?', 'combien de pierre il te reste à miner ?', 'super, continue comme ça', "t'es courageux dis donc", 'what are you doing?'),
    ...one('idle', 'order', 'fais-moi une pioche en fer', 'construis un enclos', 'viens ici', 'suis-moi', 'creuse une cave de 4 par 4', 'donne-moi 3 torches', 'range tout dans le coffre', 'retiens cet endroit comme maison', "j'ai faim, chasse-moi quelque chose", 'il me faut une épée en diamant', 'éclaire cet endroit avec des torches', 'va à la maison', 'craft a shield', 'tu peux me faire un seau ?', 'explore un peu les environs', 'fais se reproduire les vaches', 'tue le dragon', 'débarrasse-nous de ces zombies', 'go kill some skeletons'),
    ...one('idle', 'order', "ne touche jamais aux diamants des coffres, ils sont à moi", 'ne prends rien dans ce coffre', 'tu peux prendre ce que tu veux dans le coffre de la maison', "garde les diamants pour moi, n'y touche pas", "où est le village le plus proche ?", 'regarde ce qu\'il y a dans le coffre'),
    ...one('working', 'order', 'laisse tomber, viens plutôt ici', "non, finalement fais-moi une épée en pierre à la place", 'oublie le mur, plante un champ de blé', 'stop, suis-moi', 'arrête ça et donne-moi ta pierre', 'change of plan, come here'),
    ...one('working', 'add', 'ensuite range tout dans le coffre', 'après ça, fais-moi une pioche en pierre', 'et aussi un four', "quand t'as fini, viens me voir", 'puis construis un enclos à côté', 'then give me the leftover', 'ajoute aussi un coffre après le mur', 'et après tu me rejoins', 'tant que tu y es, fais aussi des torches', 'une fois le mur fini, creuse une cave'),
    ...one('working', 'stop', 'arrête tout', 'stop', 'laisse tomber', "c'est bon, arrête", 'annule', 'oublie ça', 'stop that', 'non non arrête, pas besoin'),
    // Honestly unclear: what matters here is how sure each model says it is.
    { say: 'tu sais faire un enclos ?', when: 'idle', kinds: ['talk', 'order'] },
    { say: 'il nous faudrait du bois', when: 'idle', kinds: ['talk', 'order'] },
    { say: 'un four ce serait bien', when: 'idle', kinds: ['talk', 'order'] },
    { say: 'on pourrait faire une maison ici', when: 'idle', kinds: ['talk', 'order'] },
    { say: 'attends', when: 'working', kinds: ['talk', 'stop'] },
    { say: 'il faudrait aussi des torches', when: 'working', kinds: ['talk', 'add', 'order'] },
    { say: 'fais-moi une pioche en pierre', when: 'working', kinds: ['order', 'add'] },
    { say: 'ok', when: 'working', kinds: ['talk'] },
];

const library = loadLibrary([DEFAULT_LIBRARY, DEFAULT_PATTERNS], data).patterns;
const model = createModel({ ...profile.model }) as ChatModel;
const decider = Decider.for(model);
if (!decider) throw new Error(`The first token of ${profile.model.model} cannot be read: no decider to measure.`);
const brain = new Brain({ model, name: profile.name, template, persona: profile.persona, turnSchema: turnSchemaFor(library.values()) });

const conversation = (test: Case): ChatTurn[] => [...BEFORE[test.when], { role: 'user', content: `louis: ${test.say}` }];

/** The kind of message a turn treats the player's as: what it did with the queue says it. */
function kindOf(turn: Turn, when: Situation): Kind {
    const acts = turn.tasks.length > 0 || (turn.stance !== 'keep' && turn.stance !== 'free');
    if (when === 'idle') return acts ? 'order' : 'talk';
    if (turn.queue === 'append' && acts) return 'add';
    if (turn.queue === 'replace') return acts ? 'order' : 'stop';
    return acts ? 'order' : 'talk';
}

function think(test: Case, read?: MessageRead): Promise<Turn> {
    const limits = read ? limitsOf(read.reading, test.when === 'working') : null;
    const state = read && limits && read.reading !== 'unclear' ? `${STATE[test.when]}\n${readingLine(read.reading)}` : STATE[test.when];
    const input = { turns: conversation(test), summary: '', facts: [], places: ['home', 'pen.center', 'pen.gate'], patterns: catalogue(library), patternExamples: examples(library), state };
    return limits ? brain.think(input, undefined, narrowTurn(brain.turnSchema, limits), false) : brain.think(input);
}

type Condition = 'brain' | 'decider' | 'held';

interface Row {
    condition: Condition;
    say: string;
    when: Situation;
    kinds: readonly Kind[];
    /** Null: the decider alone was not sure enough to say, or the model gave no valid answer. */
    kind: Kind | null;
    /** The reading was not sure enough: the turn was left whole to the model. */
    unsure: boolean;
    confidence: number | null;
    ms: number;
    turn?: string;
}

async function play(test: Case, condition: Condition): Promise<Row> {
    const row: Row = { condition, say: test.say, when: test.when, kinds: test.kinds, kind: null, unsure: false, confidence: null, ms: 0 };
    const started = Date.now();
    try {
        const read = condition === 'brain' ? null : await readMessage(decider!, STATE[test.when], conversation(test), test.when === 'working');
        if (read) {
            row.confidence = read.decision.confidence;
            row.unsure = read.reading === 'unclear';
        }
        if (condition === 'decider') row.kind = row.unsure ? null : read!.decision.choice;
        else {
            const turn = await think(test, read ?? undefined);
            row.turn = JSON.stringify(turn);
            row.kind = kindOf(turn, test.when);
        }
    } catch (err) {
        row.turn = err instanceof Error ? err.message : String(err);
    }
    row.ms = Date.now() - started;
    return row;
}

const rows: Row[] = [];
const selected = CASES.filter(test => test.say.includes(filter));
const say = console.log;
console.log = () => {};
const CONDITIONS: Condition[] = ['brain', 'decider', 'held'];
const isRight = (row: Row) => row.kind !== null && row.kinds.includes(row.kind);

for (const condition of CONDITIONS) {
    for (const test of selected) {
        const row = await play(test, condition);
        rows.push(row);
        const verdict = row.unsure && row.kind === null ? '?  ' : isRight(row) ? 'ok ' : 'KO!';
        say(`${condition.padEnd(8)} ${verdict} ${String(row.kind ?? '-').padEnd(5)} ${row.confidence === null ? '    ' : row.confidence.toFixed(2)} ${String(row.ms).padStart(6)}ms  [${row.when}] ${test.say}${verdict === 'KO!' ? `  (wanted ${row.kinds.join('/')})${row.turn ? `\n      ${row.turn}` : ''}` : ''}`);
    }
}

const percent = (part: number, whole: number) => (whole === 0 ? '   -' : `${Math.round((100 * part) / whole)}%`.padStart(4));
const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
const KINDS: Kind[] = ['talk', 'order', 'add', 'stop'];

say(`\n${profile.model.model}, clear cases (one right kind). Unsure: under ${CONFIDENT}, the reading holds nothing and the model writes its turn whole.`);
say(`condition    n  right  unsure  wrong   ${KINDS.map(kind => kind.padStart(5)).join(' ')}  mean ms`);
for (const condition of CONDITIONS) {
    const clear = rows.filter(row => row.condition === condition && row.kinds.length === 1);
    const perKind = KINDS.map(kind => percent(clear.filter(row => row.kinds[0] === kind && isRight(row)).length, clear.filter(row => row.kinds[0] === kind).length).padStart(5));
    const unsure = clear.filter(row => row.unsure).length;
    const wrong = clear.filter(row => row.kind !== null && !isRight(row)).length;
    say(`${condition.padEnd(9)} ${String(clear.length).padStart(4)}  ${percent(clear.filter(isRight).length, clear.length)}    ${percent(unsure, clear.length)}  ${String(wrong).padStart(5)}   ${perKind.join(' ')}  ${String(Math.round(mean(clear.map(row => row.ms)))).padStart(7)}`);
}

say('\nUnclear cases: what each condition makes of them.');
for (const test of selected.filter(candidate => candidate.kinds.length > 1)) {
    const cells = CONDITIONS.map(condition => {
        const row = rows.find(candidate => candidate.condition === condition && candidate.say === test.say && candidate.when === test.when)!;
        return `${condition}: ${row.kind ?? 'unsure'}${row.confidence === null ? '' : ` ${row.confidence.toFixed(2)}`}`;
    });
    say(`  [${test.when}] ${test.say}  ->  ${cells.join(' | ')}`);
}

const out = option('json', '');
if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
process.exit(0);
