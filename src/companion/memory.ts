import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { findPlace, type PlaceFound, placeKey, placesView, SAME_LANDMARK, type Site, siteAt, siteByKey, siteLabel, sitesOf, XP_FARM } from './places.ts';
import { ENDER, itemsOf, mayTake as mayTakeFrom, withOpened, withPlaced } from './chests.ts';
import type { AccessRule, Builds, BuiltRecord, ContainerRecord, ContainerSeen, Containers, DeathSpot, ExecutorState, Landmark, MachineStep, Places, Position, RoomRecord, Rooms, Task, TaskReport, Whereabouts } from './types.ts';

export const MAX_FACTS = 30;
export const CONSOLIDATED_FACTS = 15;
/** Creatures remembered as the bot's own: the oldest are forgotten first (they likely died or were left far behind). */
const MAX_MOUNTS = 16;
const MAX_JOURNAL = 30;
/** Past this, the oldest of what the bot built is forgotten; what the player named never is. */
const MAX_LANDMARKS = 300;
/** Past this, the oldest rule on containers is forgotten. */
const MAX_RULES = 50;
/** Past these, the oldest goes: deaths only count for a few minutes, an offer or a report this old was answered or said long ago. */
const MAX_DEATHS = 10;
const MAX_SEARCHES = 50;
const MAX_UNREPORTED = 30;
/** Tasks put aside beyond this many: the oldest is dropped, a player rarely comes back to the sixth thing they cut short. */
const MAX_ASIDE = 5;
/** What the bot built, kept to be looked over: past this many, the oldest is forgotten. A farm's plan is some 600 cells. */
const MAX_BUILT = 20;
/** Where a place written before dimensions were remembered most likely is. */
const OLD_DIMENSION = 'overworld';

interface JournalEntry {
    readonly at: string;
    readonly text: string;
}

/** A site the player was offered to name, by its kind and where it was: asked once, not at every task. */
interface Offer extends Whereabouts {
    readonly kind: string;
    readonly at: Position;
}

/** A long search the player was told about. `agreed`: they have spoken since, which is when the search may be sent. */
interface SearchOffer {
    readonly item: string;
    readonly agreed: boolean;
}

/** A creature the bot tamed: the game's id of it, and what its pack holds, as the bot left it. */
export interface MountRecord {
    readonly id: string;
    readonly pack?: Readonly<Record<string, number>>;
}

/** A task the player cut short with another request: kept as it stood, to be taken back. */
export interface AsideEntry {
    readonly task: Task;
    /** Where it stood when it was put aside, in words ("digging, 44 blocks to go"); absent when nothing was said yet. */
    readonly note?: string;
}

/** A box of the world, by its two corners. */
interface SiteBox {
    readonly min: Position;
    readonly max: Position;
}

interface Stored {
    facts: Record<string, string[]>;
    landmarks: Landmark[];
    offered: Offer[];
    /** Numbers the landmarks that have no name: "chest_3". */
    counter: number;
    journal: JournalEntry[];
    /** The room dug last: what "at": "room", lighting and filling it back refer to. */
    room: RoomRecord | null;
    executor: ExecutorState;
    /** Blocks the bot put down itself ("x,y,z"): its own to break again after a restart. */
    own: string[];
    /** The boxes of the patterns' sites it built: their rock is the walls of what stands, gone round by a walk for good. */
    sites: SiteBox[];
    /** The creatures the bot tamed, by the game's id of each (a uuid, which a restart does not change): its own to ride, and what each carries. */
    mounts: MountRecord[];
    /** The containers it has opened, or put down, and what they held (see chests.ts). */
    containers: ContainerRecord[];
    /** What the bot's ender chest holds: the same in every ender chest. */
    ender: Record<string, number>;
    /** What it may take out of containers, in the order the player said it. */
    rules: AccessRule[];
    /** When the bot died lately, in milliseconds: two deaths close together stop everything, a restart in between or not. */
    deaths: number[];
    /**
     * The work the bot was at when it died, held until the turn about the death decides what becomes of it (go on, get ready
     * first, or stop); null when no such turn is owed. Here and not in the loop: a restart in between still owes that turn.
     */
    afterDeath: Task[] | null;
    /** Where the bot last died, in which world and when: a place the player or the model may send it back to. */
    lastDeath: DeathSpot | null;
    /** The long searches the player was told about: one is only sent once they have answered. */
    searches: SearchOffer[];
    /** The tasks that ended and that the player has not been told about yet. */
    unreported: TaskReport[];
    /** Tasks cut short by another request, most recent first: "resume" takes them back. */
    aside: AsideEntry[];
    /** The last number given to a task: each task queued gets the next one, never given twice. */
    tasks: number;
    /** The language the bot chose to speak, as the game codes it (`fr_fr`); null for English. A player's setting outranks it. */
    language: string | null;
}

