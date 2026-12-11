// A neutral mob (a zombified piglin, an enderman) is left alone until it turns on the bot. The game
// never says which one is angry, so it is told by its effect: it strikes the bot. The game names whoever
// dealt a blow (its damage event); a server that does not is answered by blaming the one standing within
// a blow's reach when health drops. That one is an enemy for a while, and one more rule of the table
// (`threats.ts`) no longer applies to it. A blow from anything else (the dragon's breath beside an
// enderman) blames nobody: striking the enderman for it would anger it for real.
import type { Entity } from 'prismarine-entity';
import { isLeftAlone } from '../threats.ts';

/** How close a mob must be to have been the one that struck. */
const STRIKE_REACH = 5;
/** How long it stays an enemy: they do not calm down by themselves, but one that was lost from sight is no longer a worry. */
export const ANGER_MS = 30_000;

type Angry = Entity & { angryUntil?: number };
interface Watched {
    health: number;
    entity: { position: { distanceTo(other: unknown): number } };
    entities: Record<string, Entity>;
    on(event: 'health', listener: () => void): void;
    on(event: 'entityHurt', listener: (entity: unknown, source?: Entity) => void): void;
}

/** A damage event this recent explains the drop of health that follows it: nobody is guessed at. */
const TOLD_MS = 1000;

const installed = new WeakSet<object>();

/**
 * The game's own flag of an enderman that has a target: it screams. Whose target it does not say: one hurt by the dragon's breath
 * screams at the dragon (measured: endermen struck in the dragon's name screamed, and others round them, with nobody in the End),
 * and one struck by the bot for it turned on the bot for real.
 */
const SCREAMING = 17;
/** A screaming enderman whose head is turned within this of the bot, this close, is after the bot. */
const FACING = Math.PI / 6;
const FACING_RANGE = 24;

/** The bot whose anger is watched: one per process. Its body is read when asked: the game gives it a new one at each login. */
let watched: { entity?: { position: { x: number; y: number; z: number } } } | null = null;

/** Its head turned to the bot: what it is after. The way it looks, as the game sends it, read as the bot's own look. */
function facesBot(mob: Angry): boolean {
    const body = watched?.entity;
    if (!body) return false;
    const dx = body.position.x - mob.position.x;
    const dz = body.position.z - mob.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > FACING_RANGE) return false;
    if (distance < 1) return true;
    const yaw = (mob as Angry & { headYaw?: number }).headYaw ?? mob.yaw;
    const along = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / distance;
    return along >= Math.cos(FACING);
}

/** Angry with the bot: it struck the bot, or it screams with its head turned to it. One that screams at the dragon is calm to the bot. */
export const isAngry = (entity: object, now = Date.now()): boolean => {
    const mob = entity as Angry;
    return (mob.angryUntil ?? 0) > now || (mob.name === 'enderman' && (mob.metadata as unknown[] | undefined)?.[SCREAMING] === true && facesBot(mob));
};

/** The neutral mobs within reach of the one who was just hurt are the ones taken to have done it. */
export function provokedBy(bot: Pick<Watched, 'entity' | 'entities'>, now = Date.now()): string[] {
    const named: string[] = [];
    const reach = (entity: Entity) => bot.entity.position.distanceTo(entity.position) <= STRIKE_REACH;
    // Something else standing there is the likelier culprit: a piglin beside a zombie is not to be blamed for its blows.
    const others = (Object.values(bot.entities) as Entity[]).some(entity => entity !== (bot.entity as unknown) && entity.type === 'hostile' && !!entity.name && !isLeftAlone(entity.name) && reach(entity));
    if (others) return named;
    for (const entity of Object.values(bot.entities) as Angry[]) {
        if (entity === (bot.entity as unknown) || !entity.name || !isLeftAlone(entity.name) || entity.name === 'allay') continue;
        if (!reach(entity)) continue;
        entity.angryUntil = now + ANGER_MS;
        named.push(entity.name);
    }
    return named;
}

export function watchAnger(bot: Watched): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    watched = bot as unknown as typeof watched;
    let last = bot.health;
    let told = 0;
    bot.on('entityHurt', (entity, source) => {
        if (entity !== bot.entity) return;
        told = Date.now();
        const culprit = source as Angry | undefined;
        if (culprit?.name && isLeftAlone(culprit.name)) culprit.angryUntil = told + ANGER_MS;
    });
    bot.on('health', () => {
        if (bot.health < last && Date.now() - told > TOLD_MS) provokedBy(bot);
        last = bot.health;
    });
}
