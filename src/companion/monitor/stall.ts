// What the process was doing when it held up: the watchdog's `blocked` warning comes once the process lets go, too late
// to tell what held it (a fight once held it 135 s, and the game dropped the bot). A thread of its own watches a heartbeat
// of the main one; when the beat stops, it pauses the main thread through the inspector, writes down where it stands and
// lets it go on. Only the inspector reaches into a thread that does not answer.

import { Worker } from 'node:worker_threads';

/** What the process stood in when it was caught holding up: the innermost frame first. */
export interface Stall {
    /** How long the main thread had been silent when it was caught. */
    readonly ms: number;
    /** "function file:line", innermost first. */
    readonly frames: readonly string[];
}

/** How often the main thread beats. */
const BEAT_MS = 250;
/** The frames kept of a stall: deep enough to see the caller of the loop, short enough to read. */
const FRAMES = 25;

// Plain JavaScript, run in the watcher's own thread: the main one may be too busy to run anything.
const WATCHER = `
const { parentPort, workerData } = require('node:worker_threads');
const inspector = require('node:inspector');
const fs = require('node:fs');
const beat = new Float64Array(workerData.shared);
let caught = 0;
setInterval(() => {
    const last = beat[0];
    // Once per stall: the beat it stopped at is not caught twice.
    if (Date.now() - last < workerData.stallMs || caught === last) return;
    caught = last;
    const session = new inspector.Session();
    session.connectToMainThread();
    // A frame of a file run as TypeScript has no url of its own: its script, told as the debugger is enabled, has.
    const scripts = new Map();
    session.on('Debugger.scriptParsed', ({ params }) => scripts.set(params.scriptId, params.url));
    session.on('Debugger.paused', ({ params }) => {
        const where = frame => (frame.url || scripts.get(frame.location.scriptId) || '?').replace(/^file:\\/\\//, '');
        const frames = params.callFrames.slice(0, workerData.frames).map(frame => (frame.functionName || '(anonymous)') + ' ' + where(frame) + ':' + (frame.location.lineNumber + 1));
        const ms = Date.now() - last;
        // Written at once on the error stream: a process that never lets go is killed before any message gets through.
        fs.writeSync(2, '[stall] the main thread held up for ' + ms + ' ms in:\\n  ' + frames.join('\\n  ') + '\\n');
        parentPort.postMessage({ ms, frames });
        session.post('Debugger.resume', () => session.post('Debugger.disable', () => session.disconnect()));
    });
    session.post('Debugger.enable', () => session.post('Debugger.pause'));
}, Math.min(1000, workerData.stallMs / 2));
`;

/**
 * Watch the main thread: once it has not beaten for `stallMs`, `caught` is told where it stands. Returns what stops the
 * watch. Neither the beat nor the watcher keeps the process alive.
 */
export function watchStalls(stallMs: number, caught: (stall: Stall) => void): () => void {
    const shared = new SharedArrayBuffer(Float64Array.BYTES_PER_ELEMENT);
    const beat = new Float64Array(shared);
    beat[0] = Date.now();
    const heart = setInterval(() => {
        beat[0] = Date.now();
    }, BEAT_MS);
    heart.unref();
    const watcher = new Worker(WATCHER, { eval: true, workerData: { shared, stallMs, frames: FRAMES } });
    watcher.on('message', (stall: Stall) => caught(stall));
    watcher.on('error', err => console.warn('[monitor] the stall watcher stopped:', err));
    watcher.unref();
    return () => {
        clearInterval(heart);
        void watcher.terminate();
    };
}
