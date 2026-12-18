// What a pattern means: the tasks it turns into, which the engine already knows how to carry
// out. There is no other semantics. Pure: nothing here touches the game.
import { Value } from '@sinclair/typebox/value';
import { resolveItem } from '../items.ts';
import type { Facing } from '../room.ts';
import { explainVariant, TASK_REQUESTS, type TaskRequest } from '../schema.ts';
import { shapeExtent } from '../shapes.ts';
import { INSIDE, OUTSIDE, own, type GameData, type Task } from '../types.ts';
import { type Env, evaluate, nameOf } from './expr.ts';
import { type Arg, type Diagnostic, type Expr, isChoice, isFlag, markPlace, type Pattern, rangeOf, ScriptStep, StructureStep } from './schema.ts';
import type { Terrain } from '../site.ts';
import { layOut } from './structure.ts';
import { atPath, invalid, isProblem, type Problem } from '../problems.ts';

/** A task of a turn other than the call of a pattern. */
export type PlainRequest = Exclude<TaskRequest, { type: 'do' }>;

export interface ExpandContext {
    readonly data: GameData;
    readonly library: ReadonlyMap<string, Pattern>;
    /** Where and which way, as the caller wrote them: the default of every step that does not say. */
    readonly at: string | null;
    readonly direction: Facing | null;
    /** Right on the spot asked for rather than on the nearest clear one; and what is done to the ground first. */
    readonly exact?: boolean;
    readonly terrain?: Terrain;
    /**
     * Turns one task of a turn into a task of the engine, or says why it cannot: the very
     * check a turn of the model goes through. `places` are those the steps before made known.
     */
    readonly resolve: (request: PlainRequest, places: readonly string[]) => Task | Problem;
    /** Places made known before this pattern starts. */
    readonly places?: readonly string[];
    /** Whether the bot carries an item, worn included, for the steps kept only then (`if_carried`). Left out (the checker), every such step is kept. */
    readonly carried?: (item: string) => boolean;
}

/** An optional step left out because it cannot be done here and now: what it was, and why, as the check said it. */
export interface LeftOut {
    readonly step: string;
    readonly why: string;
}

export type Expansion =
    | { readonly ok: true; readonly tasks: readonly Task[]; readonly places: readonly string[]; readonly left: readonly LeftOut[] }
    | { readonly ok: false; readonly errors: readonly Diagnostic[] };

const MAX_DEPTH = 8;
/**
 * What a pattern may not do: what may be taken out of chests, and from which, is the player's word, never that of a pattern
 * someone wrote; and a task taken back is one of this game's, by a number only [STATE] gives.
 */
const PLAYER_ONLY: ReadonlySet<string> = new Set(['reserve', 'take', 'resume']);
export const STEP_TASKS = TASK_REQUESTS.filter(variant => !PLAYER_ONLY.has(variant.properties.type.const));
/** Every kind of step: the tasks of a turn, and the two that only a pattern has. */
export const STEP_TYPES: readonly string[] = [...STEP_TASKS.map(variant => variant.properties.type.const), 'structure', 'script'];

let sites = 0;

/** A step in a few words, for the player: "1 potion_of_fire_resistance", "a do of prepare_nether". */
function stepLabel(request: Record<string, unknown>): string {
    if (request.type === 'obtain') return `${typeof request.count === 'number' ? `${request.count} ` : ''}${String(request.item)}`;
    const what = ['item', 'mob', 'animal', 'pattern', 'place'].map(key => request[key]).find(value => typeof value === 'string');
    return `${String(request.type)}${what ? ` ${String(what)}` : ''}`;
}

const FLAG_WORDS: ReadonlyMap<string, boolean> = new Map([
    ['true', true], ['yes', true], ['1', true],
    ['false', false], ['no', false], ['0', false],
]);

