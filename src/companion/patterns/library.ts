// The patterns the bot knows: one JSON file each, in a folder. A file that does not pass the
// checker is left out, and said so.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Value } from '@sinclair/typebox/value';
import { own, type GameData } from '../types.ts';
import { checkPattern } from './check.ts';
import { type Diagnostic, type Pattern, PatternSchema, rangeOf } from './schema.ts';

export const DEFAULT_LIBRARY = join(import.meta.dirname, 'library');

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

export function loadLibrary(folder: string, data: GameData): Library {
    const rejected: { file: string; problems: readonly Diagnostic[] }[] = [];
    const parsed = new Map<string, { file: string; raw: unknown }>();
    for (const file of existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort() : []) {
        try {
            const raw: unknown = JSON.parse(readFileSync(join(folder, file), 'utf8'));
            const name = typeof raw === 'object' && raw !== null && 'name' in raw && typeof raw.name === 'string' ? raw.name : file;
            if (parsed.has(name)) rejected.push({ file, problems: [{ path: '/name', message: `"${name}" is already the name of ${parsed.get(name)!.file}` }] });
            else parsed.set(name, { file, raw });
        } catch (err) {
            rejected.push({ file, problems: [{ path: '/', message: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` }] });
        }
    }
    // Patterns call one another: drop the broken ones until those left only call patterns that hold.
    // One that is not even shaped as a pattern is not there for the others to call (whoever walks
    // its steps would find none to walk): the checker says what is wrong with its shape when its turn comes.
    const patterns = new Map<string, Pattern>();
    for (const [name, { raw }] of parsed) if (Value.Check(PatternSchema, raw)) patterns.set(name, raw);
    const left = new Set(parsed.keys());
    for (let changed = true; changed; ) {
        changed = false;
        for (const [name, { file, raw }] of parsed) {
            if (!left.has(name)) continue;
            const problems = checkPattern(raw, { data, library: patterns });
            if (problems.length === 0) continue;
            patterns.delete(name);
            left.delete(name);
            rejected.push({ file, problems });
            changed = true;
        }
    }
    return { patterns, rejected };
}
