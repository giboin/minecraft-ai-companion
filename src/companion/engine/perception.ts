// Reading the game into a state. Only what the conditions at hand can ask about is looked
// up: the cells they name, and the kinds of blocks and animals their items can come from.
import { cropSeenAs, kindOf } from '../crops.ts';
import { own, type Containers, type WorldView } from '../types.ts';
import { ENCHANTING, END_PORTAL, END_VOID, FISHING_ROD, indexOf, PETS, RAID_OMEN, RAID_REACH, TRIAL, soldBearing, sturdyTools } from './knowledge.ts';
import { menaceOf } from '../threats.ts';
import { scarceKind } from '../scarce.ts';
import { endPortalOf } from './spots.ts';
import { AIR, type Atom, atoms, type Condition, dist, herdKey, key, type Knowledge, neighbours, type Pos, type State, type Stock } from './model.ts';
import { BREWING_FUEL, BREWING_STAND } from '../potions.ts';

const THREAT_RANGE = 16;
/** How far around the bot animals to lead are counted. */
const ANIMAL_RANGE = 48;
const SHORING_DEPTH = 6;
const STATIONS = ['crafting_table', 'furnace', ENCHANTING.table, 'anvil', 'grindstone', BREWING_STAND, 'smithing_table'] as const;
/** What stands for a station once it is worn: an anvil chips as it is used, and works all the same. */
const WORN_AS: Readonly<Record<string, readonly string[]>> = { anvil: ['chipped_anvil', 'damaged_anvil'] };
/** The stations the crafting gestures can work without, from the bags (see `stationsFromBags`). */
const FROM_BAGS: readonly string[] = ['crafting_table', 'furnace'];
/** Containers further than this are not counted on: a walk that long is not worth a stack of logs. */
const CONTAINER_RANGE = 512;
/**
 * How far the frames of an End portal are looked for: the loaded world round the bot. A stronghold's portal room lies
 * some way from the spot the seed gives, and deep under it.
 */
export const FRAME_RANGE = 160;
/** How many containers the planner is shown to store into. */
const DEPOTS = 3;

export interface Relevant {
    readonly blocks: readonly string[];
    readonly mobs: readonly string[];
    /** Every item the goals may end up needing, ingredients all the way down: what a chest is worth looking into for. */
    readonly items: readonly string[];
}

const relevantCache = new WeakMap<Knowledge, Map<string, Relevant>>();

/**
 * The atoms of conditions, with what each implies of the world: a creature that lives in a world of its own (the dragon) is
 * first a matter of being in that world, and the way there is looked for as for any other goal that asks for it.
 */
function implied(conditions: readonly Condition[]): Atom[] {
    return conditions.flatMap(atoms).flatMap((atom): Atom[] => {
        const lair = atom.kind === 'slain' ? menaceOf(atom.mob).lair : undefined;
        return lair ? [atom, { kind: 'in', dimension: lair }] : [atom];
    });
}

