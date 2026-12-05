// The Minecraft wiki (minecraft.wiki), read for the model: what a player asks about the game, or
// what a task needs to be chosen well, is looked up and a short excerpt goes into one turn's
// prompt. For the model only: the engine and the validator never read it (prose, not data), and
// what the bot can do stays in the knowledge tables.
//
// The caller names the page ("Axolotl") and what it wants of it ("breeding"): a title found
// directly is right far more often than a full-text search, which brings up snapshot pages and
// tutorials of the wrong kind. The search is only the fallback. Pages are cached, on disk and
// in memory, for a week: a lookup the second time costs nothing and works offline.
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Ranker } from './embeddings.ts';

export interface WikiRequest {
    /** The title of the page, in English: "Axolotl", "Nether portal". */
    readonly page: string;
    /** What is wanted of it, in a few English words: "breeding", "how to build". */
    readonly about: string;
}

export interface Excerpt {
    /** The title of the page the text comes from, after redirections. */
    readonly page: string;
    readonly text: string;
    /** The sections the text was taken from. */
    readonly sections: readonly string[];
    readonly cached: boolean;
}

export interface Wiki {
    /** Null when no page answers; throws when the wiki cannot be reached (and the cache holds nothing). */
    lookup(request: WikiRequest, signal?: AbortSignal): Promise<Excerpt | null>;
}

/** What is put in a prompt: the model is small and its context short. */
export const EXCERPT_LENGTH = 2500;
const INTRO_LENGTH = 700;
const SECTIONS_KEPT = 2;
/** A page is kept this long before it is read again; the wiki changes with each version of the game. */
const MAX_AGE_MS = 7 * 24 * 3_600_000;
const MAX_PAGES = 100;
const MAX_PAGE_LENGTH = 40_000;
const TIMEOUT_MS = 3000;
const API = 'https://minecraft.wiki/api.php';
// Generic on purpose: the wiki asks automated clients to say what they are, nothing about who runs them.
const USER_AGENT = 'minecraft-companion-bot (wiki lookups for a game companion)';

/** The pages of versions, snapshots and spin-offs: what a search brings up for a name of the game's thing, and never what is asked. */
const CHANGELOG = /^(Java|Bedrock) Edition|^Minecraft (Dungeons|Legends|Earth|Education)|^Pocket Edition|^Legacy Console|snapshot|pre-release|release candidate|^\d|\/(Before|Development|History)|^How We Make/i;
/** Sections that say nothing a player asks about. */
const SKIPPED = /^(Sounds|Data values|ID|Entity data|Block data|Block states|Achievements|Advancements|History|Issues|Trivia|Gallery|References|See also|External links|In other media|Videos|Notes|Renders|Screenshots|Textures|Concept artwork|Mojang images|Bedrock Edition|Announcement|Fixes|Navigation)$/i;
const STOP_WORDS = new Set(['the', 'and', 'for', 'how', 'what', 'with', 'from', 'that', 'this', 'are', 'can', 'does', 'use', 'used']);

/** The page as plain text for a Java player: the zero-width marks removed, what only Bedrock does left out. */
export function clean(text: string): string {
    return text
        .replace(/\s*\/?\s*\S*‌?\[BE\s+only\]/g, '')
        .replace(/‌?\[JE\s+only\]/g, '')
        .replaceAll('‌', '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export interface Section {
    readonly title: string;
    readonly body: string;
}

/** The page cut at its headings (`== Breeding ==`); what comes before the first one is the "Intro". */
export function sections(text: string): Section[] {
    const out: Section[] = [];
    let title = 'Intro';
    let body: string[] = [];
    for (const line of text.split('\n')) {
        const heading = /^=+\s*(.+?)\s*=+$/.exec(line);
        if (heading) {
            out.push({ title, body: body.join('\n').trim() });
            title = heading[1]!;
            body = [];
        } else body.push(line);
    }
    out.push({ title, body: body.join('\n').trim() });
    return out.filter(section => section.body !== '');
}

const wordsOf = (text: string): Set<string> => new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter(word => !STOP_WORDS.has(word)).map(word => word.replace(/s$/, '')));

/** `text` cut at the last sentence or line end that fits `length`. */
function cut(text: string, length: number): string {
    if (text.length <= length) return text;
    const head = text.slice(0, length);
    const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('\n'));
    return end > length / 2 ? head.slice(0, end + 1) : `${head.trimEnd()}…`;
}

