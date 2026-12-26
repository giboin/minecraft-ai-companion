// The names of the game's things as the player reads them in their own game: "Fer brut", "Vindicateur",
// "Invasion". A small model asked to put "raw iron" or "raid" into French makes up its own words ("un creux"
// for a creeper, "une embuscade" for a raid): the official names are put in what it is told instead, and
// it has nothing of the game to translate.
//
// They come from the game's own language files, fetched once from Mojang's servers (version, asset index,
// file) and kept in `bots/_lang/`. English is the game's own ids, read as words: its file is not in the
// asset index, and "raw iron" is already what an English player reads, near enough.
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXPLORER_MAP_NAMES, EXPLORER_MAPS } from './charts.ts';

export interface Names {
    /** The game's code of the language: `fr_fr`, `en_us`. */
    readonly locale: string;
    /** How the language calls itself: "Français (France)". */
    readonly language: string;
    /** A thing of the game (item, block, creature, biome, structure) by its id, as the player's game names it. */
    of(id: string): string;
    /**
     * A sentence of the engine with the names in it made the player's: every id written with an underscore,
     * and the creatures written as words ("3 zombies"). Not other single words: "stone" or "player" are
     * English too, and a sentence would be turned half into the other language.
     */
    text(sentence: string): string;
    /**
     * The things of the game a player's message names by their names in this language ("bâtons de breeze" is breeze_rod),
     * plurals read as the singular: a small model left to make an id of "bâton de breeze" wrote blaze_rod.
     */
    find(message: string): string[];
}

export const readable = (id: string) => id.replaceAll('_', ' ');

export const ENGLISH: Names = { locale: 'en_us', language: 'English', of: readable, text: sentence => sentence.replace(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g, readable), find: () => [] };

/** The prefixes of the names a player asks for things by: what is carried or killed, not biomes or effects. */
const ASKED = ['item', 'block', 'entity'];
/** Names shorter than this are words of every sentence ("Lit", "Arc" in French): not read as things. */
const SHORTEST = 4;

/** Which country's variant a bare language code means: the one most players of it have, where it is not the obvious one. */
const PREFERRED: Readonly<Record<string, string>> = { en: 'en_us', pt: 'pt_br', es: 'es_es', zh: 'zh_cn', sv: 'sv_se', ja: 'ja_jp', ko: 'ko_kr', uk: 'uk_ua', cs: 'cs_cz', da: 'da_dk', el: 'el_gr', he: 'he_il', hi: 'hi_in', vi: 'vi_vn', ar: 'ar_sa', fa: 'fa_ir', nb: 'nb_no', no: 'nb_no' };

/** The game's prefixes of the names of things, the likeliest first: an id that is an item and a block reads the same both ways. */
const PREFIXES = ['item', 'block', 'entity', 'biome', 'event', 'effect', 'enchantment'];

/**
 * The things the companion names that are no id of the game's, each with the key of its name in the language files: an explorer
 * map is a `filled_map` the game names by where it leads (charts.ts). Without them the model, told of a "Carte de chambres des
 * épreuves", wrote `filled_map`, which nothing obtains.
 */
const NAMED_APART: Readonly<Record<string, string>> = Object.fromEntries(EXPLORER_MAP_NAMES.map(map => [map, EXPLORER_MAPS[map].title]));

