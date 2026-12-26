// What attacks the bot, and how each is dealt with. One line per kind of monster; a monster
// that is not listed is taken for an ordinary one that comes up and hits.
//
//   melee        comes up and hits: fought when armed, hidden from otherwise
//   ranged       shoots from afar: running away from it is no use, it is fought or hidden from
//   keep_away    not to be stood next to (it blows up, it poisons): distance first
//   deflect      what the reflexes of the body deal with (a ghast's fireballs struck back, the dragon's breath and charge dodged):
//                neither fought nor run from until the bot is hurt, never walked up to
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
    /**
     * Charges whoever comes near while its young is by it, without being struck first (a polar bear and its cub): kept away
     * from, as a player gives it a wide berth, and an enemy like any other once it has struck.
     */
    readonly guardsYoung?: true;
    /** Too tall (more than two blocks) to follow into a gap two blocks high: once angry, the bot hides from it in one, whatever it carries. */
    readonly tall?: boolean;
    /** Not to be stood next to, but an arrow reaches it: one who carries a bow shoots it from afar rather than run from it. */
    readonly shot?: true;
    /**
     * Not to be stood next to, but one with a shield and a blade strikes it as a player does: each blow knocks it back out of
     * its blast, and once it swells the shield turned to it takes the whole blast. Run from, it follows (a creeper kept a bot in
     * diamond running for fifty blocks), and its blast comes in the back.
     */
    readonly parried?: true;
    /** An arrow does not touch it (it slips away, or turns it aside): a bow is no use against it. */
    readonly arrowproof?: true;
    /**
     * It shuts itself in a shell (its `peek` reads 0): an arrow glances off and a blow loses four fifths of itself to the shell's
     * armor. It opens to shoot: shot and struck while it is open, as players wait for the lid.
     */
    readonly shelled?: true;
    /**
     * It never leaves where it sits: it comes to nobody, and a crowd of them is no horde to hide from. Weighed only once within
     * reach, one at a time, as a player clears the turrets of an End city: ten shulkers on the towers around sent a bot into a
     * hole over and over, in the middle of its hunt.
     */
    readonly fixed?: true;
    /**
     * A wall is no cover from it (it flies through blocks, or its blast goes through them): a hole dug is a trap, it is
     * fought or run from instead.
     */
    readonly throughWalls?: true;
    /** How far one not to be stood next to is kept from, when that is further than a creeper's blast. */
    readonly keepAt?: number;
    /**
     * It lives in the water and, by day, goes only after whoever is in it: the shore is out of its reach. Hurt in the water, the
     * bot gets out onto dry land (no hole is a shelter there, and a swim away gives it a back to throw at); hunted, it is drawn to
     * the shallows, where the bot stands, rather than dived after.
     */
    readonly waterbound?: true;
    /** It runs faster than the bot: not run from on foot but dug in from, where it cannot reach. */
    readonly outruns?: true;
    /** It comes with a raid on a village: while one is on, the bot goes for it wherever it is in the village, as a player does. */
    readonly raider?: true;
    /**
     * It calls up others (an evoker: vexes, and fangs out of the ground): in sight, it is struck before anything nearer, since what
     * it calls keeps coming while it lives. Fought nearest first, a bot in diamond struck zombies and vexes while an evoker's fangs,
     * which armour does nothing against, killed it in twelve seconds.
     */
    readonly summoner?: true;
    /** How far what shoots reaches: a flight from it goes beyond, else it only gives it a back to shoot at. */
    readonly reach?: number;
    /**
     * The most one blow of it takes (normal difficulty) before armor, when that is more than an ordinary monster's: two of
     * them, as the armor worn leaves them, are what the bot does not stay to take.
     */
    readonly hits?: number;
    /**
     * What its blow goes on taking once struck, whatever is worn (normal difficulty): a wither skeleton withers what it hits,
     * one health every two seconds for ten. Counted once, not per blow: a blow struck again only draws it out.
     */
    readonly lingers?: number;
    /** Its blow goes through armor (a guardian's beam is magic, in the main): `hits` is what it takes whatever is worn. */
    readonly throughArmor?: true;
    /** The world it lives in and never leaves, where it is always to be found while it lives (the dragon, in the End). */
    readonly lair?: string;
    /** What heals it from afar while it stands: destroyed first, as a player does (the crystals on the dragon's pillars). */
    readonly healedBy?: string;
    /**
     * What is carried into its lair, gathered beforehand as a player does: once there, nothing more is to be had (no gravel nor
     * chicken in the End to make arrows of). `food` stands for anything eaten. Not asked once the bot is in the lair already:
     * then the fight is fought with what is carried; nor when the player says to go as the bot is (`asIs` of a kill).
     */
    readonly provisions?: readonly { readonly items: readonly string[] | 'food'; readonly count: number }[];
    /**
     * Creatures of its lair that the fight against it deals with itself, while it lasts: the angry endermen of the End are struck
     * first by the dragon's own fight (compositions/dragon.ts), down from a column if need be, where the engine's defense would cut
     * the fight short for them, column and all.
     */
    readonly escort?: readonly string[];
    /**
     * Fought by a composition of its own that stands back to heal and eat by itself (compositions/wither.ts): while its kill is the
     * task, wherever it is, the engine's defense leaves it to that fight, hurt or not, as the dragon's in its lair.
     */
    readonly ownFight?: true;
}

