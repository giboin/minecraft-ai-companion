// The player's patterns, as a client sees them: the list, with whose each one is (every bot's, or one bot's alone),
// a schematic made into one, and one taken away. What a pattern is and whether it holds is the companion's business
// (src/companion/patterns/): this file only reads and writes the folders it names, for the MindServer's events.
import { existsSync, readdirSync, readFileSync, rmSync } from 'fs';
import path from 'path';
import { createGameData } from '../companion/game_data.ts';
import { importFile } from '../companion/patterns/import.ts';
import { DEFAULT_LIBRARY, DEFAULT_PATTERNS, loadLibrary, ownPatterns, SHARED_PATTERNS, savePattern } from '../companion/patterns/library.ts';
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
}

/** The largest schematic a client may send, in bytes as the file is on disk. */
const MAX_FILE = 8 * 1024 * 1024;

function read(folder: string, owner: Owner, bot: string | null): PatternEntry[] {
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
        .filter(file => file.endsWith('.json'))
        .sort()
        .flatMap(file => {
            try {
                const raw = JSON.parse(readFileSync(path.join(folder, file), 'utf8'));
                return typeof raw?.name === 'string' ? [{ name: raw.name, doc: String(raw.doc ?? ''), owner, bot, params: raw.params ?? {} }] : [];
            } catch {
                return [];
            }
        });
}

/** Every pattern of every folder: the same name may come twice, the bot's own over the shared one over the shipped one. */
export function listPatterns(bots: readonly string[]): PatternEntry[] {
    return [
        ...read(DEFAULT_LIBRARY, 'library', null),
        ...read(DEFAULT_PATTERNS, 'default', null),
        ...read(SHARED_PATTERNS, 'shared', null),
        ...bots.filter(bot => !nameRefusal(bot, [])).flatMap(bot => read(ownPatterns(bot), 'bot', bot)),
    ];
}

export interface ImportRequest {
    /** The file's bytes, in base64. */
    readonly data: string;
    readonly file_name: string;
    /** The name the player will ask for it by. */
    readonly name: string;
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
    | { readonly success: false; readonly error: string; readonly problems: readonly { readonly path: string; readonly message: string }[] };

export async function importSchematic(request: ImportRequest): Promise<ImportReply> {
    const refused = (error: string): ImportReply => ({ success: false, error, problems: [] });
    if (typeof request?.data !== 'string' || typeof request.name !== 'string') return refused('a file and a name are needed');
    const bot = request.bot ?? null;
    if (bot !== null && nameRefusal(bot, [])) return refused(`"${bot}" is not the name of a bot`);
    const file = Buffer.from(request.data, 'base64');
    if (file.length === 0) return refused('the file is empty');
    if (file.length > MAX_FILE) return refused(`the file is ${Math.round(file.length / 1024 / 1024)} MB: ${MAX_FILE / 1024 / 1024} MB at most`);
    const data = createGameData(request.minecraft_version);
    // Checked against the patterns it may call or replace: those of every bot, and the bot's own when it is for one.
    const library = loadLibrary([DEFAULT_LIBRARY, DEFAULT_PATTERNS, SHARED_PATTERNS, ...(bot === null ? [] : [ownPatterns(bot)])], data).patterns;
    const result = await importFile(file, { name: request.name, source: path.basename(String(request.file_name ?? 'schematic')), data, library });
    if ('error' in result) return { success: false, error: result.error, problems: result.problems ?? [] };
    savePattern(result.pattern, bot);
    const { pattern } = result;
    return {
        success: true,
        pattern: { name: pattern.name, doc: pattern.doc, owner: bot === null ? 'shared' : 'bot', bot, params: pattern.params ?? {} },
        cells: result.cells,
        parts: Object.keys(pattern.structures ?? {}).length,
        renamed: result.renamed,
        left_out: result.leftOut,
        states_dropped: result.statesDropped,
    };
}

/** Takes away one of the player's patterns: a shipped one is not theirs to delete (one of theirs of the same name replaces it). */
export function deletePattern(name: string, bot: string | null): { success: boolean; error: string | null } {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name)) return { success: false, error: `"${name}" is not the name of a pattern` };
    if (bot !== null && nameRefusal(bot, [])) return { success: false, error: `"${bot}" is not the name of a bot` };
    const folder = ownPatterns(bot);
    const named = (entry: string) => {
        try {
            return JSON.parse(readFileSync(path.join(folder, entry), 'utf8'))?.name === name;
        } catch {
            return false;
        }
    };
    const file = existsSync(folder) ? readdirSync(folder).find(entry => entry.endsWith('.json') && named(entry)) : undefined;
    if (!file) return { success: false, error: `no pattern "${name}" ${bot === null ? 'shared by every bot' : `of ${bot}`}` };
    rmSync(path.join(folder, file));
    return { success: true, error: null };
}
