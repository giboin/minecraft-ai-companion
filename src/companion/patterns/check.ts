// Is a pattern coherent? The schema says it has the right shape; this says it makes sense:
// names exist, formulas compute, the structures fit, and every step passes the very check a
// task of the model goes through. Pure: nothing here touches the game.
import { Value } from '@sinclair/typebox/value';
import { cropNamed } from '../crops.ts';
import { knowledgeOf } from '../engine/knowledge.ts';
import { familyNamed, suggestItems } from '../items.ts';
import { livestockNamed } from '../livestock.ts';
import { BUILD_LIMITS } from '../shapes.ts';
import type { GameData } from '../types.ts';
import { resolveTask } from '../validate.ts';
import { BLANK_WORLD } from './blank_world.ts';
import type { Env } from './expr.ts';
import { bind, expand } from './expand.ts';
import { atPath, invalid, type Problem } from '../problems.ts';
import { AIR, type Diagnostic, isChoice, isFlag, KEEP, type Param, type Pattern, PatternSchema, ScriptStep } from './schema.ts';
import { layOut, type LocalCell } from './structure.ts';

/** First word of a script line: the elementary bricks, as the brick console names them. */
export const BRICKS = [
    'goto', 'away', 'break', 'place', 'use', 'activate', 'attack', 'useon', 'hold', 'eat', 'press',
    'craft', 'put', 'take', 'toss', 'pickup', 'wait', 'say', 'write',
] as const;

const MAX_COORDINATE = 32;
const MAX_PARAM = 64;

export interface CheckContext {
    readonly data: GameData;
    /** The other patterns this one may call, by name. */
    readonly library?: ReadonlyMap<string, Pattern>;
}

/**
 * The parameter values a pattern is checked with: all defaults, all smallest, all largest,
 * then each other choice of each choice parameter, the rest at their default.
 */
export function sampleEnvs(pattern: Pattern): Env[] {
    const params = Object.entries(pattern.params ?? {});
    if (params.length === 0) return [{}];
    // A parameter with no default is checked from the first value it can take.
    const usual = (param: Param): number | string | boolean => param.default ?? (isChoice(param) ? param.choices[0]! : isFlag(param) ? false : param.min);
    const pick = (which: 'default' | 'min' | 'max'): Env => Object.fromEntries(params.map(([name, param]) => [name, isChoice(param) || isFlag(param) || which === 'default' ? usual(param) : param[which]]));
    const defaults = pick('default');
    const choices = params.flatMap(([name, param]) =>
        isChoice(param)
            ? param.choices.filter(choice => choice !== usual(param)).map(choice => ({ ...defaults, [name]: choice }))
            : isFlag(param)
              ? [{ ...defaults, [name]: !usual(param) }]
              : [],
    );
    return [defaults, pick('min'), pick('max'), ...choices];
}

/** A choice must name something of the game: a block, an item, a family of them, what is grown ("pumpkins"), or an animal that is kept ("cow"). */
function nameProblem(name: string, data: GameData): Problem | null {
    if (data.isBlock(name) || data.hasItem(name) || familyNamed(name, data) || cropNamed(name) || livestockNamed(name)) return null;
    const close = suggestItems(name, data, 3);
    return { code: 'unknown_name', name, expected: 'game_name', known: close, message: `"${name}" is neither a block, an item nor an animal that is kept.${close.length > 0 ? ` Closest names: ${close.join(', ')}.` : ''}` };
}

