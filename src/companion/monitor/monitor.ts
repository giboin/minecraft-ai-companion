// Everything the bot does and everything that goes wrong, in one stream: written to the
// journal (bots/<name>/events.jsonl), sent live to whoever listens on the MindServer
// (scripts/ask.ts), and run through the watchdog, whose warnings join the same stream.
//
// Three kinds of record, by level:
//   debug  the gestures that went through (bricks, walks, blocks put down, plans)
//   info   what the companion reports (turns, tasks, progress), gestures that failed, refusals
//   warn   what the watchdog finds suspicious, deaths, a task resumed after a restart
//   error  what should never happen: a crash, a rule or brick that throws, the LLM failing,
//          the connection lost, the process killed
// A warning or an error carries `context`: where the bot was, how it was, what it was doing.
import type { Trace } from '../bricks/trace.ts';
import type { ObserverEvent } from '../companion.ts';
import type { Position, Task } from '../types.ts';
import { Journal, type Level } from './journal.ts';
import { watchStalls } from './stall.ts';
import { type Sample, type Warning, type WarningCode, Watchdog, type Watched } from './watchdog.ts';

export type MonitorWarningCode =
    | WarningCode
    | 'died'
    /** The process was restarted with a task in the queue: what it was doing may be half done. */
    | 'resumed_mid_task';

/**
 * Errors raised by the agent itself. A rule that throws (`rule_failed`), a brick that throws
 * (`brick` with `why: 'threw'`) and a failed LLM call (`llm_failed`) arrive as their own
 * records at the error level: filter on `level`, not on `type`, to see every error.
 */
export type ErrorCode =
    /** An exception nobody caught: the process is about to die. The message says whether it was a rejected promise. */
    | 'uncaught'
    /** Kicked, or the connection to the game ended. */
    | 'disconnected'
    /** mineflayer's own `error` event. */
    | 'bot_error'
    /** The process put itself down (action manager, stuck reflex, lost MindServer). */
    | 'killed';

export interface Context {
    readonly at: Position | null;
    readonly health: number | null;
    readonly food: number | null;
    readonly air: number | null;
    readonly dimension: string | null;
    readonly task: Task | null;
    /** The gesture under way ("companion:build"), when there is one: a task that goes silent is inside it. */
    readonly doing?: string;
    /** The keys held down (forward, jump, sneak...): a body that moves with no walk under way is carried by one of them. */
    readonly keys?: readonly string[];
    /** The goal the path-finder is after, when it has one. */
    readonly walking?: string;
}

export type MonitorPayload =
    | Watched
    | { readonly type: 'warning'; readonly code: MonitorWarningCode; readonly message: string }
    | { readonly type: 'error'; readonly code: ErrorCode; readonly message: string; readonly stack?: string }
    /** The main thread caught holding up (see stall.ts): where it stood, innermost frame first. */
    | { readonly type: 'stall'; readonly ms: number; readonly frames: readonly string[] }
    | { readonly type: 'session'; readonly pid: number; readonly resumed: boolean; readonly node: string }
    /** A restart somebody asked for (code reload): the exit that follows is no accident. */
    | { readonly type: 'restart'; readonly reason: string }
    | { readonly type: 'exit'; readonly code: number }
    /** Written by the MindServer (process/agent_process.js) once the agent process is gone: a hard kill or a crash loop shows here only. */
    | { readonly type: 'process_exit'; readonly code: number | null; readonly signal: string | null; readonly message: string };

export type MonitorRecord = MonitorPayload & {
    readonly seq: number;
    /** ISO time, to read; `ms` to compute with. */
    readonly t: string;
    readonly ms: number;
    readonly level: Level;
    /** One per agent process: a restart starts a new session. */
    readonly session: string;
    readonly context?: Context;
};

export interface MonitorOptions {
    /** The journal file; none in tests. */
    readonly path?: string;
    /** Sends a record to live watchers. */
    readonly broadcast?: (record: MonitorRecord) => void;
    readonly now?: () => number;
}

/** How often the bot is looked at when nothing is reported. */
const SAMPLE_MS = 2000;
/** A main thread silent this long is caught where it stands: well before the game drops the bot (some 15 s). */
const STALL_MS = 5000;

const OWN_TYPES: ReadonlySet<string> = new Set(['warning', 'error', 'stall', 'session', 'restart', 'exit', 'process_exit']);
const watched = (payload: MonitorPayload): payload is Watched => !OWN_TYPES.has(payload.type);

/** How loud a record is, from what it says. */
export function levelOf(payload: MonitorPayload): Level {
    switch (payload.type) {
        case 'warning':
        case 'stall':
            return 'warn';
        case 'wiki_failed':
            return 'warn';
        case 'error':
        case 'llm_failed':
        case 'rule_failed':
            return 'error';
        case 'brick':
            return payload.ok ? 'debug' : payload.why === 'threw' ? 'error' : 'info';
        case 'path':
            return payload.ok ? 'debug' : 'info';
        case 'placed':
        case 'ball':
        case 'dug':
        case 'plan':
        case 'laying':
            return 'debug';
        default:
            return 'info';
    }
}

