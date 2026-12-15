// What looks wrong, worked out from what the bot reports and from where it stands. The
// watchdog acts on nothing: it turns a stream of events and samples into warnings, for
// whoever reads the journal or watches the bot live (scripts/ask.ts). A warning is a
// suspicion, not a verdict: the engine has its own patience and decides for itself.
//
// Pure: time comes in with each call, so the tests drive it with made-up clocks.
import type { Trace } from '../bricks/trace.ts';
import type { ObserverEvent } from '../companion.ts';
import type { Position, TaskBlockReason } from '../types.ts';

export type WarningCode =
    /** A task is running and nothing has changed for a while: not a step, not a block, not a stride. */
    | 'stuck'
    /** A task is running, the body travels with no walk under way, and no gesture is heard of: something carries it that nobody asked for. */
    | 'adrift'
    /** One walk has been going on for long with nothing else heard: a swim across a lake, two blocks a second. Nothing wrong, but worth a word. */
    | 'long_walk'
    /** The bot moves and acts, but what the task wants has not come any closer for a long time. */
    | 'no_progress'
    /** The same brick on the same target, or the same walk, failing again and again. */
    | 'failing_loop'
    /** A rule of caution refusing the same act again and again: someone keeps asking for it. */
    | 'refusal_loop'
    /** The plan keeps changing with nothing gained in between: the planner hesitates between ways. */
    | 'plan_churn'
    | 'hurt'
    | 'low_health'
    | 'starving'
    | 'drowning'
    /** Validated, dry-run, accepted, and then blocked for a reason the dry run should have seen. */
    | 'broken_promise'
    /** The LLM answered twice in a row with a turn the validator refused. */
    | 'rejected_twice'
    /**
     * The process did nothing else for a while: some code ran without letting go. The game drops
     * a client that does not answer its keep-alive for long, which looks like a lost connection.
     */
    | 'blocked';

export interface Warning {
    readonly code: WarningCode;
    readonly message: string;
}

/** What the monitor reads off the bot every couple of seconds. */
export interface Sample {
    readonly now: number;
    readonly at: Position;
    readonly health: number;
    readonly food: number;
    /** Breath left, out of 20. */
    readonly air: number;
    /** A task is in the queue. */
    readonly busy: boolean;
    /** How many items are in the bags: more of them is something gained, however long the gesture that brings them in. */
    readonly carried?: number;
    /** True while the path-finder is after a goal: a long walk is silent until it ends, and is no drift. */
    readonly walking?: boolean;
    /** How late this sample came, beyond its interval: time the process spent unable to do anything else. */
    readonly lag?: number;
}

export type Watched = ObserverEvent | Trace;

export const LIMITS = {
    stuckMs: 90_000,
    /** Moving less than this from where it was is not moving. */
    stuckDistance: 2,
    noProgressMs: 5 * 60_000,
    /** This long without a word from any gesture, and this far from where the last one was heard: adrift. */
    adriftMs: 60_000,
    adriftDistance: 24,
    /** A walk this long without a word is said, and again every time that much has passed. */
    longWalkMs: 60_000,
    loopCount: 3,
    loopWindowMs: 60_000,
    refusalCount: 3,
    refusalWindowMs: 15_000,
    churnPlans: 8,
    /** Dug in, waiting for monsters to go: standing still is the point, until it comes out (a night, at most). */
    shelterGraceMs: 15 * 60_000,
    hurtDrop: 6,
    hurtEveryMs: 30_000,
    lowHealth: 6,
    healthyAgain: 12,
    starving: 6,
    fedAgain: 10,
    drowning: 6,
    /** The game times a client out after about 15 s without an answer: well before that is worth a word. */
    blockedMs: 3_000,
};
export type Limits = typeof LIMITS;

/** What the dry run of validate.ts is meant to rule out: when a task ends on one of these, the promise was broken. */
const PROMISED: ReadonlySet<TaskBlockReason> = new Set<TaskBlockReason>(['step_failed', 'unreachable', 'missing_blocks', 'unsafe', 'hazard', 'unsupported', 'unknown_item', 'too_big', 'unknown_place']);

