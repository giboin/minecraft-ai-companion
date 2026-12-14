// When a plan cannot be made, why: not everything that is missing is missing the same way.
// What grows may be on its way; what is scarce lies far off, or out of reach altogether. The
// engine reports it once the task is on, the turn check before anything is promised: both
// ask here, so the player hears the same thing either way.
import { type Crop, cropSeenAs, CROPS, kindOf } from '../crops.ts';
import { type Scarce, scarceKind, whyBeyond } from '../scarce.ts';
import type { WorldView } from '../types.ts';
import { indexOf } from './knowledge.ts';
import type { Atom, Knowledge } from './model.ts';

export type Obstacle =
    /** Sown and still growing: nothing to do for now. */
    | { readonly kind: 'not_ready'; readonly crop: Crop }
    /** Grows in a field, and none was sown here. */
    | { readonly kind: 'not_sown'; readonly crop: Crop }
    /** Only found far from here: a long search, to be agreed to first. */
    | { readonly kind: 'scarce'; readonly rare: Scarce }
    /** Only found where the bot is not, or cannot go yet: `why` says what stands in the way. */
    | { readonly kind: 'beyond'; readonly rare: Scarce; readonly why: string };

/** The kinds of blocks and creatures an item comes from. */
function sourcesOf(item: string, know: Knowledge): string[] {
    const index = indexOf(know);
    return [...(index.drops.get(item) ?? []).map(drop => drop.block), ...(index.hunted.get(item) ?? [])];
}

/** How many recipes deep what an item is made of is followed. */
const DEPTH = 4;

/** The names given, then everything they are made of, nearest first: what a stuck plan may have been stuck on. */
function madeOf(names: readonly string[], know: Knowledge): string[] {
    const index = indexOf(know);
    const seen = new Set<string>(names);
    let layer = [...names];
    for (let depth = 0; depth < DEPTH && layer.length > 0; depth++) {
        const next: string[] = [];
        for (const name of layer) {
            const parts = [
                // A copy (a smithing template, with diamonds) takes what it makes: it is no way to the first one.
                ...(index.recipes.get(name) ?? []).flatMap(recipe => (know.recipes[recipe]?.ingredients[name] ? [] : Object.keys(know.recipes[recipe]?.ingredients ?? {}))),
                ...(know.smelting[name] ?? []),
            ];
            for (const part of parts) {
                if (seen.has(part)) continue;
                seen.add(part);
                next.push(part);
            }
        }
        layer = next;
    }
    return [...seen];
}

/**
 * The rarity behind a name: a scarce kind, an item that only scarce kinds give, or
 * something made of one. Only asked of a plan that is already stuck.
 */
export function scarceBehind(names: readonly string[], know: Knowledge): Scarce | undefined {
    // What can also be made (a gold nugget from an ingot) is a weaker answer than something nothing makes (ancient debris):
    // the first is only missing when its makings are, the second is what a plan stuck on the way to it lacks.
    let madeToo: Scarce | undefined;
    for (const name of madeOf(names, know)) {
        const direct = scarceKind(name);
        if (direct) return direct;
        const rares = sourcesOf(name, know).map(scarceKind);
        if (rares.length === 0 || !rares.every(rare => rare !== undefined)) continue;
        if ((indexOf(know).recipes.get(name) ?? []).length === 0) return rares[0];
        madeToo ??= rares[0];
    }
    return madeToo;
}

/** The crop behind a name: the one a kind names, the one that gives the item, or the one something is made of. */
function cropBehind(names: readonly string[], know: Knowledge): Crop | undefined {
    for (const name of madeOf(names, know)) {
        const crop = cropSeenAs(name) ?? CROPS.find(candidate => candidate.gives === name);
        if (crop) return crop;
    }
    return undefined;
}

/** What stands between the bot and the thing a stuck plan was after, when it is one of the above; null otherwise. */
export function obstacleTo(stuck: Atom, world: WorldView, know: Knowledge): Obstacle | null {
    const names = stuck.kind === 'has' ? stuck.items : stuck.kind === 'sees' ? stuck.what : [];
    const crop = cropBehind(names, know);
    if (crop && world.surroundings().nearbyBlocks.has(kindOf(crop, 'growing'))) return { kind: 'not_ready', crop };
    // With some of it in the bags there is no need to go and find any: it is sown.
    const seeded = crop !== undefined && crop.plot !== null && (world.inventory()[crop.seed] ?? 0) > 0;
    const rare = scarceBehind(names, know);
    if (rare && !seeded) {
        const why = whyBeyond(rare, world.whereabouts().dimension);
        return why === undefined ? { kind: 'scarce', rare } : { kind: 'beyond', rare, why };
    }
    return crop ? { kind: 'not_sown', crop } : null;
}