/** The parameters of a call: the defaults, overridden by the arguments given. */
export function bind(pattern: Pattern, args: Readonly<Record<string, Arg>>): { env: Env; errors: Problem[] } {
    const errors: Problem[] = [];
    const params = pattern.params ?? {};
    const env: Record<string, number | string | boolean> = Object.fromEntries(Object.entries(params).flatMap(([name, param]) => (param.default === undefined ? [] : [[name, param.default]])));
    const known = Object.keys(params);
    for (const [name, value] of Object.entries(args)) {
        if (value === null) continue;
        const param = own(params, name);
        if (!param) errors.push({ code: 'unknown_name', name, expected: 'parameter', known, message: `"${pattern.name}" has no parameter "${name}"${known.length > 0 ? ` (it has: ${known.join(', ')})` : ' (it has none)'}.` });
        else if (isFlag(param)) {
            // Small models write a yes or a no in many ways.
            const flag = typeof value === 'boolean' ? value : FLAG_WORDS.get(String(value).trim().toLowerCase());
            if (flag === undefined) errors.push({ code: 'wrong_type', parameter: name, expected: 'flag', message: `"${name}" of "${pattern.name}" is true or false, not ${JSON.stringify(value)}.` });
            else env[name] = flag;
        } else if (typeof value === 'boolean') errors.push({ code: 'wrong_type', parameter: name, expected: isChoice(param) ? 'choice' : 'number', message: `"${name}" of "${pattern.name}" is ${isChoice(param) ? `one of ${param.choices.join(', ')}` : `a number from ${param.min} to ${param.max}`}, not ${value}.` });
        else if (isChoice(param)) {
            // Written the way a player says it: "Sugar Cane" is sugar_cane.
            const chosen = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
            if (param.choices.includes(chosen)) env[name] = chosen;
            else errors.push({ code: 'invalid_choice', parameter: name, value: String(value), choices: param.choices, message: `"${name}" of "${pattern.name}" is one of ${param.choices.join(', ')}, not ${JSON.stringify(value)}.` });
        } else if (typeof value === 'string') errors.push({ code: 'wrong_type', parameter: name, expected: 'number', message: `"${name}" of "${pattern.name}" is a number from ${param.min} to ${param.max}, not ${JSON.stringify(value)}.` });
        else if (!Number.isInteger(value) || value < param.min || value > param.max) errors.push({ code: 'out_of_range', parameter: name, value, min: param.min, max: param.max, message: `"${name}" of "${pattern.name}" goes from ${param.min} to ${param.max}, not ${value}.` });
        else env[name] = value;
    }
    for (const name of missingParams(pattern, args)) errors.push({ code: 'missing_value', parameter: name, message: `"${name}" of "${pattern.name}" has no usual value and was not given: it is ${rangeOf(params[name]!)}.` });
    return { env, errors };
}

/** The parameters a call has to give and does not: those without a default, left out or null. */
export function missingParams(pattern: Pattern, args: Readonly<Record<string, Arg>>): string[] {
    return Object.entries(pattern.params ?? {}).flatMap(([name, param]) => (param.default === undefined && (own(args, name) ?? null) === null ? [name] : []));
}

