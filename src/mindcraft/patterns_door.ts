// The player's patterns, as a client sees them: the list, with whose each one is (every bot's, or one bot's alone) and
// whether it holds, one read whole, one checked or written from an editor, a schematic made into one, and one taken
// away. What a pattern is and whether it holds is the companion's business (src/companion/patterns/): this file only
// reads and writes the folders it names, for the MindServer's events.
import { Value } from '@sinclair/typebox/value';
import minecraftData from 'minecraft-data';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'fs';
import path from 'path';
import { Worker } from 'node:worker_threads';
import { createGameData } from '../companion/game_data.ts';
import { BRICK_USAGE } from '../companion/bricks/console.ts';
import { placedStates } from '../companion/bricks/orientation.ts';
import { BRICKS, checkPattern, sizeProblems, toldSize } from '../companion/patterns/check.ts';
import { atPath } from '../companion/problems.ts';
import { bind, STEP_TASKS } from '../companion/patterns/expand.ts';
import { knowledgeOf } from '../companion/engine/knowledge.ts';
import { itemVocabulary } from '../companion/items.ts';
import { importFile } from '../companion/patterns/import.ts';
import { DEFAULT_LIBRARY, DEFAULT_PATTERNS, loadLibrary, ownPatterns, SHARED_PATTERNS, savePattern } from '../companion/patterns/library.ts';
import { type Arg, type Diagnostic, isChoice, isFlag, type Pattern, PatternSchema, ScriptStep, StructureStep } from '../companion/patterns/schema.ts';
import { type EditorCell, layOut, structureCells, type Triple } from '../companion/patterns/structure.ts';
import { MEALS } from '../companion/validate.ts';
import { nameRefusal } from './agent_name.ts';

/** Whose a pattern is: shipped with the bot (`library`, `default`), the player's for every bot (`shared`), or for one (`bot`). */
export type Owner = 'library' | 'default' | 'shared' | 'bot';

export interface PatternEntry {
    readonly name: string;
    readonly doc: string;
    readonly owner: Owner;
    /** The bot it belongs to, when `owner` is `bot`. */
    readonly bot: string | null;
    readonly params: Readonly<Record<string, unknown>>;
    /** What a player would say to have it done, shown to the model with the turn that answers it. */
    readonly example: string | null;
    readonly steps: readonly unknown[];
    /**
     * What is wrong with it, empty when it holds: a broken one is not used, and the one it would replace stays. `null`
     * while its check is under way: a client shows the list at once and has the check come after.
     */
    readonly problems: readonly Diagnostic[] | null;
}

/** The largest schematic a client may send, in bytes as the file is on disk. */
const MAX_FILE = 8 * 1024 * 1024;
const PATTERN_NAME = /^[a-z][a-z0-9_]*$/;

/** The folders a pattern of this owner is checked with: the shared ones see no bot's own. */
const scope = (bot: string | null): string[] => [DEFAULT_LIBRARY, DEFAULT_PATTERNS, SHARED_PATTERNS, ...(bot === null ? [] : [ownPatterns(bot)])];

function folderOf(owner: Owner, bot: string | null): string {
    if (owner === 'library') return DEFAULT_LIBRARY;
    if (owner === 'default') return DEFAULT_PATTERNS;
    return ownPatterns(owner === 'shared' ? null : bot);
}

/** The JSON files of a folder, each with what it holds, or `null` when it is not JSON. */
function filesOf(folder: string): { file: string; raw: unknown }[] {
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
        .filter(file => file.endsWith('.json'))
        .sort()
        .map(file => {
            try {
                return { file, raw: JSON.parse(readFileSync(path.join(folder, file), 'utf8')) as unknown };
            } catch {
                return { file, raw: null };
            }
        });
}

const nameOf = (raw: unknown): string | null => (typeof raw === 'object' && raw !== null && 'name' in raw && typeof raw.name === 'string' ? raw.name : null);

