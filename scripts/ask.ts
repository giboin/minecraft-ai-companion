// Send one chat message to a running bot and follow what it does until it has nothing left
// to do or to say. No guessing with sleeps: the bot reports its own events through the MindServer.
//
//   node scripts/ask.ts "<message>" [--as <player>] [--bot <name>] [--port <mindserver port>] [--lane <n>] [--timeout <seconds>] [--trace]
//
// `--lane n` speaks to the bot of lane n (scripts/lane.ts): its name and its MindServer's port.
//
// Warnings (the watchdog) and errors are always shown; `--trace` adds every brick, walk, block
// put down and plan. Everything is in bots/<name>/events.jsonl anyway (scripts/events.ts).
//
// Exit code 0 when the bot settled, 2 on timeout, 1 when the MindServer cannot be reached,
// 3 when the bot settled but an error was recorded on the way.
import { io } from 'socket.io-client';
import { describeRecord } from '../src/companion/monitor/describe.ts';
import type { MonitorRecord } from '../src/companion/monitor/monitor.ts';
import { lane } from './lane.ts';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return fallback;
    const [, value] = args.splice(index, 2);
    return value ?? fallback;
}
const player = option('as', 'liandrox');
const laneNumber = option('lane', '');
const ours = laneNumber ? lane(Number(laneNumber)) : undefined;
const bot = option('bot', ours?.bot ?? 'andy');
const port = option('port', String(ours?.mindserver ?? 8080));
const timeoutSeconds = Number(option('timeout', '600'));
const traceIndex = args.indexOf('--trace');
const showTrace = traceIndex !== -1;
if (showTrace) args.splice(traceIndex, 1);
const message = args.join(' ');
if (!message) {
    console.error('Usage: node scripts/ask.ts "<message>" [--as player] [--bot name] [--port 8080] [--lane n] [--timeout 600] [--trace]');
    process.exit(1);
}

// What the monitor sends: the companion's reports, the traces of the bricks, warnings and errors.
type Event = MonitorRecord;
let errors = 0;

const started = Date.now();
const stamp = () => `${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s`;

// The server may still be starting: keep trying for a while before giving up.
const socket = io(`http://localhost:${port}`, { reconnectionDelay: 500, reconnectionDelayMax: 500 });
let refused = 0;
socket.on('connect_error', () => {
    if (++refused < 60) return;
    console.error(`MindServer not reachable on port ${port}. Is the bot running?`);
    process.exit(1);
});

const deadline = setTimeout(() => {
    console.log(`${stamp()} TIMEOUT after ${timeoutSeconds}s, the bot has not settled`);
    process.exit(2);
}, timeoutSeconds * 1000);

socket.once('connect', async () => {
    // Wait for the bot to be in the game with its companion loop up.
    for (;;) {
        const status: { ready: boolean } = await socket.emitWithAck('companion-ping', bot);
        if (status.ready) break;
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    console.log(`${stamp()} ${bot} is ready`);

    socket.on('companion-event', (name: string, event: Event) => {
        if (name !== bot) return;
        // A bot running code from before the monitor sends bare events, with no level.
        const level = event.level ?? 'info';
        if (level === 'error') errors++;
        if (level !== 'debug' || showTrace) {
            const line = describeRecord(event);
            if (line) console.log(`${stamp()} ${level === 'warn' || level === 'error' ? '!! ' : ''}${line}`);
        }
        if (event.type === 'settled') {
            clearTimeout(deadline);
            socket.close();
            if (errors > 0) console.log(`${stamp()} settled with ${errors} error(s) recorded`);
            process.exit(errors > 0 ? 3 : 0);
        }
    });
    console.log(`${stamp()} ${player}: ${message}`);
    socket.emit('send-message', bot, { from: player, message });
});