const ORDINARY: Menace = { manner: 'melee', weight: 1 };

/** The colours a bed comes in: any of them will do. */
const BED_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'] as const;

export const MENACES: Readonly<Record<string, Menace>> = {
    zombie: ORDINARY,
    husk: ORDINARY,
    drowned: { manner: 'melee', weight: 1, waterbound: true },
    // One with a trident (bricks.kindsOf) throws it from ten blocks off every two seconds, eight a throw: two of them took a bot
    // that dived after them from nineteen health to its death in six seconds. A shield takes the throw.
    drowned_with_trident: { manner: 'ranged', weight: 2, reach: 10, hits: 8, waterbound: true },
    zombie_villager: ORDINARY,
    spider: ORDINARY,
    slime: ORDINARY,
    silverfish: { manner: 'melee', weight: 0.5 },
    cave_spider: { manner: 'melee', weight: 1.5 },
    // Its axe takes thirteen, eight and a half through iron armor, once a second: iron armor and an iron sword died to it in
    // three seconds. A raid's vindicators are gone for only by one who can take three of those blows.
    vindicator: { manner: 'melee', weight: 2.5, hits: 13, raider: true },
    // Its stone sword takes eight (four and a half through iron), and the wither that follows five more, which kills: a bot in
    // iron hunting them stayed in the fight down to seven, and the wither finished it as it ran. Twenty health takes a blade three
    // or four blows, about as long as it takes it to strike three times: one is a fight for iron and a shield, two at once are
    // not (two of them took thirteen health from one in iron in a second). Weighed as a hoglin. Run from, it keeps up, and the
    // fortress holds more of them: three bots in iron died fleeing. It stands two blocks and a half: a gap two high in a wall
    // keeps it out, and it is struck from in there, as players farm them.
    wither_skeleton: { manner: 'melee', weight: 4, hits: 8, lingers: 5, tall: true },
    skeleton: { manner: 'ranged', weight: 1.5 },
    stray: { manner: 'ranged', weight: 1.5 },
    bogged: { manner: 'ranged', weight: 1.5 },
    pillager: { manner: 'ranged', weight: 1.5, raider: true },
    blaze: { manner: 'ranged', weight: 2, fiery: true },
    phantom: { manner: 'ranged', weight: 1.5 },
    creeper: { manner: 'keep_away', weight: 3, shot: true, parried: true },
    witch: { manner: 'keep_away', weight: 2, shot: true, raider: true },
    // A hundred health and twelve a blow, tossing what it hits: no fight for a blade (an iron sword and iron armor died to two
    // blows of one in a raid), nor for a few arrows. It charges: kept twelve blocks off.
    // It outruns a bot on foot: three that ran from one were caught and killed from behind. Its blow does not reach down a hole.
    ravager: { manner: 'keep_away', weight: 5, keepAt: 12, hits: 12, raider: true, outruns: true },
    // Its fireballs are struck back by a reflex of the body (compositions/deflect.ts); no sword reaches it, and running only gives it more time.
    ghast: { manner: 'deflect', weight: 3 },
    // The nether's own: hoglins and their zombie kin charge, a brute hits harder than any piglin, magma cubes are slimes that burn.
    // A hoglin has forty points of health and hits for up to eight, tossing its victim up: an iron sword and a chestplate
    // took it on at full health and died in eight seconds. It is a fight for full iron and a better blade, else it is run from.
    hoglin: { manner: 'melee', weight: 4 },
    zoglin: { manner: 'melee', weight: 4 },
    piglin_brute: { manner: 'melee', weight: 3 },
    magma_cube: ORDINARY,
    // Blind, it goes by what it hears and smells. Its sonic boom reaches fifteen blocks across through any wall, armor and
    // shield aside, and a hole dug is heard: kept beyond that reach, never fought.
    warden: { manner: 'keep_away', weight: 10, throughWalls: true, keepAt: 16 },
    // Water: a guardian's beam reaches from afar and a drowned without a trident has no such reach, so the fight is to be had close or not at all.
    // The beam reaches fifteen blocks (an elder's fourteen) and a guardian come up to swims off while it charges: several are
    // swum away from, beyond that reach, not chased.
    // A beam took six to seven health in one go through iron armor: what it takes is counted whatever is worn.
    guardian: { manner: 'ranged', weight: 2, reach: 15, hits: 8, throughArmor: true },
    elder_guardian: { manner: 'ranged', weight: 5, reach: 14, hits: 12, throughArmor: true },
    // Its fangs rise from the ground under whoever it looks at, from afar, and its vexes go through walls: running is no use,
    // and it is gone for, as a player does (it has the health of a zombie).
    evoker: { manner: 'ranged', weight: 3, throughWalls: true, raider: true, summoner: true },
    vex: { manner: 'melee', weight: 1.5, throughWalls: true, raider: true },
    illusioner: { manner: 'ranged', weight: 2.5, raider: true },
    breeze: { manner: 'ranged', weight: 2.5, arrowproof: true },
    endermite: { manner: 'melee', weight: 0.5 },
    // Its bullets follow their target round corners and lift whoever they strike for ten seconds (struck back by a reflex,
    // compositions/deflect.ts; the lift itself, compositions/levitation.ts). Thirty health.
    shulker: { manner: 'ranged', weight: 2, shelled: true, fixed: true },
    // Three hundred health, skulls that blow up and wither, a blast as it wakes, and arrows turned aside below half: met by chance,
    // it is kept away from; asked to kill it, its own fight takes it on (compositions/wither.ts). Hurt, it breaks every block around
    // it, and its skulls blow up whatever they land on: a hole dug from it is a grave (a bot dug in beside one died there).
    wither: { manner: 'keep_away', weight: 12, ownFight: true, throughWalls: true },
    // Never stood next to by chance: only a "kill" goes up to it, when it perches (compositions/dragon.ts). Otherwise its breath and
    // its charge are dodged by a reflex (compositions/breath.ts): no shelter dug from it while the bot is healthy, nor a fight with
    // nothing in reach (an idle bot in the End went from one to the other for ever).
    // Twenty arrows lose the fight: its crystals alone take a dozen. Blocks to bridge from the arrival platform to the island
    // and to pillar up to a crystal too high to reach from the ground. Armor no worse than iron, a piece for each slot: its
    // charge and its fireballs hit hard, and no player goes in bare (armor.ts puts it on as soon as it is carried).
    ender_dragon: {
        manner: 'deflect',
        weight: 20,
        lair: 'the_end',
        healedBy: 'end_crystal',
        provisions: [
            { items: ['bow'], count: 1 },
            { items: ['arrow', 'spectral_arrow', 'tipped_arrow'], count: 64 },
            { items: 'food', count: 16 },
            { items: ['cobblestone', 'dirt'], count: 64 },
            // Poured under the feet when knocked off a column: water breaks any fall (compositions/fall.ts).
            { items: ['water_bucket'], count: 1 },
            // Worn in the End (armor.ts): the island swarms with endermen, and one met eye to eye on a column is a death.
            { items: ['carved_pumpkin'], count: 1 },
            // Put down by the End portal and clicked before the way in (compositions/bed.ts, `spawnBy`): a death in the fight
            // comes back beside the portal, not at the far spawn of the world (AltoClef's way).
            { items: BED_COLORS.map(color => `${color}_bed`), count: 1 },
            ...(['helmet', 'chestplate', 'leggings', 'boots'] as const).map(piece => ({ items: ['iron', 'diamond', 'netherite'].map(tier => `${tier}_${piece}`), count: 1 })),
        ],
        escort: ['enderman'],
    },
    // Neutral: they only turn on whoever strikes them (or, for an enderman, meets their eyes). The bot never starts it.
    enderman: { manner: 'leave_alone', weight: 3, tall: true, arrowproof: true },
    zombified_piglin: { manner: 'leave_alone', weight: 2 },
    // The game data files it under mobs; it follows a player about and is never an enemy.
    allay: { manner: 'leave_alone', weight: 0 },
    // Animals of the game data that strike back, or strike first near their young: harmless until they hit, then enemies
    // like any other (bricks/anger.ts). A polar bear went on mauling a bot on its way, six a blow, until it died: being an
    // animal, it never counted. With its cub by it, it charges whoever comes near: a bot exploring a frozen sea walked up to
    // one twice and died twice.
    polar_bear: { manner: 'leave_alone', weight: 2, guardsYoung: true },
    wolf: { manner: 'leave_alone', weight: 1 },
    bee: { manner: 'leave_alone', weight: 0.5 },
    goat: { manner: 'leave_alone', weight: 1 },
    panda: { manner: 'leave_alone', weight: 1 },
    llama: { manner: 'leave_alone', weight: 0.5 },
    trader_llama: { manner: 'leave_alone', weight: 0.5 },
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

/**
 * The kind a creature is weighed as, of those it answers to (bricks.kindsOf): the most precise one listed here, a drowned with
 * a trident before a drowned.
 */
export const menaceKind = (kinds: readonly string[]): string => [...kinds].reverse().find(kind => Object.hasOwn(MENACES, kind)) ?? kinds[0] ?? '';

export const menaceOf = (kind: string): Menace => (Object.hasOwn(MENACES, kind) ? (MENACES[kind] ?? ORDINARY) : ORDINARY);

/** Is this one neither a threat nor a target? What is only angry when it is hit must not be hit first. */
export const isLeftAlone = (kind: string): boolean => menaceOf(kind).manner === 'leave_alone';

/** The mobs whose attacks burn: what cover and fire resistance are for. */
export const FIERY: ReadonlySet<string> = new Set(Object.entries(MENACES).filter(([, menace]) => menace.fiery).map(([kind]) => kind));

/** What comes with a raid: fought wherever it is in the village while one is on. */
export const RAIDERS: readonly string[] = Object.entries(MENACES).flatMap(([kind, menace]) => (menace.raider ? [kind] : []));
