// What attacks the bot, and how each is dealt with. One line per kind of monster; a monster
// that is not listed is taken for an ordinary one that comes up and hits.
//
//   melee        comes up and hits: fought when armed, hidden from otherwise
//   ranged       shoots from afar: running away from it is no use, it is fought or hidden from
//   keep_away    not to be stood next to (it blows up, it poisons): distance first
//   deflect      shoots what can be struck back (a ghast): the reflex of the body deals with it, neither fought nor run from
//                until the bot is hurt
//   leave_alone  harmless until it is hit or looked at: neither fought nor run from
export type Manner = 'melee' | 'ranged' | 'keep_away' | 'leave_alone' | 'deflect';

export interface Menace {
    readonly manner: Manner;
    /** How much of a handful it is, an ordinary zombie being 1: what a fight is weighed with. */
    readonly weight: number;
    /** Left alone by one who wears a piece of armor whose name starts with this (piglins and gold). */
    readonly calmedBy?: string;
    /** Its attack sets the bot on fire: worth a place to hide from, and a potion of fire resistance. */
    readonly fiery?: true;
    /** Too tall (three blocks) to follow into a gap two blocks high: once angry, the bot hides from it in one, whatever it carries. */
    readonly tall?: boolean;
    /** Not to be stood next to, but an arrow reaches it: one who carries a bow shoots it from afar rather than run from it. */
    readonly shot?: true;
    /** An arrow does not touch it (it slips away, or turns it aside): a bow is no use against it. */
    readonly arrowproof?: true;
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
    blaze: { manner: 'ranged', weight: 2, fiery: true },
    phantom: { manner: 'ranged', weight: 1.5 },
    creeper: { manner: 'keep_away', weight: 3, shot: true },
    witch: { manner: 'keep_away', weight: 2, shot: true },
    ravager: { manner: 'keep_away', weight: 5 },
    // Its fireballs are struck back by a reflex of the body (compositions/deflect.ts); no sword reaches it, and running only gives it more time.
    ghast: { manner: 'deflect', weight: 3 },
    // The nether's own: hoglins and their zombie kin charge, a brute hits harder than any piglin, magma cubes are slimes that burn.
    hoglin: { manner: 'melee', weight: 2.5 },
    zoglin: { manner: 'melee', weight: 2.5 },
    piglin_brute: { manner: 'melee', weight: 3 },
    magma_cube: ORDINARY,
    warden: { manner: 'keep_away', weight: 10 },
    // Water: a guardian's beam reaches from afar and a drowned has no such reach, so the fight is to be had close or not at all.
    guardian: { manner: 'ranged', weight: 2 },
    elder_guardian: { manner: 'ranged', weight: 5 },
    // Fangs from the ground and vexes through the walls: not a fight for a sword alone, and no use running.
    evoker: { manner: 'keep_away', weight: 3, shot: true },
    vex: { manner: 'melee', weight: 1.5 },
    illusioner: { manner: 'ranged', weight: 2.5 },
    breeze: { manner: 'ranged', weight: 2.5, arrowproof: true },
    endermite: { manner: 'melee', weight: 0.5 },
    shulker: { manner: 'ranged', weight: 2 },
    wither: { manner: 'keep_away', weight: 12 },
    ender_dragon: { manner: 'keep_away', weight: 20 },
    // Neutral: they only turn on whoever strikes them (or, for an enderman, meets their eyes). The bot never starts it.
    enderman: { manner: 'leave_alone', weight: 3, tall: true, arrowproof: true },
    zombified_piglin: { manner: 'leave_alone', weight: 2 },
    // The game data files it under mobs; it follows a player about and is never an enemy.
    allay: { manner: 'leave_alone', weight: 0 },
    // Neutral only to someone wearing gold, which the bot does not: they charge, and a bastion holds many.
    piglin: { manner: 'melee', weight: 1.5, calmedBy: 'golden_' },
};

/**
 * Spawners that are broken rather than lit. A silverfish spawner stands on the stairs of the End portal, in a stronghold
 * whose walls hide more of them: it is done away with, as players do. Any other spawner is lit until it is quiet.
 */
export const BROKEN_SPAWNERS: ReadonlySet<string> = new Set(['silverfish']);

/** The game data files these under animals, but they attack on sight: they count as hostile mobs all the same. */
export const HOSTILE_ANYWAY: ReadonlySet<string> = new Set(['hoglin']);

export const menaceOf = (kind: string): Menace => (Object.hasOwn(MENACES, kind) ? (MENACES[kind] ?? ORDINARY) : ORDINARY);

/** Is this one neither a threat nor a target? What is only angry when it is hit must not be hit first. */
export const isLeftAlone = (kind: string): boolean => menaceOf(kind).manner === 'leave_alone';

/** The mobs whose attacks burn: what cover and fire resistance are for. */
export const FIERY: ReadonlySet<string> = new Set(Object.entries(MENACES).filter(([, menace]) => menace.fiery).map(([kind]) => kind));
