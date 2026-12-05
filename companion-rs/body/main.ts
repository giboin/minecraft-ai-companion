// Entry point of the body. Started by the Rust bot (crates/bot), never by hand: it connects back to
// the socket named in BODY_PORT, says hello with BODY_TOKEN, and from then on does what it is asked.
// When the socket closes the Rust bot is gone, and a body without a head exits.
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import rootSettings from '../../settings.js';
import { setSettings } from '../../src/agent/settings.js';
import { getServer } from '../../src/mindcraft/mcserver.js';
import type { Body } from './body.ts';
import type { FromBody, ToBody } from './protocol.ts';

const port = Number(process.env.BODY_PORT);
const token = process.env.BODY_TOKEN ?? '';
if (!port) {
    console.error('The body is started by the Rust bot (cargo run -p bot), which tells it where to connect.');
    process.exit(2);
}

const socket = createConnection({ host: '127.0.0.1', port });
socket.setNoDelay(true);
const send = (message: FromBody): void => {
    // A value JSON cannot carry (undefined) is told as null: every result is one line.
    socket.write(`${JSON.stringify(message, (_key, value: unknown) => (value === undefined ? null : value))}\n`);
};

let body: Body | null = null;

async function init(message: Extract<ToBody, { t: 'init' }>): Promise<void> {
    // Both settings objects of Mindcraft are filled before anything of it is loaded: `mcdata.js`
    // reads the version of the game as it is imported.
    const settings = Object.assign(rootSettings as Record<string, unknown>, message.settings);
    // The game is found as `mindcraft.js` finds it for the Node bot: a port to scan for, a version to ask the server.
    try {
        const find = getServer as unknown as (host: unknown, port: unknown, version: unknown) => Promise<{ host: string; port: number; version: string }>;
        const server = await find(settings.host, settings.port, settings.minecraft_version);
        Object.assign(settings, { host: server.host, port: server.port, minecraft_version: server.version });
    } catch (error) {
        console.warn('Error getting server:', error);
        if (settings.minecraft_version === 'auto') settings.minecraft_version = null;
        console.warn('Attempting to connect anyway...');
    }
    setSettings({ ...settings });
    const { Body } = await import('./body.ts');
    body = new Body({
        name: message.name,
        modes: message.modes,
        ownBlocks: message.ownBlocks,
        access: message.access,
        spawnTimeout: Number(settings.spawn_timeout ?? 30),
        send,
    });
    body.start();
}

function receive(message: ToBody): void {
    if (message.t === 'init') {
        void init(message).catch((err: unknown) => {
            console.error('The body could not start:', err);
            process.exit(1);
        });
    } else if (message.t === 'access') {
        body?.setAccess(message.access);
    } else {
        const { id, port, method, args } = message;
        // Wrapped so that a method that throws at once and one that rejects later answer alike.
        new Promise(resolve => resolve(body ? body.call(id, port, method, args) : Promise.reject(new Error('the body was not told who it is yet')))).then(
            value => send({ t: 'result', id, ok: true, value }),
            (err: unknown) => send({ t: 'result', id, ok: false, error: err instanceof Error ? (err.stack ?? err.message) : String(err) }),
        );
    }
}

socket.on('connect', () => send({ t: 'hello', token, settings: rootSettings as Record<string, unknown> }));
createInterface({ input: socket }).on('line', line => {
    if (line.trim() === '') return;
    receive(JSON.parse(line) as ToBody);
});
socket.on('close', () => process.exit(0));
socket.on('error', err => {
    console.error('The body lost the Rust bot:', err.message);
    process.exit(1);
});

// Whatever goes wrong here is the Rust side's to journal: it reads the exit code and our last words.
process.on('uncaughtException', err => {
    console.error('Uncaught exception in the body:', err);
    send({ t: 'event', event: { type: 'ending', kind: 'killed', message: `uncaught exception: ${err.stack ?? err.message}`, code: 1 } });
    setTimeout(() => process.exit(1), 100);
});