/** Names from one of the game's language files. `creatures`: the ids of the creatures, which a sentence names as words. */
export function namesFrom(locale: string, table: Readonly<Record<string, string>>, creatures: readonly string[]): Names {
    const of = (id: string): string => {
        const apart = NAMED_APART[id];
        if (apart && table[apart]) return table[apart];
        for (const prefix of PREFIXES) {
            const name = table[`${prefix}.minecraft.${id}`];
            if (name) return name;
        }
        return readable(id);
    };
    // The creatures, and the events the game names (a raid is an "Invasion" in French).
    const events = Object.keys(table).flatMap(key => key.match(/^event\.minecraft\.([a-z_]+)$/)?.slice(1) ?? []);
    const named = [...creatures.filter(id => table[`entity.minecraft.${id}`]).map(id => [id, table[`entity.minecraft.${id}`]!] as const), ...events.map(id => [id, table[`event.minecraft.${id}`]!] as const)];
    // The longest first, so that "cave spider" is not read as a "spider"; a plural is the same creature.
    named.sort(([a], [b]) => b.length - a.length);
    const words = named.length > 0 ? new RegExp(`\\b(${named.map(([id]) => readable(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})s?\\b`, 'gi') : null;
    const byWords = new Map(named.map(([id, name]) => [readable(id), name]));
    // The names of things, longest first so that "bâton de breeze" is not read as a "breeze"; each word may take a plural mark.
    const asked = new Map<string, string>();
    for (const [key, name] of Object.entries(table)) {
        const id = /^(item|block|entity)\.minecraft\.([a-z0-9_]+)$/.exec(key);
        const lower = name.toLowerCase();
        if (!id || !ASKED.includes(id[1]!) || lower.length < SHORTEST || lower === readable(id[2]!) || asked.has(lower)) continue;
        asked.set(lower, id[2]!);
    }
    for (const [id, key] of Object.entries(NAMED_APART)) {
        const lower = table[key]?.toLowerCase();
        if (lower && !asked.has(lower)) asked.set(lower, id);
    }
    const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const spoken = [...asked.keys()].sort((a, b) => b.length - a.length);
    const plural = (name: string) => name.split(/\s+/).map(word => `${escaped(word)}(?:s|x)?`).join('\\s+');
    const things = spoken.length > 0 ? new RegExp(`(?<![\\p{L}\\p{N}])(${spoken.map(plural).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
    // A name said in the plural is found again by its words each without the mark ("bâtons de breeze" as "bâton de breeze").
    const bare = (name: string) => name.split(/\s+/).map(word => word.replace(/[sx]$/, '')).join(' ');
    const byBare = new Map<string, string>();
    for (const [name, id] of asked) if (!byBare.has(bare(name))) byBare.set(bare(name), id);
    const singular = (said: string): string | undefined => asked.get(said) ?? byBare.get(bare(said));
    const language = table['language.name'] ? `${table['language.name']}${table['language.region'] ? ` (${table['language.region']})` : ''}` : locale;
    return {
        locale,
        language,
        of,
        text: sentence => {
            const ids = sentence.replace(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g, of);
            return words ? ids.replace(words, (whole, word: string) => byWords.get(word.toLowerCase()) ?? whole) : ids;
        },
        find: message => {
            if (!things) return [];
            const found = [...message.toLowerCase().matchAll(things)].flatMap(match => singular(match[1]!.replace(/\s+/g, ' ')) ?? []);
            return [...new Set(found)];
        },
    };
}

export interface Languages {
    /**
     * The names in a language: a game code (`fr_ca`) or a bare one (`fr`). English for `en` and for the empty code.
     * Null when the game has no such language; throws when its file cannot be had (no network, nothing kept).
     */
    load(code: string): Promise<Names | null>;
    /**
     * The names of every language whose file is kept already (fetched for a bot that spoke it): what a player's first message is
     * read with, before the bot knows which language they write in. Nothing fetched.
     */
    kept?(): Promise<readonly Names[]>;
}

export interface LanguagesOptions {
    /** Where the files are kept: `bots/_lang`. */
    readonly dir: string;
    /** The version of the game: its asset index says where each language file lies. */
    readonly version: string;
    readonly creatures: readonly string[];
    readonly fetch?: typeof fetch;
}

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCES = 'https://resources.download.minecraft.net';
const TIMEOUT_MS = 10_000;

interface AssetIndex {
    readonly objects: Readonly<Record<string, { readonly hash: string }>>;
}

export function createLanguages(options: LanguagesOptions): Languages {
    const get = options.fetch ?? fetch;
    const loaded = new Map<string, Promise<Names | null>>();
    let index: Promise<AssetIndex> | null = null;

    const json = async <T>(url: string): Promise<T> => {
        const response = await get(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        return (await response.json()) as T;
    };
    /** Kept on disk as it came: written aside, then renamed, so that a process that dies midway leaves no half file. */
    const kept = async <T>(file: string, fetched: () => Promise<T>): Promise<T> => {
        const path = join(options.dir, options.version, file);
        try {
            return JSON.parse(await readFile(path, 'utf8')) as T;
        } catch {
            const value = await fetched();
            await mkdir(join(options.dir, options.version), { recursive: true });
            await writeFile(`${path}.part`, JSON.stringify(value));
            await rename(`${path}.part`, path);
            return value;
        }
    };
    const assetIndex = (): Promise<AssetIndex> => {
        index ??= kept('index.json', async () => {
            const manifest = await json<{ versions: { id: string; url: string }[] }>(MANIFEST);
            const version = manifest.versions.find(entry => entry.id === options.version);
            if (!version) throw new Error(`Mojang knows no version ${options.version}`);
            const { assetIndex } = await json<{ assetIndex: { url: string } }>(version.url);
            return json<AssetIndex>(assetIndex.url);
        }).catch(err => {
            // Asked again next time: the network may be back.
            index = null;
            throw err;
        });
        return index;
    };
    /** The game's code for a code a model or a player wrote: `fr` is `fr_fr`, `pt` is `pt_br`, `fr_ca` stays. */
    const localeOf = (code: string, locales: readonly string[]): string | null => {
        const wanted = code.trim().toLowerCase().replace('-', '_');
        if (locales.includes(wanted)) return wanted;
        const preferred = PREFERRED[wanted];
        if (preferred && locales.includes(preferred)) return preferred;
        return locales.find(locale => locale === `${wanted}_${wanted}`) ?? locales.find(locale => locale.startsWith(`${wanted}_`)) ?? null;
    };

    return {
        load(code: string): Promise<Names | null> {
            const wanted = code.trim().toLowerCase();
            if (wanted === '' || wanted === 'en' || wanted.startsWith('en_')) return Promise.resolve(ENGLISH);
            const known = loaded.get(wanted);
            if (known) return known;
            const loading = (async () => {
                const objects = (await assetIndex()).objects;
                const locales = Object.keys(objects).flatMap(path => path.match(/^minecraft\/lang\/([a-z_]+)\.json$/)?.slice(1) ?? []);
                const locale = localeOf(wanted, locales);
                if (!locale) return null;
                const { hash } = objects[`minecraft/lang/${locale}.json`]!;
                const table = await kept(`${locale}.json`, () => json<Record<string, string>>(`${RESOURCES}/${hash.slice(0, 2)}/${hash}`));
                return namesFrom(locale, table, options.creatures);
            })();
            // A failure is not kept: the next ask tries again.
            loaded.set(wanted, loading);
            loading.catch(() => loaded.delete(wanted));
            return loading;
        },
        async kept(): Promise<readonly Names[]> {
            const files = await readdir(join(options.dir, options.version)).catch(() => [] as string[]);
            const locales = files.flatMap(file => file.match(/^([a-z]+_[a-z]+)\.json$/)?.slice(1) ?? []);
            const names = await Promise.all(locales.map(locale => this.load(locale).catch(() => null)));
            return names.filter((one): one is Names => one !== null && one !== ENGLISH);
        },
    };
}
