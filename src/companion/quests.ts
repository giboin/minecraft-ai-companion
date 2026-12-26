// What only a boss or a creature of a far structure gives: a shulker's shell, an evoker's totem, the wither's star. None is
// gathered: each is an adventure a player plans, often with friends, and a companion asked for one says what it takes,
// as a friend beside them would, instead of "it cannot be done". One line per such thing: the creature it comes from,
// the steps as said to the player, and why it is long and why it is dangerous alone.
//
// A step the bot can already do by itself carries the task that does it: the player is told the bot can start with it,
// and the task is sent on their word, checked like any other then. A step with a structure is a "locate" of it, offered when the seed tools
// know it. What a long search can find (an elytra, a blaze's rod) is not here: it is `SCARCE` (scarce.ts).
import type { ItemName } from './types.ts';

export interface QuestStep {
    /** The step, as said to the player. */
    readonly says: string;
    /** The task that does it, as the model writes it, when the bot can do this step by itself; `{count}` is the count asked for. */
    readonly task?: string;
    /**
     * Another way to the thing than the steps before it (a raid for a totem, beside the mansion): its task is offered only when the
     * plan starts it right where the bot stands. Offered otherwise, the yes sent both ways at once, the second a search again.
     */
    readonly orElse?: true;
    /** A structure the seed tools find, for a "locate" offered when they know it. */
    readonly structure?: string;
    /**
     * Without the seed, the next step's task finds the structure by itself, on a far search (trial chambers: their spawners are
     * noted as their chunks load, and dug down to). Told only "find trial chambers" with nothing to send for it, a model would say
     * the quest cannot start.
     */
    readonly foundByNext?: true;
    /**
     * What finding the structure is when the seed does not tell where it lies, said to the player before they agree: without the
     * seed, a totem's search went for the nearest patch of dark forest and wandered about it, a long way out for next to no chance.
     */
    readonly blind?: string;
    /**
     * Where a bot is once the step is behind it: in the End (`the_end`), or out on its outer islands (`outer_end`), the dragon
     * dead and a gateway crossed. A bot in the End offered to go to the End.
     */
    readonly behind?: 'the_end' | 'outer_end';
}

export interface Quest {
    readonly item: ItemName;
    /** What is made of it by smelting, which the planner does not walk back from (a sponge, a wet sponge dried). */
    readonly also?: readonly ItemName[];
    /** The creature (or the place) it comes from. */
    readonly from: string;
    readonly steps: readonly QuestStep[];
    /** What makes it long. */
    readonly long: string;
    /**
     * What still makes it long once the way there is behind (a step's `behind`: in the End), when that is not `long`; null when
     * nothing does. Told the trip in the End already, a small model offered to make the twelve eyes of ender first.
     */
    readonly longThere?: string | null;
    /** What makes it dangerous for one alone. */
    readonly danger: string;
}

const TO_THE_END: QuestStep = { says: 'go to the End, through the portal of a stronghold (twelve ender_eye)', task: '{"type":"goto","place":"the end"}', behind: 'the_end' };
const DRAGON: QuestStep = { says: 'kill the ender_dragon', task: '{"type":"kill","mob":"ender_dragon","count":1,"as_is":false,"risky":false}', behind: 'outer_end' };
const THROUGH_GATEWAY: QuestStep = { says: 'throw an ender_pearl into an end_gateway that opens after it, to the outer islands', behind: 'outer_end' };
const SKULLS: QuestStep = { says: 'farm three wither_skeleton_skull in a fortress of the Nether (one kill in forty drops one)', task: '{"type":"obtain","item":"wither_skeleton_skull","count":3}' };
const SOUL_SAND: QuestStep = { says: 'gather four soul_sand', task: '{"type":"obtain","item":"soul_sand","count":4}' };
const SUMMON: QuestStep = {
    says: 'build the wither out of them, a T of soul_sand with the skulls on top, and fight it: 300 health, it blows up as it wakes and flies',
    task: '{"type":"kill","mob":"wither","count":1,"as_is":false,"risky":false}',
};

