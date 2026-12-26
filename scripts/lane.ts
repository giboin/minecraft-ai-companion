// A lane: a second companion in the same game, for a test run beside another one without touching it.
// Two sessions that test at once collide on the bot's name (the game kicks one of the two), the port of
// the MindServer, the processes killed between tries, the open chat (a bot alone on its MindServer answers
// every player it hears, and another bot is a player) and the ground. Lane n gives each of them its own value,
// from n alone, and never edits settings.js.
//
//   node scripts/lane.ts start <n> [--port <game port>] [--model <id>] [--seed <world seed>] [--with <player>...] [--log-prompts]
//   node scripts/lane.ts zone <n>        the bot to ground of its own, 2000·n blocks east of 0 0
//   node scripts/lane.ts clean <n>       stops the lane and deletes its memory.json, companion.json, seen.json and built.json
//   node scripts/lane.ts stop <n>        stops this lane's processes, and no others
//   node scripts/lane.ts status          the lanes started, alive or not
//
// Lane n (1 to 9) is the bot `<profile name><n>` (andy2), its MindServer on 8080 + n, its scout `scout<n>` and
// its probe `probe<n>`. `ask.ts --lane n` and `scout.ts --lane n` speak to it. The bot listens to the player
// ask.ts speaks as, to its probe and to the players given with --with, and to nobody else: it whispers to them
// rather than talks in the open chat, which the other bots would hear as a player.
// --model names another instance of the model in LM Studio: on one instance the two bots queue for it and
// each turn of one breaks the prompt cache of the other.
// --port: the game's port, found with lsof when only one java process listens.
// --seed turns the seed tools on for this lane alone, with that seed (as /seed shows it): settings.js is left as it is.
// --log-prompts writes every prompt of the lane's bot and its answer to bots/andy<n>/logs (log_all_prompts, for this lane alone).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import settings from '../settings.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const LANES = path.join(ROOT, 'bots', '_lanes');
// The player ask.ts speaks as by default.
const PLAYER = 'liandrox';
const ZONE = 2000;
const USAGE = 'Usage: node scripts/lane.ts start|zone|clean|stop <n> [...] | status (see the head of the file)';

const args = process.argv.slice(2);
function option(name: string): string | undefined {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return undefined;
    return args.splice(index, 2)[1];
}
function options(name: string): string[] {
    const found: string[] = [];
    for (let value = option(name); value !== undefined; value = option(name)) found.push(value);
    return found;
}
function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

export interface Lane { n: number; bot: string; mindserver: number; scout: string; probe: string; game?: number }

/** What lane n is called and where it listens: ask.ts and scout.ts use the same reckoning. */
export function lane(n: number): Lane {
    if (!Number.isInteger(n) || n < 1 || n > 9) fail(`A lane is a number from 1 to 9, not "${n}"`);
    const profile = JSON.parse(readFileSync(path.resolve(ROOT, String(settings.profiles[0])), 'utf8')) as { name: string };
    // The game's port the lane was started on: settings.js holds a stale one most of the time.
    const game = existsSync(portFile(n)) ? Number(readFileSync(portFile(n), 'utf8')) : undefined;
    return { n, bot: `${profile.name}${n}`, mindserver: Number(settings.mindserver_port) + n, scout: `scout${n}`, probe: `probe${n}`, game };
}

const pidFile = (n: number) => path.join(LANES, `${n}.pid`);
const portFile = (n: number) => path.join(LANES, `${n}.port`);
function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}
function runningPid(n: number): number | undefined {
    if (!existsSync(pidFile(n))) return undefined;
    const pid = Number(readFileSync(pidFile(n), 'utf8'));
    return alive(pid) ? pid : undefined;
}
function portFree(port: number): Promise<boolean> {
    return new Promise(resolve => {
        const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
        server.listen(port);
    });
}
// A world opened to LAN takes a new port each time: the one java process that listens, when there is one.
function gamePort(): string {
    let lines: string[] = [];
    try {
        lines = execFileSync('lsof', ['-iTCP', '-sTCP:LISTEN', '-n', '-P'], { encoding: 'utf8' }).split('\n').filter(line => /^java/i.test(line));
    } catch { /* lsof finds nothing: no line */ }
    const ports = [...new Set(lines.map(line => /:(\d+) \(LISTEN\)/.exec(line)?.[1]).filter(Boolean))];
    if (ports.length !== 1) fail(`${ports.length} game ports found (${ports.join(', ') || 'none'}): give one with --port`);
    return ports[0]!;
}

