// Formulas over the parameters of a pattern, written after an "=": whole numbers,
// parameter names, + - * / % and parentheses. Division rounds down. Nothing else: no comparison, no condition, no call.
// A parameter that is a choice holds a name, not a number: "=crop" alone stands for that name.
// A flag holds true or false, and likewise only stands alone: "=irrigate".
import { own } from '../types.ts';
import type { Expr } from './schema.ts';

export type Env = Readonly<Record<string, number | string | boolean>>;

/** What a choice or a flag holds, when `text` is nothing but a reference to one ("=crop", "=irrigate"); else null. */
export function nameOf(text: string, env: Env): string | boolean | null {
    const match = /^=\s*([a-z][a-z0-9_]*)\s*$/.exec(text);
    const value = match ? own(env, match[1]!) : undefined;
    return typeof value === 'string' || typeof value === 'boolean' ? value : null;
}

/**
 * A name with choices filled in: "{wood}_stairs" with wood = "spruce" is "spruce_stairs", so that one parameter
 * changes the wood of planks, stairs and slabs at once. An error names the first brace that holds no choice.
 */
export function fillIn(text: string, env: Env): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string } {
    let error: string | null = null;
    const value = text.replace(/\{([^}]*)\}/g, (whole, name: string) => {
        const held = own(env, name.trim());
        if (typeof held === 'string') return held;
        error ??= `"${whole}" in "${text}" names no choice parameter`;
        return whole;
    });
    return error === null ? { ok: true, value } : { ok: false, error };
}

export type Evaluated = { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: string };

const TOKEN = /\s*(\d+|[a-z][a-z0-9_]*|[-+*/%()])/y;

function tokens(source: string): string[] | string {
    const found: string[] = [];
    TOKEN.lastIndex = 0;
    let at = 0;
    while (at < source.length) {
        if (source.slice(at).trim() === '') break;
        TOKEN.lastIndex = at;
        const match = TOKEN.exec(source);
        if (!match) return `unexpected "${source.slice(at).trim()[0]}" in "${source}"`;
        found.push(match[1]!);
        at = TOKEN.lastIndex;
    }
    return found;
}

class Failure extends Error {}

export function evaluate(expr: Expr, env: Env): Evaluated {
    if (typeof expr === 'number') return { ok: true, value: expr };
    expr = expr.replace(/^=/, '');
    const list = tokens(expr);
    if (typeof list === 'string') return { ok: false, error: list };
    let at = 0;
    const peek = () => list[at];
    const fail = (message: string): never => {
        throw new Failure(`${message} in "${expr}"`);
    };

    const atom = (): number => {
        const token = list[at++];
        if (token === undefined) return fail('something is missing at the end');
        if (token === '(') {
            const inner = sum();
            if (list[at++] !== ')') fail('a ")" is missing');
            return inner;
        }
        if (token === '-') return -atom();
        if (/^\d+$/.test(token)) return Number(token);
        if (/^[a-z]/.test(token)) {
            const value = own(env, token);
            if (typeof value === 'string') return fail(`"${token}" is a choice (here "${value}"), not a number: it can only stand alone, as "=${token}"`);
            if (typeof value === 'boolean') return fail(`"${token}" is a flag (here ${value}), not a number: it can only stand alone, as "=${token}"`);
            return value === undefined ? fail(`"${token}" is not a parameter`) : value;
        }
        return fail(`unexpected "${token}"`);
    };
    const product = (): number => {
        let left = atom();
        for (let op = peek(); op === '*' || op === '/' || op === '%'; op = peek()) {
            at++;
            const right = atom();
            if (op !== '*' && right === 0) fail('division by zero');
            left = op === '*' ? left * right : op === '/' ? Math.floor(left / right) : left % right;
        }
        return left;
    };
    const sum = (): number => {
        let left = product();
        for (let op = peek(); op === '+' || op === '-'; op = peek()) {
            at++;
            const right = product();
            left = op === '+' ? left + right : left - right;
        }
        return left;
    };

    try {
        const value = sum();
        if (at < list.length) fail(`unexpected "${list[at]}"`);
        return { ok: true, value };
    } catch (err) {
        if (err instanceof Failure) return { ok: false, error: err.message };
        throw err;
    }
}
