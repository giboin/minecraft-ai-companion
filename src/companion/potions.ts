// Potions, as the companion names them. The game has one item, `potion` (and its splash and lingering kinds), told apart by
// what it holds: a number in its components, the place of the potion in the game's registry, which the game data does not
// list. The bot names each by what it holds, as a player reads it on the bottle: `water_bottle`, `awkward_potion`,
// `potion_of_fire_resistance`, `splash_potion_of_long_swiftness`. Everything above the hands (the plan, the tasks, the
// player) only knows those names; the hands find the stack a name means (`kindOfStack`).

import { explorerMapOf } from './charts.ts';

/** The potions of the game's registry, in its order (26.1): a potion's number in its components is its place here. */
export const POTION_REGISTRY: readonly string[] = [
    'water', 'mundane', 'thick', 'awkward',
    'night_vision', 'long_night_vision', 'invisibility', 'long_invisibility',
    'leaping', 'long_leaping', 'strong_leaping', 'fire_resistance', 'long_fire_resistance',
    'swiftness', 'long_swiftness', 'strong_swiftness', 'slowness', 'long_slowness', 'strong_slowness',
    'turtle_master', 'long_turtle_master', 'strong_turtle_master', 'water_breathing', 'long_water_breathing',
    'healing', 'strong_healing', 'harming', 'strong_harming', 'poison', 'long_poison', 'strong_poison',
    'regeneration', 'long_regeneration', 'strong_regeneration', 'strength', 'long_strength', 'strong_strength',
    'weakness', 'long_weakness', 'luck', 'slow_falling', 'long_slow_falling',
    'wind_charged', 'weaving', 'oozing', 'infested',
];

/** The three items a potion comes in: drunk, thrown, thrown and left on the ground as a cloud. */
const FORMS = { potion: '', splash_potion: 'splash_', lingering_potion: 'lingering_' } as const;
type Form = keyof typeof FORMS;

/** What the bottle is named on its label when it is no "potion of" anything: what a brewing starts from. */
const PLAIN: Readonly<Record<string, string>> = { water: 'water_bottle', mundane: 'mundane_potion', thick: 'thick_potion', awkward: 'awkward_potion' };

/** The name of a potion of this form holding this potion of the registry. */
export function potionName(form: Form, potion: string): string {
    const plain = PLAIN[potion];
    if (plain) return `${FORMS[form]}${plain}`;
    return `${FORMS[form]}potion_of_${potion}`;
}

/** Every potion the bot can name, each form of each. */
export const POTION_NAMES: readonly string[] = (Object.keys(FORMS) as Form[]).flatMap(form => POTION_REGISTRY.map(potion => potionName(form, potion)));
const NAMED: ReadonlySet<string> = new Set(POTION_NAMES);
export const isPotionName = (name: string): boolean => NAMED.has(name);

/**
 * The colour of what a bottle holds, as the game tints it (the colour of its effect; water, and the bottles a brewing
 * starts from, are water's blue). A potion of two effects (the turtle master) is the mix of both.
 */
const COLOURS: Readonly<Record<string, string>> = {
    water: '#385DC6', mundane: '#385DC6', thick: '#385DC6', awkward: '#385DC6',
    night_vision: '#C2FF66', invisibility: '#F6F6F6', leaping: '#FDFF84', fire_resistance: '#FF9900',
    swiftness: '#33EBFF', slowness: '#8BAFE0', turtle_master: '#8E7AE8', water_breathing: '#98DAC0',
    healing: '#F82423', harming: '#A9656A', poison: '#87A363', regeneration: '#CD5CAB', strength: '#FFC700',
    weakness: '#484D48', luck: '#59C106', slow_falling: '#F3CFB9', wind_charged: '#BDC9FF', weaving: '#78695A',
    oozing: '#99FFA3', infested: '#8C9B8C',
};

/** The texture of the liquid in a bottle, tinted over the bottle itself. */
export const POTION_OVERLAY = 'potion_overlay';

const LOOKS: ReadonlyMap<string, { readonly bottle: Form; readonly tint: string }> = new Map(
    (Object.keys(FORMS) as Form[]).flatMap(form =>
        POTION_REGISTRY.map(potion => [potionName(form, potion), { bottle: form, tint: COLOURS[potion.replace(/^(long|strong)_/, '')] ?? COLOURS.water! }] as const),
    ),
);

/** How a potion of the bot's names looks: the bottle it comes in, and the colour of what it holds; null for any other item. */
export const potionLook = (name: string): { readonly bottle: string; readonly tint: string } | null => LOOKS.get(name) ?? null;

interface StackLike {
    readonly name: string;
    readonly components?: readonly { readonly type: string; readonly data?: unknown }[];
}

/**
 * What a stack is, by the companion's names: a potion by what it holds, an explorer map by where it leads (charts.ts), anything
 * else by its item's name. A potion that holds nothing the registry above names (a custom one, a newer version's) keeps its item's name.
 */
