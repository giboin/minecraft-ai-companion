// Test double for the game: no Minecraft server, just the state the companion observes.
import { knowledgeOf } from './engine/knowledge.ts';
import { levelOf, pointsAt } from './engine/model.ts';
import { cropKind } from './crops.ts';
import { inBiome } from './scarce.ts';
import { createGameData } from './game_data.ts';
import versions from '../mindcraft/game_versions.json' with { type: 'json' };
import type { PlannedCell } from './shapes.ts';
import type { Facing } from './room.ts';
import { itemsOf, mayTake, withOpened, withPlaced } from './chests.ts';
import type { ContainerHooks } from './compositions/guard_store.ts';
import type { AccessRule, BlockName, ContainerRecord, EnchantChoice, EyeSight, ContainerSeen, Containers, ItemName, Position, SkillOutcome, Skills, Stump, SummonShape, WorldView } from './types.ts';
import { mapTo } from './charts.ts';
import { BREWING_FUEL, BREWING_STAND, BREWS } from './potions.ts';

// The oldest version of the game the bot plays (game_versions.json): what it is tested on.
export const data = createGameData(versions.oldest);
const ok: SkillOutcome = { interrupted: false, log: '' };

/** What the bot knows of its containers, kept in memory only: the same rules as the real ones (chests.ts). */
export class FakeContainers implements Containers {
    records: ContainerRecord[] = [];
    ender: Record<string, number> = {};
    rules: AccessRule[] = [];
    /** The blocks the bot put down itself, "x,y,z": what a closed setting still lets it take from. */
    own = new Set<string>();

    private readonly open: boolean;
    constructor(open = true) {
        this.open = open;
    }

    containers(dimension: string) {
        return this.records.filter(record => record.dimension === dimension).map(record => ({ ...record, items: itemsOf(record, this.ender) }));
    }
    opened(seen: ContainerSeen) {
        if (seen.block === 'ender_chest') this.ender = { ...seen.items };
        this.records = withOpened(this.records, seen, new Date().toISOString());
    }
    placed(block: string, at: Position, dimension: string) {
        this.records = withPlaced(this.records, block, at, dimension);
    }
    gone(at: Position, dimension: string) {
        this.records = this.records.filter(record => !(record.dimension === dimension && record.at.x === at.x && record.at.y === at.y && record.at.z === at.z));
    }
    mayTake(container: { block: string; at: Position; dimension: string }, item: string) {
        return mayTake(this.rules, this.open, this.own, container, item);
    }
    addRule(rule: AccessRule) {
        this.rules.push(rule);
    }
}

/** A world reduced to what the executor can observe: an inventory, blocks in sight, a player, a chest. */
/** What bone meal makes of a block, in this world reduced to what the engine sees. */
const BONE_MEALED: Readonly<Record<string, string>> = {
    'crimson_fungus:ripe': 'crimson_stem',
    'warped_fungus:ripe': 'warped_stem',
    crimson_nylium: 'crimson_fungus:ripe',
    warped_nylium: 'warped_fungus:ripe',
};

export class FakeGame implements Skills, WorldView {
    inv: Record<ItemName, number> = {};
    visible = new Set<BlockName>();
    /** Blocks that come in sight after that many exploration hops. */
    hidden = new Map<BlockName, number>();
    hops = 0;
    /** Animals in sight, and those that come in sight after that many exploration hops. */
    mobs = new Set<string>();
    hiddenMobs = new Map<string, number>();
    player: { name: string; distance: number } | null = { name: 'louis', distance: 30 };
    chest: Record<ItemName, number> | null = null;
    /** Containers away from the bot, by "x,y,z": the block, and what they hold. */
    vaults = new Map<string, { block: string; items: Record<ItemName, number> }>();
    /** Where the gestures tell what they find in the containers they open (the memory, in the real game). */
    hooks: ContainerHooks | null = null;
    given: Record<ItemName, number> = {};
    here: Position = { x: 0, y: 64, z: 0 };
    calls: string[] = [];
    /** Gestures listed here are interrupted once, as a fight would do. */
    interruptOnce = new Set<string>();
    /** Gestures listed here do nothing. */
    broken = new Set<string>();
    /** When false, tossed items are left on the ground: the player does not pick them up. */
    playerCatches = true;
    /** When set, the bot stands on the ground in the open: everything from this height up is air. */
    groundLevel: number | null = null;
    private isOpen(position: Position): boolean {
        // The bot never stands walled in on all sides: there is room for a crafting table to its south.
        const beside = position.x === this.here.x && position.z === this.here.z + 1 && (position.y === this.here.y || position.y === this.here.y + 1);
        return beside || this.dug.has(`${position.x},${position.y},${position.z}`) || (this.groundLevel !== null && position.y >= this.groundLevel);
    }
    /** Blocks already dug out; everything else is solid rock. */
    dug = new Set<string>();
    /** How many blocks one dig gesture clears, and whether lava is in the way. */
    digPerGesture = Infinity;
    lavaAhead = false;
    way: 'north' | 'south' | 'east' | 'west' = 'north';
    /** Where the player stands, and where the nearest block asked for is. */
    playerAt: Position = { x: 30, y: 64, z: 30 };
    nearestBlockAt: Position = { x: -20, y: 66, z: 12 };
    private releaseStance: (() => void) | null = null;

    private attempt(name: string, effect: () => void): Promise<SkillOutcome> {
        this.calls.push(name);
        if (this.interruptOnce.delete(name)) return Promise.resolve({ interrupted: true, log: '' });
        if (!this.broken.has(name)) effect();
        return Promise.resolve(ok);
    }

    private add(item: ItemName, count: number): void {
        this.inv[item] = (this.inv[item] ?? 0) + count;
        if (this.inv[item] === 0) delete this.inv[item];
    }

    /** Where the tree a log is taken from stands, for whoever asks to be told of trees felled. */
    stump: Position = { x: 3, y: 64, z: 3 };
    logsPerTree = 5;

