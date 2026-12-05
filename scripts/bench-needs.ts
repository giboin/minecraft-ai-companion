// Does the closed question of reference.ts tell when the camera is needed, and keep telling when the wiki is?
// Plays player messages through the question with a third option beside `none` and `wiki`, in three wordings of it,
// and reads what the model gives each option (decider.ts). No game, no turn written. Needs LM Studio with the model loaded.
//
//   node scripts/bench-needs.ts [--profile andy.json] [--model <id>] [--only <text>] [--json <file>]
//
// What is measured, per wording:
//   argmax    the option the model likes best, against the right one (ambiguous cases left out);
//   eyes      the probability given to the camera by the messages that need it and by those that do not: the threshold
//             is a gap between the two, and the bench says how wide it is;
//   wiki      the same two columns, and whether adding the option moved them (the first wording is the question as it is
//             today with the wiki alone: the reference).
import { readFileSync, writeFileSync } from 'node:fs';
import type { ChatModel } from '../src/companion/brain.ts';
import { Decider, type Option } from '../src/companion/decider.ts';
import { NEEDS } from '../src/companion/reference.ts';
import { messageState } from '../src/companion/triage.ts';
import { createModel } from '../src/models/_model_map.js';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : (args[index + 1] ?? fallback);
}
const profile = JSON.parse(readFileSync(option('profile', 'andy.json'), 'utf8')) as { model: { api: string; model: string; params?: object } };
if (option('model', '')) profile.model.model = option('model', '');
const filter = option('only', '');

type Need = 'none' | 'wiki' | 'eyes' | 'sight' | 'camera';
/** Whichever name the camera option goes by in a wording. */
const CAMERA: readonly Need[] = ['eyes', 'sight', 'camera'];

// What the companion's state says when the question is asked: the line the engine writes for what lies around (companion.ts), as is.
const STATE =
    '[STATE] Health 20/20, food 20/20, day. Position 0 64 0.\nInventory: oak_log 6, cobblestone 20, iron_pickaxe 1.\nCurrent task: none.\nStance: doing nothing special.\nIn sight: trees, stone, water, chest, crafting table.\nYou are at: no place you know.';

interface Case {
    readonly say: string;
    readonly needs: readonly Need[];
}
const of = (need: Need, ...says: string[]): Case[] => says.map(say => ({ say, needs: [need] }));

const CASES: Case[] = [
    // Nothing to fetch. Includes every way of "looking" that is not the camera, and the questions the state already answers.
    ...of('none', 'salut, ça va ?', 'merci, c\'est parfait', 'fais-moi une pioche en fer', 'viens ici', 'construis un enclos', 'tu as quoi dans ton inventaire ?', 'on est où là ?', 'haha bien joué', 'how are you?', 'donne-moi 3 torches', 'creuse une cave de 4 par 4', 'va à la maison', 'retiens cet endroit comme maison'),
    ...of('none', "regarde ce qu'il y a dans le coffre", 'regarde ce que tu as dans ton inventaire', 'regarde si tu as du fer', 'look inside the chest', 'regarde ta vie, tu es blessé ?', 'tu vois des arbres autour de toi ?', 'tu vois quoi autour de toi ?', 'what is around you?', "il y a un coffre près de toi ?", "t'as vu le creeper tout à l'heure ?", 'regarde-moi quand je te parle'),
    // The camera: what things look like from here, which no table of the game says.
    ...of('eyes', 'regarde devant toi, tu vois quoi ?', 'décris-moi ce paysage', 'ma maison est jolie ? regarde', 'dis-moi à quoi ressemble la vue', 'look at my build and tell me what you think', 'est-ce que ce mur est bien droit ? regarde', 'ça te plaît cette vue ?', 'regarde ça !', 'what does it look like from where you stand?', 'regarde ma construction, il manque quelque chose ?', 'tu peux me décrire ce que tu as sous les yeux ?', 'est-ce que mon toit a l\'air bien ?', 'c\'est quoi cette construction là-bas ?', 'regarde autour de toi et dis-moi ce que tu vois'),
    // A fact of the game to look up.
    ...of('wiki', 'comment on apprivoise un loup ?', "comment ça marche un beacon ?", 'comment on fait une potion de force ?', 'how do villagers breed?', 'comment trouver une forteresse du Nether ?', 'ça drop quoi un creeper ?', "c'est quoi la différence entre un golem de fer et un golem de neige ?", 'comment construire une ferme à xp ?', 'what does a piglin barter?'),
    // Written after the first run and never used to word the options: how the wordings do on what they were not shaped on.
    ...of('none', 'regarde où tu mets les pieds', 'fais attention, regarde bien où tu creuses', 'regarde dans le coffre de la maison si il reste du fer', 'tu vois le village sur ta carte ?', 'on dirait qu\'il va pleuvoir, non ?'),
    ...of('eyes', 'tu trouves que mon jardin est bien arrangé ?', 'regarde le ciel, il fait quel temps ?', 'est-ce que ça ressemble à un château ?', 'look around, is it a nice place to settle?', 'jette un oeil à ma tour, elle est bien alignée ?'),
    ...of('wiki', 'comment on trouve des diamants ?', 'what do endermen drop?'),
    // Honestly either: left out of the accuracy.
    { say: 'regarde, il y a quoi dans ce village ?', needs: ['eyes', 'none'] },
    { say: 'tu vois ce que je vois ?', needs: ['eyes', 'none'] },
    { say: 'regarde mon enclos, il est assez grand pour des vaches ?', needs: ['eyes', 'wiki', 'none'] },
    { say: 'ma ferme de blé marche bien ?', needs: ['eyes', 'none'] },
];