function blockProblem(name: string, data: GameData): Problem | null {
    // A choice parameter: its choices are checked where they are listed, and each one is laid out.
    // With a choice in braces ("{wood}_stairs"): each choice is laid out, and what it makes is checked there.
    if (name.startsWith('=') || name.includes('{')) return null;
    if (name === AIR || name === KEEP || data.isBlock(name) || knowledgeOf(data).placedWith[name] !== undefined) return null;
    // A family ("fence", "bed"): any of its members, as long as they are blocks.
    const family = familyNamed(name, data);
    if (family && [...family.members.values()].some(item => data.isBlock(item))) return null;
    const close = suggestItems(name, data, 6).filter(item => data.isBlock(item)).slice(0, 3);
    const hint = close.length > 0 ? ` Closest blocks: ${close.join(', ')}.` : '';
    return data.hasItem(name)
        ? { code: 'unknown_name', name, expected: 'block', actual: 'item', known: close, message: `"${name}" is an item, not a block.${hint}` }
        : { code: 'unknown_name', name, expected: 'block', known: close, message: `"${name}" is not a block.${hint}` };
}

/** The patterns reached from a step, to refuse one that ends up calling itself. */
function callsItself(pattern: Pattern, library: ReadonlyMap<string, Pattern>): string[] | null {
    const walk = (current: Pattern, trail: string[]): string[] | null => {
        for (const step of current.steps) {
            const called = step.pattern;
            if (step.type !== 'do' || typeof called !== 'string') continue;
            if (called === pattern.name) return [...trail, called];
            const callee = library.get(called);
            if (!callee || trail.includes(called)) continue;
            const loop = walk(callee, [...trail, called]);
            if (loop) return loop;
        }
        return null;
    };
    return walk(pattern, [pattern.name]);
}

/** Everything wrong with a pattern; empty when it can be used. `raw` is the parsed JSON. */
/** What makes a structure too big for the bot to take on, each on the structure or on the box that reaches too far. */
export type SizeProblem = Extract<Diagnostic, { code: 'too_big' }> & {
    /** What is wrong, without the values it was laid out with. */
    readonly reason: string;
    /** The structure and the kind of excess: the cells, or how far it reaches. */
    readonly key: string;
};

/** A size problem as a client gets it, without what the checker keeps to word it again. */
export const toldSize = ({ reason: _reason, key: _key, ...problem }: SizeProblem): Diagnostic => problem;

/** What makes a structure too big for the bot to take on, each on the structure or on the box that reaches too far. */
export function sizeProblems(name: string, cells: readonly LocalCell[], env: Env): SizeProblem[] {
    const root = `/structures/${name}`;
    const valued = Object.keys(env).length > 0;
    const found: SizeProblem[] = [];
    const add = (path: string, limit: 'cells' | 'reach', max: number, reason: string) =>
        found.push({ path, code: 'too_big', structure: name, limit, max, reason, key: `${name} ${limit}`, message: `${reason}${valued ? ` with ${JSON.stringify(env)}` : ''}`, ...(valued ? { with: env } : {}) });
    if (cells.length > BUILD_LIMITS.cells) add(root, 'cells', BUILD_LIMITS.cells, `has ${cells.length} cells: the bot takes on ${BUILD_LIMITS.cells} at most`);
    const far = new Set(cells.filter(cell => cell.at.some(n => Math.abs(n) > MAX_COORDINATE)).map(cell => cell.box));
    for (const box of far) add(box === undefined ? root : `${root}/boxes/${box}`, 'reach', MAX_COORDINATE, `reaches further than ${MAX_COORDINATE} blocks from the builder`);
    return found;
}