function read(owner: Owner, bot: string | null, rejected: ReadonlyMap<string, readonly Diagnostic[]> | null): PatternEntry[] {
    const folder = folderOf(owner, bot);
    return filesOf(folder).flatMap(({ file, raw }) => {
        const name = nameOf(raw);
        if (name === null) return [];
        const pattern = raw as Partial<Pattern>;
        return [
            {
                name,
                doc: String(pattern.doc ?? ''),
                owner,
                bot,
                params: pattern.params ?? {},
                example: typeof pattern.example === 'string' ? pattern.example : null,
                steps: Array.isArray(pattern.steps) ? pattern.steps : [],
                problems: rejected === null ? null : (rejected.get(path.join(folder, file)) ?? []),
            },
        ];
    });
}

/** The files of these folders as they stand: a check of them holds while it does not change. */
function stateOf(folders: readonly string[], version: string): string {
    const files = folders.flatMap(folder =>
        existsSync(folder)
            ? readdirSync(folder)
                  .filter(file => file.endsWith('.json'))
                  .map(file => {
                      const stat = statSync(path.join(folder, file));
                      return `${path.join(folder, file)}:${stat.mtimeMs}:${stat.size}`;
                  })
            : [],
    );
    return [version, ...files.sort()].join('|');
}

// A check of the library takes seconds (each step is planned): a client lists the patterns often, so the check of
// each set of folders is kept while their files do not change, and what it found once it is over.
interface Check {
    readonly state: string;
    readonly rejected: Promise<ReadonlyMap<string, readonly Diagnostic[]>>;
    done: ReadonlyMap<string, readonly Diagnostic[]> | null;
}
const checked = new Map<string, Check>();

type Rejected = readonly { readonly file: string; readonly problems: readonly Diagnostic[] }[];

/** The check, on a thread of its own; on this one if the thread cannot be had: slow is better than none. */
function check(folders: readonly string[], version: string): Promise<Rejected> {
    return new Promise<Rejected>((resolve, reject) => {
        const inPlace = () => {
            try {
                resolve(loadLibrary(folders, createGameData(version)).rejected);
            } catch (error) {
                reject(error);
            }
        };
        try {
            const worker = new Worker(new URL('./patterns_check_worker.ts', import.meta.url), { workerData: { folders, version } });
            worker.once('message', (rejected: Rejected) => resolve(rejected));
            worker.once('error', inPlace);
        } catch {
            inPlace();
        }
    });
}

/** The check of the files read with these folders: what is wrong with each, by its path. */
function checkOf(folders: readonly string[], version: string): Check {
    const key = folders.join('|');
    const state = stateOf(folders, version);
    const known = checked.get(key);
    if (known?.state === state) return known;
    const rejected = check(folders, version).then(list => {
        const byFile = new Map<string, Diagnostic[]>();
        for (const { file, problems } of list) byFile.set(file, [...(byFile.get(file) ?? []), ...problems]);
        entry.done = byFile;
        return byFile;
    });
    // A check that failed is not kept: the next list tries again.
    rejected.catch(() => {
        if (checked.get(key) === entry) checked.delete(key);
    });
    const entry: Check = { state, rejected, done: null };
    checked.set(key, entry);
    return entry;
}

/** The bots that have patterns of their own. */
const botsWithOwn = (): string[] => (existsSync('bots') ? readdirSync('bots').filter(name => !name.startsWith('_') && !nameRefusal(name, []) && hasOwn(name)) : []);

const hasOwn = (bot: string): boolean => existsSync(ownPatterns(bot)) && readdirSync(ownPatterns(bot)).some(file => file.endsWith('.json'));

/** The checks a list needs: the one of the patterns every bot knows, and one for each bot with patterns of its own. */
function checksFor(bots: readonly string[], version: string): { common: Check; own: { bot: string; check: Check }[] } {
    // Only a bot's own files are read from the check of its folders: a bot with none of its own needs no check of them.
    const named = bots.filter(bot => !nameRefusal(bot, []) && hasOwn(bot));
    return { common: checkOf(scope(null), version), own: named.map(bot => ({ bot, check: checkOf(scope(bot), version) })) };
}

