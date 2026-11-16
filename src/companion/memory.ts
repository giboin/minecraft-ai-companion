import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ExecutorState, Places, Position, RoomRecord, Rooms } from './types.ts';

export const MAX_FACTS = 30;
export const CONSOLIDATED_FACTS = 15;
const MAX_JOURNAL = 30;
const MAX_ROOMS = 5;

interface JournalEntry {
    readonly at: string;
    readonly text: string;
}

interface Stored {
    facts: Record<string, string[]>;
    places: Record<string, Position>;
    journal: JournalEntry[];
    rooms: RoomRecord[];
    executor: ExecutorState;
    /** Blocks the bot put down itself ("x,y,z"): its own to break again after a restart. */
    own: string[];
}

const empty = (): Stored => ({
    facts: {},
    places: {},
    journal: [],
    rooms: [],
    executor: { queue: [], stance: { kind: 'free' } },
    own: [],
});

const placeKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '_');
const factKey = (fact: string) => fact.trim().toLowerCase().replace(/[\s.!]+/g, ' ').trim();

/**
 * What the companion keeps across sessions: facts about players, named places, a short
 * journal, and the task queue so that a restarted process resumes its work.
 * One small JSON file, rewritten on every change.
 */
export class Memory implements Places, Rooms {
    private readonly path: string;
    private data: Stored;

    constructor(path: string) {
        this.path = path;
        this.data = empty();
        if (existsSync(path)) {
            try {
                this.data = { ...empty(), ...(JSON.parse(readFileSync(path, 'utf8')) as Partial<Stored>) };
            } catch (err) {
                console.error(`Could not read ${path}, starting with an empty memory:`, err);
            }
        }
    }

    private write(): void {
        mkdirSync(dirname(this.path), { recursive: true });
        // Write then rename: a crash in the middle never leaves a truncated file.
        const temporary = `${this.path}.tmp`;
        writeFileSync(temporary, JSON.stringify(this.data, null, 2));
        renameSync(temporary, this.path);
    }

    // ---- facts -------------------------------------------------------------------

    facts(player: string): readonly string[] {
        return this.data.facts[player] ?? [];
    }

    /** Add facts about a player, skipping those already known. True when the list is due for consolidation. */
    addFacts(player: string, facts: readonly string[]): boolean {
        const known = [...this.facts(player)];
        const keys = new Set(known.map(factKey));
        for (const fact of facts) {
            const key = factKey(fact);
            if (key.length === 0 || keys.has(key)) continue;
            keys.add(key);
            known.push(fact.trim());
        }
        this.data.facts[player] = known;
        this.write();
        return known.length > MAX_FACTS;
    }

    replaceFacts(player: string, facts: readonly string[]): void {
        this.data.facts[player] = facts.slice(0, MAX_FACTS);
        this.write();
    }

    // ---- places ------------------------------------------------------------------

    get(name: string): Position | undefined {
        return this.data.places[placeKey(name)];
    }

    set(name: string, position: Position): void {
        this.data.places[placeKey(name)] = position;
        this.write();
    }

    placeNames(): readonly string[] {
        return Object.keys(this.data.places);
    }

    // ---- rooms -------------------------------------------------------------------

    last(): RoomRecord | undefined {
        return this.data.rooms.at(-1);
    }

    save(record: RoomRecord): void {
        this.data.rooms = [...this.data.rooms, record].slice(-MAX_ROOMS);
        this.write();
    }

    // ---- what the bot put down ---------------------------------------------------

    ownBlocks(): readonly string[] {
        return this.data.own;
    }

    saveOwnBlocks(keys: readonly string[]): void {
        this.data.own = [...keys];
        this.write();
    }

    // ---- journal -----------------------------------------------------------------

    log(text: string): void {
        this.data.journal.push({ at: new Date().toISOString(), text });
        this.data.journal = this.data.journal.slice(-MAX_JOURNAL);
        this.write();
    }

    recentJournal(count: number): readonly string[] {
        return this.data.journal.slice(-count).map(entry => entry.text);
    }

    // ---- executor ----------------------------------------------------------------

    executorState(): ExecutorState {
        return this.data.executor;
    }

    saveExecutorState(state: ExecutorState): void {
        this.data.executor = state;
        this.write();
    }
}
