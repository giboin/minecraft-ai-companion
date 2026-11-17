// The black box: one JSON object per line, appended as it happens, in bots/<name>/events.jsonl.
// Written synchronously on purpose: the agent process dies often (crashes, restarts, the
// action manager killing it), and the last lines before a death are the ones that matter.
// A line is a few hundred bytes and the bot does a few things a second: the cost is nothing.
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export type Level = 'debug' | 'info' | 'warn' | 'error';

/** Past this size the file is set aside as events.1.jsonl (the one before is dropped) and a new one begun. */
const MAX_BYTES = 20 * 1024 * 1024;
/** The size is looked at every this many lines, not every line. */
const SIZE_CHECK_EVERY = 200;
/** A string longer than this (a stack, a prompt) is cut: one line must stay readable. */
const MAX_STRING = 4000;

/** JSON that never throws: cycles, errors and big numbers come out as something readable. */
export function toJson(value: unknown): string {
    const seen = new WeakSet<object>();
    try {
        return JSON.stringify(value, (_key, part: unknown) => {
            if (typeof part === 'bigint') return part.toString();
            if (typeof part === 'string' && part.length > MAX_STRING) return `${part.slice(0, MAX_STRING)}…`;
            if (part instanceof Error) return { name: part.name, message: part.message, stack: part.stack };
            if (typeof part === 'object' && part !== null) {
                if (seen.has(part)) return '[cycle]';
                seen.add(part);
            }
            return part;
        });
    } catch (err) {
        return JSON.stringify({ type: 'unserialisable', error: err instanceof Error ? err.message : String(err) });
    }
}

/** Where the previous file goes when the current one is full. */
const previousOf = (path: string) => path.replace(/\.jsonl$/, '') + '.1.jsonl';

/** Append one line to a journal file, for a process that has no Journal of its own (the MindServer). */
export function appendLine(path: string, record: object): void {
    try {
        mkdirSync(dirname(path), { recursive: true });
        appendFileSync(path, toJson(record) + '\n');
    } catch (err) {
        console.warn(`[journal] could not write to ${path}:`, err instanceof Error ? err.message : err);
    }
}

export class Journal {
    readonly path: string;
    private readonly maxBytes: number;
    private lines = 0;
    private broken = false;

    constructor(path: string, maxBytes = MAX_BYTES) {
        this.path = path;
        this.maxBytes = maxBytes;
        try {
            mkdirSync(dirname(path), { recursive: true });
        } catch {
            // Reported by the first write that fails.
        }
        this.rotateIfFull();
    }

    /** Never throws: a journal that cannot write says so once and the bot carries on. */
    append(record: object): void {
        if (++this.lines % SIZE_CHECK_EVERY === 0) this.rotateIfFull();
        try {
            appendFileSync(this.path, toJson(record) + '\n');
            this.broken = false;
        } catch (err) {
            if (!this.broken) console.warn(`[journal] could not write to ${this.path}:`, err instanceof Error ? err.message : err);
            this.broken = true;
        }
    }

    private rotateIfFull(): void {
        try {
            if (existsSync(this.path) && statSync(this.path).size >= this.maxBytes) renameSync(this.path, previousOf(this.path));
        } catch (err) {
            console.warn(`[journal] could not set ${this.path} aside:`, err instanceof Error ? err.message : err);
        }
    }
}