/** The sections a player may ask about: the page cleaned, without those that say nothing of use, and the introduction apart. */
export function candidates(text: string): { intro: Section | undefined; rest: Section[] } {
    const all = sections(clean(text)).filter(section => !SKIPPED.test(section.title));
    const intro = all.find(section => section.title === 'Intro');
    return { intro, rest: all.filter(section => section !== intro) };
}

/** What a section is shown to an embedding model as: its title and how it starts. */
export const asText = (section: Section): string => `${section.title}. ${section.body}`;

/**
 * What of the page answers `about`: the introduction, then the sections closest to it, within
 * `length` characters. `similarity` (one score per section of `candidates(text).rest`, from an
 * embedding model) says which; without it, the sections that share most words with `about` do,
 * those of the title weighing more. Worked out in code, not by the model's own words: the same
 * page gives the same excerpt.
 */
export function excerptOf(text: string, about: string, length = EXCERPT_LENGTH, similarity?: readonly number[]): { text: string; sections: string[] } {
    const wanted = wordsOf(about);
    const { intro, rest } = candidates(text);
    const scored = rest
        .map((section, order) => {
            if (similarity?.length === rest.length) return { section, order, score: similarity[order]! };
            const inBody = [...wordsOf(section.body)].filter(word => wanted.has(word)).length;
            const inTitle = [...wordsOf(section.title)].filter(word => wanted.has(word)).length;
            return { section, order, score: inBody + 3 * inTitle };
        })
        // The page's own order breaks a tie: its first sections are its main ones.
        .sort((a, b) => b.score - a.score || a.order - b.order);
    const chosen = [...(intro ? [intro] : []), ...scored.slice(0, SECTIONS_KEPT).map(({ section }) => section)];
    let out = '';
    const used: string[] = [];
    for (const section of chosen) {
        const room = Math.min(section === intro ? INTRO_LENGTH : length, length - out.length);
        if (room < 80) break;
        out += `[${section.title}] ${cut(section.body, room - section.title.length - 3)}\n`;
        used.push(section.title);
    }
    return { text: out.trim(), sections: used };
}

interface Stored {
    /** The title the page has after redirections. */
    readonly title: string;
    readonly text: string;
    readonly at: number;
}

export interface WikiOptions {
    /** Where the pages are kept, one file each. Left out: kept in memory only. */
    readonly dir?: string;
    readonly fetch?: typeof globalThis.fetch;
    readonly now?: () => number;
    readonly timeoutMs?: number;
    /** Says which sections answer the request, by meaning. Left out, or failing: by the words they share. */
    readonly rank?: Ranker;
}

/** More than this many sections, and the first ones are the page's main ones. */
const MAX_RANKED = 40;

/** Longer than this, a file name is one the disk may refuse: such a page is kept in memory only. */
const MAX_FILE_NAME = 200;

/**
 * The name of the file a page is kept in, one for each title: a letter or a digit stays as it is,
 * a space becomes "-", and every other byte is written "_" and its two hex digits. A title of plain
 * words keeps the name it always had ("nether portal" is nether-portal.json); "nether-portal" and
 * "tutorials/iron farming" get one of their own, where they used to share that of another title and
 * be answered with its page. Null for a title too long to be a file name.
 */
export function fileName(key: string): string | null {
    let name = '';
    for (const byte of new TextEncoder().encode(key)) {
        const plain = (byte >= 0x61 && byte <= 0x7a) || (byte >= 0x30 && byte <= 0x39);
        name += plain ? String.fromCharCode(byte) : byte === 0x20 ? '-' : `_${byte.toString(16).padStart(2, '0')}`;
    }
    return name.length > MAX_FILE_NAME ? null : `${name}.json`;
}
const normalise = (title: string): string => title.trim().replace(/\s+/g, ' ').toLowerCase();
const isDisambiguation = (text: string): boolean => /\b(may|can) (also )?refer to\b/.test(text.slice(0, 300));

