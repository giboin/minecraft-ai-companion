import { airborne } from '../bricks/fly.ts';
import type { Entity } from 'prismarine-entity';
import { trace } from '../bricks/trace.ts';
import type { CompanionBot } from './shared.ts';

// A shield in the off-hand, raised by whoever needs it: a reflex of the body against what flies at the bot
// (a ball, an arrow) and against a creeper about to blow up, and the fight between two blows. Each asks for it
// under its own name and it comes down once nobody asks any more. The hands do one thing at a time: while
// they draw a bow or strike, the shield is down whoever asks, and goes back up after.

/** Balls this close and coming at the bot are met. */
const RAISE_FROM = 14;
/** A missile this close to the eyes is the bot's own, just loosed: a shield takes longer than that to come up anyway. */
const OWN_ARROW = 2;
/** Ticks after the last ball before the shield comes down. */
const HOLD_TICKS = 10;
/** What flies at the bot and a shield stops: a blaze's ball, an arrow, a ghast's fireball, a wither's skull and its blast, a drowned's trident. */
export const MISSILES: ReadonlySet<string> = new Set(['small_fireball', 'arrow', 'fireball', 'wither_skull', 'trident']);
const SHOOTERS = new Set(['blaze', 'skeleton', 'wither_skeleton', 'stray', 'bogged', 'pillager', 'ghast', 'wither', 'drowned']);
/**
 * A creeper this close that has started to swell blows up before it can be outrun: a shield turned to it
 * takes the whole blast. Further off, the engine's retreat is the answer (defense.ts).
 */
const BLAST_FROM = 5;

interface Guard {
    /** Who wants it up. */
    readonly holders: Set<string>;
    raised: boolean;
    /** The hands are doing something else (drawing a bow, striking): the shield waits. */
    busy: number;
}

const guards = new WeakMap<object, Guard>();
const guardOf = (bot: CompanionBot): Guard => {
    let guard = guards.get(bot);
    if (!guard) guards.set(bot, (guard = { holders: new Set(), raised: false, busy: 0 }));
    return guard;
};

export const hasShield = (bot: CompanionBot): boolean => bot.inventory?.slots?.[45]?.name === 'shield';

/** Bring the shield to where it should be: up when someone asks and the hands are free. */
function settle(bot: CompanionBot, guard: Guard): void {
    // While the hands are busy, what they hold is theirs to let go of: lowering here would loose the bow.
    if (guard.busy > 0) return;
    const wanted = guard.holders.size > 0 && hasShield(bot);
    if (wanted === guard.raised) return;
    if (wanted) bot.activateItem(true);
    else bot.deactivateItem();
    guard.raised = wanted;
}

/** Ask for the shield up, under a name. True when it is up (there is one, and the hands are free). */
export function raiseShield(bot: CompanionBot, who: string): boolean {
    const guard = guardOf(bot);
    guard.holders.add(who);
    settle(bot, guard);
    return guard.raised;
}

/** Stop asking for it. It comes down when nobody asks any more. */
export function lowerShield(bot: CompanionBot, who: string): void {
    const guard = guardOf(bot);
    if (!guard.holders.delete(who)) return;
    settle(bot, guard);
}

export const shieldRaised = (bot: CompanionBot): boolean => guardOf(bot).raised;

/**
 * Do something with the hands (draw a bow, strike): the shield comes down first, since the game uses one hand
 * at a time, and goes back up after if anyone still asks for it.
 */
export async function handsFree<T>(bot: CompanionBot, gesture: () => Promise<T>): Promise<T> {
    const guard = guardOf(bot);
    if (guard.raised) {
        bot.deactivateItem();
        guard.raised = false;
    }
    guard.busy++;
    try {
        return await gesture();
    } finally {
        guard.busy--;
        settle(bot, guard);
    }
}

/**
 * Is this creeper about to blow up? It swells as it closes in (`swell_dir`), or it was lit (`is_ignited`, flint
 * and steel): the game says so in its metadata, at the places its data gives those names.
 */
