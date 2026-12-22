// What the hands and the bricks did, told to whoever watches the bot (the monitor). The
// bricks report to their caller whether they did their one thing; this is the same report,
// sent sideways so that a failure deep down shows up even when the caller swallows it.
//
// Nothing here acts on what it hears: no watcher set, nothing happens.
import type { Act } from './hands.ts';
import type { BrickBot, Done } from './types.ts';

export type Trace =
    /** One brick, with what it was given (cells, items, creatures) in short. */
    | { readonly type: 'brick'; readonly brick: string; readonly target: string; readonly ok: boolean; readonly why?: string; readonly detail?: string; readonly took: number }
    /** An act a rule of caution did not let through. */
    | { readonly type: 'refused'; readonly rule: string; readonly act: Act['kind']; readonly at: string; readonly holding: string; readonly reason: string }
    /** A rule that threw while following up an act: a bug in the rule, not a refusal. */
    | { readonly type: 'rule_failed'; readonly rule: string; readonly act: Act['kind']; readonly error: string }
    /** A block put down, whoever asked for it (a brick, the path-finder bridging, an old skill). */
    | { readonly type: 'placed'; readonly item: string; readonly at: string; readonly was: string; readonly by: string }
    /** The cells a build is about to lay, in its working order (`x,y,z block`): what `scripts/scout.ts built` sets against the world. */
    | { readonly type: 'laying'; readonly dimension: string; readonly cells: readonly string[] }
    /** A block broken, whoever asked for it, and what was held for it: a tool worn for nothing shows up here. */
    | { readonly type: 'dug'; readonly block: string; readonly at: string; readonly holding: string }
    /** A fireball in flight at the bot was struck, towards what shot it: how far it was, and where that is. */
    | { readonly type: 'deflect'; readonly ball: string; readonly distance: number; readonly at: string }
    /** What became of a fireball that came near: how close it was predicted to get, the blows it took, and the health the bot lost while it was around. */
    | { readonly type: 'kill'; readonly shooter: string; readonly after: number }
    | { readonly type: 'ball'; readonly ball: string; readonly closest: number; readonly blows: number; readonly lost: number }
    /** A creature fought for a long while (the dragon) lost health: the fight is getting somewhere, though nothing is gained in the bags. */
    | { readonly type: 'wounded'; readonly mob: string; readonly health: number }
    /** The shield was raised against a ball or an arrow flying at the bot. */
    | { readonly type: 'shield'; readonly missile: string; readonly distance: number }
    /** An End gateway crossed with a pearl thrown in, or why not. */
    | { readonly type: 'gateway'; readonly ok: boolean; readonly at?: string; readonly to?: string; readonly reason?: string }
    /** A flight on wings, from where it took off (or went on) to where the brick let go of it: the rockets lit, and why it stopped short. */
    | { readonly type: 'flight'; readonly ok: boolean; readonly from: string; readonly to: string; readonly rockets: number; readonly took: number; readonly reason?: string }
    /** A walk handed to the path-finder, by a brick or by anything else. */
    | { readonly type: 'path'; readonly goal: string; readonly ok: boolean; readonly took: number; readonly error?: string };

type Watcher = (trace: Trace) => void;
const watchers = new WeakMap<object, Watcher>();

/** Send what this bot's hands and bricks do to `watcher`, replacing the previous one. */
export function traceTo(bot: object, watcher: Watcher): void {
    watchers.set(bot, watcher);
}

export function trace(bot: object, event: Trace): void {
    const watcher = watchers.get(bot);
    if (!watcher) return;
    // A watcher that fails must never make the gesture fail.
    try {
        watcher(event);
    } catch (err) {
        console.warn('[trace] watcher failed:', err instanceof Error ? err.message : err);
    }
}

/** "x,y,z" of anything with a position or coordinates; null for anything else. */
export function cellOf(value: unknown): string | null {
    if (typeof value !== 'object' || value === null) return null;
    const at = 'position' in value ? (value as { position: unknown }).position : value;
    if (typeof at !== 'object' || at === null) return null;
    const { x, y, z } = at as { x?: unknown; y?: unknown; z?: unknown };
    if (typeof x !== 'number' || typeof z !== 'number') return null;
    return typeof y === 'number' ? `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}` : `${Math.floor(x)},${Math.floor(z)}`;
}

/** What a brick was given, in a few words: enough to tell two calls apart, never a whole object. */
function describeArg(value: unknown): string {
    if (value === null || value === undefined) return '-';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (typeof value === 'function') return 'fn';
    if (Array.isArray(value)) return `[${value.slice(0, 3).map(describeArg).join(' ')}${value.length > 3 ? ' …' : ''}]`;
    const record = value as Record<string, unknown>;
    // A creature: its kind and where it stands.
    if (typeof record.name === 'string' && 'position' in record) return `${record.name}@${cellOf(record) ?? '?'}`;
    const cell = cellOf(record);
    if (cell) return cell;
    // A stack of the bags (the sword with looting, held as itself): its item and how many.
    if (typeof record.name === 'string' && typeof record.count === 'number' && 'slot' in record) return `${record.name} x${record.count}`;
    // A destination of the go-to brick, or a move between slots: its parts, one level down.
    return Object.entries(record)
        .slice(0, 3)
        .map(([key, part]) => `${key}=${typeof part === 'object' && part !== null ? (cellOf(part) ?? (typeof (part as { name?: unknown }).name === 'string' ? String((part as { name: string }).name) : '…')) : String(part)}`)
        .join(' ');
}

/** The same brick, saying what it did to the watcher of the bot it was given. */
export function traced<A extends [BrickBot, ...unknown[]]>(brick: string, run: (...args: A) => Promise<Done>): (...args: A) => Promise<Done> {
    return async (...args: A): Promise<Done> => {
        const [bot, ...rest] = args;
        // Nobody watching (tests, the old skills' own bots): no clock, no strings.
        if (!watchers.has(bot)) return run(...args);
        const start = Date.now();
        const target = rest.map(describeArg).join(' ');
        try {
            const result = await run(...args);
            trace(bot, result.ok ? { type: 'brick', brick, target, ok: true, took: Date.now() - start } : { type: 'brick', brick, target, ok: false, why: result.why, detail: result.detail, took: Date.now() - start });
            return result;
        } catch (err) {
            // A brick should not throw; when one does, the watcher hears of it before the caller does.
            trace(bot, { type: 'brick', brick, target, ok: false, why: 'threw', detail: err instanceof Error ? err.message : String(err), took: Date.now() - start });
            throw err;
        }
    };
}
