import { variantsOf } from './items.ts';
import type {
    BlockLookup,
    BlockSource,
    GameData,
    Goal,
    Inventory,
    ItemName,
    MobSource,
    PlanResult,
    Recipe,
    Step,
    Surroundings,
} from './types.ts';

type Blocked = Extract<PlanResult, { ok: false }>;

// Relative costs used to choose between ways of getting an item.
const COST_CRAFT = 1;
const COST_MINE_VISIBLE = 1;
const COST_MINE_UNSEEN = 6;
const COST_SMELT = 3;
const COST_HUNT_VISIBLE = 2;
const COST_HUNT_UNSEEN = 7;
const PARTIAL_STOCK_BONUS = 0.5;

// What the smelting skill accepts as fuel, with the number of items one unit smelts.
const FUEL_OUTPUT: readonly { readonly match: (item: ItemName) => boolean; readonly output: number }[] = [
    { match: item => item === 'coal' || item === 'charcoal', output: 8 },
    { match: item => item.endsWith('_planks') || /^(?!stripped_).*_log$/.test(item), output: 1.5 },
];

type Method =
    | { readonly kind: 'craft'; readonly recipe: Recipe; readonly cost: number }
    | { readonly kind: 'mine'; readonly source: BlockSource; readonly cost: number }
    | { readonly kind: 'hunt'; readonly source: MobSource; readonly cost: number }
    | { readonly kind: 'smelt'; readonly input: ItemName; readonly cost: number };

class Simulation {
    private readonly inv = new Map<ItemName, number>();
    private readonly reserved = new Map<ItemName, number>();
    private readonly producing = new Set<ItemName>();
    private costMemo = new Map<string, number>();
    private cycleCuts = 0;
    private readonly near: BlockLookup;
    private readonly stations: BlockLookup;
    private readonly mobs: BlockLookup;
    private readonly data: GameData;
    readonly steps: Step[] = [];

    constructor(inventory: Inventory, surroundings: Surroundings, data: GameData) {
        this.near = surroundings.nearbyBlocks;
        this.stations = surroundings.stations;
        this.mobs = surroundings.nearbyMobs;
        this.data = data;
        for (const [item, count] of Object.entries(inventory)) {
            if (count > 0) this.inv.set(item, count);
        }
    }

    // ---- inventory bookkeeping -------------------------------------------------

    private available(item: ItemName): number {
        return (this.inv.get(item) ?? 0) - (this.reserved.get(item) ?? 0);
    }

    private add(item: ItemName, count: number): void {
        this.inv.set(item, (this.inv.get(item) ?? 0) + count);
        this.costMemo.clear();
    }

    private reserve(item: ItemName, count: number): void {
        this.reserved.set(item, (this.reserved.get(item) ?? 0) + count);
        this.costMemo.clear();
    }

    private stationReady(station: 'crafting_table' | 'furnace'): boolean {
        return this.stations.has(station) || this.available(station) >= 1;
    }

    // ---- cost estimation (never mutates the inventory) ---------------------------

    private methods(item: ItemName, missing: number, stack: ReadonlySet<ItemName>): Method[] {
        const inner = new Set(stack).add(item);
        const methods: Method[] = [];

        for (const recipe of this.data.recipes(item)) {
            const times = Math.ceil(missing / recipe.resultCount);
            let cost = COST_CRAFT;
            for (const [ingredient, perCraft] of Object.entries(recipe.ingredients)) {
                cost += this.cost(ingredient, perCraft * times, inner);
                if (cost === Infinity) break;
            }
            if (cost !== Infinity && recipe.needsTable && !this.stationReady('crafting_table')) {
                cost += this.cost('crafting_table', 1, inner);
            }
            methods.push({ kind: 'craft', recipe, cost });
        }

        for (const source of this.data.blockSources(item)) {
            let cost = this.near.has(source.block) ? COST_MINE_VISIBLE : COST_MINE_UNSEEN;
            const firstTool = source.tools[0];
            if (firstTool !== undefined && !source.tools.some(tool => this.available(tool) >= 1)) {
                cost += this.cost(firstTool, 1, inner);
            }
            methods.push({ kind: 'mine', source, cost });
        }

        for (const source of this.data.mobSources(item)) {
            methods.push({ kind: 'hunt', source, cost: this.mobs.has(source.mob) ? COST_HUNT_VISIBLE : COST_HUNT_UNSEEN });
        }

        for (const input of this.data.smeltInputs(item)) {
            let cost = COST_SMELT + this.cost(input, missing, inner);
            if (cost !== Infinity && !this.stationReady('furnace')) cost += this.cost('furnace', 1, inner);
            methods.push({ kind: 'smelt', input, cost });
        }

        return methods;
    }