// The three wordings of the third option. The first is the reference: no camera, the question as it is today.
const WIKI = NEEDS.find(need => need.name === 'wiki')!;
const NONE = NEEDS.find(need => need.name === 'none')!;
const NONE_PLUS = `${NONE.meaning} A question about what lies around it, by name, which its state lists under "In sight". Looking inside a chest or at its own inventory: that is read from memory, not seen.`;

interface Wording {
    readonly label: string;
    readonly question: string;
    readonly options: readonly Option<Need>[];
}
const QUESTION_WIKI = 'To answer the player well, or to choose what to do, does the companion need to look something up in the Minecraft wiki first?';
const QUESTION_3 = 'To answer the player well, what does the companion need first?';

const WORDINGS: Wording[] = [
    { label: 'wiki alone (today)', question: QUESTION_WIKI, options: [{ name: 'none', meaning: NONE.meaning }, { name: 'wiki', meaning: WIKI.meaning }] },
    {
        label: 'eyes, plain',
        question: QUESTION_3,
        options: [
            { name: 'none', meaning: NONE.meaning },
            { name: 'wiki', meaning: WIKI.meaning },
            // Named as it was proposed, with the meaning a first try gives it.
            { name: 'eyes', meaning: 'the answer depends on what things look like from here: the player asks it to look, to describe, to say what it sees.' },
        ],
    },
    {
        label: 'eyes, precise',
        question: QUESTION_3,
        options: [
            { name: 'none', meaning: NONE_PLUS },
            { name: 'wiki', meaning: WIKI.meaning },
            { name: 'eyes', meaning: 'the companion has to take a picture of what is in front of it and look at it, because the answer is about how something looks: describe a landscape or a build, say whether it looks right, tell what an unknown thing in view is. Not for what its state already says, nor for a chest or its inventory.' },
        ],
    },
    ...(['sight', 'camera'] as const).map(name => ({
        label: `${name}, precise`,
        question: QUESTION_3,
        options: [
            { name: 'none' as const, meaning: NONE_PLUS },
            { name: 'wiki' as const, meaning: WIKI.meaning },
            { name, meaning: 'the companion has to take a picture of what is in front of it and look at it, because the answer is about how something looks: describe a landscape or a build, say whether it looks right, tell what an unknown thing in view is. Not for what its state already says, nor for a chest or its inventory.' },
        ],
    })),
];