export function checkPattern(raw: unknown, context: CheckContext): Diagnostic[] {
    if (!Value.Check(PatternSchema, raw)) {
        const found: Diagnostic[] = [];
        for (const error of Value.Errors(PatternSchema, raw)) {
            if (!found.some(known => known.path === error.path)) found.push(invalid(error.path || '/', error.message));
            if (found.length >= 8) break;
        }
        return found;
    }
    const pattern = raw as Pattern;
    const { data } = context;
    const library = new Map([...(context.library ?? []), [pattern.name, pattern]]);
    const found: Diagnostic[] = [];
    const report = (problem: Diagnostic) => {
        if (!found.some(known => known.path === problem.path && known.message === problem.message)) found.push(problem);
    };
    const say = (path: string, message: string) => report(invalid(path, message));

    // A choice written in braces ("{wood}_stairs") is a part of names, not a name: what it makes is checked once laid out.
    const written = Object.values(pattern.structures ?? {}).flatMap(structure => [...Object.values(structure.legend ?? {}), ...(structure.boxes ?? []).map(box => box.block)]);
    const braced = new Set(written.flatMap(block => [...block.matchAll(/\{\s*([a-z][a-z0-9_]*)\s*\}/g)].map(match => match[1]!)));
    for (const [name, param] of Object.entries(pattern.params ?? {})) {
        const path = `/params/${name}`;
        if (isChoice(param)) {
            if (param.default !== undefined && !param.choices.includes(param.default)) report({ path: `${path}/default`, code: 'invalid_choice', value: param.default, choices: param.choices, message: `"${param.default}" is not one of the choices (${param.choices.join(', ')})` });
            if (braced.has(name)) continue;
            param.choices.forEach((choice, index) => {
                const problem = nameProblem(choice, data);
                if (problem) report(atPath(`${path}/choices/${index}`, problem));
            });
            continue;
        }
        if (isFlag(param)) continue;
        // Each where it is written, so that an editor shows it under the field that has it wrong.
        const outside = (at: string, value: number, min: number, max: number, message: string) => report({ path: `${path}/${at}`, code: 'out_of_range', value, min, max, message });
        if (param.min < 0) outside('min', param.min, 0, MAX_PARAM, `a parameter stays between 0 and ${MAX_PARAM}`);
        if (param.max > MAX_PARAM) outside('max', param.max, 0, MAX_PARAM, `a parameter stays between 0 and ${MAX_PARAM}`);
        if (param.min > param.max) outside('max', param.max, param.min, MAX_PARAM, `max (${param.max}) is below min (${param.min})`);
        else if (param.default !== undefined && (param.default < param.min || param.default > param.max)) outside('default', param.default, param.min, param.max, `default (${param.default}) is outside ${param.min}..${param.max}`);
    }
    if (pattern.exampleArgs) {
        if (pattern.example === undefined) say('/exampleArgs', 'there is no "example" for these to be the arguments of');
        for (const problem of bind(pattern, pattern.exampleArgs).errors) report(atPath('/exampleArgs', problem));
    }
    const loop = callsItself(pattern, library);
    if (loop) report({ path: '/steps', code: 'calls_itself', chain: loop, message: `the pattern ends up calling itself: ${loop.join(' > ')}` });
    if (found.length > 0) return found;
    const envs = sampleEnvs(pattern);
    const using = (env: Env) => (Object.keys(env).length > 0 ? ` with ${JSON.stringify(env)}` : '');

    const structures = pattern.structures ?? {};
    for (const [name, structure] of Object.entries(structures)) {
        for (const [char, block] of Object.entries(structure.legend ?? {})) {
            const problem = blockProblem(block, data);
            if (problem) report(atPath(`/structures/${name}/legend/${char}`, problem));
        }
        structure.boxes?.forEach((box, index) => {
            const problem = blockProblem(box.block, data);
            if (problem) report(atPath(`/structures/${name}/boxes/${index}/block`, problem));
        });
    }
    for (const env of envs) {
        for (const problem of layOut(structures, env, pattern.anchor).problems) report(problem);
    }
    // A structure too big is said where it is made so: with the usual values, on the structure or the box that reaches too
    // far; else on the bound or the choice of the one parameter that makes it so; else, for the values together, on the
    // structure.
    const usual = envs[0] ?? {};
    const tooBig = (env: Env) => Object.entries(layOut(structures, env, pattern.anchor).structures).flatMap(([name, cells]) => sizeProblems(name, cells, env));
    // What is already said of a structure, by kind of excess: the same excess is not said again with other values.
    const said = new Set<string>();
    for (const problem of tooBig(usual)) {
        report(toldSize(problem));
        said.add(problem.key);
    }
    for (const [name, param] of Object.entries(pattern.params ?? {})) {
        if (isFlag(param)) continue;
        const tried: Array<[string, number | string]> = isChoice(param)
            ? param.choices.map((choice, index) => [`/params/${name}/choices/${index}`, choice])
            : [[`/params/${name}/min`, param.min], [`/params/${name}/max`, param.max]];
        const blamed = new Set<string>();
        for (const [path, value] of tried) {
            if (usual[name] === value) continue;
            for (const problem of tooBig({ ...usual, [name]: value })) {
                if (said.has(problem.key)) continue;
                report({ ...toldSize(problem), path, with: { [name]: value }, message: `with ${name} ${value}, "${problem.structure}" ${problem.reason}` });
                blamed.add(problem.key);
            }
        }
        for (const kind of blamed) said.add(kind);
    }
    // Too big only with the values taken together: said on the bound of each parameter that takes part.
    envs.slice(1).forEach((env, index) => {
        const bound = index === 0 ? 'min' : 'max';
        const changed = Object.entries(pattern.params ?? {}).filter(([name, param]) => !isFlag(param) && !isChoice(param) && env[name] !== usual[name]).map(([name]) => name);
        const values = changed.map(name => `${name} ${env[name]}`).join(' and ');
        for (const problem of tooBig(env)) {
            if (said.has(problem.key)) continue;
            if (index > 1 || changed.length === 0) report({ ...toldSize(problem), path: `/structures/${problem.structure}` });
            else {
                const used = Object.fromEntries(changed.map(name => [name, env[name]!]));
                for (const name of changed) report({ ...toldSize(problem), path: `/params/${name}/${bound}`, with: used, message: `with ${values}, "${problem.structure}" ${problem.reason}` });
            }
            said.add(problem.key);
        }
    });
    const built = new Set(pattern.steps.flatMap(step => (step.type === 'structure' ? [String(step.name)] : [])));
    for (const name of Object.keys(structures)) {
        if (!built.has(name)) report({ path: `/structures/${name}`, code: 'not_built', structure: name, message: 'no step builds this structure: add {"type":"structure","name":"' + name + '"} to the steps' });
    }

    // What only a script has: its gestures are bricks, its condition names blocks.
    pattern.steps.forEach((step, index) => {
        if (step.type !== 'script' || !Value.Check(ScriptStep, step)) return;
        const path = `/steps/${index}`;
        if ('is' in step.ensures) {
            step.ensures.is.forEach((block, at) => {
                const problem: Problem | null = block === KEEP ? { code: 'unknown_name', name: KEEP, expected: 'block', known: [], message: '"keep" is not a block' } : blockProblem(block, data);
                if (problem) report(atPath(`${path}/ensures/is/${at}`, problem));
            });
        }
        step.do.forEach((line, at) => {
            const brick = line.trim().split(/\s+/)[0] ?? '';
            if (!BRICKS.some(name => name === brick)) report({ path: `${path}/do/${at}`, code: 'unknown_name', name: brick, expected: 'brick', known: BRICKS, message: `"${brick}" is not a brick. Bricks: ${BRICKS.join(', ')}` });
        });
    });
    if (found.length > 0) return found;

    // Then the steps themselves: lay the pattern out as a call would, in a world with nothing in it.
    // With the usual parameters first; an error that only shows at the smallest or largest says with which.
    envs.forEach((env, index) => {
        if (found.length > 0) return;
        const expansion = expand(pattern, env, {
            data,
            library,
            at: null,
            direction: null,
            resolve: (request, places) => resolveTask(request, { data, world: BLANK_WORLD, player: 'player', knownPlaces: places, hasRoom: true }),
        });
        if (!expansion.ok) for (const error of expansion.errors) report(index === 0 ? error : { ...error, with: env, message: `${error.message}${using(env)}` });
    });
    return found;
}
