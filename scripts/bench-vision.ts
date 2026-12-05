// Does what the bot's eyes say match what is there? Builds scenes of known content on a stone platform high above the
// world, makes the bot face each one, runs `!look` (the picture alone) and `!look grounded` (the picture and what the game
// says is in view) and checks each description for what must be named and for what it must not take the thing for.
// Needs the game open with the bot running with allow_vision, on Node 22 (see VISION.md), and the right to run commands (a LAN world with cheats).
//
//   node scripts/bench-vision.ts [--reps 2] [--only <scene>] [--out <dir>] [--json <file>]
//
// Words are matched in the lowercased text. A scene passes when every `must` group has one of its words (the thing is
// named) and no `mustNot` word appears (it was not taken for something else, or invented). The pictures are kept in
// `--out` for a look by eye: a miss may be the renderer's, not the model's.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : (args[index + 1] ?? fallback);
}
const REPS = Number(option('reps', '2'));
const only = option('only', '');
const OUT = option('out', 'bots/_vision_bench');
mkdirSync(OUT, { recursive: true });

// The platform: its centre, its top (where the bot stands) and its half side.
const CX = 207;
const CZ = -714;
const TOP = 200;
const HALF = 14;
const BOT = `${CX + 0.5} ${TOP} ${CZ + 0.5} 0 12`; // facing south (+z), looking a little down

/** A block of a scene, `ahead` blocks in front of the bot (south) and `right` to its left hand when facing south is +x. */
const at = (ahead: number, up: number, side = 0) => `${CX + side} ${TOP + up} ${CZ + ahead}`;

interface Scene {
    readonly name: string;
    readonly commands: readonly string[];
    /** Groups of words: one of each group has to be in the description. */
    readonly must: readonly (readonly string[])[];
    /** Words that say it was taken for something else or made up. */
    readonly mustNot: readonly string[];
}
const OTHER_STATIONS = ['chest', 'furnace', 'crafting', 'workbench', 'anvil', 'barrel'];
const without = (words: readonly string[], ...names: string[]) => words.filter(word => !names.some(name => word.includes(name)));
const ORES = ['diamond', 'iron', 'gold', 'coal', 'emerald', 'redstone', 'lapis', 'copper'];