/** Every kind of block and animal the planner may look for to get these items: what they are made of, all the way down. */
export function relevantKinds(conditions: readonly Condition[], know: Knowledge): Relevant {
    const index = indexOf(know);
    const start: string[] = [];
    let digs = false;
    for (const atom of implied(conditions)) {
        if (atom.kind === 'has') {
            start.push(...atom.items);
            // What lies beyond the End's void is gone to through a gateway: the pearl thrown in, and the endermen it comes from; and
            // the blocks to bridge the gaps out there.
            if (atom.items.some(item => (index.hunted.get(item) ?? []).some(mob => scarceKind(mob)?.habitat?.beyondVoid))) start.push(END_VOID.pearl, ...END_VOID.bridge.blocks);
        }
        // What a fight is made with, and what goes with the bot into a lair (threats.ts): the gravel and the chickens of its arrows.
        else if (atom.kind === 'slain') start.push(...Object.keys(know.weapons), ...(atom.asIs ? [] : (menaceOf(atom.mob).provisions ?? []).flatMap(({ items }) => (items === 'food' ? [] : items))));
        else if (atom.kind === 'delivered') start.push(atom.item);
        // Hunger: what is eaten, and what it is made of. Left out, the bushes and the animals right beside the bot went
        // unseen, and the plan sent it exploring for them again and again (seen in play).
        else if (atom.kind === 'fed') start.push(...Object.keys(know.foods));
        // What a tamed creature is fitted out with.
        else if (atom.kind === 'tamed') start.push(...(PETS[atom.mob]?.food ?? ['saddle']), ...(atom.chest ? ['chest'] : []));
        else if (atom.kind === 'block') {
            start.push(...atom.blocks.filter(block => block !== AIR));
            digs ||= atom.blocks.includes(AIR);
        } else if (atom.kind === 'creatures') start.push(...(know.livestock[atom.mob] ?? []));
        // The End is opened with eyes: what they are made of is looked for too.
        else if (atom.kind === 'in' && atom.dimension === END_PORTAL.to) start.push(END_PORTAL.eye);
        // And left by its exit portal, which may lie across the void from the bot: the pearl for a gateway.
        else if (atom.kind === 'in' && atom.dimension === END_PORTAL.from) start.push(END_VOID.pearl);
        // An enchanting: the item, what pays for it, the table, and the ores the levels come from.
        else if (atom.kind === 'enchanted') start.push(...atom.items, ...enchanting(know));
        else if (atom.kind === 'level') start.push(...Object.values(know.experience).map(worth => worth.item));
        // A grindstone's work: the item and the grindstone. An anvil's: the item, what goes beside it, the anvil, and the ores
        // the levels come from.
        else if (atom.kind === 'combined' && atom.with === 'grindstone') start.push(atom.item, atom.with);
        else if (atom.kind === 'combined') start.push(atom.item, atom.with, 'anvil', ...Object.values(know.experience).map(worth => worth.item));
    }
    // The animals themselves, to lead or to breed.
    const herded = conditions.flatMap(atoms).flatMap(atom => (atom.kind === 'creatures' || atom.kind === 'slain' || atom.kind === 'tamed' ? [atom.mob] : []));
    // What digging rock asks for.
    if (digs) start.push(...sturdyTools(index.tools.get('stone') ?? []));

    const cacheKey = [...new Set([...start, ...herded.map(mob => `mob:${mob}`)])].sort().join('|');
    let byGoal = relevantCache.get(know);
    if (!byGoal) relevantCache.set(know, (byGoal = new Map()));
    const cached = byGoal.get(cacheKey);
    if (cached) return cached;

    const blocks = new Set<string>();
    const mobs = new Set<string>(herded);
    const seen = new Set<string>();
    const queue = [...start];
    for (let item = queue.pop(); item !== undefined; item = queue.pop()) {
        if (seen.has(item)) continue;
        seen.add(item);
        for (const recipe of index.recipes.get(item) ?? []) {
            queue.push(...Object.keys(know.recipes[recipe]!.ingredients));
            if (know.recipes[recipe]!.table) queue.push('crafting_table');
        }
        for (const drop of index.drops.get(item) ?? []) {
            blocks.add(drop.block);
            // What grows is also looked at while it is not ready: nobody goes looking elsewhere for what is growing right here.
            const crop = cropSeenAs(drop.block);
            if (crop) blocks.add(kindOf(crop, 'growing'));
            queue.push(...drop.tools);
        }
        for (const mob of index.hunted.get(item) ?? []) {
            mobs.add(mob);
            // What it lives in, seen, says the bot is there (inHabitat).
            for (const block of scarceKind(mob)?.habitat?.builtOf ?? []) blocks.add(block);
            queue.push(...Object.keys(know.weapons));
        }
        // What an item used on a block makes (farmland from earth, water from a bucket, obsidian
        // from lava, a fungus sprouting from nylium): the item, and the blocks it is used on, both to
        // be found and to be carried. What it brings about may be the block the item comes from.
        for (const use of know.uses) {
            const reveals = use.reveals !== null && (use.reveals === item || (index.drops.get(item) ?? []).some(drop => drop.block === use.reveals));
            const makes = use.change?.into.includes(item) || (use.gives[item] ?? 0) > 0 || reveals;
            if (!makes) continue;
            queue.push(...use.tools);
            if (use.on === 'any') continue;
            for (const block of use.on) blocks.add(block);
            queue.push(...use.on);
        }
        // What an item used on a creature gives (milk from a cow, an emerald from a villager): the creature is looked at, the item carried.
        for (const use of know.entityUses) {
            if ((use.gives[item] ?? 0) === 0) continue;
            mobs.add(use.on);
            queue.push(...use.tools, ...Object.keys(use.takes));
        }
        // What a raid gives (the evoker's totem): the villagers it is called among, the bottle that calls it, a blade to fight it.
        if (know.raided[item] !== undefined) {
            mobs.add('villager');
            queue.push(RAID_OMEN, ...Object.keys(know.weapons));
        }
        // What ominous trial chambers give (a heavy core): their spawners, the bottle that makes them ominous, a blade to fight them.
        if (know.trialed[item] !== undefined) {
            blocks.add(TRIAL.spawner);
            queue.push(TRIAL.omen, ...Object.keys(know.weapons));
        }
        // What a creature leaves where another kills it (the wither's roses): the animals it is let kill, the killer, what calls it
        // up, and a blade to fight it.
        const killed = know.killedBy[item];
        if (killed) {
            for (const victim of killed.victims) mobs.add(victim);
            mobs.add(killed.by);
            queue.push(...(know.summoned[killed.by]?.cells.flatMap(cell => cell.blocks) ?? []), ...Object.keys(know.weapons));
        }
        // What a bottle takes out of a cloud (the dragon's breath): the bottles.
        const cloud = know.bottled[item];
        if (cloud) queue.push(cloud.with);
        // What a rod reels in: the water it is cast into, and the rod.
        if (know.caught[item] !== undefined) {
            blocks.add('water');
            queue.push(FISHING_ROD);
        }
        // A block brought down onto something (the dragon egg onto a torch): it is looked for, what it falls onto carried.
        const onto = know.toppled[item];
        if (onto !== undefined) {
            blocks.add(item);
            queue.push(onto);
        }
        // What comes out of the table under another name (an enchanted book): what it was, and what enchanting takes.
        for (const [from, into] of Object.entries(know.enchantedAs)) if (into === item) queue.push(from, ...enchanting(know));
        // A crop is put down as its seed: the grass the seeds come from is worth looking at.
        const seed = know.placedWith[item];
        if (seed) queue.push(seed);
        // Whoever goes down for ore takes meals along.
        if (index.drops.get(item)?.some(drop => know.underground[drop.block] !== undefined && drop.block !== 'stone')) queue.push(...know.meals);
        const inputs = know.smelting[item];
        if (inputs) queue.push(...inputs, 'furnace', ...Object.keys(know.fuels));
        // A potion: the bottles it is brewed from, the ingredient, the stand and its fuel.
        for (const brew of know.brews ?? []) if (brew.gives === item) queue.push(brew.from, brew.with, BREWING_STAND, BREWING_FUEL);
    }
    const relevant = { blocks: [...blocks], mobs: [...mobs], items: [...seen] };
    byGoal.set(cacheKey, relevant);
    return relevant;
}