export const QUESTS: readonly Quest[] = [
    {
        item: 'shulker_shell',
        from: 'shulker',
        steps: [
            TO_THE_END,
            DRAGON,
            THROUGH_GATEWAY,
            // Once out there the search heads for a city by the seed, or spirals; in the city it fights its shulkers tower by tower.
            { says: 'find an End city out there and kill the shulker hidden in its walls (one in two drops a shulker_shell)', task: '{"type":"search","item":"shulker_shell","count":{count}}' },
        ],
        long: 'the End is reached through a stronghold, the dragon first, then a search of the outer islands',
        danger: "a shulker's bullet lifts whoever it strikes into the air, high over the void, where a fall loses everything carried",
    },
    {
        item: 'totem_of_undying',
        from: 'evoker',
        steps: [
            {
                says: 'find a woodland mansion, in a dark forest often thousands of blocks away',
                structure: 'woodland_mansion',
                blind: 'without the seed tools I do not know where one is: I would head for the nearest dark forest I see and wander about it, and mansions are so rare that I will most likely find none',
            },
            // The search heads for the mansion by the seed, or for a dark forest; there, it walks the rooms for its evokers.
            { says: 'walk its rooms and kill an evoker (each drops one totem_of_undying)', task: '{"type":"search","item":"totem_of_undying","count":{count}}' },
            {
                orElse: true,
                says: 'or else, in a village, drink an ominous_bottle (a pillager captain drops one) and fight the raid it brings to its end: an evoker comes in its last wave, on normal difficulty',
                task: '{"type":"obtain","item":"totem_of_undying","count":{count}}',
            },
        ],
        long: 'a mansion lies very far, and its rooms are a maze; a raid is five waves',
        danger: 'a vindicator takes an iron-clad player down in a few blows, an evoker calls up fangs and vex that fly through walls, and a ravager outruns and tramples whoever stands before it',
    },
    {
        item: 'nether_star',
        from: 'wither',
        steps: [SKULLS, SOUL_SAND, SUMMON],
        long: 'the skulls are a long farm, a kill at a time',
        danger: 'the wither breaks the blocks around it, withers whatever it strikes and shields itself from arrows below half health: it is fought prepared, underground or with friends',
    },
    {
        item: 'wither_rose',
        from: 'wither',
        steps: [
            SKULLS,
            SOUL_SAND,
            // Among the animals of the field, the bot wakes the wither, fights it while it kills them, and picks their roses after.
            { says: 'build the wither among animals (cows, sheep, pigs...), and fight it while it kills them: each one it kills leaves a wither_rose where it falls', task: '{"type":"obtain","item":"wither_rose","count":{count}}' },
        ],
        long: 'the skulls are a long farm, a kill at a time',
        danger: 'it means a wither awake: it breaks the blocks around it and withers whatever it strikes',
    },
    {
        item: 'trident',
        from: 'drowned',
        steps: [
            // The search heads for the water, and fights each drowned holding one where it is: in the water, or on the shore at night.
            {
                says: 'find drowned holding a trident, in the oceans and rivers (about one drowned in sixteen holds one), and kill them until one drops it (one in twelve does, a little more with looting)',
                task: '{"type":"search","item":"trident","count":{count}}',
            },
        ],
        long: 'about a dozen drowned holding a trident killed, a couple of hundred drowned looked over to find them, most of them in water',
        danger: 'a drowned throws its trident from afar and it strikes hard, and the fight is under water, where breath runs out',
    },
    {
        item: 'wet_sponge',
        also: ['sponge'],
        from: 'elder_guardian',
        steps: [
            { says: 'find an ocean monument, deep under the sea', structure: 'ocean_monument' },
            { says: 'get in under water and kill its three elder_guardian (each drops one), or find its rooms of sponge' },
        ],
        long: 'the monument is a maze of flooded rooms, crossed holding one breath after another',
        danger: 'an elder guardian makes whoever is near too weary to dig, and the guardians fire beams from afar, all under water',
    },
    {
        item: 'breeze_rod',
        from: 'breeze',
        steps: [
            { says: 'find trial chambers, deep underground', structure: 'trial_chambers', foundByNext: true },
            // The search heads for the chambers by the seed, digs down to them, and walks up to each ready spawner of breezes.
            { says: 'wake each trial_spawner that makes a breeze and kill them (each drops one or two breeze_rod)', task: '{"type":"search","item":"breeze_rod","count":{count}}' },
        ],
        long: 'the chambers are deep and hidden, a long dig or a long search',
        danger: "a trial spawner sends wave after wave, and a breeze's wind charges throw whoever they hit about",
    },
    {
        item: 'heavy_core',
        from: 'ominous_vault',
        steps: [
            { says: 'find trial chambers, deep underground', structure: 'trial_chambers', foundByNext: true },
            // In the chambers, the bot drinks the bottle (unless the player's omen made the spawners ominous already), fights each
            // spawner's waves beside the player, and opens the ominous vaults with its own keys: each player has a share of every vault.
            {
                says: 'in the chambers, drink an ominous_bottle, which turns their trial_spawner ominous; fight the waves of each ominous trial_spawner until it gives its reward, an ominous_trial_key about three times in ten; open an ominous vault with each key, one in a dozen or so holds a heavy_core (ominous bottles themselves are dropped by pillager captains)',
                task: '{"type":"obtain","item":"heavy_core","count":{count}}',
            },
        ],
        long: 'it takes a dozen ominous vaults opened or so, and three ominous spawners beaten for each key',
        danger: 'the ominous spawners send stronger waves and throw potions and harm about',
    },
    // What the End holds is searched for once there (SCARCE): from another world, the way there is the quest.
    {
        item: 'elytra',
        from: 'end_ship',
        steps: [
            TO_THE_END,
            DRAGON,
            THROUGH_GATEWAY,
            { says: 'find an End city with a ship beside it, and take the elytra from the item_frame at its stern', task: '{"type":"search","item":"elytra","count":1}' },
        ],
        long: 'the End is reached through a stronghold, the dragon first, then a search of the outer islands, where few cities have a ship',
        danger: "the cities are full of shulkers, whose bullets lift whoever they strike over the void, where a fall loses everything carried",
    },
    {
        item: 'dragon_egg',
        from: 'ender_dragon',
        steps: [TO_THE_END, DRAGON, { says: 'make the egg fall from the top of the exit portal onto a torch', task: '{"type":"obtain","item":"dragon_egg","count":1}' }],
        long: 'the End is reached through a stronghold, twelve ender_eye to make',
        longThere: 'the dragon is fought first',
        danger: 'the dragon is the hardest fight of the game: its breath hurts through any armor, and it knocks whoever it charges off its island',
    },
    {
        item: 'dragon_breath',
        from: 'ender_dragon',
        steps: [
            TO_THE_END,
            // On the island, the bot waits for the dragon's strafe and fills each bottle at the edge of a cloud its fireballs leave.
            { says: 'while the dragon lives, fill a glass_bottle in each of the purple clouds its fireballs leave on the ground', task: '{"type":"obtain","item":"dragon_breath","count":{count}}' },
        ],
        long: 'the End is reached through a stronghold, twelve ender_eye to make',
        longThere: null,
        danger: "it means standing in the dragon's way while it lives, and its breath hurts through any armor",
    },
];

export const questFor = (item: string): Quest | undefined => QUESTS.find(quest => quest.item === item || quest.also?.includes(item));

/** The quest of a creature asked to be killed: the first that comes from it, unless killing it is a step the bot does itself (the dragon). */
export const questFrom = (mob: string): Quest | undefined =>
    QUESTS.some(quest => quest.steps.some(step => step.task?.includes(`"mob":"${mob}"`))) ? undefined : QUESTS.find(quest => quest.from === mob);
