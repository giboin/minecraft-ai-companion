// A neutral mob (a zombified piglin, an enderman) is left alone until it turns on the bot. The game
// never says which one is angry, so it is told by its effect: the bot loses health while one stands
// within a blow's reach. That one is an enemy for a while, and one more rule of the table
// (`threats.ts`) no longer applies to it.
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
}

const installed = new WeakSet<object>();

/** The game's own flag of an enderman that has been looked at or hit: it screams. */
const SCREAMING = 17;

export const isAngry = (entity: object, now = Date.now()): boolean => {
    const mob = entity as Angry;
    return (mob.angryUntil ?? 0) > now || (mob.name === 'enderman' && (mob.metadata as unknown[] | undefined)?.[SCREAMING] === true);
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
    let last = bot.health;
    bot.on('health', () => {
        if (bot.health < last) provokedBy(bot);
        last = bot.health;
    });
}