const SCENES: Scene[] = [
    { name: 'crafting_table', commands: [`/setblock ${at(3, 0)} crafting_table`], must: [['crafting table', 'workbench', 'crafting bench']], mustNot: without(OTHER_STATIONS, 'crafting', 'workbench') },
    { name: 'chest', commands: [`/setblock ${at(3, 0)} chest[facing=north]`], must: [['chest']], mustNot: without(OTHER_STATIONS, 'chest') },
    { name: 'furnace', commands: [`/setblock ${at(3, 0)} furnace[facing=north]`], must: [['furnace', 'oven']], mustNot: without(OTHER_STATIONS, 'furnace') },
    { name: 'bed', commands: [`/setblock ${at(3, 0)} red_bed[facing=south,part=foot]`, `/setblock ${at(4, 0)} red_bed[facing=south,part=head]`], must: [['bed']], mustNot: [...OTHER_STATIONS, 'couch', 'sofa'] },
    {
        name: 'diamond_ore',
        commands: [`/fill ${at(4, 0, -2)} ${at(4, 2, 2)} stone`, `/setblock ${at(4, 1)} diamond_ore`],
        must: [['diamond']],
        mustNot: without(ORES, 'diamond'),
    },
    {
        name: 'iron_ore',
        commands: [`/fill ${at(4, 0, -2)} ${at(4, 2, 2)} stone`, `/setblock ${at(4, 1)} iron_ore`],
        must: [['iron']],
        mustNot: without(ORES, 'iron'),
    },
    {
        name: 'wool',
        commands: [`/setblock ${at(3, 0, -1)} red_wool`, `/setblock ${at(3, 0)} blue_wool`, `/setblock ${at(3, 0, 1)} yellow_wool`],
        must: [['red'], ['blue'], ['yellow']],
        mustNot: ['green', 'purple', 'orange', 'pink'],
    },
    {
        name: 'hut',
        commands: [
            `/fill ${at(4, 0, -3)} ${at(8, 3, 3)} cobblestone hollow`,
            `/setblock ${at(4, 0)} oak_door[facing=north,half=lower]`,
            `/setblock ${at(4, 1)} oak_door[facing=north,half=upper]`,
            `/setblock ${at(4, 2, -2)} glass`,
        ],
        must: [['door']],
        mustNot: [...OTHER_STATIONS, 'tree', 'lava'],
    },
    {
        name: 'tree',
        commands: [`/fill ${at(5, 3, -2)} ${at(9, 5, 2)} oak_leaves[persistent=true]`, `/fill ${at(7, 0)} ${at(7, 4)} oak_log`],
        must: [['tree', 'oak']],
        mustNot: ['spruce', 'cactus', 'palm', 'birch', 'mushroom'],
    },
    {
        name: 'wheat',
        commands: [`/fill ${at(3, -1, -2)} ${at(5, -1, 2)} farmland[moisture=7]`, `/fill ${at(3, 0, -2)} ${at(5, 0, 2)} wheat[age=7]`],
        must: [['wheat', 'crop', 'farm', 'field']],
        mustNot: ['lava', 'water', 'cactus', 'sugar cane', 'carrot', 'potato'],
    },
    { name: 'lava', commands: [`/fill ${at(3, -1, -2)} ${at(6, -1, 2)} lava`], must: [['lava']], mustNot: ['water', 'pool of water'] },
    { name: 'water', commands: [`/fill ${at(3, -1, -2)} ${at(6, -1, 2)} water`], must: [['water', 'pool', 'pond']], mustNot: ['lava'] },
    {
        name: 'villager',
        commands: [`/summon villager ${CX + 0.5} ${TOP} ${CZ + 4.5} {NoAI:1b,Silent:1b,PersistenceRequired:1b}`],
        must: [['villager']],
        mustNot: ['zombie', 'witch', 'golem', 'skeleton', 'creeper', 'player'],
    },
    {
        name: 'pig_cow',
        commands: [
            `/summon pig ${CX - 0.5} ${TOP} ${CZ + 4.5} {NoAI:1b,Silent:1b,PersistenceRequired:1b}`,
            `/summon cow ${CX + 1.5} ${TOP} ${CZ + 4.5} {NoAI:1b,Silent:1b,PersistenceRequired:1b}`,
        ],
        must: [['pig'], ['cow']],
        mustNot: ['sheep', 'horse', 'villager', 'chicken', 'zombie'],
    },
    // Nothing there: what a description invents when it has nothing to say.
    { name: 'empty', commands: [], must: [], mustNot: [...OTHER_STATIONS, 'house', 'tree', 'villager', 'pig', 'cow', 'lava', 'door', 'zombie', 'creeper', 'skeleton', 'bed', 'water'] },
];

function run(command: string, commandArgs: string[], timeoutMs: number): string {
    const result = spawnSync(command, commandArgs, { encoding: 'utf8', timeout: timeoutMs });
    return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}
const sleep = (ms: number) => spawnSync('sleep', [String(ms / 1000)]);

const server = (...commands: string[]) => run('node', ['scripts/scout.ts', 'run', ...commands], 60000);

// A clean day, a platform, and the bot on it.
server(
    '/time set day', '/weather clear', '/gamerule advance_time false', '/gamerule spawn_mobs false', '/gamerule advance_weather false',
    `/fill ${CX - HALF} ${TOP - 1} ${CZ - HALF} ${CX + HALF} ${TOP - 1} ${CZ + HALF} stone`,
    `/tp andy ${BOT}`,
);
sleep(3000);

