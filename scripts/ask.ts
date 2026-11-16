// Send one chat message to a running bot and follow what it does until it has nothing left
// to do or to say. No guessing with sleeps: the bot reports its own events through the MindServer.
//
//   node scripts/ask.ts "<message>" [--as <player>] [--bot <name>] [--port <mindserver port>] [--timeout <seconds>]
//
// Exit code 0 when the bot settled, 2 on timeout, 1 when the MindServer cannot be reached.
import { io } from 'socket.io-client';
import type { ObserverEvent } from '../src/companion/companion.ts';
import type { Task } from '../src/companion/types.ts';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return fallback;
    const [, value] = args.splice(index, 2);
    return value ?? fallback;
}
const player = option('as', 'liandrox');
const bot = option('bot', 'andy');
const port = option('port', '8080');
const timeoutSeconds = Number(option('timeout', '600'));
const message = args.join(' ');
if (!message) {
    console.error('Usage: node scripts/ask.ts "<message>" [--as player] [--bot name] [--port 8080] [--timeout 600]');
    process.exit(1);
}

// What the companion reports (companion.ts, the `observe` option), as it arrives over the socket.
type Event = ObserverEvent;

const started = Date.now();
const stamp = () => `${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s`;

function describe(event: Event): string | null {
    const task = (t: Task) => JSON.stringify(t);
    switch (event.type) {
        case 'turn': {
            const { turn } = event;
            const tasks = turn.tasks.map(t => Object.values(t).join(' ')).join(', ');
            return `LLM (${event.trigger}) queue=${turn.queue} stance=${turn.stance} tasks=[${tasks}]${turn.remember.length ? ` remember=${JSON.stringify(turn.remember)}` : ''}`;
        }
        case 'rejected':
            return `rejected: ${event.errors.join(' ')}`;
        case 'said':
            return `says: ${event.text}`;
        case 'task_started':
            return `task started: ${task(event.task)}`;
        case 'step_started':
            return `step: ${event.step.kind} ${event.step.item} x${event.step.count}`;
        case 'progress':
            return `progress: ${event.item} = ${event.have}`;
        case 'exploring':
            return `exploring for ${event.searchFor.slice(0, 4).join(', ')}`;
        case 'digging':
            return `digging: ${event.remaining} blocks left`;
        case 'building':
            return `building: ${event.remaining} blocks left`;
        case 'lighting':
            return `lighting: ${event.remaining} torches to place`;
        case 'filling':
            return `filling: ${event.remaining} blocks to put back`;
        case 'sheltering':
            return `sheltering: ${event.why}`;
        case 'task_finished': {
            const { report } = event;
            return report.outcome === 'done'
                ? `task done: ${task(report.task)}`
                : `task BLOCKED (${report.reason}, ${report.subject}): ${task(report.task)} ${report.detail}`;
        }
        case 'interrupted':
        case 'resumed':
        case 'queue_empty':
        case 'settled':
            return event.type;
    }
}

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
        const line = describe(event);
        if (line) console.log(`${stamp()} ${line}`);
        if (event.type === 'settled') {
            clearTimeout(deadline);
            socket.close();
            process.exit(0);
        }
    });
    console.log(`${stamp()} ${player}: ${message}`);
    socket.emit('send-message', bot, { from: player, message });
});