export class Monitor {
    private readonly journal: Journal | null;
    private readonly broadcast: ((record: MonitorRecord) => void) | null;
    private readonly now: () => number;
    private readonly watchdog = new Watchdog();
    private readonly session: string;
    private seq = 0;
    private context: (() => Context | null) | null = null;
    private sampler: ReturnType<typeof setInterval> | null = null;

    constructor(options: MonitorOptions = {}) {
        this.journal = options.path ? new Journal(options.path) : null;
        this.broadcast = options.broadcast ?? null;
        this.now = options.now ?? Date.now;
        this.session = `${process.pid}-${this.now()}`;
    }

    /** Write a record, send it, and let the watchdog have a look. Never throws. */
    record(payload: MonitorPayload): void {
        const now = this.now();
        const level = levelOf(payload);
        const context = level === 'warn' || level === 'error' ? this.readContext() : null;
        const record = { ...payload, seq: ++this.seq, t: new Date(now).toISOString(), ms: now, level, session: this.session, ...(context ? { context } : {}) } as MonitorRecord;
        this.journal?.append(record);
        try {
            this.broadcast?.(record);
        } catch {
            // A watcher gone is no reason to lose the record: it is in the journal.
        }
        if (watched(payload)) {
            let warnings: Warning[] = [];
            try {
                warnings = this.watchdog.observe(payload, now);
            } catch (err) {
                console.warn('[monitor] watchdog failed:', err);
            }
            for (const warning of warnings) this.warn(warning.code, warning.message);
        }
    }

    /** What the companion reports (its `observe` option). */
    readonly observe = (event: ObserverEvent): void => this.record(event);
    /** What the hands and bricks report (bricks' `traceTo`). */
    readonly trace = (event: Trace): void => this.record(event);

    warn(code: MonitorWarningCode, message: string): void {
        console.warn(`[warn] ${code}: ${message}`);
        this.record({ type: 'warning', code, message });
    }

    error(code: ErrorCode, message: string, err?: unknown): void {
        const stack = err instanceof Error ? err.stack : undefined;
        console.error(`[error] ${code}: ${message}`);
        this.record({ type: 'error', code, message, ...(stack ? { stack } : {}) });
    }

    /** A new process begins: the line every reading of the journal starts from. */
    begin(resumed: boolean): void {
        this.record({ type: 'session', pid: process.pid, resumed, node: process.version });
    }

    /**
     * Look at the bot every couple of seconds, for the watchdog (stuck, hurt, drowning...),
     * and keep `context` to attach to warnings and errors.
     */
    startSampling(read: () => Sample | null, context: () => Context | null, everyMs = SAMPLE_MS): void {
        this.context = context;
        if (this.sampler) clearInterval(this.sampler);
        let expected = Date.now() + everyMs;
        this.sampler = setInterval(() => {
            // A timer that fires late says the process was busy with something that did not let go.
            const lag = Math.max(0, Date.now() - expected);
            expected = Date.now() + everyMs;
            try {
                const reading = read();
                if (!reading) return;
                const sample = { ...reading, lag };
                for (const warning of this.watchdog.sample(sample)) this.warn(warning.code, warning.message);
            } catch (err) {
                console.warn('[monitor] sampling failed:', err);
            }
        }, everyMs);
        this.sampler.unref();
    }

    /** Catch the main thread where it stands when it holds up past `ms` (stall.ts): the `blocked` warning only says it did. */
    watchStalls(ms = STALL_MS): void {
        this.stopStalls?.();
        this.stopStalls = watchStalls(ms, stall => this.record({ type: 'stall', ms: stall.ms, frames: stall.frames }));
    }
    private stopStalls: (() => void) | null = null;

    /**
     * Record a crash before the process dies of it, and every exit. `uncaughtExceptionMonitor`
     * only listens: Node still crashes as it would have, the record is written first.
     */
    guardProcess(): void {
        process.on('uncaughtExceptionMonitor', (err, origin) => {
            this.error('uncaught', `${origin === 'unhandledRejection' ? 'unhandled rejection' : 'uncaught exception'}: ${err instanceof Error ? err.message : String(err)}`, err);
        });
        process.on('exit', code => this.record({ type: 'exit', code }));
    }

    dispose(): void {
        this.stopStalls?.();
        this.stopStalls = null;
        if (this.sampler) clearInterval(this.sampler);
        this.sampler = null;
    }

    private readContext(): Context | null {
        try {
            return this.context?.() ?? null;
        } catch {
            return null;
        }
    }
}