/** Turn a pattern into tasks. Every error says which step it comes from. */
export function expand(pattern: Pattern, args: Readonly<Record<string, Arg>>, context: ExpandContext, depth = 0): Expansion {
    const { env, errors: wrongArgs } = bind(pattern, args);
    const errors: Diagnostic[] = wrongArgs.map(problem => atPath('/args', problem));
    if (depth > MAX_DEPTH) errors.push(invalid('/steps', `"${pattern.name}" calls too many patterns inside one another.`));
    if (errors.length > 0) return { ok: false, errors };

    const laid = layOut(pattern.structures ?? {}, env, pattern.anchor);
    const markNames = new Set(Object.values(pattern.structures ?? {}).flatMap(structure => Object.keys(structure.marks ?? {})));
    const place = (mark: string) => markPlace(pattern.name, mark);
    // All the structures of this call share one frame, fixed by the first one built.
    // Unique across restarts too: a queue saved before one must not share its frame with a call made after.
    const site = `${pattern.name}#${Date.now().toString(36)}.${++sites}`;
    // Room is looked for once, for everything the pattern builds.
    const every = Object.values(laid.structures).flat();
    const bound = (pick: (...values: number[]) => number) => [0, 1, 2].map(axis => pick(...every.map(cell => cell.at[axis]!))) as [number, number, number];
    const footprint = every.length > 0 ? { min: bound(Math.min), max: bound(Math.max) } : undefined;
    const places = [...(context.places ?? [])];
    const tasks: Task[] = [];
    const left: LeftOut[] = [];
    let laidOut = false;
    // A cell one step digs and a later one fills (a circuit put down in a dug room) is left to the later step, as a player
    // does not dig out what they are about to put back: the second time the pattern was asked for, its circuit was broken.
    const cellKey = (at: readonly number[]) => at.join(',');
    const filledBy = new Map<string, number>();
    pattern.steps.forEach((step, index) => {
        if (step.type !== 'structure' || typeof step.name !== 'string') return;
        for (const cell of own(laid.structures, step.name) ?? []) if (cell.block !== 'air' && cell.block !== 'keep') filledBy.set(cellKey(cell.at), index);
    });

    pattern.steps.forEach((written, index) => {
        const path = `/steps/${index}`;
        // Whether it may be left out is the pattern's business, not a field of the task it stands for.
        const { optional: optionalField, if_carried: ifCarried, ...step } = written;
        const optional = optionalField === true;
        const fail = (message: string, where = path) => void errors.push(invalid(where, message));
        const unknown = (where: string, problem: Problem) => void errors.push(atPath(where, problem));
        const notAMark = (mark: string): Problem => ({ code: 'unknown_name', name: mark, expected: 'mark', known: [...markNames], message: `"${mark}" is not a mark of this pattern${markNames.size > 0 ? ` (marks: ${[...markNames].join(', ')})` : ''}` });
        if (ifCarried !== undefined) {
            if (typeof ifCarried !== 'string' || !context.data.hasItem(ifCarried)) return unknown(`${path}/if_carried`, { code: 'unknown_name', name: String(ifCarried), expected: 'item', known: [], message: `"${String(ifCarried)}" is no item of the game: "if_carried" takes an item's exact name` });
            if (step.type === 'structure' || step.type === 'script') return fail(`only a task or a "do" step can depend on what is carried, not a "${step.type}"`, `${path}/if_carried`);
            // Not carried: the step is not part of this call at all, and nothing is said of it.
            if (context.carried && !context.carried(ifCarried)) return;
        }
        const number = (expr: Expr | undefined, fallback: number, at: string): number => {
            if (expr === undefined) return fallback;
            const result = evaluate(expr, env);
            if (result.ok) return result.value;
            fail(result.error, at);
            return fallback;
        };
        /** Formulas become numbers and marks become places, wherever they are written in the step. */
        const filled = (value: unknown, at: string): unknown => {
            if (typeof value === 'string' && value.startsWith('=')) return nameOf(value, env) ?? number(value, 0, at);
            if (typeof value === 'string' && value.startsWith('@')) {
                if (markNames.has(value.slice(1))) return place(value.slice(1));
                unknown(at, notAMark(value.slice(1)));
                return value;
            }
            if (Array.isArray(value)) return value.map((entry, at2) => filled(entry, `${at}/${at2}`));
            if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, filled(entry, `${at}/${key}`)]));
            return value;
        };
        const resolve = (request: PlainRequest): Task | null => {
            const task = context.resolve(request, places);
            if (!isProblem(task)) return task;
            if (optional) left.push({ step: stepLabel(request as Record<string, unknown>), why: task.message });
            else unknown(path, task);
            return null;
        };
        if (optional && (step.type === 'structure' || step.type === 'script')) return fail(`only a task or a "do" step can be optional, not a "${step.type}"`, `${path}/optional`);

        if (step.type === 'structure') {
            if (!Value.Check(StructureStep, step)) return fail('a "structure" step has exactly these fields: type, name');
            const all = own(laid.structures, step.name);
            const cells = all?.filter(cell => cell.block !== 'air' || (filledBy.get(cellKey(cell.at)) ?? -1) <= index);
            if (!cells) {
                const known = Object.keys(laid.structures);
                return unknown(`${path}/name`, { code: 'unknown_name', name: String(step.name), expected: 'structure', known, message: `"${step.name}" is not a structure of this pattern${known.length > 0 ? ` (structures: ${known.join(', ')})` : ''}` });
            }
            if (!laidOut) for (const problem of laid.problems) errors.push(problem);
            const built = resolve({
                type: 'build',
                shape: 'boxes',
                block: null,
                width: null,
                length: null,
                height: null,
                at: context.at,
                direction: context.direction,
                boxes: cells.map(cell => ({ block: cell.block, from: [...cell.at], to: [...cell.at], ...(cell.facing ? { facing: cell.facing } : {}), ...(cell.state ? { state: cell.state } : {}), ...(cell.only ? { only: cell.only } : {}) })),
            });
            if (built?.type !== 'build') return;
            // Said by the name its writer gave it: its boxes tell nobody what it is.
            const task = { ...built, purpose: { part: step.name } };
            // The first task laid out fixes the frame, and with it where every mark is.
            const shared = { key: site, frame: null, ...(footprint ? { footprint } : {}), ...(context.exact ? { exact: true } : {}) };
            const marks = laidOut ? {} : { marks: Object.entries(laid.marks).map(([mark, at]) => ({ place: place(mark), at })) };
            // Room is made first, once, for everything the pattern builds.
            const terrain = context.terrain ?? (context.exact ? 'clear' : 'none');
            if (!laidOut && terrain !== 'none') {
                tasks.push({ ...task, shape: { kind: 'boxes', boxes: [] }, site: shared, terrain, ...marks });
                tasks.push({ ...task, site: shared });
            } else tasks.push({ ...task, site: shared, ...marks });
            if (!laidOut) places.push(...Object.keys(laid.marks).map(place));
            laidOut = true;
            return;
        }

        if (step.type === 'script') {
            if (!Value.Check(ScriptStep, step)) {
                const first = Value.Errors(ScriptStep, step).First();
                return fail(`${first?.message ?? 'not a valid script'} (a "script" has exactly these fields: type, ensures, do)`, `${path}${first?.path ?? ''}`);
            }
            const { ensures } = step;
            const known = (mark: string, at: string): string => {
                if (!markNames.has(mark)) unknown(at, notAMark(mark));
                else if (!laidOut) fail(`"${mark}" is known only once a structure is built: put a "structure" step before`, at);
                return place(mark);
            };
            let goal: Extract<Task, { type: 'script' }>['ensures'];
            if ('has' in ensures) {
                const resolved = resolveItem(ensures.has, context.data);
                if (!resolved.ok) unknown(`${path}/ensures/has`, { code: 'unknown_name', name: ensures.has, expected: 'item', known: resolved.suggestions, message: `"${ensures.has}" is not an item${resolved.suggestions.length > 0 ? `. Closest names: ${resolved.suggestions.join(', ')}` : ''}` });
                goal = { kind: 'has', items: resolved.ok ? resolved.items : [], count: number(ensures.count, 1, `${path}/ensures/count`) };
            } else if ('is' in ensures) {
                // A family named there means any of its members.
                const blocks = ensures.is.flatMap(name => {
                    const resolved = resolveItem(name, context.data);
                    return resolved.ok ? resolved.items : [name];
                });
                goal = { kind: 'block', place: known(ensures.block.slice(1), `${path}/ensures/block`), blocks };
            } else {
                goal = {
                    kind: 'creatures',
                    mob: ensures.creatures.trim().toLowerCase().replace(/[\s-]+/g, '_'),
                    place: known(ensures.near.slice(1), `${path}/ensures/near`),
                    within: number(ensures.within, 4, `${path}/ensures/within`),
                    count: number(ensures.count, 1, `${path}/ensures/count`),
                };
            }
            tasks.push({
                type: 'script',
                label: `${pattern.name}, step ${index + 1}`,
                ensures: goal,
                // Marks are spelled out as places; "say" and "write" carry free text, where an @ may be just an @.
                bricks: step.do.map((line, at) =>
                    line.replace(/(^|\s)@([a-z][a-z0-9_]*)/g, (whole, space: string, mark: string) => {
                        const text = /^\s*(say|write)\b/.test(line) && !markNames.has(mark);
                        return text ? whole : `${space}@${known(mark, `${path}/do/${at}`)}`;
                    }),
                ),
            });
            return;
        }

        const variant = STEP_TASKS.find(candidate => candidate.properties.type.const === step.type);
        if (!variant) return unknown(`${path}/type`, { code: 'unknown_name', name: String(step.type), expected: 'step_type', known: STEP_TYPES, message: `"${step.type}" is not a kind of step; it is one of: ${STEP_TYPES.join(', ')}` });

        // Fields left out are null, as the model would write them; "at" and "direction" default to those of the call.
        const before = errors.length;
        const request: Record<string, unknown> = Object.fromEntries(Object.entries(step).map(([key, entry]) => [key, filled(entry, `${path}/${key}`)]));
        if (errors.length > before) return;
        for (const [key, schema] of Object.entries(variant.properties)) {
            // An optional field ("irrigate") stays out rather than null, which it does not take.
            if (request[key] !== undefined || !((variant.required ?? []) as readonly string[]).includes(key)) continue;
            request[key] = schema.type === 'array' ? [] : schema.type === 'object' ? {} : null;
        }
        if ('at' in variant.properties) request.at ??= context.at;
        if ('direction' in variant.properties) request.direction ??= context.direction;
        const problem = explainVariant([variant], request, path);
        if (problem) return fail(problem.message, problem.path);

        const typed = request as TaskRequest;
        if (typed.type === 'do') {
            const callee = context.library.get(typed.pattern);
            if (!callee) {
                const known = [...context.library.keys()];
                return unknown(`${path}/pattern`, { code: 'unknown_name', name: typed.pattern, expected: 'pattern', known, message: `"${typed.pattern}" is not a known pattern${known.length > 0 ? ` (known: ${known.join(', ')})` : ''}` });
            }
            // "exact" is about where this pattern goes; one it calls finds its own room, unless the step says otherwise.
            const { exact: _exact, terrain: _terrain, ...outer } = context;
            const inner = expand(
                callee,
                typed.args,
                { ...outer, at: typed.at, direction: typed.direction, places, ...(typed.site === 'exact' ? { exact: true } : {}), ...(typed.terrain ? { terrain: typed.terrain } : {}) },
                depth + 1,
            );
            if (!inner.ok && optional) return void left.push({ step: `${callee.name}`, why: inner.errors.map(error => error.message).join(' ') });
            if (!inner.ok) return void errors.push(...inner.errors.map(error => atPath(path, { code: 'in_pattern', pattern: callee.name, problem: error, message: `in "${callee.name}", ${error.path}: ${error.message}` })));
            tasks.push(...inner.tasks);
            left.push(...inner.left);
            places.splice(0, places.length, ...inner.places);
            return;
        }
        let task = resolve(typed);
        if (!task) return;
        // A build of the pattern at the spot of the call is put where there is room for it, like
        // a structure, and in the same frame as the other builds of the pattern.
        if (task.type === 'build' && typed.type === 'build' && typed.at === context.at && task.shape.kind !== 'space' && task.where.kind !== 'room' && task.block !== null) {
            const own = shapeExtent(task.shape, task.block);
            const extent = own && footprint
                ? { min: [0, 1, 2].map(axis => Math.min(own.min[axis]!, footprint.min[axis]!)) as [number, number, number], max: [0, 1, 2].map(axis => Math.max(own.max[axis]!, footprint.max[axis]!)) as [number, number, number] }
                : (own ?? footprint);
            task = { ...task, site: { key: site, frame: null, ...(extent ? { footprint: extent } : {}), ...(context.exact ? { exact: true } : {}) } };
        }
        tasks.push(task);
        if (task.type === 'mark') places.push(task.place);
        // A shelter has an inside and an outside, for the steps after it.
        if (task.type === 'build' && task.shape.kind === 'box' && task.shape.hollow) places.push(INSIDE, OUTSIDE);
    });
    if (errors.length > 0) return { ok: false, errors };
    // Each task says which pattern it comes from: the one that was called, with the structure it builds as the part, else
    // the one called inside it. Every part of a farm built by a pattern called inside another read "build the farm parts":
    // told four of them were done and the fifth blocked, the model said the farm was working.
    const named = tasks.map(task => {
        const part = task.purpose?.part ?? task.purpose?.pattern;
        return { ...task, purpose: { pattern: pattern.name, ...(part !== undefined && part !== pattern.name ? { part } : {}) } };
    });
    return { ok: true, tasks: named, places, left };
}