export function createWiki(options: WikiOptions = {}): Wiki {
    const { dir } = options;
    const get = options.fetch ?? globalThis.fetch;
    const now = options.now ?? Date.now;
    const memory = new Map<string, Stored>();

    async function api(params: Record<string, string>, signal?: AbortSignal): Promise<any> {
        const url = `${API}?${new URLSearchParams({ format: 'json', ...params })}`;
        const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
        const response = await get(url, { headers: { 'User-Agent': USER_AGENT }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        if (!response.ok) throw new Error(`the wiki answered ${response.status}`);
        return response.json();
    }

    async function read(key: string): Promise<Stored | null> {
        const known = memory.get(key);
        if (known) return known;
        const name = fileName(key);
        if (!dir || !name) return null;
        try {
            const stored = JSON.parse(await readFile(join(dir, name), 'utf8')) as Stored;
            if (typeof stored.text !== 'string' || typeof stored.title !== 'string' || typeof stored.at !== 'number') return null;
            memory.set(key, stored);
            return stored;
        } catch {
            // Missing or damaged: the page is read again. The cache is an optimisation, never a failure.
            return null;
        }
    }

    async function write(key: string, stored: Stored): Promise<void> {
        memory.set(key, stored);
        const kept = fileName(key);
        if (!dir || !kept) return;
        try {
            await mkdir(dir, { recursive: true });
            const file = join(dir, kept);
            await writeFile(`${file}.tmp`, JSON.stringify(stored));
            await rename(`${file}.tmp`, file);
            const files = (await readdir(dir)).filter(name => name.endsWith('.json'));
            if (files.length > MAX_PAGES) {
                const aged = await Promise.all(files.map(async name => ({ name, at: (await stat(join(dir, name))).mtimeMs })));
                for (const { name } of aged.sort((a, b) => a.at - b.at).slice(0, files.length - MAX_PAGES)) {
                    await unlink(join(dir, name));
                    // By the title it was asked under, which is what names the file: not the one it has after redirections.
                    for (const known of [...memory.keys()].filter(asked => fileName(asked) === name)) memory.delete(known);
                }
            }
        } catch {
            // Kept in memory for this run, and tried again at the next page.
        }
    }

    /** A page by its title, redirections followed; null when there is none or it only lists others. */
    async function page(title: string, signal?: AbortSignal): Promise<{ title: string; text: string } | null> {
        const answer = await api({ action: 'query', prop: 'extracts', explaintext: '1', exsectionformat: 'wiki', redirects: '1', titles: title }, signal);
        const found = Object.values(answer.query?.pages ?? {})[0] as { title?: string; extract?: string; missing?: unknown } | undefined;
        if (!found || found.missing !== undefined || !found.extract || isDisambiguation(found.extract)) return null;
        return { title: found.title ?? title, text: found.extract.slice(0, MAX_PAGE_LENGTH) };
    }

    /** The excerpt of a page for a request, the sections chosen by meaning when there is a way to. */
    async function excerpt(stored: { title: string; text: string }, { page: wanted, about }: WikiRequest, cached: boolean, signal?: AbortSignal): Promise<Excerpt> {
        let similarity: number[] | undefined;
        if (options.rank) {
            const { rest } = candidates(stored.text);
            try {
                if (rest.length > 1) similarity = [...(await options.rank(`${about} ${wanted}`, rest.slice(0, MAX_RANKED).map(asText), signal)), ...rest.slice(MAX_RANKED).map(() => -1)];
            } catch {
                // No embedding model, or too slow: the words decide.
            }
        }
        return { page: stored.title, ...excerptOf(stored.text, about, EXCERPT_LENGTH, similarity), cached };
    }

    return {
        async lookup(request, signal) {
            const { page: wanted, about } = request;
            const key = normalise(wanted);
            if (key === '') return null;
            const stored = await read(key);
            if (stored && now() - stored.at < MAX_AGE_MS) return excerpt(stored, request, true, signal);
            try {
                let found = await page(wanted, signal);
                if (!found) {
                    const hits = await api({ action: 'query', list: 'search', srsearch: `${wanted} ${about}`, srlimit: '8' }, signal);
                    const title = (hits.query?.search ?? []).map((hit: { title: string }) => hit.title).find((candidate: string) => !CHANGELOG.test(candidate));
                    found = title ? await page(title, signal) : null;
                }
                if (!found) return null;
                await write(key, { ...found, at: now() });
                return await excerpt(found, request, false, signal);
            } catch (err) {
                // A week-old page beats none when the wiki cannot be reached.
                if (stored && !signal?.aborted) return excerpt(stored, request, true, signal);
                throw err;
            }
        },
    };
}