    /** Experience points, and the enchanted items carried, by kind. Mining an ore that gives experience gives this much per item. */
    xp = 0;
    enchants: Record<ItemName, number> = {};
    xpPerItem = 1;
    /** The level the table asks for, when it asks for more than is held. */
    tableAsks = 0;
    experience() {
        return this.xp;
    }
    enchanted() {
        return { ...this.enchants };
    }
    /** Bookshelves round the enchanting table in sight; null without one. */
    shelves = 0;
    /** With no table in sight, where bookshelves already stand round a cell a table would go in. */
    libraryAt: Position | null = null;
    library() {
        return this.visible.has('enchanting_table') ? null : this.libraryAt;
    }
    bookshelves() {
        return this.visible.has('enchanting_table') || this.libraryAt ? this.shelves : null;
    }
    /** What the last enchanting was asked to choose. */
    choice: EnchantChoice | null = null;
    enchant(item: ItemName, choice: EnchantChoice) {
        this.choice = choice;
        const level = levelOf(this.xp);
        if (this.tableAsks > level) {
            this.calls.push(`enchant ${item}`);
            return Promise.resolve({ ...ok, asked: this.tableAsks });
        }
        return this.attempt(`enchant ${item}`, () => {
            if (!this.visible.has('enchanting_table') || (this.inv.lapis_lazuli ?? 0) < 1 || level < 1) return;
            if ((this.inv[item] ?? 0) <= (this.enchants[item] ?? 0)) return;
            const paid = Math.min(choice.spend, level, this.inv.lapis_lazuli ?? 0);
            this.add('lapis_lazuli', -paid);
            this.xp = pointsAt(level - paid);
            this.tableAsks = 0;
            const into = item === 'book' ? 'enchanted_book' : item;
            if (item === 'book') {
                this.add('book', -1);
                this.add('enchanted_book', 1);
            }
            this.enchants[into] = (this.enchants[into] ?? 0) + 1;
            // The piece carried takes the enchantment wanted most (unbreaking, none being), at level 3.
            const name = choice.want[0] ?? 'unbreaking';
            const piece = this.gearList.find(candidate => candidate.item === into && candidate.enchantments.length === 0);
            if (piece) {
                piece.enchantments.push(name);
                piece.levels = { [name]: 3 };
            }
            // What the gesture turned the offers over with comes out enchanted as well.
            if (this.rerollsMade > 0) this.gearList.push({ item: 'enchanted_book', enchantments: ['protection'], wear: 0 });
        });
    }

    /** Experience a stay at an xp farm gives; nothing coming down it when 0. */
    farmGives = Infinity;
    grind(at: Position, level: number) {
        this.calls.push(`grind ${at.x},${at.y},${at.z}`);
        if (this.farmGives === 0) return Promise.resolve({ ...ok, code: 'idle' as const });
        this.here = { ...at };
        this.xp = Math.max(this.xp, Math.min(pointsAt(level), this.xp + this.farmGives));
        return Promise.resolve(ok);
    }

    /** What is carried that an anvil works on: each piece's enchantments and wear. */
    gearList: { item: ItemName; enchantments: string[]; levels?: Record<string, number>; wear: number }[] = [];
    /** Books the table gesture enchants to turn its offers over, each time it is asked. */
    rerollsMade = 0;
    gear() {
        return this.gearList.map(piece => ({ ...piece, enchantments: [...piece.enchantments], ...(piece.levels ? { levels: { ...piece.levels } } : {}) }));
    }
    /** The levels the anvil asks for a work. */
    anvilAsks = 1;
    anvil(item: ItemName, other: ItemName, enchantments: readonly string[]) {
        const level = levelOf(this.xp);
        const anvil = this.visible.has('anvil');
        if (anvil && this.anvilAsks > level && (this.inv[item] ?? 0) > 0) {
            this.calls.push(`anvil ${item} ${other}`);
            return Promise.resolve({ ...ok, asked: this.anvilAsks });
        }
        let worked = false;
        return this.attempt(`anvil ${item} ${other}`, () => {
            if (!anvil || (this.inv[item] ?? 0) < (other === item ? 2 : 1) || (this.inv[other] ?? 0) < 1) return;
            const book = other === 'enchanted_book' ? this.gearList.findIndex(piece => piece.item === other && enchantments.every(name => piece.enchantments.includes(name))) : -1;
            if (other === 'enchanted_book' && book < 0) return;
            const piece = this.gearList.find(candidate => candidate.item === item);
            const given = book >= 0 ? this.gearList.splice(book, 1)[0]!.enchantments : [];
            if (piece) {
                piece.enchantments.push(...given);
                if (other !== 'enchanted_book') piece.wear = 0;
            }
            this.add(other, -1);
            this.xp = pointsAt(level - this.anvilAsks);
            worked = true;
        }).then(outcome => (worked ? { ...outcome, worked } : outcome));
    }

    /** The enchantments a grindstone leaves on. */
    curses: readonly string[] = ['binding_curse', 'vanishing_curse'];
    grindstone(item: ItemName) {
        let worked = false;
        return this.attempt(`grindstone ${item}`, () => {
            const piece = this.gearList.find(candidate => candidate.item === item && candidate.enchantments.some(name => !this.curses.includes(name)));
            if (!this.visible.has('grindstone') || !piece || (this.inv[item] ?? 0) < 1) return;
            piece.enchantments = piece.enchantments.filter(name => this.curses.includes(name));
            delete piece.levels;
            worked = true;
        }).then(outcome => (worked ? { ...outcome, worked } : outcome));
    }

    smith(template: ItemName, base: ItemName, addition: ItemName, count: number) {
        return this.attempt(`smith ${base} with ${addition}`, () => {
            if (!this.visible.has('smithing_table')) return;
            for (let done = 0; done < count; done++) {
                if ([template, base, addition].some(item => (this.inv[item] ?? 0) < 1)) return;
                for (const item of [template, base, addition]) this.add(item, -1);
                const gives = base.replace(/^diamond_/, 'netherite_');
                this.add(gives, 1);
                // What the base bore stays on the upgrade.
                const piece = this.gearList.find(candidate => candidate.item === base);
                if (piece) piece.item = gives;
            }
        });
    }

