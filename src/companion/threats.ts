// What attacks the bot, and how each is dealt with. One line per kind of monster; a monster
// that is not listed is taken for an ordinary one that comes up and hits.
//
//   melee        comes up and hits: fought when armed, hidden from otherwise
//   ranged       shoots from afar: running away from it is no use, it is fought or hidden from
//   keep_away    not to be stood next to (it blows up, it poisons): distance first
//   leave_alone  harmless until it is hit or looked at: neither fought nor run from
export type Manner = 'melee' | 'ranged' | 'keep_away' | 'leave_alone';

export interface Menace {
    readonly manner: Manner;
    /** How much of a handful it is, an ordinary zombie being 1: what a fight is weighed with. */
    readonly weight: number;
}

const ORDINARY: Menace = { manner: 'melee', weight: 1 };

export const MENACES: Readonly<Record<string, Menace>> = {
    zombie: ORDINARY,
    husk: ORDINARY,
    drowned: ORDINARY,
    zombie_villager: ORDINARY,
    spider: ORDINARY,
    slime: ORDINARY,
    silverfish: { manner: 'melee', weight: 0.5 },
    cave_spider: { manner: 'melee', weight: 1.5 },
    vindicator: { manner: 'melee', weight: 2.5 },
    wither_skeleton: { manner: 'melee', weight: 2.5 },
    skeleton: { manner: 'ranged', weight: 1.5 },
    stray: { manner: 'ranged', weight: 1.5 },
    bogged: { manner: 'ranged', weight: 1.5 },
    pillager: { manner: 'ranged', weight: 1.5 },
    blaze: { manner: 'ranged', weight: 2 },
    phantom: { manner: 'ranged', weight: 1.5 },
    creeper: { manner: 'keep_away', weight: 3 },
    witch: { manner: 'keep_away', weight: 2 },
    ravager: { manner: 'keep_away', weight: 5 },
    ghast: { manner: 'keep_away', weight: 3 },
    warden: { manner: 'keep_away', weight: 10 },
    enderman: { manner: 'leave_alone', weight: 3 },
    zombified_piglin: { manner: 'leave_alone', weight: 2 },
    piglin: { manner: 'leave_alone', weight: 2 },
};

export const menaceOf = (kind: string): Menace => MENACES[kind] ?? ORDINARY;
