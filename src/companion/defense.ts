// What to do about the monsters around: one decision, made here and nowhere else, from what
// the bot is and what it faces. No LLM, no game: a situation in, a response out, with the
// reason, so that it can be tested, logged and argued with.
//
//   fight     armed, in good health, and not outnumbered; with a bow, what is not to be stood next to is shot
//   retreat   something not to be stood next to is close: distance first
//   withdraw  where digging in is no cover (the nether): leave by the portal, when one is known
//   shelter   hurt, bare-handed or outnumbered: dig in, close the hole, wait; decided while
//             they are still on their way, since digging in takes a few seconds
//   cover     what shoots fire is about and the bot is not proof against it: behind a block, striking what comes round
//   nothing   nothing close enough to matter
//
// Running away is not on the list: on foot, at night, it only leads to the next monster.
// It is what is left when there is no way to dig in.
import { menaceOf, type Menace } from './threats.ts';

/** What a threat is to be taken for: a neutral one that turned angry hits like an ordinary monster. */
const menaceOfThreat = (threat: { readonly kind: string; readonly angry?: boolean }): Menace => {
    const menace = menaceOf(threat.kind);
    return menace.manner === 'leave_alone' && threat.angry ? { ...menace, manner: 'melee' } : menace;
};

export interface Situation {
    readonly health: number;
    /** Armor points worn, 0 to 20 (armor.ts). */
    readonly armor: number;
    /** Damage of the best weapon carried; 1 with bare hands. */
    readonly weapon: number;
    /** A bow and arrows are carried: what is not to be stood next to can be shot from where the bot stands. */
    readonly bow?: boolean;
    /** A shield is in the off-hand: blows and arrows from the front are blocked. */
    readonly shield?: boolean;
    readonly threats: readonly { readonly kind: string; readonly distance: number; /** A neutral mob that has been provoked: it is then a melee enemy like any other. */ readonly angry?: boolean; /** A mother with its young by it: given a wide berth before it charges. */ readonly guarding?: boolean }[];
    /** What armor is worn, by name. */
    readonly worn?: readonly string[];
    /** The world the bot is in; left out for the overworld. */
    readonly world?: string;
    /** How far the nearest portal known in this world is, null when none is. */
    readonly portal?: number | null;
    /** The effect of fire resistance is on: fire is no harm, and the shooters of it are fought like any other. */
    readonly fireproof?: boolean;
    /** A cell hidden from the shooters of fire is near. Only asked when there are some. */
    readonly cover?: boolean;
    /** A wall near enough to dig into, where something three blocks tall cannot follow. Only asked when one is angry. */
    readonly niche?: boolean;
    /** The creatures a hunt under way goes after: one of them that turns on the bot is the hunt going on, not a danger to answer. */
    readonly hunting?: readonly string[];
    /**
     * The creatures a fight under way deals with itself, hurt or not: the dragon and its endermen, in the End, where its own fight
     * stands back to heal (dragon.ts). A hole dug beside a perched dragon is a death.
     */
    readonly owned?: readonly string[];
    /** On a creature it steers (a horse): it runs twice as fast as any monster, which is outrun unless it is already beside the bot. */
    readonly mounted?: boolean;
    /** In the water, under it or swimming at its top: a hole dug there fills with it, and is no shelter. */
    readonly submerged?: boolean;
    /** A raid is on in the village the bot is in: armed and not hurt, it stands and fights rather than dig in and leave the villagers. */
    readonly raid?: boolean;
    /**
     * Digging in failed here a moment ago (a floor over a hollow, the rooms of trial chambers): no hole is decided again, or the
     * fight that stands in for it is broken off every second for a shelter that fails as often (a bot died so, in trial chambers).
     */
    readonly undiggable?: boolean;
}

type Threat = Situation['threats'][number];

export type Response =
    | { readonly do: 'nothing' }
    | { readonly do: 'fight'; readonly within: number; readonly why: string }
    | {
          readonly do: 'retreat';
          readonly distance: number;
          readonly why: string;
          /** Run from hurt: the health to mend to, out of reach, before going back to what the bot was doing. */
          readonly mendTo?: number;
          /** Out of the water onto dry land, rather than away: what is about keeps to the water (`waterbound`). */
          readonly ashore?: true;
      }
    | { readonly do: 'shelter'; readonly why: string; /** Hiding from something too tall to follow into a gap two blocks high, not from a crowd. */ readonly tall?: true }
    | { readonly do: 'withdraw'; readonly why: string }
    | { readonly do: 'cover'; readonly why: string };