/** What an enchanting takes besides the item: the lapis, the table, and the ores the levels come from. */
const enchanting = (know: Knowledge): string[] => [ENCHANTING.lapis, ENCHANTING.table, ...Object.values(know.experience).map(worth => worth.item)];

export interface PerceptionDeps {
    readonly world: WorldView;
    readonly know: Knowledge;
    readonly ledger: Readonly<Record<string, number>>;
    /** Stations the bot put down and has not taken back. */
    readonly placed?: readonly string[];
    /** True when putting a station down by hand failed here: the crafting gestures then do it from the bags. */
    readonly stationsFromBags?: boolean;
    /** A long search was agreed to. */
    readonly far?: boolean;
    /** The containers the bot knows, and what it may take from them. */
    readonly containers?: Containers;
    /** The portals remembered in a world (see Places.known). */
    readonly portals?: (dimension: string) => readonly Pos[];
    /** The End portals remembered (see Places.known): those the bot opened or went through. */
    readonly endPortals?: () => readonly Pos[];
    /** Where the stronghold nearest a spot of the overworld is: the seed's, or the one eyes of ender pointed at; null when none is known. */
    readonly stronghold?: (near: Pos) => Pos | null;
    /** None known, eyes of ender thrown find one: the way to it is then a stronghold yet to be located (`unlocated`). */
    readonly byEyes?: boolean;
    /** The xp farms the player showed, in every world (see Places.known). */
    readonly xpFarms?: () => readonly { readonly at: Pos; readonly dimension: string }[];
    /**
     * False to leave out what is seen around (blocks and animals to gather, stations): looking
     * for them is most of the cost of a perception, and a plan worked out of the bags alone does
     * not need it.
     */
    readonly sight?: boolean;
}