    /** Estimated effort to hold `quantity` of `item`; Infinity when there is no way. */
    private cost(item: ItemName, quantity: number, stack: ReadonlySet<ItemName>): number {
        const have = this.available(item);
        if (have >= quantity) return 0;
        if (stack.has(item)) {
            this.cycleCuts++;
            return Infinity;
        }
        const key = `${item}:${quantity}`;
        const memoized = this.costMemo.get(key);
        if (memoized !== undefined) return memoized;

        const cutsBefore = this.cycleCuts;
        let best = Infinity;
        for (const method of this.methods(item, quantity - have, stack)) {
            if (method.cost < best) best = method.cost;
        }
        if (best !== Infinity && have > 0) best = Math.max(PARTIAL_STOCK_BONUS, best - PARTIAL_STOCK_BONUS);
        // A result obtained while cutting a cycle depends on the path taken: do not reuse it.
        if (this.cycleCuts === cutsBefore) this.costMemo.set(key, best);
        return best;
    }

    // ---- plan construction (mutates the inventory) -------------------------------

    /** Consume `quantity` of `item`, producing what is missing first. */
    private need(item: ItemName, quantity: number): Blocked | null {
        const have = Math.max(0, this.available(item));
        if (have < quantity) {
            const blocked = this.produce(item, quantity - have);
            if (blocked) return blocked;
        }
        this.add(item, -quantity);
        return null;
    }

    /** Make sure one `item` is held, without consuming it (tools, stations). */
    private requireHeld(item: ItemName): Blocked | null {
        return this.available(item) >= 1 ? null : this.produce(item, 1);
    }

    private requireStation(station: 'crafting_table' | 'furnace'): Blocked | null {
        return this.stationReady(station) ? null : this.produce(station, 1);
    }

    private needFuel(smeltCount: number): Blocked | null {
        const options: { item: ItemName; quantity: number }[] = [];
        for (const item of this.data.itemNames()) {
            const fuel = FUEL_OUTPUT.find(entry => entry.match(item));
            if (fuel) options.push({ item, quantity: Math.ceil(smeltCount / fuel.output) });
        }
        let best: { item: ItemName; quantity: number } | undefined;
        let bestCost = Infinity;
        for (const option of options) {
            const cost = this.cost(option.item, option.quantity, new Set());
            if (cost < bestCost) {
                best = option;
                bestCost = cost;
            }
        }
        if (!best) return { ok: false, reason: 'unsupported', item: 'coal' };
        return this.need(best.item, best.quantity);
    }

    /** Add `missing` more of `item` to the simulated inventory, appending the steps. */
    private produce(item: ItemName, missing: number): Blocked | null {
        if (!this.data.hasItem(item)) return { ok: false, reason: 'unknown_item', item };
        if (this.producing.has(item)) return { ok: false, reason: 'unsupported', item };

        let chosen: Method | undefined;
        for (const method of this.methods(item, missing, new Set(this.producing))) {
            if (method.cost !== Infinity && (!chosen || method.cost < chosen.cost)) chosen = method;
        }
        if (!chosen) return { ok: false, reason: 'unsupported', item };

        this.producing.add(item);
        try {
            switch (chosen.kind) {
                case 'craft':
                    return this.produceByCraft(item, missing, chosen.recipe);
                case 'mine':
                    return this.produceByMining(item, missing, chosen.source);
                case 'hunt':
                    return this.produceByHunting(item, missing);
                case 'smelt':
                    return this.produceBySmelting(item, missing, chosen.input);
            }
        } finally {
            this.producing.delete(item);
        }
    }

    private produceByCraft(item: ItemName, missing: number, recipe: Recipe): Blocked | null {
        const times = Math.ceil(missing / recipe.resultCount);
        if (recipe.needsTable) {
            const blocked = this.requireStation('crafting_table');
            if (blocked) return blocked;
        }
        for (const [ingredient, perCraft] of Object.entries(recipe.ingredients)) {
            const blocked = this.need(ingredient, perCraft * times);
            if (blocked) return blocked;
        }
        this.steps.push({ kind: 'craft', item, times, needsTable: recipe.needsTable });
        this.add(item, times * recipe.resultCount);
        return null;
    }