async function start(n: number): Promise<void> {
    const it = lane(n);
    const port = option('port') ?? gamePort();
    const model = option('model');
    const seed = option('seed');
    const listeners = [PLAYER, it.probe, ...options('with')];
    if (runningPid(n)) fail(`Lane ${n} is running already (pid ${runningPid(n)}): stop it first`);
    if (!(await portFree(it.mindserver))) fail(`Port ${it.mindserver} is taken: another MindServer listens there, choose another lane`);

    mkdirSync(LANES, { recursive: true });
    const profile = JSON.parse(readFileSync(path.resolve(ROOT, String(settings.profiles[0])), 'utf8')) as { name: string; model?: { model?: string } };
    profile.name = it.bot;
    if (model) profile.model = { ...profile.model, model };
    const profilePath = path.join(LANES, `${n}.profile.json`);
    writeFileSync(profilePath, JSON.stringify(profile, null, 4));

    const log = path.join(LANES, `${n}.log`);
    const out = openSync(log, 'a');
    // Detached: the MindServer leads a process group of its own, which stop kills whole, and nothing else.
    const child = spawn(process.execPath, ['main.js'], {
        cwd: ROOT, detached: true, stdio: ['ignore', out, out],
        env: {
            ...process.env,
            MINECRAFT_PORT: port,
            MINDSERVER_PORT: String(it.mindserver),
            PROFILES: JSON.stringify([profilePath]),
            // The seed tools for this lane alone: written in settings.js, they were on for the other session's bot at its next start.
            SETTINGS_JSON: JSON.stringify({ only_chat_with: listeners, init_message: '', ...(seed ? { seed_tools: true, world_seed: seed } : {}), ...(process.argv.includes('--log-prompts') ? { log_all_prompts: true } : {}) }),
        },
    });
    child.unref();
    writeFileSync(pidFile(n), String(child.pid));
    writeFileSync(portFile(n), port);
    console.log(`Lane ${n}: ${it.bot} joins the game on ${port}, MindServer on ${it.mindserver}, pid ${child.pid}${model ? `, model ${model}` : ''}`);
    console.log(`  listens to ${listeners.join(', ')}; output in ${path.relative(ROOT, log)}`);
    console.log(`  next: node scripts/lane.ts zone ${n}   then: node scripts/ask.ts --lane ${n} "<message>"`);
}

function stop(n: number): void {
    const pid = runningPid(n);
    rmSync(pidFile(n), { force: true });
    if (!pid) return void console.log(`Lane ${n} is not running`);
    try {
        process.kill(-pid, 'SIGTERM');
    } catch {
        process.kill(pid, 'SIGTERM');
    }
    console.log(`Lane ${n} stopped (pid ${pid})`);
}

async function clean(n: number): Promise<void> {
    const it = lane(n);
    stop(n);
    // The agent goes with its MindServer, and must be gone before its files are: it saves them on its way out.
    await new Promise(resolve => setTimeout(resolve, 2000));
    for (const file of ['memory.json', 'companion.json', 'seen.json', 'built.json']) rmSync(path.join(ROOT, 'bots', it.bot, file), { force: true });
    console.log(`Lane ${n}: memory.json, companion.json, seen.json and built.json of ${it.bot} deleted (events.jsonl kept)`);
}

function zone(n: number): void {
    const it = lane(n);
    const scout = path.join(ROOT, 'scripts', 'scout.ts');
    const command = `/spreadplayers ${ZONE * n} 0 0 20 false ${it.bot}`;
    try {
        execFileSync(process.execPath, [scout, '--lane', String(n), ...(args.includes('--port') ? ['--port', option('port')!] : []), 'run', command], { stdio: 'inherit' });
    } catch {
        fail(`${it.bot} could not be sent to its zone (the scout said why above)`);
    }
}

function status(): void {
    const lanes = existsSync(LANES) ? readdirSync(LANES).filter(file => file.endsWith('.pid')).map(file => Number(file.slice(0, -4))) : [];
    if (lanes.length === 0) return void console.log('No lane started');
    for (const n of lanes.sort()) {
        const it = lane(n);
        const pid = runningPid(n);
        console.log(`Lane ${n}: ${it.bot}, MindServer ${it.mindserver}, ${pid ? `running (pid ${pid})` : 'stopped'}`);
    }
}

if (import.meta.main) {
    const [command, number] = args;
    const n = Number(number);
    switch (command) {
        case 'start': await start(n); break;
        case 'stop': stop(lane(n).n); break;
        case 'clean': await clean(n); break;
        case 'zone': zone(n); break;
        case 'status': status(); break;
        default: fail(USAGE);
    }
}