    mine(blocks: readonly BlockName[], asked: ItemName, count: number, felled?: (stump: Stump) => void) {
        const sapling = asked.replace(/_log$/, '_sapling');
        if (felled && sapling !== asked) felled({ feet: [this.stump], sapling });
        // A whole tree comes down, whatever was asked for.
        if (felled && sapling !== asked) count = Math.max(count, this.logsPerTree);
        const block = blocks.find(b => this.visible.has(b));
        // A ripe crop gives what it gives; what the engine knows the block to give, by luck too (a
        // sapling from leaves), is given when asked for; anything else is looked up in the game data.
        const known = knowledgeOf(data).drops.some(drop => drop.block === block && drop.item === asked);
        const drop = cropKind(block ?? '')?.crop.gives ?? (known ? asked : data.itemNames().find(item => data.blockSources(item).some(s => s.block === block)));
        return this.attempt(`mine ${drop}`, () => {
            if (drop) this.add(drop, count);
            if (block && knowledgeOf(data).experience[block]) this.xp += this.xpPerItem * count;
        });
    }

    hunt(mobs: readonly string[], item: ItemName, count: number) {
        return this.attempt(`hunt ${item}`, () => {
            if (mobs.some(mob => this.mobs.has(mob))) this.add(item, count);
        });
    }

    /** What a kill finds: the creatures in sight die, as many as asked, and are no longer seen. */
    slain: string[] = [];
    slay(mob: string, count: number): Promise<SkillOutcome> {
        this.calls.push(`slay ${mob}`);
        if (this.interruptOnce.delete(`slay ${mob}`)) return Promise.resolve({ interrupted: true, log: '' });
        if (!this.mobs.has(mob)) return Promise.resolve({ ...ok, killed: 0 });
        this.mobs.delete(mob);
        this.slain.push(mob);
        return Promise.resolve({ ...ok, killed: count });
    }

    /** What a taming finds: the creatures in sight take to the bot, and the saddle (and chest) carried goes on them. */
    tame(mob: string, count: number, chest: boolean): Promise<SkillOutcome> {
        this.calls.push(`tame ${mob}`);
        if (!this.mobs.has(mob)) return Promise.resolve({ ...ok, tamed: 0 });
        const tamed = Math.min(count, this.inv.saddle ?? count);
        if (this.inv.saddle !== undefined) this.add('saddle', -tamed);
        if (chest && this.inv.chest !== undefined) this.add('chest', -tamed);
        return Promise.resolve({ ...ok, tamed });
    }

    /** The bot's own pets, by kind, and whether each sits. */
    ownPets: { mob: string; sitting: boolean }[] = [];
    pets() {
        return this.ownPets;
    }
    orderPets(mob: string | null, sit: boolean, _player: string | null): Promise<SkillOutcome> {
        this.calls.push(`${sit ? 'sit' : 'stand'} ${mob ?? 'pets'}`);
        const mine = this.ownPets.filter(pet => mob === null || pet.mob === mob);
        if (mine.length === 0) return Promise.resolve({ ...ok, code: 'not_found' });
        for (const pet of mine) pet.sitting = sit;
        return Promise.resolve(ok);
    }

    craft(item: ItemName, times: number) {
        return this.attempt(`craft ${item}`, () => {
            const recipe = data
                .recipes(item)
                .find(r => Object.entries(r.ingredients).every(([name, n]) => (this.inv[name] ?? 0) >= n * times));
            if (!recipe) return;
            if (recipe.needsTable && !this.visible.has('crafting_table')) return;
            for (const [name, n] of Object.entries(recipe.ingredients)) this.add(name, -n * times);
            this.add(item, recipe.resultCount * times);
        });
    }

    smelt(input: ItemName, count: number, fuel: ItemName) {
        const output = data.itemNames().find(item => data.smeltInputs(item).includes(input));
        return this.attempt(`smelt ${input}`, () => {
            // The furnace burns the fuel it was told to, and needs enough of it.
            const burnt = Math.ceil(count / (fuel === 'coal' || fuel === 'charcoal' ? 8 : 1.5));
            if (!output || !this.visible.has('furnace') || (this.inv[input] ?? 0) < count || (this.inv[fuel] ?? 0) < burnt) return;
            this.add(fuel, -burnt);
            this.add(input, -count);
            this.add(output, count);
        });
    }

    brew(from: ItemName, steps: readonly ItemName[], count: number) {
        return this.attempt(`brew ${from} ${steps.join(' ')}`, () => {
            if (!this.visible.has(BREWING_STAND) || (this.inv[from] ?? 0) < count) return;
            // The stand put down by the bot has no fuel: the first brewing burns a powder.
            if (!this.fuelled) {
                if ((this.inv[BREWING_FUEL] ?? 0) < 1) return;
                this.add(BREWING_FUEL, -1);
                this.fuelled = true;
            }
            let bottles = from;
            for (const ingredient of steps) {
                const into = BREWS.find(entry => entry.from === bottles && entry.with === ingredient)?.gives;
                if (!into || (this.inv[ingredient] ?? 0) < 1) break;
                this.add(ingredient, -1);
                this.add(bottles, -count);
                this.add(into, count);
                bottles = into;
            }
        });
    }
    /** Whether the brewing stand has fuel. */
    fuelled = false;

    collect(block: BlockName) {
        return this.attempt(`collect ${block}`, () => {
            for (const [key, placed] of this.placed) {
                if (placed !== block) continue;
                this.placed.delete(key);
                this.visible.delete(block);
                this.add(block, 1);
                return;
            }
        });
    }

    tunnel() {
        return this.attempt('tunnel', () => {
            this.hops++;
            for (const [block, after] of this.hidden) if (this.hops >= after) this.visible.add(block);
        });
    }

    explore() {
        return this.attempt('explore', () => {
            this.hops++;
            for (const [block, after] of this.hidden) if (this.hops >= after) this.visible.add(block);
            for (const [mob, after] of this.hiddenMobs) if (this.hops >= after) this.mobs.add(mob);
        });
    }

    /** Blocks placed by build gestures, by position; and the enclosed space the bot would perceive. */
    placed = new Map<string, string>();
    perceived: Position[] | null = [];

