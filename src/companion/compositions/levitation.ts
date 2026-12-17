import { Vec3 } from 'vec3';
import { airborne } from '../bricks/fly.ts';
import { breaksFalls } from './fall.ts';
import { consume } from './hand.ts';
import type { CompanionBot } from './shared.ts';

// A shulker's bullet lifts whoever it strikes for ten seconds, nine blocks or so, and lets them fall back: over a city's floor a
// fall that hurts, over the void a death with everything carried. A player drinks milk at once, which ends the lift before it
// has gone far, or steers in the air back over ground. A reflex of the body, whatever the bot is doing.

/** How often the body is looked at, in ticks. */
const EVERY = 4;
/** How far down ground is looked for under the body: past it, it is the void, or as bad. */
const GROUND_BELOW = 64;
/** How far across ground is looked for, to drift over while lifted. */
const DRIFT_ACROSS = 6;

const installed = new WeakSet<object>();

/** Whether a block stands under (x, z), below the body, within reach of a fall: false over the void. */
function groundUnder(bot: CompanionBot, x: number, z: number): boolean {
    const top = Math.floor(bot.entity.position.y);
    for (let y = top; y >= top - GROUND_BELOW; y--) {
        const block = bot.blockAt(new Vec3(x, y, z));
        if (block === null) return false;
        if (block.boundingBox === 'block' || block.name === 'water') return true;
    }
    return false;
}

/** The nearest column with ground under it, within a few blocks across, or null. */
function nearestGround(bot: CompanionBot): Vec3 | null {
    const at = bot.entity.position;
    let best: { spot: Vec3; far: number } | null = null;
    for (let dx = -DRIFT_ACROSS; dx <= DRIFT_ACROSS; dx++) {
        for (let dz = -DRIFT_ACROSS; dz <= DRIFT_ACROSS; dz++) {
            const far = Math.hypot(dx, dz);
            if (far > DRIFT_ACROSS || (best && far >= best.far)) continue;
            const x = Math.floor(at.x) + dx;
            const z = Math.floor(at.z) + dz;
            if (groundUnder(bot, x, z)) best = { spot: new Vec3(x + 0.5, at.y, z + 0.5), far };
        }
    }
    return best?.spot ?? null;
}

/** Whether the bot is being lifted: the effect of a shulker's bullet. */
export function levitating(bot: CompanionBot): boolean {
    const id = bot.registry.effectsByName?.Levitation?.id;
    return id !== undefined && bot.entity?.effects?.[id] !== undefined;
}

/** Once per bot. */
export function watchLevitation(bot: CompanionBot): void {
    if (installed.has(bot)) return;
    installed.add(bot);
    let tick = 0;
    let drinking = false;
    let drifting = false;
    const stopDrift = () => {
        if (!drifting) return;
        drifting = false;
        bot.setControlState('forward', false);
    };
    bot.on('physicsTick', () => {
        if (++tick % EVERY !== 0 || !bot.entity) return;
        if (!levitating(bot) || airborne(bot)) {
            stopDrift();
            return;
        }
        const here = bot.entity.position;
        const overVoid = !groundUnder(bot, Math.floor(here.x), Math.floor(here.z));
        // Milk ends the lift where it is: at once, before it has gone high. Kept for when the fall would not be broken otherwise: a
        // water bucket breaks a fall onto ground (fall.ts), and nothing breaks one into the void.
        const milk = bot.inventory.items().some(stack => stack.name === 'milk_bucket');
        if (milk && !drinking && (overVoid || !breaksFalls(bot))) {
            drinking = true;
            stopDrift();
            console.log(`[levitation] lifted at ${here.floored()}${overVoid ? ' over the void' : ''}: the milk drunk`);
            void consume(bot, 'milk_bucket').finally(() => (drinking = false));
            return;
        }
        if (drinking) return;
        // No milk, or kept: over the void the body steers back over ground while it rises, as a player does with the keys.
        if (!overVoid) {
            stopDrift();
            return;
        }
        const ground = nearestGround(bot);
        if (!ground) return;
        // The legs are the reflex's while the body is lifted: a walk under way would only push it on, out over the void.
        bot.pathfinder?.setGoal(null);
        void bot.lookAt(new Vec3(ground.x, here.y + 1.62, ground.z), true);
        if (!drifting) console.log(`[levitation] lifted over the void at ${here.floored()}: drifting back over ground at ${ground.floored()}`);
        drifting = true;
        bot.setControlState('forward', true);
    });
}