const empty = (): Stored => ({
    facts: {},
    landmarks: [],
    offered: [],
    counter: 0,
    journal: [],
    room: null,
    executor: { queue: [], stance: { kind: 'free' } },
    own: [],
    sites: [],
    mounts: [],
    containers: [],
    ender: {},
    rules: [],
    deaths: [],
    afterDeath: null,
    lastDeath: null,
    searches: [],
    unreported: [],
    aside: [],
    tasks: 0,
    language: null,
});

const factKey = (fact: string) => fact.trim().toLowerCase().replace(/[\s.!]+/g, ' ').trim();

/** What files written by an older version hold, and this one no longer does. */
interface Legacy {
    places?: Record<string, Position>;
    rooms?: RoomRecord[];
}

/** A file of any version, brought to this one. */
function migrate(stored: Partial<Stored> & Legacy): Stored {
    const { places, rooms, ...rest } = stored;
    const data: Stored = { ...empty(), ...rest };
    // Named places were bare positions: each becomes a spot the player named, most likely in the overworld.
    for (const [name, at] of Object.entries(places ?? {})) {
        if (data.landmarks.some(landmark => landmark.name === name)) continue;
        data.landmarks.push({ id: name, kind: 'mark', name, at, dimension: OLD_DIMENSION, biome: null, source: 'player', since: new Date(0).toISOString() });
    }
    if (rooms && rooms.length > 0 && !data.room) data.room = rooms.at(-1) ?? null;
    return data;
}

/**
 * What the companion keeps across sessions: facts about players, the landmarks the places are
 * made of, a short journal, and the task queue so that a restarted process resumes its work.
 * One small JSON file, rewritten on every change.
 */
export interface MemoryOptions {
    /**
     * True when the bot may take from any container it has seen, unless a rule says otherwise;
     * false when it may only take from the ones it put down, and from those a rule opens.
     */
    readonly chestsOpen?: boolean;
}

export class Memory implements Places, Rooms, Containers, Builds {
    private readonly path: string;
    /** What the bot built, beside companion.json: rewritten only when a build ends, not on every change of the rest. */
    private readonly builtPath: string;
    private built: BuiltRecord[] | null = null;
    private data: Stored;
    private readonly chestsOpen: boolean;