/** Past this, a monster is not yet the bot's business. */
export const ALERT = 12;
/**
 * Further off, monsters still count when there are too many of them, or the bot is bare-handed:
 * digging in takes a few seconds, and a zombie walks that far in about as long.
 */
export const HORIZON = 18;
/** Within this, it is. */
export const CLOSE = 6;
/** How far to stay from what blows up. */
const BLAST = 7;
/** A mother by its young is not come closer to than this: at ten, one charged before the bot had turned away. */
const GUARDED = 16;
/** Below this health, any monster in the neighbourhood is one too many. */
export const HURT = 8;
/** How many times what it otherwise takes on the bot stands up to, in a raid on the village it is in. */
const RAID_ODDS = 2;
/** What is mended to at least, out of reach, after running from hurt. */
const MENDED = 14;
const FULL_HEALTH = 20;
/** The least a weapon does: a wooden sword. Bare hands and tools do not count. */
export const ARMED = 4;
/** The damage of a stone sword: what an armed bot's two monsters are counted with. */
const SHARP = 5;
const FIGHT_REACH = 8;
/** Within this, a monster is beside the bot: struck, not dug in from. */
const ARM_REACH = 2;
/** A burning shooter this close is struck rather than hidden from. */
export const FIERY_STRIKE = 4;

/**
 * Out of what cannot be fought: dig in, or where that is no cover leave by a portal, or run. Digging
 * in in the nether is a trap: netherrack keeps a fire going for ever, a ghast's fireball lights it,
 * and the bot burns in its hole.
 */
function hide(situation: Situation, why: string, shooters: readonly Threat[] = [], piercers: readonly Threat[] = [], others = 0): Response {
    if (situation.world !== 'the_nether') {
        // In the water there is no hole to dig, and what shoots there (guardians) swims off from a blade: more than can be
        // handled, or hurt, the bot swims away beyond their reach. Seen in play: an iron sword against a monument's guardians,
        // struck at as they shot, died in ten seconds.
        // What keeps to the water does not follow onto the bank: up it, out of their throw, is the way out. A swim away gave two
        // drowned a back to throw their tridents at until the bot died; a hole dug in the sand of the bank, under their throws, too.
        const about = situation.threats.filter(threat => threat.distance <= HORIZON && menaceOfThreat(threat).manner !== 'leave_alone');
        if (about.length > 0 && about.every(threat => menaceOfThreat(threat).waterbound)) return { do: 'retreat', distance: BLAST + 9, ashore: true, why: `${why}: up the bank, out of their reach` };
        if (situation.submerged) return { do: 'retreat', distance: Math.max(BLAST + 9, ...shooters.map(threat => (menaceOfThreat(threat).reach ?? 0) + 5)), why: `${why}, in the water, where no hole is a shelter` };
        // No hole to be had here: an armed bot in health stands and fights, since what is on its heels is not shaken off by
        // running; hurt, it runs and mends out of reach (a bot at seven health kept striking at the husks of a trial spawner, and died).
        if (piercers.length === 0 && situation.undiggable) {
            if (situation.weapon >= ARMED && situation.health >= HURT) return { do: 'fight', within: FIGHT_REACH, why: `${why}, and no hole to dig in here: strike` };
            return { do: 'retreat', distance: BLAST + 9, why: `${why}, and no hole to dig in here`, ...(situation.health < HURT ? { mendTo: MENDED } : {}) };
        }
        if (piercers.length === 0) return { do: 'shelter', why };
        // What goes through walls finds the bot in its hole. What can be struck (vexes) is, by one who is armed: they fly
        // faster than it runs. What cannot (a warden) is walked away from, beyond its reach; so is a horde that comes with them
        // (an evoker among five vindicators): `others`, the weight of what walls would stop, more than twice what the bot takes on.
        const beyond = piercers.filter(threat => menaceOfThreat(threat).manner === 'keep_away');
        if (beyond.length === 0 && situation.weapon >= ARMED && others <= RAID_ODDS * capacityOf(situation)) return { do: 'fight', within: Math.max(FIGHT_REACH, ...piercers.map(threat => Math.ceil(threat.distance) + 1)), why: `${why}, and a wall is no cover from a ${piercers[0]!.kind}: strike` };
        return { do: 'retreat', distance: Math.max(BLAST + 9, ...beyond.map(threat => (menaceOfThreat(threat).keepAt ?? 0) + 5)), why: `${why}, and a wall is no cover from a ${(beyond[0] ?? piercers[0])!.kind}` };
    }
    if (situation.portal != null) return { do: 'withdraw', why };
    // No portal to leave by: running from what shoots only gives it a back to shoot at (two blazes killed a bot that
    // ran, seen in play), and there is no hole to dig. Armed, the bot goes for them, as a player would.
    if (shooters.length > 0 && situation.weapon >= ARMED) return { do: 'fight', within: Math.max(FIGHT_REACH, ...shooters.map(threat => Math.ceil(threat.distance) + 1)), why: `${why}, and nowhere to hide from what shoots: strike` };
    return { do: 'retreat', distance: BLAST + 9, why };
}