/** Bricks whose success changes the world or the bags: the bot is doing something. */
const WORKING_BRICKS: ReadonlySet<string> = new Set(['break', 'place', 'use_on_block', 'activate', 'attack', 'use_on_entity', 'use_item', 'transform', 'move_items', 'toss', 'pick_up', 'write']);
/** The path-finder's word for a walk replaced by another before it ended: no walk failed. */
const GOAL_CHANGED = /goal was changed before it could be completed/i;
/** Bricks whose failure says little on its own: walks are counted by the path-finder, a wait times out by design. */
const UNCOUNTED_FAILURES: ReadonlySet<string> = new Set(['go_to', 'wait']);

interface Repeats {
    times: number[];
    warnedAt: number;
}

/** How much closer to where it is heading counts as getting somewhere. */
const HEADING_GAIN = 20;

const far = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const where = (at: Position) => `${at.x},${at.y},${at.z}`;

export class Watchdog {
    private readonly limits: Limits;
    private busy = false;
    private anchor: Position | null = null;
    private lastAdvance = 0;
    private lastProgress = 0;
    /** Where a far search announced it is walking to, and how far it was the last time it came closer: a walk is progress while it shortens. */
    private heading: { readonly x: number; readonly z: number; left: number } | null = null;
    private carried: number | null = null;
    private stuckWarned = false;
    private noProgressWarned = false;
    private lastHeard = 0;
    private heardAt: Position | null = null;
    private adriftWarned = false;
    /** Where the walk under way was first seen, and how many times it was already said to be long. */
    private walkFrom: Position | null = null;
    private walkSaid = 0;
    private shelteredAt = -Infinity;
    private plansSinceGain = 0;
    private churnWarned = false;
    private readonly failures = new Map<string, Repeats>();
    private readonly refusals = new Map<string, Repeats>();
    private awaitingVerdict = false;
    private rejections = 0;
    private lastHealth: number | null = null;
    private lastHurt = -Infinity;
    private lowHealth = false;
    private starving = false;
    private drowning = false;

    constructor(limits: Partial<Limits> = {}) {
        this.limits = { ...LIMITS, ...limits };
    }

