// The patterns the bot knows: one JSON file each, in folders read in order. A file that does not pass the
// checker is left out, and said so.
//
// Four folders, each over the one before: the library (neutral primitives a play style is built from: a pen,
// a field), the defaults (the way a player usually goes about something, such as what to take along into the
// nether: shipped with the bot, but the player's to change), the player's patterns shared by every bot, and the
// bot's own folder, where the player or an AI on their behalf writes patterns for that bot alone. A pattern there
// with the name of one before replaces it; a broken one leaves the one it would have replaced in place.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Value } from '@sinclair/typebox/value';
import { own, type GameData } from '../types.ts';
import { checkPattern } from './check.ts';
import { invalid } from '../problems.ts';
import { type Diagnostic, type Pattern, PatternSchema, rangeOf } from './schema.ts';

export const DEFAULT_LIBRARY = join(import.meta.dirname, 'library');
export const DEFAULT_PATTERNS = join(import.meta.dirname, 'defaults');
/** The player's patterns that every bot knows. */
export const SHARED_PATTERNS = join('bots', '_patterns');
/** Where the patterns of one bot are, or those shared by all of them. */
export const ownPatterns = (bot: string | null): string => (bot === null ? SHARED_PATTERNS : join('bots', bot, 'patterns'));
/** The folders a bot reads its patterns from, the later over the earlier. */
export const patternFolders = (bot: string): string[] => [DEFAULT_LIBRARY, DEFAULT_PATTERNS, SHARED_PATTERNS, ownPatterns(bot)];

/** Indented, but a box on one line: a house read from a schematic has a thousand of them. */
function readable(pattern: Pattern): string {
    const boxes: string[] = [];
    const marked = JSON.stringify(
        pattern,
        (key, value: unknown) => {
            if (key !== 'boxes' || !Array.isArray(value)) return value;
            return value.map(box => {
                boxes.push(JSON.stringify(box));
                return `\u0000${boxes.length - 1}`;
            });
        },
        2,
    );
    return marked.replace(/"\\u0000(\d+)"/g, (_, index: string) => boxes[Number(index)]!);
}

/** Writes a pattern of the player's, for one bot or (`null`) for all; the file is named after the pattern. Returns its path. */
export function savePattern(pattern: Pattern, bot: string | null): string {
    const folder = ownPatterns(bot);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${pattern.name}.json`);
    writeFileSync(file, `${readable(pattern)}\n`);
    return file;
}

export interface Library {
    readonly patterns: ReadonlyMap<string, Pattern>;
    /** Files left out, with what is wrong with them. */
    readonly rejected: readonly { readonly file: string; readonly problems: readonly Diagnostic[] }[];
}

/** One line per pattern, for the model: name, parameters with their range, what it is. */
export function catalogue(patterns: ReadonlyMap<string, Pattern>): string[] {
    return [...patterns.values()].map(pattern => {
        // A parameter with no usual value says so: null is not a way out of it.
        const params = Object.entries(pattern.params ?? {}).map(([name, param]) => `${name} ${rangeOf(param)}, ${param.default === undefined ? 'no default: ask the player when they did not say' : `default ${param.default}`}`);
        return `${pattern.name}${params.length > 0 ? ` (${params.join('; ')})` : ''}: ${pattern.doc}`;
    });
}

/** For the patterns that give one: what a player would say, and the turn that answers it. */
export function examples(patterns: ReadonlyMap<string, Pattern>, max = 4): string[] {
    return [...patterns.values()]
        .filter(pattern => pattern.example !== undefined)
        .slice(0, max)
        .map(pattern => {
            // What the example states is written out; a null beside "5 by 7" would teach the model to drop what the player said.
            const args = Object.fromEntries(Object.keys(pattern.params ?? {}).map(name => [name, own(pattern.exampleArgs ?? {}, name) ?? null]));
            const turn = { queue: 'replace', tasks: [{ type: 'do', pattern: pattern.name, args, at: null, direction: null, site: null, terrain: null }], stance: 'keep', remember: [], reply: 'On it.' };
            return `Player: "${pattern.example}"\n${JSON.stringify(turn)}`;
        });
}

export function loadLibrary(folders: string | readonly string[], data: GameData): Library {
    const rejected: { file: string; problems: readonly Diagnostic[] }[] = [];
    const list = typeof folders === 'string' ? [folders] : folders;
    // Each name, with the files that give it, the last read last: the one in use, the others there to fall back on.
    const stacks = new Map<string, { file: string; raw: unknown }[]>();
    for (const folder of list) {
        // Named as found: by the file alone when there is one folder, by its folder too when a later one may override it.
        const label = (file: string) => (list.length > 1 ? join(folder, file) : file);
        const here = new Map<string, { file: string; raw: unknown }>();
        for (const file of existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort() : []) {
            try {
                const raw: unknown = JSON.parse(readFileSync(join(folder, file), 'utf8'));
                const name = typeof raw === 'object' && raw !== null && 'name' in raw && typeof raw.name === 'string' ? raw.name : file;
                if (here.has(name)) rejected.push({ file: label(file), problems: [invalid('/name', `"${name}" is already the name of ${here.get(name)!.file}`)] });
                else here.set(name, { file: label(file), raw });
            } catch (err) {
                rejected.push({ file: label(file), problems: [invalid('/', `invalid JSON: ${err instanceof Error ? err.message : String(err)}`)] });
            }
        }
        for (const [name, entry] of here) stacks.set(name, [...(stacks.get(name) ?? []), entry]);
    }
    // Patterns call one another: drop the broken ones until those left only call patterns that hold.
    // One that is not even shaped as a pattern is not there for the others to call (whoever walks
    // its steps would find none to walk): the checker says what is wrong with its shape when its turn comes.
    const patterns = new Map<string, Pattern>();
    const offer = (name: string) => {
        const top = stacks.get(name)?.at(-1);
        if (top && Value.Check(PatternSchema, top.raw)) patterns.set(name, top.raw);
        else patterns.delete(name);
    };
    for (const name of stacks.keys()) offer(name);
    for (let changed = true; changed; ) {
        changed = false;
        for (const [name, stack] of stacks) {
            const top = stack.at(-1);
            if (!top) continue;
            const problems = checkPattern(top.raw, { data, library: patterns });
            if (problems.length === 0) continue;
            rejected.push({ file: top.file, problems });
            // The one it would have replaced is back.
            stack.pop();
            offer(name);
            changed = true;
        }
    }
    return { patterns, rejected };
}