const shoots = (threat: { readonly kind: string }): boolean => menaceOf(threat.kind).manner === 'ranged';

/**
 * What one blow of a kind takes from a bot wearing `armor` points, by the game's own reckoning (toughness left out: what is
 * worn counts for a little less than it does). Zero for what hits no harder than an ordinary monster.
 */
/**
 * The health under which the bot does not stay beside one of a kind: two of its blows as the armor leaves them, and what
 * they go on taking after (the wither of a wither skeleton), never less than `HURT`.
 */
export const leavesAt = (kind: string, armor: number): number => Math.max(HURT, 2 * blowOf(kind, armor) + (menaceOf(kind).lingers ?? 0));

export function blowOf(kind: string, armor: number): number {
    const { hits, throughArmor } = menaceOf(kind);
    if (hits === undefined) return 0;
    if (throughArmor) return hits;
    return hits * (1 - Math.min(20, Math.max(armor / 5, armor - hits / 2)) / 25);
}
const pierces = (threat: { readonly kind: string }): boolean => menaceOf(threat.kind).throughWalls === true;

/** What an ordinary monster's blow takes before armor, on normal difficulty: a zombie's, a husk's. */
const ORDINARY_HIT = 3;
/** Within this, a monster is one of those striking the bot in the same moment. */
const PRESSING = 3;
/** The health of an ordinary monster, a zombie's: one of weight w stands up to about w times as many blows. */
const ORDINARY_HEALTH = 20;
/** What is kept in hand at the end of a fight taken on hurt: a stray arrow, a blow more than reckoned. */
const DUEL_MARGIN = 2;

/** One blow of a kind as the armor leaves it, an ordinary monster's for what hits no harder (`blowOf` gives those nothing). */
function strikeOf(kind: string, armor: number): number {
    const { hits, throughArmor } = menaceOf(kind);
    if (hits !== undefined) return blowOf(kind, armor);
    return throughArmor ? ORDINARY_HIT : ORDINARY_HIT * (1 - Math.min(20, Math.max(armor / 5, armor - ORDINARY_HIT / 2)) / 25);
}

/**
 * Hurt, with what comes at it on foot and keeps pace, a fight the bot wins before it is down: the blows it takes while it
 * strikes them all down, every one of them striking all along (more than they do), leave it standing. A player at six health in
 * diamond turns on the zombie at its heels and kills it in three blows; a bot that ran from one dug a stair up out of trial
 * chambers with the zombie striking its back for fifteen seconds, from five health to none.
 */
function winsDuel(situation: Situation, threats: readonly Threat[]): boolean {
    if (situation.weapon < ARMED || threats.length === 0) return false;
    if (!threats.every(threat => menaceOfThreat(threat).manner === 'melee' && !pierces(threat) && !menaceOfThreat(threat).lingers)) return false;
    const blows = threats.reduce((sum, threat) => sum + Math.ceil((menaceOfThreat(threat).weight * ORDINARY_HEALTH) / situation.weapon), 0);
    const taken = blows * threats.reduce((sum, threat) => sum + strikeOf(threat.kind, situation.armor), 0);
    return situation.health - taken >= DUEL_MARGIN;
}

/**
 * Two rounds of the blows of all that strike the bot at once, as the armor worn leaves them: what a crowd takes in a second or
 * two. Two blows of the hardest alone was the line, and with three husks and a slime at its side a bot went from eight to four
 * in a second, then died digging its hole.
 */