    observe(event: Watched, now: number): Warning[] {
        const warnings: Warning[] = [];
        this.lastHeard = now;
        this.heardAt = null;
        this.walkFrom = null;
        this.walkSaid = 0;
        this.adriftWarned = false;
        // A turn the validator did not refuse right after: accepted.
        if (this.awaitingVerdict && event.type !== 'rejected') {
            this.awaitingVerdict = false;
            this.rejections = 0;
        }
        switch (event.type) {
            case 'task_started':
                this.heading = null;
                this.restart(now);
                break;
            case 'task_finished': {
                this.gained(now);
                const { report } = event;
                if (report.outcome === 'blocked' && PROMISED.has(report.reason)) {
                    warnings.push({ code: 'broken_promise', message: `accepted, then blocked (${report.reason}, ${report.subject}): ${JSON.stringify(report.task)}${report.detail ? ` — ${report.detail}` : ''}` });
                }
                break;
            }
            case 'step_started':
                this.advanced(now);
                break;
            case 'heading':
                this.heading = { x: event.x, z: event.z, left: event.away };
                break;
            case 'progress':
            case 'wounded':
            case 'building':
            case 'digging':
            case 'lighting':
            case 'filling':
                this.gained(now);
                break;
            case 'sheltering':
                this.shelteredAt = now;
                this.advanced(now);
                break;
            case 'resumed':
                // Out of the shelter, or back from whatever came up: standing still is no longer the point. Two minutes of
                // grace counted from the digging in ran out halfway through a night spent in it, and a bot waiting out
                // the zombies as it should was called stuck (seen in play).
                if (this.shelteredAt > -Infinity) this.advanced(now);
                this.shelteredAt = -Infinity;
                break;
            case 'plan':
                if (++this.plansSinceGain >= this.limits.churnPlans && !this.churnWarned) {
                    this.churnWarned = true;
                    warnings.push({ code: 'plan_churn', message: `${this.plansSinceGain} different plans with nothing gained; the latest: ${event.outline.slice(0, 300)}` });
                }
                break;
            case 'turn':
                this.awaitingVerdict = true;
                break;
            case 'interrupted':
                // A reflex (a fight, a creeper to step back from) stops the walk under way, which the path-finder reports as a
                // failed walk: on a long way through monsters, three of them made a loop out of a walk that never failed.
                for (const key of this.failures.keys()) if (key.startsWith('path ')) this.failures.delete(key);
                break;
            case 'rejected':
                this.awaitingVerdict = false;
                if (++this.rejections >= 2) {
                    this.rejections = 0;
                    warnings.push({ code: 'rejected_twice', message: `the LLM was refused twice in a row: ${event.errors.join(' ')}` });
                }
                break;
            case 'brick':
                if (event.ok) {
                    this.failures.delete(`${event.brick} ${event.target}`);
                    if (WORKING_BRICKS.has(event.brick)) this.advanced(now);
                } else if (!UNCOUNTED_FAILURES.has(event.brick) && event.why !== 'interrupted') {
                    // Cut short on purpose (a draw let go for the blade when a mob closes in) is no failure of the gesture.
                    const warning = this.repeated(this.failures, `${event.brick} ${event.target}`, now, this.limits.loopCount, this.limits.loopWindowMs);
                    if (warning) warnings.push({ code: 'failing_loop', message: `${event.brick} ${event.target} failed ${warning} times within ${this.limits.loopWindowMs / 1000} s (${event.why}${event.detail ? `: ${event.detail}` : ''})` });
                }
                break;
            case 'path':
                if (event.ok) {
                    this.failures.delete(`path ${event.goal}`);
                } else if (!GOAL_CHANGED.test(event.error ?? '')) {
                    // A walk given up for another (a dodge out of the dragon's breath) found its way all the same.
                    const warning = this.repeated(this.failures, `path ${event.goal}`, now, this.limits.loopCount, this.limits.loopWindowMs);
                    if (warning) warnings.push({ code: 'failing_loop', message: `no path to ${event.goal}, ${warning} times within ${this.limits.loopWindowMs / 1000} s (${event.error ?? 'no reason given'})` });
                }
                break;
            case 'refused': {
                const warning = this.repeated(this.refusals, `${event.rule} ${event.act} ${event.at}`, now, this.limits.refusalCount, this.limits.refusalWindowMs);
                if (warning) warnings.push({ code: 'refusal_loop', message: `rule ${event.rule} refused ${event.act} at ${event.at || '?'} ${warning} times (${event.reason}): whoever asks does not take no for an answer` });
                break;
            }
            default:
                break;
        }
        return warnings;
    }