export function swelling(bot: CompanionBot, creeper: Entity): boolean {
    const keys = (bot.registry.entitiesByName.creeper as { metadataKeys?: readonly string[] } | undefined)?.metadataKeys ?? [];
    const metadata = (creeper.metadata as unknown[] | undefined) ?? [];
    const swell = metadata[keys.indexOf('swell_dir')];
    return (typeof swell === 'number' && swell > 0) || metadata[keys.indexOf('is_ignited')] === true;
}

/** A missile of one of `kinds` within `within` blocks of the eyes and flying towards them. */
export function missileComing(bot: CompanionBot, kinds: ReadonlySet<string>, within = RAISE_FROM): Entity | null {
    const eye = bot.entity.position.offset(0, 1.62, 0);
    for (const entity of Object.values(bot.entities)) {
        if (!entity.name || !kinds.has(entity.name) || !entity.velocity) continue;
        const away = entity.position.minus(eye);
        if (away.norm() <= within && away.norm() >= OWN_ARROW && entity.velocity.dot(away) < 0) return entity;
    }
    return null;
}

const installed = new WeakSet<object>();

export function watchMissiles(bot: CompanionBot): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    let lastBall = 0;
    let tick = 0;
    let blast = false;
    bot.on('physicsTick', () => {
        tick++;
        // In flight the head steers the wings: turned to a creeper, it would turn the body off its way.
        if (!hasShield(bot) || airborne(bot)) return;
        const eye = bot.entity.position.offset(0, 1.62, 0);
        let incoming: Entity | null = null;
        let creeper: Entity | null = null;
        for (const entity of Object.values(bot.entities)) {
            if (!entity.name) continue;
            if (entity.name === 'creeper' && entity.position.distanceTo(bot.entity.position) <= BLAST_FROM && swelling(bot, entity)) creeper = entity;
            if (incoming || !MISSILES.has(entity.name) || !entity.velocity) continue;
            const away = entity.position.minus(eye);
            // Closer than this it is the bot's own arrow leaving the bow (or too late to raise anything anyway).
            if (away.norm() > RAISE_FROM || away.norm() < OWN_ARROW || entity.velocity.dot(away) >= 0) continue;
            incoming = entity;
        }
        // A blast is met face on: the shield only covers the front, and the bot keeps turned to it until it is over. A walk under way
        // is stopped: the path-finder turns the head along the way at every tick, and a bot running from a swelling creeper took
        // its blast in the back, shield up, in diamond, from seventeen health to none.
        if (creeper) {
            if (bot.pathfinder?.goal) bot.pathfinder.setGoal(null);
            void bot.lookAtNow(creeper.position.offset(0, 0.9, 0));
            if (!blast) {
                blast = true;
                if (raiseShield(bot, 'blast')) trace(bot, { type: 'shield', missile: 'creeper', distance: Math.round(creeper.position.distanceTo(bot.entity.position) * 10) / 10 });
            }
        } else if (blast) {
            blast = false;
            lowerShield(bot, 'blast');
        }
        if (incoming) {
            const first = tick - lastBall > HOLD_TICKS;
            lastBall = tick;
            if (first) {
                // Face where it came from: the shield covers the front.
                const shooter = Object.values(bot.entities)
                    .filter(entity => entity.name && SHOOTERS.has(entity.name) && entity.position.distanceTo(incoming!.position) < 60)
                    .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
                if (shooter && !creeper) void bot.lookAtNow(shooter.position.offset(0, (shooter.height ?? 1.8) / 2, 0));
                // While a bow is drawn it stays down: the trace only tells of a shield really raised.
                if (raiseShield(bot, 'missile')) trace(bot, { type: 'shield', missile: incoming.name ?? '', distance: Math.round(incoming.position.distanceTo(eye) * 10) / 10 });
            }
        } else if (tick - lastBall === HOLD_TICKS + 1) {
            lowerShield(bot, 'missile');
        }
    });
    // A new world, a death: nothing is raised any more, and nobody asks.
    bot.on('death', () => {
        const guard = guardOf(bot);
        guard.holders.clear();
        guard.raised = false;
        blast = false;
    });
}
