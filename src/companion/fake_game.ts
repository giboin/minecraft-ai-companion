// Test double for the game: no Minecraft server, just the state the companion observes.
import { createGameData } from './game_data.ts';
import type { PlannedCell } from './shapes.ts';
import type { BlockName, ItemName, Position, SkillOutcome, Skills, WorldView } from './types.ts';

export const data = createGameData('1.21.1');
const ok: SkillOutcome = { interrupted: false, log: '' };

/** A world reduced to what the executor can observe: an inventory, blocks in sight, a player, a chest. */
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

    mine(blocks: readonly BlockName[], _item: ItemName, count: number) {
        const block = blocks.find(b => this.visible.has(b));
        const drop = data.itemNames().find(item => data.blockSources(item).some(s => s.block === block));
        return this.attempt(`mine ${drop}`, () => {
            if (drop) this.add(drop, count);
        });
    }

    hunt(mobs: readonly string[], item: ItemName, count: number) {
        return this.attempt(`hunt ${item}`, () => {
            if (mobs.some(mob => this.mobs.has(mob))) this.add(item, count);
        });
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
                    if (cell.block === 'torch') this.brightness = 14;
                    if (cell.block === 'crafting_table' || cell.block === 'furnace') this.visible.add(cell.block);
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

    store(item: ItemName, count: number) {
        return this.attempt(`store ${item}`, () => {
            if (!this.chest) return;
            this.add(item, -count);
            this.chest[item] = (this.chest[item] ?? 0) + count;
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
    stay() {
        return this.hold('stay');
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
    surroundings() {
        return { nearbyBlocks: this.visible, stations: this.visible, nearbyMobs: this.mobs };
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
                } else if (tool === 'water_bucket') {
                    this.add('water_bucket', -1);
                    this.visible.add('obsidian');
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
            }
        });
    }
    useOnEntity(tool: ItemName, kind: string, item: ItemName, count: number) {
        return this.attempt(`use ${tool} on ${kind}`, () => {
            if (this.inv[tool] && this.mobs.has(kind)) this.add(item, count);
        });
    }
    consume(item: ItemName) {
        return this.attempt(`eat ${item}`, () => {
            if (!this.inv[item]) return;
            this.add(item, -1);
            this.hunger = Math.min(20, this.hunger + 8);
        });
    }
    surface() {
        return this.attempt('surface', () => {
            this.air = 20;
        });
    }
    /** Hostile mobs around; fighting or fleeing gets rid of them. */
    monsters: { id: number; kind: string; position: Position }[] = [];
    threats() {
        return this.monsters;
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
    chestNearby() {
        return this.chest !== null;
    }
    vitals() {
        return { health: this.health, food: this.hunger, air: this.air, night: false };
    }
}