function volleyOf(situation: Situation, threats: readonly Threat[]): number {
    const pressing = threats.filter(threat => threat.distance <= PRESSING && menaceOfThreat(threat).manner !== 'keep_away' && menaceOfThreat(threat).manner !== 'deflect');
    if (pressing.length < 2) return 0;
    return 2 * pressing.reduce((sum, threat) => sum + strikeOf(threat.kind, situation.armor), 0);
}

/**
 * How many ordinary monsters the bot takes on at once. Armed, two; a whole set of diamond (twenty armor points) is worth two
 * more, each point of a blade past stone a quarter (AltoClef weighs armor points and sword damage alike), a shield one (it
 * blocks what comes from the front, blows and arrows alike), a bow half (one of them is shot on its way in).
 */
export function capacityOf(situation: Pick<Situation, 'weapon' | 'armor' | 'shield' | 'bow'>): number {
    if (situation.weapon < ARMED) return 0;
    const blade = Math.max(0, situation.weapon - SHARP) / 4;
    return 2 + situation.armor / 10 + blade + (situation.shield ? 1 : 0) + (situation.bow ? 0.5 : 0);
}

export function respond(situation: Situation): Response {
    const calm = (kind: string) => {
        const { calmedBy } = menaceOf(kind);
        return calmedBy !== undefined && (situation.worn ?? []).some(item => item.startsWith(calmedBy));
    };
    // Hurt, even the prey counts: the hunt gives way to the rules below. So it does when more of it is about than can be
    // handled: a spawner left dark for the hunt (its blazes) sends them on, and a bot hunting three zombies at once was dead
    // in two seconds, before it was hurt enough to count them (AltoClef leaves a spawner with more than five blazes around).
    const prey = situation.threats.filter(threat => threat.distance <= HORIZON && (situation.hunting ?? []).includes(threat.kind));
    // One is what a hunt is: it is taken on, however strong.
    const outnumbered = prey.length > 1 && prey.filter(threat => !menaceOfThreat(threat).fixed).reduce((sum, threat) => sum + menaceOfThreat(threat).weight, 0) > capacityOf(situation);
    // Hunted, a creature is still left once it could take the bot down: two blows of it and what lingers after.
    const hunted = (kind: string) => situation.health >= leavesAt(kind, situation.armor) && !outnumbered && (situation.hunting ?? []).includes(kind);
    const owned = (kind: string) => (situation.owned ?? []).includes(kind);
    // On horseback, in good health, a monster is ridden past: only one already beside the bot is its business.
    const outrun = (threat: { readonly distance: number }) => situation.mounted === true && situation.health >= HURT && threat.distance > CLOSE;
    const real = situation.threats.filter(threat => menaceOfThreat(threat).manner !== 'leave_alone' && !calm(threat.kind) && !hunted(threat.kind) && !owned(threat.kind) && !outrun(threat));
    const coming = real.filter(threat => threat.distance <= HORIZON);
    // A mother by its young charges whoever comes near: walked away from before it does, as a player gives it a wide berth.
    // Once it has struck it is an enemy like any other, and the rules below take it on.
    const mother = situation.threats.find(threat => threat.guarding && !threat.angry && threat.distance <= GUARDED && !outrun(threat));
    if (mother) return { do: 'retreat', distance: GUARDED + 6, why: `a ${mother.kind} is ${Math.round(mother.distance)} blocks away with its young` };
    if (coming.length === 0) return { do: 'nothing' };

    const keptAt = (threat: Threat) => menaceOfThreat(threat).keepAt ?? BLAST;
    const explosive = coming.find(threat => menaceOfThreat(threat).manner === 'keep_away' && threat.distance <= keptAt(threat));
    // Hurt, whatever it ran from, the bot mends out of reach before going back: at two health, one that ran from a witch went
    // back to its player among the vexes, and died there.
    if (explosive && menaceOfThreat(explosive).outruns) return hide(situation, `a ${explosive.kind} is ${Math.round(explosive.distance)} blocks away, faster than I run`);
    // Behind a shield, with a blade and in health, what is parried is struck: the shield meets its blast if it swells.
    if (explosive && menaceOfThreat(explosive).parried && situation.shield && situation.weapon >= ARMED && situation.health >= HURT && !situation.submerged) {
        const others = coming.filter(threat => threat !== explosive && menaceOfThreat(threat).manner !== 'deflect');
        const load = others.reduce((sum, threat) => sum + menaceOfThreat(threat).weight, menaceOfThreat(explosive).weight);
        if (load <= capacityOf(situation)) return { do: 'fight', within: Math.max(FIGHT_REACH, Math.ceil(explosive.distance) + 1), why: `a ${explosive.kind} is ${Math.round(explosive.distance)} blocks away: struck behind the shield` };
    }
    if (explosive) return { do: 'retreat', distance: keptAt(explosive) + 5, why: `a ${explosive.kind} is ${Math.round(explosive.distance)} blocks away`, ...(situation.health < HURT ? { mendTo: MENDED } : {}) };

    // What burns the bot is not charged in the open: a player behind a block waits for the blaze to come round. Fire resistance
    // makes it an ordinary fight; no cover to be had, the rules below stand (strike, or run).
    const fiery = coming.filter(threat => menaceOfThreat(threat).fiery);
    if (fiery.length > 0 && !situation.fireproof && situation.cover) {
        const first = fiery[0]!;
        // Close enough to strike: out of cover, a blaze next to the bot is the one thing a sword is for.
        if (!(situation.weapon >= ARMED && fiery.some(threat => threat.distance <= FIERY_STRIKE))) return { do: 'cover', why: `a ${first.kind} is ${Math.round(first.distance)} blocks away and burns` };
    }

    // An angry enderman is three blocks tall: a gap two high in a wall, dug as any player would, is out of its reach
    // and not of the sword's. With no wall to hand it is struck first, before it strikes: it hits for seven.
    // A wither skeleton is as tall and as hard to outrun, and always hostile.
    const tall = coming.find(threat => menaceOfThreat(threat).tall);
    if (tall) {
        const why = `${tall.angry ? 'an angry' : 'a'} ${tall.kind} is ${Math.round(tall.distance)} blocks away`;
        // In the nether a hole is no cover from fire: the bot leaves or runs. Not from what it hunts there, with nothing that
        // shoots fire about: leaving ends the hunt and its prey keeps up with a run, where a gap in the bricks of a fortress keeps
        // its wither skeletons out (three bots in iron died running from them).
        const hunts = (situation.hunting ?? []).includes(tall.kind) && !coming.some(threat => menaceOfThreat(threat).fiery || menaceOfThreat(threat).manner === 'deflect');
        if (situation.world === 'the_nether' && !hunts) return hide(situation, why);
        if (situation.niche) return { do: 'shelter', why, tall: true };
        // Struck first only when what is tall about is no more than the bot takes on: two wither skeletons are left to the rules below.
        const towering = coming.filter(threat => menaceOfThreat(threat).tall);
        const one = towering.length <= 1 || towering.reduce((sum, threat) => sum + menaceOfThreat(threat).weight, 0) <= capacityOf(situation);
        if (situation.weapon >= ARMED && situation.health >= leavesAt(tall.kind, situation.armor) && one) return { do: 'fight', within: Math.max(FIGHT_REACH, Math.ceil(tall.distance) + 1), why: `${why}, and no wall to dig into: strike first` };
    }

    // Hurt, what shoots from afar counts from further off than what has to come up and hit.
    // What shoots further than that counts as far as it shoots: hurt, a bot went back to the player under the beams of guardians
    // thirteen blocks off, and died there.
    const near = real.filter(threat => threat.distance <= (menaceOfThreat(threat).manner === 'deflect' ? HORIZON : Math.max(ALERT, menaceOfThreat(threat).reach ?? 0)));
    // A hole takes seconds that a monster beside the bot does not leave it: armed, what stands within arm's reach is struck
    // instead. Seen in a raid: a bot at ten health began to dig in with a vindicator a block off, and died with the pick in hand.
    const beside = coming.find(threat => threat.distance <= ARM_REACH && menaceOfThreat(threat).manner !== 'keep_away' && menaceOfThreat(threat).manner !== 'deflect');
    const orStrike = (hidden: Response): Response =>
        hidden.do === 'shelter' && beside && situation.weapon >= ARMED ? { do: 'fight', within: FIGHT_REACH, why: `${hidden.why}, but a ${beside.kind} is ${Math.round(beside.distance)} blocks away, too close to dig in: strike` } : hidden;
    // Hurt is counted against what is about: two blows of the hardest hitter are not stayed for.
    const blow = (threat: Threat) => blowOf(threat.kind, situation.armor);
    const hardest = [...near].sort((a, b) => blow(b) - blow(a))[0];
    const hurtBelow = hardest ? Math.max(leavesAt(hardest.kind, situation.armor), Math.ceil(volleyOf(situation, near))) : HURT;
    if (situation.health < hurtBelow && hardest) {
        const volley = volleyOf(situation, near);
        const crowded = volley > leavesAt(hardest.kind, situation.armor);
        const why = situation.health < HURT ? `health is down to ${situation.health} with a ${near[0]?.kind} around` : crowded ? `health is ${situation.health}, and the monsters at my side take ${Math.round(volley)} in two rounds` : `health is ${situation.health}, two blows of the ${hardest.kind} ${Math.round(hardest.distance)} blocks away`;
        // What keeps pace and goes down before the bot does is struck: run from, it strikes the bot's back all the way.
        const fought = near.filter(threat => menaceOfThreat(threat).manner !== 'deflect');
        if (fought.length === near.length && winsDuel(situation, fought)) return { do: 'fight', within: Math.max(FIGHT_REACH, ...fought.map(threat => Math.ceil(threat.distance) + 1)), why: `${why}, but it goes down before I do: strike` };
        // Hurt by a crowd at its side, the bot neither digs (they strike through the seconds it takes) nor strikes on (one down
        // is a blow less of several): it gets away from them, as a player backs out of a room the spawners filled.
        const hidden = crowded && beside && pierces(hardest) === false ? { do: 'retreat' as const, distance: BLAST + 9, why: `${why}: away from them` } : orStrike(hide(situation, why, near.filter(shoots), coming.filter(pierces)));
        return hidden.do === 'retreat' ? { ...hidden, mendTo: Math.min(FULL_HEALTH, Math.max(MENDED, hurtBelow + 4)) } : hidden;
    }

    // What the reflex of the body deals with is no business of a fight, a shelter or a flight: only of the one that follows from being hurt.
    const fightable = coming.filter(threat => menaceOfThreat(threat).manner !== 'deflect');
    if (fightable.length === 0) return { do: 'nothing' };
    const names = [...new Set(fightable.map(threat => threat.kind))].join(', ');
    // With a bow, a creeper at a safe distance is no weight on a fight: it is shot before it gets near, and when it does
    // the retreat above takes over, the bow again after.
    const shot = (threat: { readonly kind: string; readonly distance: number }) => situation.bow === true && menaceOfThreat(threat).shot === true && threat.distance > BLAST;
    // What never leaves its place (a shulker) adds nothing to the load: it is fought when within reach, below, and never hidden from.
    const load = fightable.filter(threat => !shot(threat) && !menaceOfThreat(threat).fixed).reduce((sum, threat) => sum + menaceOfThreat(threat).weight, 0);
    const capacity = capacityOf(situation);
    // More than can be handled is hidden from as soon as it is on its way: digging in takes a few
    // seconds, which are not there once they have arrived.
    // A raid on the village is not hidden from by one who can fight, up to twice what it otherwise takes on: hurt, the rules
    // above still take it out of it. Five vindicators, an evoker and pillagers at once killed one in iron that stood up to them.
    const holding = situation.raid === true && situation.weapon >= ARMED && load <= RAID_ODDS * capacity;
    if (load > capacity && !holding) {
        return orStrike(hide(situation, situation.weapon < ARMED ? `${names} around and no weapon` : `${names} around: ${load} to take on, ${capacity} is what I can handle`, fightable.filter(shoots), fightable.filter(pierces), fightable.filter(threat => !shot(threat) && !pierces(threat)).reduce((sum, threat) => sum + menaceOfThreat(threat).weight, 0)));
    }
    // What can be handled is left alone until it comes within reach; something that shoots is within reach from further off,
    // and so is everything for a bow: an arrow or two on the way in is that much less to strike.
    // With a bow, a shooter is answered as far off as it is a threat at all: a blaze fires from further than a monster is noticed.
    const close = coming.filter(threat => threat.distance <= (situation.bow && shoots(threat) ? HORIZON : situation.bow || shoots(threat) ? ALERT : CLOSE));
    if (close.length === 0) return { do: 'nothing' };
    // The fight looks as far as what set it off: a shooter at ten blocks is no one to be found within eight.
    const reach = Math.max(FIGHT_REACH, ...close.map(threat => Math.ceil(threat.distance) + 1));
    return { do: 'fight', within: reach, why: `${names} within reach, armed` };
}