function entriesOf(common: ReadonlyMap<string, readonly Diagnostic[]> | null, own: readonly { bot: string; rejected: ReadonlyMap<string, readonly Diagnostic[]> | null }[]): PatternEntry[] {
    return [...read('library', null, common), ...read('default', null, common), ...read('shared', null, common), ...own.flatMap(({ bot, rejected }) => read('bot', bot, rejected))];
}

/**
 * Every pattern of every folder, at once: the same name may come twice, the bot's own over the shared one over the
 * shipped one. Those whose check is under way have no problems yet (`null`): `listCheckedPatterns` waits for it.
 */
export function listPatterns(bots: readonly string[], version: string): PatternEntry[] {
    const { common, own } = checksFor(bots, version);
    return entriesOf(
        common.done,
        own.map(({ bot, check }) => ({ bot, rejected: check.done })),
    );
}

/** Every pattern of every folder, once each is checked. */
export async function listCheckedPatterns(bots: readonly string[], version: string): Promise<PatternEntry[]> {
    const { common, own } = checksFor(bots, version);
    const [shared, ...mine] = await Promise.all([common.rejected, ...own.map(({ check }) => check.rejected)]);
    return entriesOf(
        shared!,
        own.map(({ bot }, i) => ({ bot, rejected: mine[i]! })),
    );
}

/** The check of the patterns every bot knows, begun before a client asks for the list. */
export function warmPatterns(version: string): void {
    checkOf(scope(null), version);
}

/**
 * The JSON schema a pattern is written against, for an editor to lay its fields out from, and the shape of each kind
 * of step: the pattern's own schema only asks a step for a type, the checker reads the rest. A step may also be marked
 * `optional`, and a field of it may be "=param" in place of its value.
 */
export const patternSchema = (): unknown => JSON.parse(JSON.stringify({ pattern: PatternSchema, steps: [...STEP_TASKS, StructureStep, ScriptStep], bricks: scriptBricks() }));

/** What a word of a brick's usage stands for, for an editor's field: three words make a place, `text` takes the rest of the line. */
type BrickArgKind = 'place' | 'name' | 'number' | 'text' | 'word';
const NAMED_ARGS: ReadonlySet<string> = new Set(['item', 'kind', 'give', 'get', 'ingredient']);
const NUMBER_ARGS: ReadonlySet<string> = new Set(['within', 'distance', 'count', 'times', 'ms', 'range', 'bottles']);

/**
 * The bricks a script line may start with, each with the words that follow it, read from the usage the brick console
 * prints: an editor lays a line out from them. A word in brackets may be left out; `x y z` is one place, a mark or three numbers.
 */
function scriptBricks(): { name: string; args: { name: string; kind: BrickArgKind; optional: boolean }[] }[] {
    const usages = new Map(BRICK_USAGE.split(' | ').map(usage => { const [name = '', ...words] = usage.trim().split(/\s+/); return [name, words] as const; }));
    return BRICKS.map(name => {
        const words = usages.get(name) ?? [];
        const args: { name: string; kind: BrickArgKind; optional: boolean }[] = [];
        for (let at = 0; at < words.length; at++) {
            const optional = words[at]!.startsWith('[');
            const word = words[at]!.replace(/[[\]]/g, '');
            if (word === 'x' && words[at + 2]?.replace(/[[\]]/g, '') === 'z') {
                args.push({ name: 'place', kind: 'place', optional });
                at += 2;
                continue;
            }
            const kind: BrickArgKind = word === 'text' ? 'text' : NAMED_ARGS.has(word) || word.includes('|') ? 'name' : NUMBER_ARGS.has(word) ? 'number' : 'word';
            args.push({ name: word, kind, optional });
        }
        return { name, args };
    });
}

/**
 * The names an item may be written with in a step, for an editor to offer: the game's items of this version (`block`
 * when it can be put down), the words that stand for several, each with its items and what it is (any of some variants,
 * a tier or better, or `meals`: whatever the bot eats), and the fields of a step that take one: an item, or a block.
 */
