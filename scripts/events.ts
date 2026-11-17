// Read the black box of a bot: bots/<name>/events.jsonl, written by the monitor as things
// happen, kept across restarts. What `scripts/ask.ts` showed live, and more, after the fact.
//
//   node scripts/events.ts [--bot andy] [--sessions 1|all] [--level debug|info|warn|error] [--type <type>] [--last <n>] [--summary] [--json]
//
//   --sessions  how many agent processes back to read (default 1: the current or last one)
//   --level     the least level shown (default info; debug adds every brick, walk and plan)
//   --type      only records of this type (brick, path, refused, warning, error, task_finished...)
//   --last      only the last n records shown
//   --summary   counts, every warning and error, and how each process ended, instead of the stream
//   --json      the records as JSON lines, for jq
import { existsSync, readFileSync } from 'node:fs';
import { describeRecord } from '../src/companion/monitor/describe.ts';
import type { MonitorRecord } from '../src/companion/monitor/monitor.ts';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : (args[index + 1] ?? fallback);
}
const flag = (name: string) => args.includes(`--${name}`);

const bot = option('bot', 'andy');
const sessions = option('sessions', '1');
const LEVELS = ['debug', 'info', 'warn', 'error'] as const;
const least = LEVELS.indexOf(option('level', 'info') as (typeof LEVELS)[number]);
const type = option('type', '');
const last = Number(option('last', '0'));

const path = `bots/${bot}/events.jsonl`;
const files = [path.replace(/\.jsonl$/, '.1.jsonl'), path].filter(existsSync);
if (files.length === 0) {
    console.error(`No journal at ${path}: has the bot run since the monitor was added?`);
    process.exit(1);
}

const records: MonitorRecord[] = [];
let unreadable = 0;
for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
            records.push(JSON.parse(line) as MonitorRecord);
        } catch {
            // The last line of a process killed mid-write.
            unreadable++;
        }
    }
}

// A session starts at its `session` record; what the MindServer wrote about its end follows it.
const starts = records.map((record, index) => (record.type === 'session' ? index : -1)).filter(index => index !== -1);
const from = sessions === 'all' ? 0 : (starts[Math.max(0, starts.length - Math.max(1, Number(sessions)))] ?? 0);
const read = records.slice(from);

if (flag('summary')) {
    summarise(read);
    process.exit(0);
}

let shown = read.filter(record => LEVELS.indexOf(record.level ?? 'info') >= Math.max(0, least) && (!type || record.type === type));
if (last > 0) shown = shown.slice(-last);
for (const record of shown) {
    if (flag('json')) {
        console.log(JSON.stringify(record));
        continue;
    }
    const line = describeRecord(record);
    if (line) console.log(`${(record.t ?? '').slice(11, 23)} ${(record.level ?? 'info').padEnd(5)} ${line}`);
}
if (unreadable > 0) console.error(`(${unreadable} unreadable line(s) skipped)`);

function summarise(all: readonly MonitorRecord[]): void {
    const byLevel = new Map<string, number>();
    const byType = new Map<string, number>();
    for (const record of all) {
        byLevel.set(record.level ?? 'info', (byLevel.get(record.level ?? 'info') ?? 0) + 1);
        const key = record.type === 'warning' || record.type === 'error' ? `${record.type}:${record.code}` : record.type;
        byType.set(key, (byType.get(key) ?? 0) + 1);
    }
    const first = all[0]?.t ?? '?';
    const end = all.at(-1)?.t ?? '?';
    console.log(`${all.length} records from ${first} to ${end}`);
    console.log(`by level: ${LEVELS.map(level => `${level} ${byLevel.get(level) ?? 0}`).join(', ')}`);
    console.log(`by type: ${[...byType].sort((a, b) => b[1] - a[1]).map(([key, count]) => `${key} ${count}`).join(', ')}`);

    // How each process ended: an `exit` record is a clean end; none means it was killed hard.
    console.log('\nprocesses:');
    let current: MonitorRecord | null = null;
    let exited = false;
    const close = () => {
        if (current?.type === 'session') console.log(`  ${current.t} pid ${current.pid}${current.resumed ? ' (resumed)' : ''}: ${exited ? 'exited' : 'NO EXIT RECORD (killed hard, or still running)'}`);
    };
    for (const record of all) {
        if (record.type === 'session') {
            close();
            current = record;
            exited = false;
        } else if (record.type === 'exit') exited = true;
        else if (record.type === 'process_exit') console.log(`  ${record.t} MindServer: code ${record.code}, signal ${record.signal ?? 'none'}, ${record.message}`);
    }
    close();

    const loud = all.filter(record => record.level === 'warn' || record.level === 'error');
    console.log(`\nwarnings and errors (${loud.length}):`);
    for (const record of loud) console.log(`  ${(record.t ?? '').slice(11, 19)} ${describeRecord(record) ?? record.type}`);
}
