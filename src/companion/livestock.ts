// The animals that are kept: what each is fed to breed. One line per animal. Breeding,
// leading them somewhere, and the rule that spares the ones kept in a pen all read this table.
import type { ItemName, MobName } from './types.ts';

export interface Livestock {
    readonly mob: MobName;
    /** What makes two adults breed, and what they follow when it is held; the first is what the bot goes and gets. */
    readonly food: readonly ItemName[];
}

export const LIVESTOCK: readonly Livestock[] = [
    { mob: 'cow', food: ['wheat'] },
    { mob: 'mooshroom', food: ['wheat'] },
    { mob: 'sheep', food: ['wheat'] },
    { mob: 'chicken', food: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds'] },
    { mob: 'pig', food: ['carrot', 'potato', 'beetroot'] },
    { mob: 'rabbit', food: ['carrot', 'dandelion'] },
];

/** The kinds whose name is the same for one and for several. */
const SAME_FOR_SEVERAL: ReadonlySet<MobName> = new Set(['sheep']);

/** Several of a kind, as they are called in what is said of them: "cows", and "sheep" for sheep. */
export const several = (mob: MobName): string => (SAME_FOR_SEVERAL.has(mob) ? mob : `${mob}s`);

/** The animal a word designates: "cow", "cows", "chickens". */
export function livestockNamed(name: string): Livestock | undefined {
    const word = name.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return LIVESTOCK.find(animal => animal.mob === word || `${animal.mob}s` === word) ?? (word === 'sheeps' ? LIVESTOCK.find(animal => animal.mob === 'sheep') : undefined);
}

/** How many adults of a kind are left alone in a pen, whatever is asked for: enough to breed again. */
export const BREEDERS_KEPT = 2;
/** What makes a pen: an animal with one of these within a few blocks of it is kept, not wild. */
export const PEN_BLOCK = /_fence$|_fence_gate$|_wall$/;
export const PEN_REACH = 6;