export function kindOfStack(stack: StackLike): string {
    if (!(stack.name in FORMS)) return explorerMapOf(stack) ?? stack.name;
    const id = (stack.components?.find(component => component.type === 'potion_contents')?.data as { readonly potionId?: number } | undefined)?.potionId;
    const potion = id === undefined ? undefined : POTION_REGISTRY[id];
    return potion === undefined ? stack.name : potionName(stack.name as Form, potion);
}

// ---- brewing -----------------------------------------------------------------------

/** A brewing: what is put into the stand's three bottle slots, the ingredient on top, and what each bottle becomes. */
export interface Brew {
    readonly from: string;
    readonly with: string;
    readonly gives: string;
}

/** What a brewing stand burns: one powder brews twenty times. */
export const BREWING_FUEL = 'blaze_powder';
export const BREWING_STAND = 'brewing_stand';
/** A stand brews three bottles at once. */
export const BOTTLES_PER_BREW = 3;

/** The ingredients that turn an awkward potion into a potion of something (26.1). */
const FROM_AWKWARD: Readonly<Record<string, string>> = {
    golden_carrot: 'night_vision',
    rabbit_foot: 'leaping',
    magma_cream: 'fire_resistance',
    sugar: 'swiftness',
    turtle_helmet: 'turtle_master',
    pufferfish: 'water_breathing',
    glistering_melon_slice: 'healing',
    spider_eye: 'poison',
    ghast_tear: 'regeneration',
    blaze_powder: 'strength',
    phantom_membrane: 'slow_falling',
    breeze_rod: 'wind_charged',
    cobweb: 'weaving',
    slime_block: 'oozing',
    stone: 'infested',
};

/** What a fermented spider eye turns a potion into: its opposite. */
const CORRUPTED: Readonly<Record<string, string>> = {
    water: 'weakness',
    night_vision: 'invisibility',
    long_night_vision: 'long_invisibility',
    swiftness: 'slowness',
    long_swiftness: 'long_slowness',
    leaping: 'slowness',
    long_leaping: 'long_slowness',
    healing: 'harming',
    strong_healing: 'strong_harming',
    poison: 'harming',
    long_poison: 'harming',
    strong_poison: 'strong_harming',
};

/** Redstone makes a potion last longer, glowstone makes it stronger: the registry says which have such a kind. */
const MODIFIERS: Readonly<Record<string, string>> = { redstone: 'long_', glowstone_dust: 'strong_' };

/**
 * Every brewing of the game, as data: the base (nether wart into water), the ingredients over the awkward potion, the
 * fermented spider eye, redstone and glowstone, and gunpowder then dragon's breath for the potions that are thrown. Each
 * holds for the three forms: a splash potion brews into a splash potion.
 */
export const BREWS: readonly Brew[] = (() => {
    const base: { from: string; with: string; gives: string }[] = [{ from: 'water', with: 'nether_wart', gives: 'awkward' }];
    for (const [ingredient, potion] of Object.entries(FROM_AWKWARD)) base.push({ from: 'awkward', with: ingredient, gives: potion });
    for (const [from, gives] of Object.entries(CORRUPTED)) base.push({ from, with: 'fermented_spider_eye', gives });
    for (const potion of POTION_REGISTRY) {
        if (potion in PLAIN || /^(long|strong)_/.test(potion)) continue;
        for (const [ingredient, prefix] of Object.entries(MODIFIERS)) if (POTION_REGISTRY.includes(`${prefix}${potion}`)) base.push({ from: potion, with: ingredient, gives: `${prefix}${potion}` });
    }
    const brews: Brew[] = (Object.keys(FORMS) as Form[]).flatMap(form => base.map(entry => ({ from: potionName(form, entry.from), with: entry.with, gives: potionName(form, entry.gives) })));
    for (const potion of POTION_REGISTRY) {
        brews.push({ from: potionName('potion', potion), with: 'gunpowder', gives: potionName('splash_potion', potion) });
        brews.push({ from: potionName('splash_potion', potion), with: 'dragon_breath', gives: potionName('lingering_potion', potion) });
    }
    return brews;
})();

// ---- drinking ----------------------------------------------------------------------

/**
 * The effect a potion that is drunk gives, as the game data names its effects (camel case), with what the bot drinks it
 * for. Only the potions a reflex of the bot drinks are here: the others are carried for the player.
 */
export const DRUNK_FOR: Readonly<Record<string, { readonly effect: string }>> = {
    fire_resistance: { effect: 'FireResistance' },
    water_breathing: { effect: 'WaterBreathing' },
};

/** The potions of the registry that give `effect` when drunk: the plain one and its longer or stronger kinds. */
export function drunkPotions(effect: keyof typeof DRUNK_FOR): string[] {
    return POTION_REGISTRY.filter(potion => potion.replace(/^(long|strong)_/, '') === effect).map(potion => potionName('potion', potion));
}