    private produceByMining(item: ItemName, missing: number, source: BlockSource): Blocked | null {
        const firstTool = source.tools[0];
        if (firstTool !== undefined && !source.tools.some(tool => this.available(tool) >= 1)) {
            const blocked = this.requireHeld(firstTool);
            if (blocked) return blocked;
        }
        // Every block that drops the item and that a held tool can harvest is fair game.
        const blocks = this.data
            .blockSources(item)
            .filter(s => s.tools.length === 0 || s.tools.some(tool => this.available(tool) >= 1))
            .map(s => s.block);
        // While nothing is in sight, any interchangeable variant found on the way will do:
        // the next plan switches to it.
        const searchFor = new Set(blocks);
        for (const variant of variantsOf(item, this.data)) {
            for (const s of this.data.blockSources(variant)) {
                if (s.tools.length === 0 || s.tools.some(tool => this.available(tool) >= 1)) searchFor.add(s.block);
            }
        }
        this.steps.push({
            kind: 'mine',
            item,
            count: missing,
            blocks,
            searchFor: [...searchFor],
            visible: blocks.some(block => this.near.has(block)),
        });
        this.add(item, missing);
        return null;
    }

    private produceByHunting(item: ItemName, missing: number): Blocked | null {
        const mobs = this.data.mobSources(item).map(source => source.mob);
        // While no animal is in sight, any interchangeable variant (any meat) found on the way will do.
        const searchFor = new Set(mobs);
        for (const variant of variantsOf(item, this.data)) {
            for (const source of this.data.mobSources(variant)) searchFor.add(source.mob);
        }
        this.steps.push({
            kind: 'hunt',
            item,
            count: missing,
            mobs,
            searchFor: [...searchFor],
            visible: mobs.some(mob => this.mobs.has(mob)),
        });
        this.add(item, missing);
        return null;
    }

    private produceBySmelting(item: ItemName, missing: number, input: ItemName): Blocked | null {
        let blocked = this.requireStation('furnace');
        if (blocked) return blocked;
        blocked = this.need(input, missing);
        if (blocked) return blocked;
        blocked = this.needFuel(missing);
        if (blocked) return blocked;
        this.steps.push({ kind: 'smelt', item, input, count: missing });
        this.add(item, missing);
        return null;
    }

    /** Reach a goal and set its items aside so that later goals do not consume them. */
    reach(goal: Goal): Blocked | null {
        const first = goal.items[0];
        if (first === undefined) return null;
        for (const item of goal.items) {
            if (!this.data.hasItem(item)) return { ok: false, reason: 'unknown_item', item };
        }
        const held = goal.items.reduce((sum, item) => sum + Math.max(0, this.available(item)), 0);
        if (held < goal.count) {
            const missing = goal.count - held;
            let best = first;
            let bestCost = Infinity;
            for (const item of goal.items) {
                const cost = this.cost(item, Math.max(0, this.available(item)) + missing, new Set());
                if (cost < bestCost) {
                    best = item;
                    bestCost = cost;
                }
            }
            const blocked = this.produce(best, missing);
            if (blocked) return blocked;
        }
        let toReserve = goal.count;
        for (const item of goal.items) {
            const take = Math.min(toReserve, Math.max(0, this.available(item)));
            if (take > 0) this.reserve(item, take);
            toReserve -= take;
        }
        return null;
    }
}

/** Fold repeated steps into their first occurrence, so the bot does each job in one trip. */
function mergeSteps(steps: readonly Step[]): Step[] {
    const merged: Step[] = [];
    for (const step of steps) {
        const index = merged.findIndex(other => {
            if (other.kind !== step.kind || other.item !== step.item) return false;
            if (other.kind === 'smelt' && step.kind === 'smelt') return other.input === step.input;
            return true;
        });
        const existing = merged[index];
        if (!existing) {
            merged.push(step);
        } else if (existing.kind === 'mine' && step.kind === 'mine') {
            merged[index] = { ...existing, count: existing.count + step.count };
        } else if (existing.kind === 'hunt' && step.kind === 'hunt') {
            merged[index] = { ...existing, count: existing.count + step.count };
        } else if (existing.kind === 'craft' && step.kind === 'craft') {
            merged[index] = { ...existing, times: existing.times + step.times };
        } else if (existing.kind === 'smelt' && step.kind === 'smelt') {
            merged[index] = { ...existing, count: existing.count + step.count };
        }
    }
    return merged;
}

/**
 * Steps that take the bot from `inventory` to holding every goal.
 * Pure: the same inputs always give the same plan, and an empty plan means "already done".
 */
export function plan(
    goals: readonly Goal[],
    inventory: Inventory,
    surroundings: Surroundings,
    data: GameData,
): PlanResult {
    const simulation = new Simulation(inventory, surroundings, data);
    for (const goal of goals) {
        const blocked = simulation.reach(goal);
        if (blocked) return blocked;
    }
    return { ok: true, steps: mergeSteps(simulation.steps) };
}