    constructor(path: string, options: MemoryOptions = {}) {
        this.path = path;
        this.builtPath = `${dirname(path)}/built.json`;
        this.chestsOpen = options.chestsOpen !== false;
        this.data = empty();
        if (existsSync(path)) {
            try {
                this.data = migrate(JSON.parse(readFileSync(path, 'utf8')) as Partial<Stored> & Legacy);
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

    landmarks(): readonly Landmark[] {
        return this.data.landmarks;
    }

    sites(): Site[] {
        return sitesOf(this.data.landmarks);
    }

    /** A named spot, a landmark by id, or a site by name or key. */
    get(name: string): Position | undefined {
        const key = placeKey(name);
        const landmark = this.data.landmarks.find(found => found.name === key || found.id === key);
        if (landmark) return landmark.at;
        const sites = this.sites();
        return (sites.find(site => site.names.includes(key)) ?? siteByKey(sites, key))?.at;
    }

    /** Name a spot: a spot of the same name is moved here. A name the player gives names the site it is in. */
    set(name: string, position: Position, where: Whereabouts = { dimension: OLD_DIMENSION, biome: null }, source: Landmark['source'] = 'player', kind = 'mark', use?: readonly MachineStep[]): void {
        const key = placeKey(name);
        const landmarks = this.data.landmarks.filter(landmark => landmark.name !== key);
        landmarks.push({ id: key, kind, name: key, at: position, dimension: where.dimension, biome: where.biome, source, since: new Date().toISOString(), ...(use ? { use } : {}) });
        this.data.landmarks = landmarks;
        this.write();
    }

    /** Something meaningful was built. The same kind of thing again at the same spot is the same landmark. */
    note(kind: string, position: Position, where: Whereabouts, detail?: string): void {
        const same = this.data.landmarks.find(
            landmark => landmark.kind === kind && landmark.dimension === where.dimension && Math.hypot(landmark.at.x - position.x, landmark.at.y - position.y, landmark.at.z - position.z) <= SAME_LANDMARK,
        );
        const since = new Date().toISOString();
        const extra = detail ? { detail } : {};
        const landmarks = this.data.landmarks.filter(landmark => landmark !== same);
        landmarks.push({ id: same?.id ?? `${kind}_${++this.data.counter}`, kind, at: position, dimension: where.dimension, biome: where.biome, source: 'built', since: same?.since ?? since, ...extra });
        // Forget the oldest of what was built, never a name the player gave.
        while (landmarks.length > MAX_LANDMARKS) {
            const oldest = landmarks.findIndex(landmark => landmark.source === 'built');
            if (oldest < 0) break;
            landmarks.splice(oldest, 1);
        }
        this.data.landmarks = landmarks;
        this.write();
    }

    /** How the xp farm whose spot is here is worked from it: the one marked nearest, within a step. */
    machine(at: Position, dimension: string): readonly MachineStep[] | undefined {
        const near = (landmark: Landmark) => Math.hypot(landmark.at.x - at.x, landmark.at.y - at.y, landmark.at.z - at.z);
        return this.data.landmarks
            .filter(landmark => landmark.kind === XP_FARM && landmark.dimension === dimension && near(landmark) <= 2)
            .sort((a, b) => near(a) - near(b))[0]?.use;
    }

    /** Where the landmarks of a kind are, in a world. */
    known(kind: string, dimension: string): readonly Position[] {
        return this.data.landmarks.filter(landmark => landmark.kind === kind && landmark.dimension === dimension).map(landmark => landmark.at);
    }

    /** Every name that leads to a place, for the checks that want an exact one. */
    placeNames(): readonly string[] {
        const names = new Set<string>();
        for (const landmark of this.data.landmarks) names.add(landmark.name ?? landmark.id);
        for (const site of this.sites()) {
            names.add(site.key);
            for (const name of site.names) names.add(name);
        }
        return [...names];
    }

    /** The place a player means by a word (see findPlace). */
    find(name: string, position: Position, where: Whereabouts): PlaceFound {
        return findPlace(name, this.sites(), position, where);
    }

    view(position: Position, where: Whereabouts): ReturnType<typeof placesView> {
        return placesView(this.sites(), position, where);
    }

    /**
     * The site the bot stands in, when it has become something (a base, a farm) that has no name
     * yet and the player was never offered to name. Asking marks it as offered.
     */
    siteToName(position: Position, where: Whereabouts): Site | undefined {
        const site = siteAt(this.sites(), position, where);
        if (!site || site.kind === 'spot' || site.names.length > 0) return undefined;
        const offered = this.data.offered.some(
            offer => offer.kind === site.kind && offer.dimension === site.dimension && Math.hypot(offer.at.x - site.at.x, offer.at.z - site.at.z) <= site.radius,
        );
        if (offered) return undefined;
        this.data.offered.push({ kind: site.kind, at: site.at, dimension: site.dimension, biome: site.biome });
        this.write();
        return site;
    }

    /** How the model is told to name a site. */
    label(site: Site): string {
        return siteLabel(site);
    }

    // ---- rooms -------------------------------------------------------------------

    last(): RoomRecord | undefined {
        return this.data.room ?? undefined;
    }

    save(record: RoomRecord): void {
        this.data.room = record;
        this.write();
    }

    // ---- containers --------------------------------------------------------------

    containers(dimension: string): readonly ContainerRecord[] {
        return this.data.containers.filter(record => record.dimension === dimension).map(record => ({ ...record, items: itemsOf(record, this.data.ender) }));
    }

    opened(seen: ContainerSeen): void {
        if (seen.block === ENDER) this.data.ender = { ...seen.items };
        this.data.containers = withOpened(this.data.containers, seen, new Date().toISOString());
        this.write();
    }

    placed(block: string, at: Position, dimension: string): void {
        this.data.containers = withPlaced(this.data.containers, block, at, dimension);
        this.write();
    }

    gone(at: Position, dimension: string): void {
        const before = this.data.containers.length;
        this.data.containers = this.data.containers.filter(record => !(record.dimension === dimension && record.at.x === at.x && record.at.y === at.y && record.at.z === at.z));
        if (this.data.containers.length !== before) this.write();
    }

    mayTake(container: { readonly block: string; readonly at: Position; readonly dimension: string }, item: string): boolean {
        return mayTakeFrom(this.data.rules, this.chestsOpen, new Set(this.data.own), container, item);
    }

    addRule(rule: AccessRule): void {
        // The same words said again: the earlier rule is replaced, so that the list stays what was last decided.
        const same = (other: AccessRule) => other.item === rule.item && JSON.stringify(other.area) === JSON.stringify(rule.area);
        this.data.rules = [...this.data.rules.filter(other => !same(other)), rule].slice(-MAX_RULES);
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

    builtSites(): readonly SiteBox[] {
        return this.data.sites;
    }

    saveBuiltSites(sites: readonly SiteBox[]): void {
        this.data.sites = [...sites];
        this.write();
    }

    // ---- what the bot built, as planned ------------------------------------------------

    builtStructures(): readonly BuiltRecord[] {
        if (this.built === null) {
            this.built = [];
            if (existsSync(this.builtPath)) {
                try {
                    this.built = JSON.parse(readFileSync(this.builtPath, 'utf8')) as BuiltRecord[];
                } catch (err) {
                    console.error(`Could not read ${this.builtPath}, forgetting what was built:`, err);
                }
            }
        }
        return this.built;
    }

    /** A record of the same id (the builds of one pattern) is replaced, and comes last: the most recent. */
    saveBuilt(record: BuiltRecord): void {
        this.built = [...this.builtStructures().filter(other => other.id !== record.id), record].slice(-MAX_BUILT);
        mkdirSync(dirname(this.builtPath), { recursive: true });
        const temporary = `${this.builtPath}.tmp`;
        writeFileSync(temporary, JSON.stringify(this.built));
        renameSync(temporary, this.builtPath);
    }

    // ---- the creatures the bot tamed ------------------------------------------------

    mounts(): readonly MountRecord[] {
        return this.data.mounts;
    }

    saveMounts(records: readonly MountRecord[]): void {
        this.data.mounts = records.slice(-MAX_MOUNTS);
        this.write();
    }

    // ---- what the companion loop is in the middle of ---------------------------------
    // Kept here and not in the loop: a process that starts again owes the same reports, counts the
    // same deaths and holds the player to the same answers.

    deaths(): readonly number[] {
        return this.data.deaths;
    }

    /** The language the bot chose to speak; null for English, or before it ever chose. */
    language(): string | null {
        return this.data.language;
    }

    saveLanguage(locale: string | null): void {
        this.data.language = locale;
        this.write();
    }

    saveDeaths(times: readonly number[]): void {
        this.data.deaths = times.slice(-MAX_DEATHS);
        this.write();
    }

    /** Where the bot last died; null before its first death. Kept by a normal launch: it is a spot of the world. */
    lastDeath(): DeathSpot | null {
        return this.data.lastDeath;
    }

    saveLastDeath(spot: DeathSpot): void {
        this.data.lastDeath = spot;
        this.write();
    }

    /** The work held after a death, waiting for the turn that decides about it; null when none is. */
    afterDeath(): readonly Task[] | null {
        return this.data.afterDeath;
    }

    saveAfterDeath(tasks: readonly Task[] | null): void {
        this.data.afterDeath = tasks ? [...tasks] : null;
        this.write();
    }

    /** True when the player was told of this search, whether they answered or not. */
    searchTold(item: string): boolean {
        return this.data.searches.some(offer => offer.item === item);
    }

    /** True when the player was told of this search and has spoken since. */
    searchAgreed(item: string): boolean {
        return this.data.searches.some(offer => offer.item === item && offer.agreed);
    }

    /**
     * The player is being told of a risk a kill of `mob` runs (a column over a fall that kills): what they say next is their
     * answer, as for a search, and kept in the same list.
     */
    offerRisk(mob: string): void {
        this.offerSearch(`risk:${mob}`);
    }

    /** The player was told of a risk a kill of `mob` runs, and has spoken since. */
    riskAgreed(mob: string): boolean {
        return this.searchAgreed(`risk:${mob}`);
    }

    /** The player was told of some risk, of any kill, and has spoken since: only then may a turn take one. */
    anyRiskAgreed(): boolean {
        return this.data.searches.some(offer => offer.agreed && offer.item.startsWith('risk:'));
    }

    /** The player is being told of this search: what they say next is their answer. Told once, it stays so. */
    offerSearch(item: string): void {
        if (this.data.searches.some(offer => offer.item === item)) return;
        this.data.searches = [...this.data.searches, { item, agreed: false }].slice(-MAX_SEARCHES);
        this.write();
    }

    /** A player spoke: every search they were told of before is one they have now answered. */
    playerSpoke(): void {
        if (this.data.searches.every(offer => offer.agreed)) return;
        this.data.searches = this.data.searches.map(offer => ({ ...offer, agreed: true }));
        this.write();
    }

    unreported(): readonly TaskReport[] {
        return this.data.unreported;
    }

    saveUnreported(reports: readonly TaskReport[]): void {
        // Nothing owed before or after: said at every answer, it is not worth a write.
        if (reports.length === 0 && this.data.unreported.length === 0) return;
        this.data.unreported = reports.slice(-MAX_UNREPORTED);
        this.write();
    }

    /**
     * A normal launch: the queue and the conversation of the last run are dropped, and with them
     * what only made sense inside them, the reports owed and the searches offered. Deaths stay:
     * they count by the clock.
     */
    startAfresh(): void {
        // A post kept is a standing order (a machine kept running): the player finds the bot at it the next day, as they would a
        // friend told to mind the farm. Following or guarding someone ends with the session.
        const { stance } = this.data.executor;
        this.data.executor = { queue: [], stance: stance.kind === 'stay' && stance.at ? stance : { kind: 'free' } };
        this.data.searches = [];
        this.data.unreported = [];
        this.data.aside = [];
        this.data.afterDeath = null;
        this.write();
    }

    // ---- tasks put aside -----------------------------------------------------------

    /** Numbers the tasks that have none yet, from the counter kept here so that a restart never gives a number twice. */
    numbered(tasks: readonly Task[]): Task[] {
        if (tasks.every(task => task.id !== undefined)) return [...tasks];
        const result = tasks.map(task => (task.id !== undefined ? task : { ...task, id: ++this.data.tasks }));
        this.write();
        return result;
    }

    aside(): readonly AsideEntry[] {
        return this.data.aside;
    }

    /** Puts tasks aside, ahead of those already there; a task put aside twice is kept once, as it stands now. */
    putAside(entries: readonly AsideEntry[]): void {
        if (entries.length === 0) return;
        const ids = new Set(entries.map(entry => entry.task.id));
        this.data.aside = [...entries, ...this.data.aside.filter(entry => !ids.has(entry.task.id))].slice(0, MAX_ASIDE);
        this.write();
    }

    /** Takes off the list the tasks that were queued again. */
    takeBack(ids: ReadonlySet<number>): void {
        const left = this.data.aside.filter(entry => entry.task.id === undefined || !ids.has(entry.task.id));
        if (left.length === this.data.aside.length) return;
        this.data.aside = left;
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
