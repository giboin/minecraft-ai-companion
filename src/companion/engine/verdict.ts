// How a task ends, and the reasons it can be blocked for, said so that the player can be told.
import { own, type TaskBlockReason, type WorldView } from '../types.ts';
import type { Atom, Knowledge, State } from './model.ts';
import { grownAs } from '../crops.ts';
import { obstacleTo } from './obstacle.ts';

export type Verdict = 'done' | 'cancelled' | { readonly reason: TaskBlockReason; readonly subject: string; readonly detail: string };

export const blocked = (reason: TaskBlockReason, subject: string, detail = ''): Verdict => ({ reason, subject, detail });

/** A plan that cannot be made, as a reason the player can be told. */
export function whyStuck(stuck: Atom, state: State, subject: string | undefined, world: WorldView, know: Knowledge): Verdict {
    // Not everything missing is missing the same way: it may be growing, never sown, far off, or out of reach.
    const obstacle = obstacleTo(stuck, world, know);
    if (obstacle?.kind === 'not_ready' || obstacle?.kind === 'not_sown') return blocked(obstacle.kind, grownAs(obstacle.crop));
    if (obstacle?.kind === 'scarce') return blocked('scarce', `${obstacle.rare.item}, which only comes from ${obstacle.rare.where}`);
    if (obstacle?.kind === 'beyond') return blocked('beyond', `${obstacle.rare.item}: it only comes from ${obstacle.rare.where}, and ${obstacle.why}`);
    switch (stuck.kind) {
        case 'has':
            return blocked('unsupported', stuck.items[0] ?? '');
        case 'sees':
            return blocked('not_found', stuck.what[0] ?? '');
        case 'near':
            if (stuck.to !== 'self' && 'player' in stuck.to) return blocked('player_not_found', stuck.to.player);
            return blocked('unreachable', subject ?? 'there');
        case 'delivered':
            if (stuck.to === 'chest') return blocked('no_chest', 'chest');
            return blocked(own(state.players, stuck.to.player) ? 'step_failed' : 'player_not_found', stuck.to.player);
        case 'off':
            // Walled in by its own work: the only cells left are the ones it stands in.
            return 'done';
        case 'dim':
            return blocked('too_bright', subject ?? 'that');
        case 'support':
            return blocked('step_failed', subject ?? 'build', 'Nothing to rest a block on.');
        case 'creatures':
            return blocked(know.livestock[stuck.mob] ? 'not_found' : 'unsupported', stuck.mob);
        default:
            // Say which condition nothing brings about: it is the only lead to what is missing.
            return blocked('step_failed', subject ?? 'it', `No way to get: ${JSON.stringify(stuck)}.`);
    }
}