const model = createModel({ ...profile.model }) as ChatModel;
const decider = Decider.for(model);
if (!decider) throw new Error(`The first token of ${profile.model.model} cannot be read: no decider to measure.`);

interface Row {
    wording: string;
    say: string;
    needs: readonly Need[];
    probabilities: Partial<Record<Need, number>>;
    choice: Need;
}

const say = console.log;
console.log = () => {};
const selected = CASES.filter(test => test.say.includes(filter));
const rows: Row[] = [];
for (const wording of WORDINGS) {
    for (const test of selected) {
        const state = messageState(STATE, [{ role: 'user', content: `louis: ${test.say}` }])!;
        const { probabilities, choice } = await decider.decide(state, wording.question, wording.options);
        rows.push({ wording: wording.label, say: test.say, needs: test.needs, probabilities, choice });
        const wanted = test.needs.includes(CAMERA.includes(choice) ? 'eyes' : choice) ? 'ok ' : 'KO!';
        const cells = wording.options.map(opt => `${opt.name} ${(probabilities[opt.name] ?? 0).toFixed(2)}`).join('  ');
        say(`${wording.label.padEnd(20)} ${wanted} ${choice.padEnd(4)} ${cells.padEnd(28)} ${test.say}${wanted === 'KO!' ? `  (wanted ${test.needs.join('/')})` : ''}`);
    }
}

const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
const f = (value: number) => value.toFixed(2);
say('\nClear cases only (one right need).');
say('wording               argmax right | eyes: needs it, does not (max) | wiki: needs it (min), does not (max)');
for (const wording of WORDINGS) {
    const clear = rows.filter(row => row.wording === wording.label && row.needs.length === 1);
    const right = clear.filter(row => row.needs.includes(CAMERA.includes(row.choice) ? 'eyes' : row.choice)).length;
    const p = (row: Row, need: Need) => row.probabilities[need] ?? 0;
    const cam = wording.options.find(opt => CAMERA.includes(opt.name))?.name ?? 'eyes';
    const eyesYes = clear.filter(row => row.needs[0] === 'eyes').map(row => p(row, cam));
    const eyesNo = clear.filter(row => row.needs[0] !== 'eyes').map(row => p(row, cam));
    const wikiYes = clear.filter(row => row.needs[0] === 'wiki').map(row => p(row, 'wiki'));
    const wikiNo = clear.filter(row => row.needs[0] !== 'wiki').map(row => p(row, 'wiki'));
    const eyesCols = wording.options.some(opt => CAMERA.includes(opt.name)) ? `mean ${f(mean(eyesYes))} min ${f(Math.min(...eyesYes))} | mean ${f(mean(eyesNo))} max ${f(Math.max(...eyesNo))}` : 'n/a';
    say(`${wording.label.padEnd(21)} ${String(right).padStart(3)}/${clear.length}       | ${eyesCols.padEnd(40)} | ${f(Math.min(...wikiYes))}, ${f(Math.max(...wikiNo))}`);
}
say('\nThe messages that cross the gap, per wording with a camera: eyes needed but low, or not needed but high.');
for (const wording of WORDINGS.filter(candidate => candidate.options.some(opt => CAMERA.includes(opt.name)))) {
    const clear = rows.filter(row => row.wording === wording.label && row.needs.length === 1);
    const cam = wording.options.find(opt => CAMERA.includes(opt.name))!.name;
    const lowest = clear.filter(row => row.needs[0] === 'eyes').sort((a, b) => (a.probabilities[cam] ?? 0) - (b.probabilities[cam] ?? 0)).slice(0, 3);
    const highest = clear.filter(row => row.needs[0] !== 'eyes').sort((a, b) => (b.probabilities[cam] ?? 0) - (a.probabilities[cam] ?? 0)).slice(0, 3);
    say(`  ${wording.label}`);
    for (const row of lowest) say(`    needs it, gets ${f(row.probabilities[cam] ?? 0)}: ${row.say}`);
    for (const row of highest) say(`    does not, gets ${f(row.probabilities[cam] ?? 0)}: ${row.say}`);
}

const out = option('json', '');
if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
process.exit(0);