    build(cells: readonly PlannedCell[]) {
        if (this.lavaAhead && cells.some(cell => cell.block === 'air')) {
            this.calls.push('build');
            return Promise.resolve({ interrupted: false, log: 'lava', code: 'hazard' as const });
        }
        return this.attempt('build', () => {
            let left = this.digPerGesture;
            for (const cell of cells) {
                const key = `${cell.x},${cell.y},${cell.z}`;
                if (cell.block === 'air') {
                    if (!Object.keys(this.inv).some(item => item.endsWith('_pickaxe'))) return;
                    if (this.dug.has(key) && !this.placed.has(key)) continue;
                    if (left-- <= 0) return;
                    this.dug.add(key);
                    this.placed.delete(key);
                } else {
                    // Put down with an item of another name when the plan says so (seeds for wheat).
                    const item = cell.with ?? cell.block;
                    if ((this.inv[item] ?? 0) === 0) return;
                    this.add(item, -1);
                    this.placed.set(key, cell.block);
                    // Put down as the plan says: the hands see to the state (bricks/blocks.ts).
                    this.states.set(key, { ...(cell.facing ? { facing: cell.facing } : {}), ...cell.state });
                    if (cell.block === 'torch') this.brightness = 14;
                    if (['crafting_table', 'furnace', 'enchanting_table', 'anvil', 'grindstone', BREWING_STAND, 'smithing_table'].includes(cell.block)) this.visible.add(cell.block);
                    if (!data.isWalkThrough(cell.block)) this.dug.delete(key);
                }
            }
        });
    }

    openSpace() {
        return this.perceived;
    }

    give(player: string, item: ItemName, count: number) {
        if (!this.playerCatches) {
            this.calls.push(`give ${item}`);
            this.add(item, -count);
            return Promise.resolve({ interrupted: false, log: 'never received', code: 'not_received' as const });
        }
        return this.attempt(`give ${item}`, () => {
            this.add(item, -count);
            this.given[item] = (this.given[item] ?? 0) + count;
        });
    }

    store(item: ItemName, count: number, at: Position | null = null, only = false) {
        return this.attempt(`store ${item}`, () => {
            const vault = at ? this.vaults.get(`${at.x},${at.y},${at.z}`) : undefined;
            if (at && vault) {
                this.here = at;
                this.add(item, -count);
                vault.items[item] = (vault.items[item] ?? 0) + count;
                this.hooks?.seen({ block: vault.block, at, dimension: 'overworld', items: { ...vault.items } });
                return;
            }
            if (!this.chest || only) return;
            this.add(item, -count);
            this.chest[item] = (this.chest[item] ?? 0) + count;
        });
    }

    gather(item: ItemName, count: number) {
        return this.attempt(`gather ${item}`, () => {
            const picked = Math.min(count, this.lyingItems[item] ?? 0);
            this.add(item, picked);
            this.lyingItems[item] = (this.lyingItems[item] ?? 0) - picked;
        });
    }

    take(item: ItemName | null, count: number, at: Position, told = false) {
        return this.attempt(`take ${item ?? 'a look'}`, () => {
            const vault = this.vaults.get(`${at.x},${at.y},${at.z}`);
            if (!vault) {
                this.hooks?.gone(at, 'overworld');
                return;
            }
            if (item !== null && !told && this.hooks && !this.hooks.may({ block: vault.block, at, dimension: 'overworld' }, item)) return;
            this.here = at;
            if (item !== null) {
                const taken = Math.min(count, vault.items[item] ?? 0);
                this.add(item, taken);
                if (taken > 0) vault.items[item] = (vault.items[item] ?? 0) - taken;
            }
            this.hooks?.seen({ block: vault.block, at, dimension: 'overworld', items: { ...vault.items } });
        });
    }

    /** How far one leg of a walk to a column takes the bot: a world that is loaded no further than that. */
    columnLeg = Infinity;
    goToColumn(x: number, z: number, within: number) {
        return this.attempt('goToColumn', () => {
            const left = Math.hypot(x - this.here.x, z - this.here.z);
            if (left <= within) return;
            const step = Math.min(left - within, this.columnLeg);
            this.here = { x: this.here.x + ((x - this.here.x) / left) * step, y: this.here.y, z: this.here.z + ((z - this.here.z) / left) * step };
        });
    }

    /** A gateway of the End, a pearl thrown in: from the main island out a thousand blocks, or back to the middle. */
    crossVoid() {
        return this.attempt('crossVoid', () => {
            if ((this.inv.ender_pearl ?? 0) < 1) return;
            this.add('ender_pearl', -1);
            const out = Math.hypot(this.here.x, this.here.z) < 600;
            this.here = out ? { x: 1100, y: 60, z: 0 } : { x: 100, y: 64, z: 0 };
        });
    }

    goToPlayer() {
        return this.attempt('goToPlayer', () => {
            if (this.player) this.player.distance = 2;
        });
    }

    goTo(position: Position) {
        return this.attempt('goTo', () => {
            this.here = position;
        });
    }

    private hold(name: string): Promise<SkillOutcome> {
        this.calls.push(name);
        return new Promise(resolve => {
            this.releaseStance = () => resolve({ interrupted: true, log: '' });
        });
    }

    follow() {
        return this.hold('follow');
    }
    guard() {
        return this.hold('guard');
    }
    stay(at?: Position) {
        return this.hold(at ? `stay ${at.x} ${at.y} ${at.z}` : 'stay');
    }

    brick() {
        return this.attempt('brick', () => {});
    }

    stop() {
        this.releaseStance?.();
        this.releaseStance = null;
        return Promise.resolve();
    }

    isIdle() {
        return true;
    }