export function patternNames(version: string): unknown {
    const data = createGameData(version);
    const { items, overlay, many } = itemVocabulary(data);
    const [meals] = MEALS;
    return {
        items,
        overlay,
        many: meals === undefined ? many : [{ name: meals, kind: 'meals', items: knowledgeOf(data).meals }, ...many],
        fields: { item: 'item', with: 'item', block: 'block' },
        states: statesOf(version),
        ...enchantmentsOf(data),
    };
}

const placedByVersion = new Map<string, Record<string, Record<string, string[]>>>();

/** For each block that has some, the properties putting it down sets and the values each may take. */
function statesOf(version: string): Record<string, Record<string, string[]>> {
    const known = placedByVersion.get(version);
    if (known) return known;
    const blocks = minecraftData(version)?.blocksArray ?? [];
    const found: Record<string, Record<string, string[]>> = {};
    for (const block of blocks) {
        const properties = ((block as { states?: { name: string; type: string; values?: string[] }[] }).states ?? []).map(state => ({ name: state.name, values: state.values ?? (state.type === 'bool' ? ['true', 'false'] : []) }));
        const placed = placedStates(block.name, properties);
        if (Object.keys(placed).length > 0) found[block.name] = placed;
    }
    placedByVersion.set(version, found);
    return found;
}

/** The enchantments of the game with their highest level, and for each item that takes some, which go on it. */
function enchantmentsOf(data: ReturnType<typeof createGameData>): { enchantments: Record<string, number>; enchantable: Record<string, string[]> } {
    const everyone = data.enchantments?.() ?? [];
    const enchantable: Record<string, string[]> = {};
    for (const item of data.itemNames()) {
        const kinds = data.enchantCategories?.(item) ?? [];
        const fits = everyone.filter(entry => kinds.includes(entry.category)).map(entry => entry.name);
        if (fits.length > 0) enchantable[item] = fits;
    }
    // A book takes any of them.
    enchantable.book = everyone.map(entry => entry.name);
    return { enchantments: Object.fromEntries(everyone.map(entry => [entry.name, entry.max ?? 1])), enchantable };
}

type Refusal = { readonly success: false; readonly error: string; readonly problems: readonly Diagnostic[] };
const refused = (error: string): Refusal => ({ success: false, error, problems: [] });
const botRefusal = (bot: string | null): string | null => (bot !== null && nameRefusal(bot, []) ? `"${bot}" is not the name of a bot` : null);

/** One pattern as its file holds it, for an editor. */
export function readPattern(name: string, owner: Owner, bot: string | null): { readonly success: true; readonly pattern: unknown } | Refusal {
    if (typeof name !== 'string' || !PATTERN_NAME.test(name)) return refused(`"${name}" is not the name of a pattern`);
    if (!['library', 'default', 'shared', 'bot'].includes(owner)) return refused(`"${owner}" is not whose a pattern is`);
    const refusal = botRefusal(owner === 'bot' ? bot : null);
    if (refusal) return refused(refusal);
    const found = filesOf(folderOf(owner, bot)).find(({ raw }) => nameOf(raw) === name);
    return found ? { success: true, pattern: found.raw } : refused(`no pattern "${name}" there`);
}

/** What is wrong with a pattern written for one bot or (`null`) for all, checked against the patterns it may call or replace. */
export function checkPatternFor(raw: unknown, bot: string | null, version: string): readonly Diagnostic[] {
    const refusal = botRefusal(bot);
    if (refusal) return [{ path: '/', code: 'unknown_name', name: String(bot), expected: 'bot', known: [], message: refusal }];
    const data = createGameData(version);
    return checkPattern(raw, { data, library: loadLibrary(scope(bot), data).patterns });
}

/**
 * Writes a pattern of the player's when it holds, in place of any of theirs of the same name there. Given the name it
 * had (`replaces`), it is renamed: the one of the old name there goes, and the player's patterns that call it, for the
 * same bots, call the new name; `updated` names them.
 */
