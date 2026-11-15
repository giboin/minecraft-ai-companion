// The one loop: look at the world, take the unmet goal with the highest priority, plan it,
// do the first action, look again. Nothing is remembered between two turns but the goals,
// so an interruption, a failed gesture or a restart need no special handling.
import { type Action, type Atom, type Goal, holds, type Knowledge, type State } from './model.ts';
import { plan } from './planner.ts';

export interface World {
    state(): State;
    /** Carry out one action for real. What actually happens may differ from what was planned. */
    run(action: Action): void;
}

export type Turn =
    | { readonly kind: 'acted'; readonly goal: string; readonly action: Action }
    | { readonly kind: 'done'; readonly goal: string }
    | { readonly kind: 'blocked'; readonly goal: string; readonly stuck: Atom }
    | { readonly kind: 'idle' };

export class Agent {
    private goals: Goal[];
    private readonly know: Knowledge;

    constructor(know: Knowledge, goals: readonly Goal[]) {
        this.know = know;
        this.goals = [...goals].sort((a, b) => b.priority - a.priority);
    }

    /** Decide and act, for a world where acting is immediate. */
    turn(world: World): Turn {
        const turn = this.decide(world.state());
        if (turn.kind === 'acted') world.run(turn.action);
        return turn;
    }

    /** What to do next in this state. The caller carries the action out. */
    decide(state: State): Turn {
        for (const goal of this.goals) {
            if (holds(goal.condition, state, this.know)) {
                if (goal.standing) continue;
                this.goals = this.goals.filter(other => other !== goal);
                return { kind: 'done', goal: goal.name };
            }
            const result = plan(goal.condition, state, this.know);
            const next = result.ok ? result.actions[0] : undefined;
            if (!result.ok || !next) {
                // A standing goal that cannot be restored right now is tried again next turn.
                if (goal.standing) continue;
                this.goals = this.goals.filter(other => other !== goal);
                return { kind: 'blocked', goal: goal.name, stuck: result.ok ? { kind: 'health', min: 0 } : result.stuck };
            }
            return { kind: 'acted', goal: goal.name, action: next };
        }
        return { kind: 'idle' };
    }

    /** Turn after turn until nothing is left to do. */
    run(world: World, maxTurns: number): Turn[] {
        const turns: Turn[] = [];
        for (let i = 0; i < maxTurns; i++) {
            const turn = this.turn(world);
            if (turn.kind === 'idle') break;
            turns.push(turn);
        }
        return turns;
    }
}