    inventory() {
        return { ...this.inv };
    }
    /** Armor put on: out of the bags, still owned. */
    wearing: Record<ItemName, number> = {};
    worn() {
        return { ...this.wearing };
    }
    brightness = 15;
    light() {
        return this.brightness;
    }
    /**
     * Animals by kind: how many grown, how many young, and how many grown ones stand at the spot
     * they were led to. The others are around the bot, wherever it is.
     */
    herds: Record<string, { adults: number; young: number; led: number }> = {};
    /** When true the animals do not take food: they bred a moment ago. */
    resting = false;
    ledTo: Position | null = null;
    creatures(mob: string, near: Position | null) {
        const herd = this.herds[mob] ?? { adults: 0, young: 0, led: 0 };
        const same = (a: Position, b: Position | null) => b !== null && a.x === b.x && a.y === b.y && a.z === b.z;
        if (near === null) return { adults: herd.adults, young: herd.young };
        // Led somewhere: the grown ones led there, and the young once bred there.
        if (same(near, this.ledTo)) return { adults: herd.led, young: same(this.here, this.ledTo) ? herd.young : 0 };
        if (same(near, this.here)) return { adults: herd.adults, young: herd.young };
        return { adults: 0, young: 0 };
    }
    breed(mob: string, foods: readonly ItemName[], pairs: number) {
        return this.attempt(`breed ${mob}`, () => {}).then(outcome => {
            const herd = this.herds[mob];
            const food = foods.find(candidate => (this.inv[candidate] ?? 0) >= 2);
            if (outcome.interrupted || !herd || !food) return outcome;
            if (this.resting) return { ...outcome, code: 'resting' as const };
            const made = Math.min(pairs, Math.floor(herd.adults / 2), Math.floor((this.inv[food] ?? 0) / 2));
            this.add(food, -2 * made);
            herd.young += made;
            return outcome;
        });
    }
    herd(mob: string, foods: readonly ItemName[], count: number, to: Position) {
        return this.attempt(`herd ${mob}`, () => {
            const herd = this.herds[mob];
            if (!herd || !foods.some(food => (this.inv[food] ?? 0) > 0)) return;
            herd.led = Math.min(count, herd.adults);
            this.ledTo = to;
        });
    }
    surroundings() {
        // Animals of a herd are in sight, as they would be around the bot.
        const herded = Object.entries(this.herds).filter(([, herd]) => herd.adults + herd.young > 0).map(([mob]) => mob);
        const nearbyMobs = herded.length > 0 ? new Set([...this.mobs, ...herded]) : this.mobs;
        return { nearbyBlocks: this.visible, stations: this.visible, nearbyMobs };
    }
    position() {
        return this.here;
    }
    distanceToPlayer(player: string) {
        return this.player?.name === player ? this.player.distance : null;
    }
    facing() {
        return this.way;
    }
    playerPosition(player: string) {
        return this.player?.name === player ? this.playerAt : null;
    }
    /** The block each player last started to break, as a test sets it. */
    hits = new Map<string, { at: Position; facing: Facing; ago: number }>();
    struck(player: string) {
        return this.hits.get(player) ?? null;
    }
    health = 20;
    air = 20;
    hunger = 20;
    /** Brick 4 as the fake world knows it: a hoe tills, a bucket fills or empties, flint and steel lights. */
    useOnBlock(tool: ItemName, target: { readonly at: Position } | { readonly kinds: readonly BlockName[] }) {
        return this.attempt(`use ${tool}`, () => {
            if (!this.inv[tool]) return;
            if ('kinds' in target) {
                if (!target.kinds.some(kind => this.visible.has(kind))) return;
                if (tool === 'bucket') {
                    this.add('bucket', -1);
                    this.add('water_bucket', 1);
                } else if (tool === 'glass_bottle') {
                    this.add('glass_bottle', -1);
                    this.add('water_bottle', 1);
                } else if (tool === 'water_bucket') {
                    this.add('water_bucket', -1);
                    this.add('bucket', 1);
                    this.visible.add('obsidian');
                } else if (tool === 'bone_meal') {
                    // A fungus grows into a huge one, nylium sprouts fungi: what the bone meal took to is seen at once.
                    this.add('bone_meal', -1);
                    const grown = target.kinds.find(kind => this.visible.has(kind))!;
                    const into = BONE_MEALED[grown];
                    if (into) this.visible.add(into);
                    // On grass, grass and what the biome grows; on moss, more moss.
                    if (grown === 'grass_block') for (const plant of ['short_grass', ...this.flowersOnGrass]) this.visible.add(plant);
                    if (grown === 'moss_block') this.counts.moss_block = (this.counts.moss_block ?? 1) + 8;
                }
                return;
            }
            const { x, y, z } = target.at;
            if (tool.endsWith('_hoe')) this.placed.set(`${x},${y},${z}`, 'farmland');
            else if (tool === 'flint_and_steel') this.placed.set(`${x},${y + 1},${z}`, 'nether_portal');
            else if (tool === 'water_bucket') {
                this.add('water_bucket', -1);
                this.add('bucket', 1);
                this.placed.set(`${x},${y + 1},${z}`, 'water');
                if (this.infiniteWater) this.fillBeside({ x, y: y + 1, z });
            }
        });
    }
    /** Whether water poured makes the cells between two sources sources too, as the game does: older tests count every pour. */
    infiniteWater = false;
    /** As the game does: an open cell with two sources beside it, over a firm block or water, becomes a source too. */
    private fillBeside(at: Position) {
        for (const queue = [at]; queue.length > 0; ) {
            const cell = queue.shift()!;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const side = { x: cell.x + dx, y: cell.y, z: cell.z + dz };
                if (this.blockAt(side) !== 'air') continue;
                const under = { ...side, y: side.y - 1 };
                if (this.solidCount([under]) === 0 && this.blockAt(under) !== 'water') continue;
                const sources = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([ex = 0, ez = 0]) => this.placed.get(`${side.x + ex},${side.y},${side.z + ez}`) === 'water');
                if (sources.length < 2) continue;
                this.placed.set(`${side.x},${side.y},${side.z}`, 'water');
                queue.push(side);
            }
        }
    }
    useOnEntity(tool: ItemName, kind: string, item: ItemName, count: number) {
        return this.attempt(`use ${tool} on ${kind}`, () => {
            if (!this.inv[tool] || !this.mobs.has(kind)) return;
            // A bucket is filled, shears are kept.
            if (tool === 'bucket') this.add(tool, -count);
            this.add(item, count);
        });
    }
    /** What one toss of a barter throws back, by creature: a pearl for each toss here, to keep the tests short. */
    barterGives: Record<string, Record<string, number>> = {};
    barter(kind: string, give: ItemName, get: ItemName, count: number) {
        return this.attempt(`barter ${give} for ${get} with ${kind}`, () => {
            const each = this.barterGives[kind]?.[get] ?? 0;
            if (!this.mobs.has(kind) || each <= 0) return;
            const tosses = Math.min(this.inv[give] ?? 0, Math.ceil(count / each));
            this.add(give, -tosses);
            this.add(get, tosses * each);
        });
    }
    /** A villager pays one emerald for `price` of the item (a farmer's wheat). */
    villagerPrice: Record<string, number> = { wheat: 20 };
    /** What the villagers in sight sell, by their trade: the emeralds, and how many come of one trade. */
    villagerSells: Record<string, Record<string, readonly [number, number]>> = {};
    /** The enchanted books the villagers in sight offer, by their trade: what each bears, and its price in emeralds (and a book). */
    villagerBooks: Record<string, { bearing: string[]; price: number }[]> = {};
    trade(kind: string, give: ItemName, get: ItemName, count: number, bearing: readonly string[] = []) {
        if (bearing.length > 0) {
            const book = this.villagerBooks[kind]?.find(offer => bearing.every(name => offer.bearing.includes(name)));
            const short = book && (this.inv[give] ?? 0) < book.price;
            return this.attempt(`trade ${give} for ${get} bearing ${bearing.join('+')} with ${kind}`, () => {
                if (!this.mobs.has(kind) || !book || short || !this.inv.book) return;
                this.add(give, -book.price);
                this.add('book', -1);
                this.add(get, 1);
                this.gearList.push({ item: get, enchantments: [...book.bearing], wear: 0 });
            }).then(outcome => (!this.mobs.has(kind) || outcome.interrupted ? outcome : !book ? { ...outcome, code: 'not_sold' as const } : short ? { ...outcome, asked: book.price } : outcome));
        }
        const offer = this.villagerSells[kind]?.[get];
        return this.attempt(`trade ${give} for ${get} with ${kind}`, () => {
            if (!this.mobs.has(kind)) return;
            if (offer) {
                const [price, many] = offer;
                const times = Math.min(Math.ceil(count / many), Math.floor((this.inv[give] ?? 0) / price));
                this.add(give, -times * price);
                this.add(get, times * many);
                return;
            }
            const price = this.villagerPrice[give];
            if (!price || get !== 'emerald') return;
            const times = Math.min(count, Math.floor((this.inv[give] ?? 0) / price));
            this.add(give, -times * price);
            this.add(get, times);
        }).then(outcome => (get !== 'emerald' && !offer && this.mobs.has(kind) && !outcome.interrupted ? { ...outcome, code: 'not_sold' as const } : outcome));
    }
    /** What a cast reels in, one after the other, when water is in sight; once they are all out, what was asked each time. */
    catches: ItemName[] = [];
    /** After how many hops of exploring the water in sight is open (wide and deep enough for a treasure). */
    openWaterAfter = 0;
    fish(item: ItemName, count: number, open: boolean) {
        return this.attempt(`fish ${item}${open ? ' in open water' : ''}`, () => {
            if (!this.visible.has('water') || !this.inv.fishing_rod || (open && this.hops < this.openWaterAfter)) return;
            for (let got = 0; got < count; ) {
                const caught = this.catches.shift() ?? item;
                this.add(caught, 1);
                if (caught === item) got++;
            }
        });
    }
    /** Foods the game will not let the bot eat here (a cake with no room to put it down). */
    uneatable = new Set<string>();
    consume(item: ItemName) {
        return this.attempt(`eat ${item}`, () => {
            if (!this.inv[item] || this.uneatable.has(item)) return;
            this.add(item, -1);
            this.hunger = Math.min(20, this.hunger + 8);
        });
    }
    surface() {
        return this.attempt('surface', () => {
            this.air = 20;
        });
    }
    /** Empty slots of the bags: each kind carried takes one. */
    slots = 36;
    freeSlots() {
        return this.slots - Object.values(this.inv).filter(n => n > 0).length;
    }
    discard(item: ItemName, count: number) {
        return this.attempt(`discard ${item}`, () => {
            this.add(item, -Math.min(count, this.inv[item] ?? 0));
        });
    }
    wear(item: ItemName, _slot: string) {
        return this.attempt(`wear ${item}`, () => {
            if (!this.inv[item]) return;
            this.add(item, -1);
            this.wearing[item] = 1;
        });
    }
    /** The world on the other side of the portal, and the one a portal leads to. */
    crossesTo: Record<string, string> = { overworld: 'the_nether', the_nether: 'overworld' };
    cross(portal: Position) {
        return this.attempt('cross', () => {
            // The End portal sends whoever steps in it to the End, once every frame has its eye.
            const end = this.frames.length === 12 && this.frames.every(frame => frame.eye && Math.hypot(frame.at.x - portal.x, frame.at.z - portal.z) <= 3);
            this.dimension = end ? 'the_end' : (this.crossesTo[this.dimension] ?? this.dimension);
        });
    }
    /**
     * Where the nearest stronghold really is, for an eye of ender thrown: it flies twelve blocks towards it, or onto it from
     * nearer, and breaks one throw in `eyeBreaksEvery` (0: never).
     */
    strongholdTrue: { x: number; z: number } | null = null;
    eyeBreaksEvery = 0;
    eyesThrown = 0;
    sightEye() {
        let sight: EyeSight | undefined;
        return this.attempt('throw ender_eye', () => {
            if (!this.inv.ender_eye || !this.strongholdTrue) return;
            const from = { ...this.here };
            const dx = this.strongholdTrue.x - from.x;
            const dz = this.strongholdTrue.z - from.z;
            const away = Math.hypot(dx, dz);
            const over = away < 12;
            const toward = away === 0 ? { x: 0, z: 0 } : { x: dx / away, z: dz / away };
            const flown = over ? away : 12;
            const broke = this.eyeBreaksEvery > 0 && ++this.eyesThrown % this.eyeBreaksEvery === 0;
            if (broke) this.add('ender_eye', -1);
            sight = { from, toward, end: { x: Math.floor(from.x + toward.x * flown), y: from.y + 8, z: Math.floor(from.z + toward.z * flown) }, over, kept: !broke };
        }).then(outcome => (sight ? { ...outcome, sight } : outcome));
    }
    /** The frames of an End portal, once the bot is close enough to them: they are told within `framesSeenWithin` blocks. */
    frames: { at: Position; eye: boolean }[] = [];
    framesSeenWithin = 160;
    endFrames(range: number) {
        const away = (at: Position) => Math.hypot(at.x - this.here.x, at.y - this.here.y, at.z - this.here.z);
        return this.frames.filter(frame => away(frame.at) <= Math.min(range, this.framesSeenWithin)).sort((a, b) => away(a.at) - away(b.at));
    }
    /** Lays out the twelve frames of an End portal round `middle`, the first `eyes` of them with an eye. */
    endPortalAt(middle: Position, eyes: number): void {
        const ring = [-1, 0, 1].flatMap(d => [{ x: 2, z: d }, { x: -2, z: d }, { x: d, z: 2 }, { x: d, z: -2 }]);
        this.frames = ring.map((offset, index) => ({ at: { x: middle.x + offset.x, y: middle.y, z: middle.z + offset.z }, eye: index < eyes }));
    }
    /** A raid on in the village, with its raiders: none by default. */
    raidOn: { readonly raiders: readonly { readonly kind: string; readonly distance: number }[] } | null = null;
    raid(_range: number) {
        return this.raidOn;
    }
    /** What a raid does: the bottle drunk among villagers, the totem its evoker drops. */
    callRaid(raids: number) {
        return this.attempt('raid', () => {
            const drunk = raids - (this.raidOn ? 1 : 0);
            if ((!this.raidOn && !this.mobs.has('villager')) || (this.inv.ominous_bottle ?? 0) < drunk) return;
            if (drunk > 0) this.add('ominous_bottle', -drunk);
            this.raidOn = null;
            this.add('totem_of_undying', raids);
        });
    }
    /** The bad omen or the trial omen borne, or an ominous spawner about: none by default. */
    omenOn = false;
    omen() {
        return this.omenOn;
    }
    /** What ominous trial chambers give: the bottle drunk unless the omen is on, the spawners in sight beaten, the item got. */
    trial(item: string, count: number) {
        return this.attempt('trial', () => {
            if (!this.visible.has('trial_spawner') || (!this.omenOn && (this.inv.ominous_bottle ?? 0) < 1)) return;
            if (!this.omenOn) this.add('ominous_bottle', -1);
            this.omenOn = true;
            this.add(item, count);
        });
    }
    /** Whether the dragon still lives in the End: its breath only comes while it does. */
    dragonAlive = true;
    /** What bottles filled in the dragon's breath give: in the End while it lives, a glass bottle each. */
    bottle(item: string, count: number) {
        return this.attempt('bottle', () => {
            if (this.dimension !== 'the_end' || !this.dragonAlive || (this.inv.glass_bottle ?? 0) < count) return;
            this.add('glass_bottle', -count);
            this.add(item, count);
        });
    }
    /** What a creature let kill animals gives: with it and one of them in sight, what was asked for, and the creature is gone. */
    loose(item: string, count: number, mob: string, victims: readonly string[]) {
        return this.attempt(`loose ${mob}`, () => {
            if (!this.mobs.has(mob) || !victims.some(victim => this.mobs.has(victim))) return;
            // Fought to its death.
            this.mobs.delete(mob);
            this.monsters = this.monsters.filter(monster => monster.kind !== mob);
            this.add(item, count);
        });
    }
    /** What a summon does: the blocks of the shape are used up, and the creature is there to be seen. */
    summon(mob: string, shape: SummonShape) {
        return this.attempt(`summon ${mob}`, () => {
            for (const cell of shape.cells) {
                const block = cell.blocks.find(kind => (this.inv[kind] ?? 0) > 0);
                if (block === undefined) return;
                this.add(block, -1);
            }
            this.mobs.add(mob);
        });
    }
    topple(block: string, onto: string) {
        return this.attempt(`topple ${block}`, () => {
            if (!this.visible.has(block) || !this.inv[onto]) return;
            this.visible.delete(block);
            this.add(onto, -1);
            this.add(block, 1);
        });
    }
    fillFrame(_middle: Position) {
        return this.attempt('fill', () => {
            for (const frame of this.frames) {
                if (frame.eye || !this.inv.ender_eye) continue;
                frame.eye = true;
                this.add('ender_eye', -1);
            }
        });
    }
    /** What walks put up in a site: standing while its cell is not air. */
    walkPropList: Position[] = [];
    walkProps() {
        return this.walkPropList.filter(prop => this.blockAt(prop) !== 'air');
    }
    /** The rock of a site a walk dug through: open while its cell is air. */
    holes: (Position & { block: string })[] = [];
    breaches() {
        return this.holes.filter(hole => this.blockAt(hole) === 'air');
    }
    /** Spawners around: what each makes, and how many of its cells are dark. */
    spawnerList: { at: Position; mob: string | null; dark: number; lit?: number }[] = [];
    spawners(_range: number) {
        return this.spawnerList;
    }
    quell(at: Position, destroy: boolean) {
        return this.attempt(destroy ? 'break spawner' : 'light spawner', () => {
            const index = this.spawnerList.findIndex(found => found.at.x === at.x && found.at.y === at.y && found.at.z === at.z);
            const found = this.spawnerList[index];
            if (!found) return;
            if (destroy) this.spawnerList.splice(index, 1);
            else if (this.inv.torch) {
                const put = Math.min(this.inv.torch, 2);
                this.add('torch', -put);
                this.spawnerList[index] = { ...found, dark: 0, lit: (found.lit ?? 0) + put };
            }
        });
    }
    unlight(at: Position) {
        return this.attempt('unlight spawner', () => {
            const index = this.spawnerList.findIndex(found => found.at.x === at.x && found.at.y === at.y && found.at.z === at.z);
            const found = this.spawnerList[index];
            if (!found?.lit) return;
            this.add('torch', found.lit);
            this.spawnerList[index] = { ...found, lit: 0, dark: 14 };
        });
    }
    /** Players in sight lying in a bed; whether a bed is to be had, and the bot lies in one. */
    sleeperList: string[] = [];
    bedAvailable = true;
    inBed = false;
    sleepers() {
        return this.sleeperList;
    }
    asleep() {
        return this.inBed;
    }
    sleep(beside: string | null): Promise<SkillOutcome> {
        this.calls.push(`sleep${beside ? ` beside ${beside}` : ''}`);
        if (!this.bedAvailable) return Promise.resolve({ interrupted: false, log: 'No free bed around, and none carried.', code: 'not_found' });
        // The night passes: everyone gets up.
        this.sleeperList = [];
        return Promise.resolve(ok);
    }
    /** Hostile mobs around; fighting or fleeing gets rid of them. */
    monsters: { id: number; kind: string; position: Position; angry?: boolean }[] = [];
    threats() {
        // Dug in, the bot sees nothing; it still hears them.
        return this.sheltered ? [] : this.monsters;
    }
    hostiles(_range: number): number {
        // They lose interest in someone they cannot see.
        if (this.sheltered && ++this.heard > this.monstersLeaveAfter) this.monsters = [];
        // A check dug in is a second or so: on a full enough stomach, health comes back meanwhile, as in the game.
        if (this.sheltered && this.hunger >= 18) this.health = Math.min(20, this.health + 1);
        return this.monsters.length;
    }
    night = false;
    /** True once the bot has dug in. When set, digging in is not possible here. */
    sheltered = false;
    noShelter = false;
    /** How many times the bot is asked about monsters while dug in before they wander off. */
    monstersLeaveAfter = 2;
    /** How many times it was asked so far. */
    heard = 0;
    shelter() {
        return this.attempt('shelter', () => {}).then(outcome => {
            if (outcome.interrupted || this.broken.has('shelter')) return outcome;
            if (this.noShelter) return { ...outcome, code: 'unsafe' as const };
            this.sheltered = true;
            return outcome;
        });
    }
    unshelter() {
        return this.attempt('unshelter', () => {
            this.sheltered = false;
        });
    }
    /** Is there a wall to dig into near by? */
    wall = true;
    nicheNear() {
        return this.wall;
    }
    niche() {
        return this.attempt('niche', () => {}).then(outcome => {
            if (outcome.interrupted || this.broken.has('niche')) return outcome;
            this.sheltered = true;
            return outcome;
        });
    }
    leaveNiche() {
        return this.attempt('leaveNiche', () => {
            this.sheltered = false;
        });
    }
    strike(_stopBelow?: number) {
        return this.attempt('strike', () => {
            this.monsters = [];
        });
    }
    /** Fire resistance, and a place hidden from the fire. */
    fire: 'active' | 'carried' | 'none' = 'none';
    covered = false;
    fireResistance() {
        return this.fire;
    }
    coverNear() {
        return this.covered;
    }
    takeCover() {
        return this.attempt('cover', () => {}).then(outcome => (outcome.interrupted || this.broken.has('cover') ? outcome : this.covered ? { ...outcome, hidden: true } : { ...outcome, code: 'unsafe' as const }));
    }
    drinkFireResistance() {
        return this.attempt('drink', () => {
            this.fire = 'active';
        });
    }
    fight() {
        return this.attempt('fight', () => {
            this.monsters = [];
        });
    }
    flee() {
        return this.attempt('flee', () => {
            this.monsters = [];
        });
    }
    nearestBlock(blocks: readonly BlockName[]) {
        return blocks.some(block => this.visible.has(block)) ? this.nearestBlockAt : null;
    }
    /** The state of the blocks put down, by cell: what a test sets to see a block standing wrong. */
    states = new Map<string, Readonly<Record<string, string>>>();
    stateAt(position: Position) {
        return this.states.get(`${position.x},${position.y},${position.z}`) ?? {};
    }
    blockAt(position: Position) {
        const key = `${position.x},${position.y},${position.z}`;
        const placed = this.placed.get(key);
        if (placed) return placed;
        return this.isOpen(position) ? 'air' : 'stone';
    }
    solidCount(cells: readonly Position[]) {
        return cells.filter(cell => {
            const key = `${cell.x},${cell.y},${cell.z}`;
            const placed = this.placed.get(key);
            if (placed) return !data.isWalkThrough(placed);
            return !this.isOpen(cell);
        }).length;
    }
    containersAround(near: Position | null, radius: number) {
        const from = near ?? this.here;
        return [...this.vaults.entries()]
            .map(([key, vault]) => {
                const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
                return { block: vault.block, at: { x, y, z } };
            })
            .map(found => ({ ...found, away: Math.hypot(found.at.x - from.x, found.at.y - from.y, found.at.z - from.z) }))
            .filter(found => found.away <= radius)
            .sort((a, b) => a.away - b.away)
            .map(({ block, at }) => ({ block, at }));
    }
    chestNearby() {
        return this.chest !== null;
    }
    /** What lies on the ground around, by item. */
    lyingItems: Record<string, number> = {};
    lying(items: readonly ItemName[]) {
        return Object.fromEntries(items.flatMap(item => ((this.lyingItems[item] ?? 0) > 0 ? [[item, this.lyingItems[item]!]] : [])));
    }
    /** Light everywhere before any torch: 0 underground. */
    ambient = 0;
    /** As the game has it: a torch gives 14, one level lost per block walked away from it. */
    lightAt(position: Position) {
        let level = this.ambient;
        for (const [key, block] of this.placed) {
            if (block !== 'torch') continue;
            const [x, y, z] = key.split(',').map(Number) as [number, number, number];
            level = Math.max(level, 14 - Math.abs(position.x - x) - Math.abs(position.y - y) - Math.abs(position.z - z));
        }
        return level;
    }
    /** What bone meal brings up on grass here, past grass itself: the flowers of the biome, as the game picks them. */
    flowersOnGrass: string[] = [];
    /** How many blocks of a kind are in sight, for those counted; one when only seen. */
    counts: Record<string, number> = {};
    countBlocks(block: BlockName, max: number): number {
        return Math.min(max, this.counts[block] ?? (this.visible.has(block) ? 1 : 0));
    }
    /** Cells of running water, as "x,y,z". */
    running = new Set<string>();
    flowing(position: Position): boolean {
        return this.running.has(`${position.x},${position.y},${position.z}`);
    }
    /** The whole fake world is one biome, set by a test that tells places apart by it. */
    dimension = 'overworld';
    biome: string | null = 'plains';
    whereabouts() {
        // Standing within a few blocks of a spot of `biomes` is being in that biome.
        const inside = this.biomes.find(spot => Math.hypot(spot.at.x - this.here.x, spot.at.z - this.here.z) <= 24);
        return { dimension: this.dimension, biome: inside?.name ?? this.biome };
    }
    /** Where the loaded chunks hold a biome, by name, set by a test of a search that heads for one. */
    biomes: { readonly name: string; readonly at: Position }[] = [];
    biomeNear(words: readonly string[]): Position | null {
        return this.biomes.find(spot => inBiome(spot.name, words))?.at ?? null;
    }
    /** Where the explorer maps a test hands the bot lead to, by structure: read only while the map is carried. */
    charts: Record<string, { readonly x: number; readonly z: number }> = {};
    charted(structure: string): { readonly x: number; readonly z: number } | null {
        const map = mapTo(structure);
        return map && (this.inv[map] ?? 0) > 0 ? (this.charts[structure] ?? null) : null;
    }
    vitals() {
        return { health: this.health, food: this.hunger, air: this.air, night: this.night };
    }
}