export function writePattern(raw: unknown, bot: string | null, version: string, replaces: string | null = null): { readonly success: true; readonly error: null; readonly updated: readonly string[] } | Refusal {
    const refusal = botRefusal(bot);
    if (refusal) return refused(refusal);
    const pattern = raw as Pattern;
    const renamed = typeof replaces === 'string' && PATTERN_NAME.test(replaces) && replaces !== pattern?.name ? replaces : null;
    const folder = ownPatterns(bot);
    if (renamed !== null && filesOf(folder).some(({ raw: other }) => nameOf(other) === pattern.name)) {
        // A problem at the name, not a bare error: an editor shows it beside the field that is wrong.
        const message = `there is already a pattern "${pattern.name}" ${bot === null ? 'shared by every bot' : `of ${bot}`}`;
        return { success: false, error: message, problems: [{ path: '/name', code: 'name_taken', name: pattern.name, bot, message }] };
    }
    const problems = checkPatternFor(raw, bot, version);
    if (problems.length > 0) return { success: false, error: 'the pattern does not hold', problems };
    // Two files of one name in a folder would both be refused: the one written takes the place of the other.
    for (const { file, raw: other } of filesOf(folder)) if ((nameOf(other) === pattern.name || nameOf(other) === renamed) && file !== `${pattern.name}.json`) rmSync(path.join(folder, file));
    savePattern(pattern, bot);
    return { success: true, error: null, updated: renamed === null ? [] : callersRenamed(renamed, pattern.name, bot) };
}

/** The player's patterns that call `from`, made to call `to`: a shared one is called from every bot's folder, a bot's own from its folder. */
function callersRenamed(from: string, to: string, bot: string | null): string[] {
    const owners = bot === null ? [null, ...botsWithOwn()] : [bot];
    const updated: string[] = [];
    for (const owner of owners) {
        const folder = ownPatterns(owner);
        const files = filesOf(folder);
        // A bot with its own pattern of the old name calls that one, not the shared one renamed.
        if (owner !== bot && files.some(({ raw }) => nameOf(raw) === from)) continue;
        for (const { file, raw } of files) {
            const pattern = raw as Pattern | null;
            if (pattern === null || !Array.isArray(pattern.steps)) continue;
            if (!pattern.steps.some(step => step.type === 'do' && step.pattern === from)) continue;
            savePattern({ ...pattern, steps: pattern.steps.map(step => (step.type === 'do' && step.pattern === from ? { ...step, pattern: to } : step)) }, owner);
            if (file !== `${pattern.name}.json`) rmSync(path.join(folder, file));
            updated.push(pattern.name);
        }
    }
    return updated;
}

export interface ImportRequest {
    /** The file's bytes, in base64. */
    readonly data: string;
    readonly file_name: string;
    /** The name the player will ask for it by. */
    readonly name: string;
    /** What the model reads to choose it; the sizes of the file when it is not given. */
    readonly doc?: string | null;
    /** The bot it is for, or null for every bot. */
    readonly bot: string | null;
    readonly minecraft_version: string;
}

export type ImportReply =
    | {
          readonly success: true;
          readonly pattern: PatternEntry;
          readonly cells: number;
          readonly parts: number;
          readonly renamed: Readonly<Record<string, number>>;
          readonly left_out: Readonly<Record<string, number>>;
          readonly states_dropped: Readonly<Record<string, number>>;
      }
    | Refusal;

