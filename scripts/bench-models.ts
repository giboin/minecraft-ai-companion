// The models a player may choose between, measured the same way on this machine: each one
// loaded alone in LM Studio, then played through scripts/bench-turns.ts (whole requests) and
// scripts/bench-decide.ts (what kind of message it is), both as the companion runs them, with
// the message read first. Writes the table of MODELS.md between its two markers, and keeps the
// raw answers of every model in results/models/ to look at what went wrong.
//
//   node scripts/bench-models.ts [--models andy-4.2,gemma-4-12b-it-qat,qwen3.6-35b-a3b] [--out results/models]
//
// Needs LM Studio's server running and its `lms` command. A machine that goes to sleep in the
// middle gives answers that took minutes: the run of that model is thrown away and done again.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : (args[index + 1] ?? fallback);
}
const models = option('models', 'andy-4.2,gemma-4-12b-it-qat,qwen3.6-35b-a3b').split(',').filter(Boolean);
const out = option('out', 'results/models');
const DOC = 'MODELS.md';
const START = '<!-- bench:start -->';
const END = '<!-- bench:end -->';
/** What the game and the system take beside the model, in GB: what a machine needs is the model and that. */
const BESIDE_GB = 6;
const MACHINES_GB = [8, 16, 24, 32, 48, 64, 96, 128];
/** A clock that jumps this far between two ticks a second apart was stopped: the machine slept. */
const SLEPT_MS = 15_000;

/** What `lms` printed, on either stream: it reports a load on the error one. */
const lms = (...words: string[]): string => {
    const done = spawnSync('lms', words, { encoding: 'utf8' });
    if (done.error) throw new Error(`The "lms" command of LM Studio could not be run: ${done.error.message}`);
    return `${done.stdout}${done.stderr}`;
};

/** Runs a bench to its end. False when the machine slept meanwhile: what it measured is worth nothing. */
function run(script: string, words: string[]): Promise<boolean> {
    return new Promise((resolve, reject) => {
        // Kept awake where the system has a command for it; elsewhere the clock below is the only guard.
        const awake = process.platform === 'darwin';
        const child = spawn(awake ? 'caffeinate' : 'node', [...(awake ? ['-i', 'node'] : []), script, ...words], { stdio: ['ignore', 'ignore', 'inherit'] });
        let last = Date.now();
        let slept = false;
        const clock = setInterval(() => {
            if (Date.now() - last > SLEPT_MS) slept = true;
            last = Date.now();
        }, 1000);
        child.on('error', reject);
        child.on('exit', code => {
            clearInterval(clock);
            if (code === 0) resolve(!slept);
            else reject(new Error(`${script} ${words.join(' ')} ended with code ${code}`));
        });
    });
}

interface TurnRow {
    kind: 'pattern' | 'plain';
    condition: 'with' | 'without';
    ok: boolean;
    ms: number;
}
interface DecideRow {
    condition: 'brain' | 'decider' | 'held';
    kinds: string[];
    kind: string | null;
    unsure: boolean;
    ms: number;
}

interface Measure {
    model: string;
    /** The weights once loaded, in GB, as LM Studio says. */
    memory: number | null;
    requests: { right: number; of: number; ms: number };
    /** The kind of message, on the messages that have one right kind: the model alone, then as the companion asks it. */
    alone: { right: number; of: number };
    read: { right: number; unsure: number; of: number; ms: number };
}

const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);

async function measure(model: string): Promise<Measure> {
    for (let attempt = 1; ; attempt++) {
        lms('unload', '--all');
        const loaded = lms('load', model, '-y');
        const size = [...loaded.matchAll(/\(([\d.]+) GiB\)/g)].at(-1)?.[1];
        if (!lms('ps').includes(model)) throw new Error(`LM Studio could not load ${model}:\n${loaded.slice(-400)}`);
        const turns = `${out}/turns-${model}.json`;
        const decide = `${out}/decide-${model}.json`;
        console.log(`${model}: whole requests...`);
        const first = await run('scripts/bench-turns.ts', ['--model', model, '--triage', '--conditions', 'with', '--json', turns]);
        console.log(`${model}: kinds of message...`);
        const second = await run('scripts/bench-decide.ts', ['--model', model, '--json', decide]);
        if (!first || !second) {
            if (attempt >= 3) throw new Error(`The machine went to sleep during every run of ${model}: keep it awake and start again.`);
            console.log(`${model}: the machine slept during the run, done again.`);
            continue;
        }
        const requests = (JSON.parse(readFileSync(turns, 'utf8')) as TurnRow[]).filter(row => row.condition === 'with');
        const kinds = (JSON.parse(readFileSync(decide, 'utf8')) as DecideRow[]).filter(row => row.kinds.length === 1);
        const right = (row: DecideRow) => row.kind !== null && row.kinds.includes(row.kind);
        const alone = kinds.filter(row => row.condition === 'brain');
        const held = kinds.filter(row => row.condition === 'held');
        return {
            model,
            memory: size ? Number(size) * 1.073741824 : null,
            requests: { right: requests.filter(row => row.ok).length, of: requests.length, ms: mean(requests.map(row => row.ms)) },
            alone: { right: alone.filter(right).length, of: alone.length },
            read: { right: held.filter(right).length, unsure: held.filter(row => row.unsure).length, of: held.length, ms: mean(held.map(row => row.ms)) },
        };
    }
}

const share = (part: number, whole: number) => `${Math.round((100 * part) / whole)} % (${part}/${whole})`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function table(measures: readonly Measure[]): string {
    const lines = [
        '| Model | Memory for the model | Machine to run it | Requests done right | Kind of message right, model alone | Kind right, read first | Readings not sure enough | Time to answer |',
        '|---|---|---|---|---|---|---|---|',
        ...measures.map(m => {
            const machine = m.memory === null ? null : MACHINES_GB.find(size => size >= m.memory! + BESIDE_GB);
            return `| \`${m.model}\` | ${m.memory === null ? '?' : `${m.memory.toFixed(1)} GB`} | ${machine ? `${machine} GB` : '?'} | ${share(m.requests.right, m.requests.of)} | ${share(m.alone.right, m.alone.of)} | ${share(m.read.right, m.read.of)} | ${share(m.read.unsure, m.read.of)} | ${seconds(m.requests.ms)} |`;
        }),
    ];
    const machine = `${cpus()[0]?.model ?? 'unknown processor'}, ${Math.round(totalmem() / 1024 ** 3)} GB`;
    return `Measured on ${new Date().toISOString().slice(0, 10)}, on ${machine}, one pass per model.\n\n${lines.join('\n')}`;
}

mkdirSync(out, { recursive: true });
const measures: Measure[] = [];
for (const model of models) measures.push(await measure(model));
lms('unload', '--all');
writeFileSync(`${out}/summary.json`, JSON.stringify(measures, null, 2));

const result = table(measures);
console.log(`\n${result}\n`);
if (existsSync(DOC)) {
    const doc = readFileSync(DOC, 'utf8');
    const from = doc.indexOf(START);
    const to = doc.indexOf(END);
    if (from === -1 || to < from) console.log(`${DOC} has no ${START} ... ${END} markers: the table above was not written into it.`);
    else {
        writeFileSync(DOC, `${doc.slice(0, from + START.length)}\n${result}\n${doc.slice(to)}`);
        console.log(`${DOC} updated; the answers of every model are in ${out}/.`);
    }
}
