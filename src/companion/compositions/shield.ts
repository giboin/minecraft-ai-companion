import type { Entity } from 'prismarine-entity';
import { trace } from '../bricks/trace.ts';
import type { CompanionBot } from './shared.ts';

// A shield in the off-hand, raised when a fireball is flying at the bot: a reflex of the body like
// deflect.ts, on every tick of the physics, doing nothing while no ball is in the air. The shield is
// raised facing the shooter (it only covers what is in front) and lowered a moment after the last ball.

/** Balls this close and coming at the bot are met. */
const RAISE_FROM = 14;
/** Ticks after the last ball before the shield comes down. */
const HOLD_TICKS = 10;
/** What flies at the bot and a shield stops: a blaze's ball, an arrow, a ghast's fireball. */
const MISSILES = new Set(['small_fireball', 'arrow', 'fireball']);
const SHOOTERS = new Set(['blaze', 'skeleton', 'wither_skeleton', 'stray', 'ghast']);

const installed = new WeakSet<object>();

export const hasShield = (bot: CompanionBot): boolean => bot.inventory?.slots?.[45]?.name === 'shield';

export function watchMissiles(bot: CompanionBot): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    let raised = false;
    let lastBall = 0;
    let tick = 0;
    bot.on('physicsTick', () => {
        tick++;
        if (!hasShield(bot)) {
            raised = false;
            return;
        }
        const eye = bot.entity.position.offset(0, 1.62, 0);
        let incoming: Entity | null = null;
        for (const ball of Object.values(bot.entities)) {
            if (!ball.name || !MISSILES.has(ball.name) || !ball.velocity) continue;
            const away = ball.position.minus(eye);
            if (away.norm() > RAISE_FROM || ball.velocity.dot(away) >= 0) continue;
            incoming = ball;
            break;
        }
        if (incoming) {
            lastBall = tick;
            if (!raised) {
                raised = true;
                // Face where it came from: the shield covers the front.
                const shooter = Object.values(bot.entities)
                    .filter(entity => entity.name && SHOOTERS.has(entity.name) && entity.position.distanceTo(incoming!.position) < 60)
                    .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
                if (shooter) void bot.lookAt(shooter.position.offset(0, (shooter.height ?? 1.8) / 2, 0), true);
                bot.activateItem(true);
                trace(bot, { type: 'shield', missile: incoming.name ?? '', distance: Math.round(incoming.position.distanceTo(eye) * 10) / 10 });
            }
        } else if (raised && tick - lastBall > HOLD_TICKS) {
            raised = false;
            bot.deactivateItem();
        }
    });
    // A new world, a death: nothing is raised any more.
    bot.on('death', () => {
        raised = false;
    });
}