export async function importSchematic(request: ImportRequest): Promise<ImportReply> {
    if (typeof request?.data !== 'string' || typeof request.name !== 'string') return refused('a file and a name are needed');
    const bot = request.bot ?? null;
    const refusal = botRefusal(bot);
    if (refusal) return refused(refusal);
    const file = Buffer.from(request.data, 'base64');
    if (file.length === 0) return refused('the file is empty');
    if (file.length > MAX_FILE) return refused(`the file is ${Math.round(file.length / 1024 / 1024)} MB: ${MAX_FILE / 1024 / 1024} MB at most`);
    const data = createGameData(request.minecraft_version);
    // Checked against the patterns it may call or replace: those of every bot, and the bot's own when it is for one.
    const library = loadLibrary(scope(bot), data).patterns;
    const doc = typeof request.doc === 'string' ? request.doc : undefined;
    const result = await importFile(file, { name: request.name, source: path.basename(String(request.file_name ?? 'schematic')), data, library, doc });
    if ('error' in result) return { success: false, error: result.error, problems: result.problems ?? [] };
    savePattern(result.pattern, bot);
    const { pattern } = result;
    return {
        success: true,
        pattern: {
            name: pattern.name,
            doc: pattern.doc,
            owner: bot === null ? 'shared' : 'bot',
            bot,
            params: pattern.params ?? {},
            example: pattern.example ?? null,
            steps: pattern.steps,
            problems: [],
        },
        cells: result.cells,
        parts: Object.keys(pattern.structures ?? {}).length,
        renamed: result.renamed,
        left_out: result.leftOut,
        states_dropped: result.statesDropped,
    };
}

/** Takes away one of the player's patterns: a shipped one is not theirs to delete (one of theirs of the same name replaces it). */
export function deletePattern(name: string, bot: string | null): { success: boolean; error: string | null } {
    if (typeof name !== 'string' || !PATTERN_NAME.test(name)) return { success: false, error: `"${name}" is not the name of a pattern` };
    const refusal = botRefusal(bot);
    if (refusal) return { success: false, error: refusal };
    const folder = ownPatterns(bot);
    const found = filesOf(folder).find(({ raw }) => nameOf(raw) === name);
    if (!found) return { success: false, error: `no pattern "${name}" ${bot === null ? 'shared by every bot' : `of ${bot}`}` };
    rmSync(path.join(folder, found.file));
    return { success: true, error: null };
}

export type StructureLayout =
    | {
          readonly success: true;
          readonly cells: readonly EditorCell[];
          readonly marks: Readonly<Record<string, Triple>>;
          readonly base: number;
          /** The parameters it was laid out with: those given, else the usual value, else the first choice or the least. */
          readonly args: Readonly<Record<string, number | string | boolean>>;
          readonly problems: readonly Diagnostic[];
      }
    | Refusal;

/**
 * One structure of a pattern being edited, laid out cell by cell for an editor to draw, with the parameters of its
 * preview. A parameter with no usual value takes its first choice, or its least.
 */
export function layoutStructure(raw: unknown, name: string, args: Readonly<Record<string, Arg>> | null): StructureLayout {
    if (!Value.Check(PatternSchema, raw)) return refused('the pattern is not written as a pattern: correct it first');
    const pattern = raw as Pattern;
    const structure = pattern.structures?.[name];
    if (structure === undefined) return refused(`"${name}" is not a structure of this pattern`);
    const fillers: Record<string, Arg> = {};
    for (const [param, spec] of Object.entries(pattern.params ?? {})) {
        if (spec.default !== undefined || (args?.[param] ?? null) !== null) continue;
        fillers[param] = isChoice(spec) ? (spec.choices[0] ?? null) : isFlag(spec) ? false : spec.min;
    }
    // A value the parameter cannot take is said on that value, so that an editor shows it under its field.
    const wrong: Diagnostic[] = Object.entries(args ?? {}).flatMap(([param, value]) =>
        bind(pattern, { ...fillers, [param]: value }).errors.map(problem => atPath(`/args/${param}`, problem)),
    );
    if (wrong.length > 0) return { success: false, error: wrong.map(problem => problem.message).join(' '), problems: wrong };
    const { env, errors } = bind(pattern, { ...fillers, ...(args ?? {}) });
    if (errors.length > 0) return refused(errors.map(problem => problem.message).join(' '));
    const laid = structureCells(name, structure, env);
    // What the bot will not take on with these values, as the checker says it: on the structure, or the box too far.
    const cells = layOut(pattern.structures ?? {}, env, pattern.anchor).structures[name] ?? [];
    const tooBig = sizeProblems(name, cells, env).map(toldSize);
    return { success: true, ...laid, problems: [...laid.problems, ...tooBig], args: env };
}