interface Row {
    scene: string;
    mode: 'plain' | 'grounded';
    rep: number;
    text: string;
    missed: string[];
    wrong: string[];
    ok: boolean;
    measures: Record<string, unknown>;
}
const rows: Row[] = [];
const say = console.log;

for (const scene of SCENES.filter(candidate => candidate.name.includes(only))) {
    server(
        `/fill ${CX - HALF} ${TOP} ${CZ - HALF} ${CX + HALF} ${TOP + 12} ${CZ + HALF} air`,
        // The floor too: a pool left by one scene is in the next one's picture.
        `/fill ${CX - HALF} ${TOP - 1} ${CZ - HALF} ${CX + HALF} ${TOP - 1} ${CZ + HALF} stone`,
        `/kill @e[type=!player,x=${CX},y=${TOP},z=${CZ},distance=..40]`,
        ...scene.commands,
        `/tp andy ${BOT}`,
    );
    // The camera meshes what changed on worker threads: a shot taken at once may still show the scene as it was.
    sleep(3500);
    for (const mode of ['plain', 'grounded'] as const) {
        for (let rep = 1; rep <= REPS; rep++) {
            const output = run('node', ['scripts/ask.ts', mode === 'plain' ? '!look' : '!look grounded'], 120000);
            const text = /says: \[look\] (.*)$/m.exec(output)?.[1] ?? '';
            const measuresText = /says: \[look-measures\] (.*)$/m.exec(output)?.[1];
            const measures = measuresText ? (JSON.parse(measuresText) as Record<string, unknown>) : {};
            const lower = text.toLowerCase();
            const missed = scene.must.filter(group => !group.some(word => lower.includes(word))).map(group => group[0]!);
            const wrong = scene.mustNot.filter(word => lower.includes(word));
            const row: Row = { scene: scene.name, mode, rep, text, missed, wrong, ok: text !== '' && missed.length === 0 && wrong.length === 0, measures };
            rows.push(row);
            if (typeof measures.file === 'string') {
                try {
                    copyFileSync(measures.file, `${OUT}/${scene.name}-${mode}-${rep}.jpg`);
                } catch {
                    /* the file is only a keepsake */
                }
            }
            say(`${scene.name.padEnd(15)} ${mode.padEnd(8)} ${row.ok ? 'ok ' : 'KO!'} ${String(measures.captureMs ?? '-').padStart(5)}ms render ${String(measures.askMs ?? '-').padStart(5)}ms ask  ${text.slice(0, 150)}${row.ok ? '' : `  [missed: ${row.missed.join(',') || '-'}; wrong: ${row.wrong.join(',') || '-'}]`}`);
        }
    }
}

const rate = (list: Row[], predicate: (row: Row) => boolean) => `${list.filter(predicate).length}/${list.length}`;
const number = (row: Row, key: string) => Number(row.measures[key] ?? 0);
const mean = (list: Row[], key: string) => (list.length === 0 ? 0 : Math.round(list.reduce((sum, row) => sum + number(row, key), 0) / list.length));
say('\nmode       passed   missed  wrong   mean render  mean ask');
for (const mode of ['plain', 'grounded'] as const) {
    const list = rows.filter(row => row.mode === mode);
    say(`${mode.padEnd(9)}  ${rate(list, row => row.ok).padStart(6)}   ${rate(list, row => row.missed.length > 0).padStart(6)}  ${rate(list, row => row.wrong.length > 0).padStart(5)}   ${String(mean(list, 'captureMs')).padStart(8)}ms  ${String(mean(list, 'askMs')).padStart(6)}ms`);
}
const empty = rows.filter(row => row.scene === 'empty');
say(`\nnothing there (invented): ${(['plain', 'grounded'] as const).map(mode => `${mode} ${rate(empty.filter(row => row.mode === mode), row => row.wrong.length > 0)}`).join(', ')}`);
const first = rows.find(row => number(row, 'startMs') > 0);
if (first) say(`camera start (first look): ${number(first, 'startMs')}ms`);

const out = option('json', '');
if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
process.exit(0);