    sample(sample: Sample): Warning[] {
        const warnings: Warning[] = [];
        const { now } = sample;
        if ((sample.lag ?? 0) >= this.limits.blockedMs) warnings.push({ code: 'blocked', message: `the process was held up for ${((sample.lag ?? 0) / 1000).toFixed(1)} s` });
        if (sample.busy && !this.busy) this.restart(now);
        this.busy = sample.busy;

        if (!this.anchor || far(this.anchor, sample.at) >= this.limits.stuckDistance) {
            this.anchor = sample.at;
            this.advanced(now);
        }
        // A long gesture (a big tree felled log by log) reports nothing until it ends: what comes into the bags says it is getting somewhere.
        if (sample.carried !== undefined) {
            if (this.carried !== null && sample.carried > this.carried) this.gained(now);
            this.carried = sample.carried;
        }
        if (this.busy && this.heading) {
            // The goal is known, so a walk to it says how far it has come: every stretch gained counts, however long the walk.
            const left = Math.hypot(this.heading.x - sample.at.x, this.heading.z - sample.at.z);
            if (this.heading.left - left >= HEADING_GAIN) {
                this.heading.left = left;
                this.gained(now);
            }
        }
        if (this.busy) {
            // Where it stood when the last gesture was heard: the first sample after it.
            if (sample.walking) this.heardAt = sample.at;
            this.heardAt ??= sample.at;
            // A walk says nothing until it ends: how far it has come, every minute it lasts.
            if (!sample.walking) this.walkFrom = null;
            else {
                this.walkFrom ??= sample.at;
                const minutes = Math.floor((now - this.lastHeard) / this.limits.longWalkMs);
                if (minutes > this.walkSaid) {
                    this.walkSaid = minutes;
                    const covered = far(this.walkFrom, sample.at);
                    const seconds = (now - this.lastHeard) / 1000;
                    warnings.push({ code: 'long_walk', message: `one walk for ${Math.round(seconds)} s now, ${Math.round(covered)} blocks covered (${(covered / seconds).toFixed(1)} a second), at ${where(sample.at)}` });
                }
            }
            if (!this.adriftWarned && !sample.walking && now - this.lastHeard >= this.limits.adriftMs && far(this.heardAt, sample.at) >= this.limits.adriftDistance) {
                this.adriftWarned = true;
                warnings.push({ code: 'adrift', message: `${Math.round(far(this.heardAt, sample.at))} blocks travelled in ${Math.round((now - this.lastHeard) / 1000)} s with no gesture heard of, now at ${where(sample.at)}` });
            }
            const sheltering = now - this.shelteredAt < this.limits.shelterGraceMs;
            if (!sheltering && !this.stuckWarned && now - this.lastAdvance >= this.limits.stuckMs) {
                this.stuckWarned = true;
                warnings.push({ code: 'stuck', message: `nothing done and no stride taken for ${Math.round((now - this.lastAdvance) / 1000)} s, at ${where(sample.at)}` });
            }
            if (!this.noProgressWarned && now - this.lastProgress >= this.limits.noProgressMs) {
                this.noProgressWarned = true;
                warnings.push({ code: 'no_progress', message: `the task has not come any closer for ${Math.round((now - this.lastProgress) / 60_000)} min (now at ${where(sample.at)})` });
            }
        }

        // The body: one warning when a threshold is crossed, again only once it has recovered.
        if (this.lastHealth !== null && this.lastHealth - sample.health >= this.limits.hurtDrop && now - this.lastHurt >= this.limits.hurtEveryMs) {
            this.lastHurt = now;
            warnings.push({ code: 'hurt', message: `lost ${this.lastHealth - sample.health} health in one sample (${sample.health}/20) at ${where(sample.at)}` });
        }
        this.lastHealth = sample.health;
        if (!this.lowHealth && sample.health <= this.limits.lowHealth) {
            this.lowHealth = true;
            warnings.push({ code: 'low_health', message: `health ${sample.health}/20 at ${where(sample.at)}` });
        } else if (sample.health >= this.limits.healthyAgain) this.lowHealth = false;
        if (!this.starving && sample.food <= this.limits.starving) {
            this.starving = true;
            warnings.push({ code: 'starving', message: `food ${sample.food}/20` });
        } else if (sample.food >= this.limits.fedAgain) this.starving = false;
        if (!this.drowning && sample.air <= this.limits.drowning) {
            this.drowning = true;
            warnings.push({ code: 'drowning', message: `breath ${sample.air}/20 at ${where(sample.at)}` });
        } else if (sample.air >= 20) this.drowning = false;
        return warnings;
    }

    /** A new task, or one picked up after a pause: the clocks start again. */
    private restart(now: number): void {
        this.gained(now);
        this.noProgressWarned = false;
    }

    /** Something was done: not stuck, though not necessarily any closer. */
    private advanced(now: number): void {
        this.lastAdvance = now;
        this.stuckWarned = false;
    }

    /** What the task wants came closer. */
    private gained(now: number): void {
        this.advanced(now);
        this.lastProgress = now;
        this.noProgressWarned = false;
        this.plansSinceGain = 0;
        this.churnWarned = false;
    }

    /** Count one more of the same thing; the count to report when it calls for a warning, else null. */
    private repeated(counts: Map<string, Repeats>, key: string, now: number, count: number, windowMs: number): number | null {
        const entry = counts.get(key) ?? { times: [], warnedAt: -Infinity };
        entry.times = [...entry.times.filter(time => now - time < windowMs), now];
        counts.set(key, entry);
        // Old keys are dropped now and then, so a long session does not keep every target it ever missed.
        if (counts.size > 200) {
            for (const [other, value] of counts) if (value.times.every(time => now - time >= windowMs)) counts.delete(other);
        }
        if (entry.times.length < count || now - entry.warnedAt < windowMs) return null;
        entry.warnedAt = now;
        return entry.times.length;
    }
}