/** What the planner works from, for the conditions at hand. */
/** What a cell out of the loaded world is taken for. */
const UNSEEN = 'stone';
/** Past this many blocks of a kind in sight, there is plenty of it whatever is asked. */
const MANY_COUNTED = 64;
const LIQUID_NAMES = new Set(['water', 'lava']);
/** How far round the bot what lies on the ground is counted. */
const LYING_RANGE = 16;

export function perceive(conditions: readonly Condition[], deps: PerceptionDeps): State {
    const { world, know } = deps;
    const at = world.position();
    const all = implied(conditions);
    // What is worn is owned too: armor put on as soon as it is made must not be made again.
    const inventory: Record<string, number> = { ...world.inventory() };
    for (const [item, n] of Object.entries(world.worn())) inventory[item] = (inventory[item] ?? 0) + n;
    // Put on an item at an anvil, enchantments named come on what bears them (a book of mending): only such ones count.
    for (const atom of all) {
        if (atom.kind !== 'combined' || !atom.enchantments?.length || !soldBearing(atom.with, know)) continue;
        const wanted = atom.enchantments;
        inventory[atom.with] = (world.gear?.() ?? []).filter(piece => piece.item === atom.with && wanted.every(name => piece.enchantments.includes(name))).length;
    }

    const cells: Record<string, string> = {};
    // A cell is what its goal names if it holds that, else rock or nothing: grass and water count as nothing.
    const look = (p: Pos, wanted: readonly string[] = []): void => {
        const seen = world.blockAt(p);
        // Out of the loaded world (a site far off, just after a restart): taken for rock. Air
        // would promise nothing to rest on and refuse a build that only needs the bot to get there;
        // rock costs at worst a dig that the next look, from close by, takes off the plan.
        if (seen === null) {
            cells[key(p)] = UNSEEN;
            return;
        }
        // Running water is no water put down: it goes where the ground lets it, and kelp is not sown in it.
        // Water that stays is the room of what is sown in it (kelp), where it counts as something.
        const running = (seen === 'water' || seen === 'lava') && world.flowing?.(p) === true;
        const sownIn = seen === 'water' && !running && wanted.some(block => know.submerged.includes(block));
        const name = running && wanted.includes(seen) ? AIR : seen;
        const torch = wanted.find(block => block.includes('torch') && name.includes('torch'));
        // A liquid where the goal puts something firm (the side of a pond against a river), or a plant standing in one (the
        // kelp of a lake): it is filled before anything is dug beside it, which the plan only knows by seeing it.
        const filled = (LIQUID_NAMES.has(seen) || know.submerged.includes(seen)) && wanted.length > 0 && !wanted.includes(AIR) && !wanted.some(block => LIQUID_NAMES.has(block) || know.submerged.includes(block));
        cells[key(p)] = torch ?? (wanted.includes(name) || sownIn || filled ? name : world.solidCount([p]) === 0 ? AIR : name);
    };
    // A torch is put down where the bot stands: what it would rest on is the floor under its feet.
    if (all.some(atom => atom.kind === 'lit')) {
        look(at, ['torch']);
        look({ ...at, y: at.y - 1 });
    }
    const bright: Record<string, true> = {};
    for (const atom of all) {
        if (atom.kind !== 'block') continue;
        look(atom.at, atom.blocks);
        // What only holds out of the light: how bright its cell is, and what it would stand on.
        const shade = atom.blocks.map(block => know.dim[block]).find(found => found !== undefined);
        if (shade && (world.lightAt(atom.at) ?? 0) >= shade.below && !shade.unless.includes(world.blockAt({ ...atom.at, y: atom.at.y - 1 }) ?? '')) bright[key(atom.at)] = true;
        if (atom.blocks.includes(cells[key(atom.at)] ?? AIR)) continue;
        // What a block to place could rest against.
        if (!atom.blocks.includes(AIR)) {
            for (const p of neighbours(atom.at)) if (cells[key(p)] === undefined) look(p);
            // A state that asks for a side (stairs upside down) may need a block shored up there: what that one would rest on.
            if (atom.state) for (const p of neighbours(atom.at)) for (const q of neighbours(p)) if (cells[key(q)] === undefined) look(q);
            // Over a drop: how far down the ground is, in case the block has to be shored up from it.
            for (let depth = 1; depth <= SHORING_DEPTH && cells[key({ ...atom.at, y: atom.at.y - depth })] === AIR; depth++) {
                const below = { ...atom.at, y: atom.at.y - depth - 1 };
                if (cells[key(below)] === undefined) look(below);
            }
        }
    }
    // Around the bot: where it could step out of a cell it must fill (level with it, or a step
    // up out of a hole), or put a crafting table down, and what it would stand on there.
    if (all.some(atom => atom.kind === 'block' && !atom.blocks.includes(AIR))) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            for (const dy of [-1, 0, 1, 2]) {
                const p = { x: at.x + dx, y: at.y + dy, z: at.z + dz };
                if (cells[key(p)] === undefined) look(p);
            }
        }
    }

    const visible: Record<string, number> = {};
    const sight = deps.sight !== false;
    const kinds = relevantKinds(conditions, know);
    const relevant = sight ? kinds : { blocks: [], mobs: [], items: kinds.items };
    const surroundings = world.surroundings();
    if (relevant.blocks.length > 0 || relevant.mobs.length > 0) {
        surroundings.nearbyBlocks.scan?.(relevant.blocks);
        for (const block of relevant.blocks) {
            if (surroundings.nearbyBlocks.has(block)) visible[block] = surroundings.nearbyBlocks.distance?.(block) ?? 0;
        }
        for (const mob of relevant.mobs) if (surroundings.nearbyMobs.has(mob)) visible[mob] = 0;
    }
    // Of what is made more of from one of its own (moss), how much is in sight.
    const many: Record<string, number> = {};
    for (const entry of know.uses) {
        const kind = entry.spreads !== undefined ? entry.reveals : null;
        if (kind !== null && visible[kind] !== undefined && many[kind] === undefined) many[kind] = world.countBlocks?.(kind, MANY_COUNTED) ?? 1;
    }
    const stations = sight && all.some(needsStation)
        ? STATIONS.filter(station => surroundings.stations.has(station) || (WORN_AS[station] ?? []).some(worn => surroundings.stations.has(worn)) || (deps.stationsFromBags === true && FROM_BAGS.includes(station) && (inventory[station] ?? 0) > 0))
        : [];

    const players: State['players'] = {};
    for (const atom of all) {
        const name =
            atom.kind === 'near' && atom.to !== 'self' && 'player' in atom.to
                ? atom.to.player
                : atom.kind === 'delivered' && atom.to !== 'chest'
                  ? atom.to.player
                  : null;
        if (name === null || own(players, name)) continue;
        const distance = world.distanceToPlayer(name);
        if (distance !== null) players[name] = { at: world.playerPosition(name), distance };
    }

    const wanted: Record<string, readonly string[]> = {};
    const shapes: Record<string, Readonly<Record<string, string>>> = {};
    for (const atom of all) if (atom.kind === 'block') wanted[key(atom.at)] = atom.blocks;
    for (const atom of all) if (atom.kind === 'block' && atom.state) shapes[key(atom.at)] = atom.state;

    // The containers known by heart: what may be taken from them for the goals, and where to store into.
    const stocks: Stock[] = [];
    const depots: Pos[] = [];
    if (deps.containers) {
        const dimension = world.whereabouts().dimension;
        const known = deps.containers.containers(dimension).filter(record => dist(record.at, at) <= CONTAINER_RANGE);
        if (all.some(atom => atom.kind === 'has')) {
            for (const record of known) {
                const items: Record<string, number> = {};
                for (const item of kinds.items) {
                    const there = record.items[item] ?? 0;
                    if (there > 0 && deps.containers.mayTake(record, item)) items[item] = there;
                }
                if (Object.keys(items).length > 0) stocks.push({ at: record.at, items });
            }
        }
        if (all.some(atom => atom.kind === 'delivered' && atom.to === 'chest')) {
            // The nearest known ones: an ender chest too, which holds the same wherever it stands.
            depots.push(...[...known].sort((a, b) => dist(a.at, at) - dist(b.at, at)).slice(0, DEPOTS).map(record => record.at));
        }
    }
    // The packs of the bot's own donkeys in sight: what it loaded into them is taken back out like out of a chest of its own.
    if (all.some(atom => atom.kind === 'has')) {
        for (const pack of world.packs?.() ?? []) {
            const items = Object.fromEntries(kinds.items.filter(item => (pack.items[item] ?? 0) > 0).map(item => [item, pack.items[item]!]));
            if (Object.keys(items).length > 0) stocks.push({ at: pack.at, items });
        }
    }

    // Another world is reached through a portal: the one in sight, else those remembered.
    const dimension = world.whereabouts().dimension;
    // Levels may be had at an xp farm, of another world too: the way there is part of what is perceived then.
    const enchants = all.some(atom => atom.kind === 'enchanted' || atom.kind === 'level' || atom.kind === 'combined' || (atom.kind === 'has' && atom.items.some(item => Object.values(know.enchantedAs).includes(item))));
    const xpFarms = enchants ? (deps.xpFarms?.() ?? []) : [];
    const away = new Set(xpFarms.map(farm => farm.dimension).filter(farmIn => farmIn !== dimension));
    const portals: Pos[] = [];
    if (all.some(atom => atom.kind === 'in') || away.size > 0) {
        // In the End, the way out is its exit portal on the fountain: open (its blocks there) once the dragon is dead.
        const seen = sight ? world.nearestBlock(dimension === END_PORTAL.to ? [END_PORTAL.portal] : ['nether_portal']) : null;
        if (seen) portals.push(seen);
        for (const known of [...(deps.portals?.(dimension) ?? [])].sort((a, b) => dist(a, at) - dist(b, at))) if (!portals.some(p => dist(p, known) <= 4)) portals.push(known);
    }

    // The End: through the portal of a stronghold. The one whose frames are in the loaded world, else one opened before,
    // else the stronghold the seed tells of, whose frame is not seen yet.
    let endPortal: State['endPortal'] = null;
    let stronghold: Pos | null = null;
    let unlocated = false;
    if (dimension === END_PORTAL.from && (all.some(atom => atom.kind === 'in' && atom.dimension === END_PORTAL.to) || away.has(END_PORTAL.to))) {
        const seen = endPortalOf(world.endFrames(FRAME_RANGE), END_PORTAL.frames);
        if (seen) endPortal = world.blockAt(seen.at) === END_PORTAL.portal ? { at: seen.at, missing: 0 } : seen;
        else {
            const opened = [...(deps.endPortals?.() ?? [])].sort((a, b) => dist(a, at) - dist(b, at))[0];
            if (opened) endPortal = { at: opened, missing: 0 };
            else stronghold = deps.stronghold?.(at) ?? null;
            // None known: eyes thrown find it. Until then it stands for the spot the bot is on, a placeholder no plan acts on.
            if (!endPortal && stronghold === null && deps.byEyes) {
                stronghold = at;
                unlocated = true;
            }
        }
    }

    // What lies on the ground of what the goals can need: a flower fallen from where its foot was broken.
    const lying: Record<string, number> = {};
    if (all.some(atom => atom.kind === 'has') && kinds.items.length > 0) {
        for (const [item, n] of Object.entries(world.lying(kinds.items, LYING_RANGE))) if (n && n > 0) lying[item] = n;
    }

    const biome = world.whereabouts().biome?.replace(/^minecraft:/, '') ?? null;
    // A raid on already (the bottle drunk, a defense that cut its fight short): what it gives is fought for without another bottle.
    const raidOn = kinds.items.some(item => deps.know.raided[item] !== undefined) && world.raid?.(RAID_REACH) != null;
    // The omen already on, the bot's or a spawner's about: what ominous chambers give wants no bottle drunk.
    const omen = kinds.items.some(item => deps.know.trialed[item] !== undefined) && world.omen?.() === true;
    return {
        ...(raidOn ? { raidOn: true as const } : {}),
        ...(omen ? { omen: true as const } : {}),
        ...(enchants ? { xp: world.experience?.() ?? 0, enchanted: { ...world.enchanted?.() }, xpFarms, shelves: world.bookshelves?.() ?? 0 } : {}),
        lying,
        dimension,
        biome,
        many,
        portals,
        endPortal,
        stronghold,
        ...(unlocated ? { unlocated } : {}),
        at,
        wanted,
        ...(Object.keys(shapes).length > 0 ? { shapes } : {}),
        health: world.vitals().health,
        food: world.vitals().food,
        air: world.vitals().air,
        light: world.light(),
        bright,
        inventory,
        cells,
        visible,
        stations,
        placed: (deps.placed ?? []).filter(block => (stations as readonly string[]).includes(block)),
        threats: world.threats(THREAT_RANGE).map(threat => ({ id: threat.id, kind: threat.kind, at: threat.position })),
        players,
        chest: all.some(atom => atom.kind === 'delivered' && atom.to === 'chest') && world.chestNearby(),
        stocks,
        depots,
        ledger: { ...deps.ledger },
        lastResort: false,
        assumed: [],
        far: deps.far === true,
        animals: Object.fromEntries(all.flatMap(atom => (atom.kind === 'creatures' ? [[atom.mob, world.creatures(atom.mob, null, ANIMAL_RANGE).adults] as const] : []))),
        herds: Object.fromEntries(
            all.flatMap(atom => (atom.kind === 'creatures' ? [[herdKey(atom.mob, atom.at), world.creatures(atom.mob, atom.at, atom.within)] as const] : [])),
        ),
    };
}

/** Conditions that may lead to crafting or smelting, hence to asking whether a station is close. */
const needsStation = (atom: Atom): boolean => atom.kind === 'has' || atom.kind === 'block' || atom.kind === 'delivered' || atom.kind === 'enchanted' || atom.kind === 'combined';
