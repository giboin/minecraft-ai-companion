// One record of the monitor as one line of text: what scripts/ask.ts prints live and
// scripts/events.ts prints from the journal.
import { chestContents } from '../chests.ts';
import type { Task } from '../types.ts';
import type { MonitorRecord } from './monitor.ts';

/** One record as one line of text, for a terminal. Null for what is not worth a line. */
export function describeRecord(event: MonitorRecord): string | null {
    const task = (t: Task) => JSON.stringify(t);
    switch (event.type) {
        case 'turn': {
            const { turn } = event;
            // Arguments of a pattern are an object: printed as JSON, not as "[object Object]".
            const tasks = turn.tasks.map(t => Object.values(t).filter(v => v !== null).map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' ')).join(', ');
            return `LLM (${event.trigger}) queue=${turn.queue} stance=${turn.stance} tasks=[${tasks}]${turn.remember.length ? ` remember=${JSON.stringify(turn.remember)}` : ''} in ${event.took} ms`;
        }
        case 'rejected':
            return `rejected: ${event.errors.join(' ')}`;
        case 'said':
            return `says: ${event.text}${event.took !== undefined ? ` (voiced in ${event.took} ms)` : event.canned ? ` (canned: ${event.canned})` : ''}`;
        case 'decision':
            return `message read as ${event.reading} (${event.confidence.toFixed(2)}; ${Object.entries(event.probabilities).map(([kind, probability]) => `${kind} ${probability.toFixed(2)}`).join(', ')}) in ${event.took} ms`;
        case 'wiki':
            return event.looked
                ? `wiki needed (${event.probability.toFixed(2)}): ${event.page ? `${event.page} [${event.sections?.join(', ')}] for "${event.about}", ${event.chars} chars${event.cached ? ', cached' : ''}` : `nothing found for "${event.about}"`} in ${event.took} ms`
                : `wiki not needed (${event.probability.toFixed(2)}) in ${event.took} ms`;
        case 'wiki_failed':
            return `WIKI FAILED: ${event.error.split('\n')[0]}`;
        case 'task_started':
            return `task started: ${task(event.task)}`;
        case 'step_started':
            return `step: ${event.step.kind} ${event.step.item} x${event.step.count}`;
        case 'progress':
            return `progress: ${event.item} = ${event.have}`;
        case 'exploring':
            return `exploring for ${event.searchFor.slice(0, 4).join(', ')}`;
        case 'digging':
            return `digging: ${event.remaining} blocks left`;
        case 'building':
            return `building: ${event.remaining} blocks left`;
        case 'lighting':
            return `lighting: ${event.remaining} torches to place`;
        case 'filling':
            return `filling: ${event.remaining} blocks to put back`;
        case 'sheltering':
            return `sheltering: ${event.why}`;
        case 'withdrawing':
            return `withdrawing through a portal: ${event.why}`;
        case 'foraging':
            return `gone to find food: ${event.why}`;
        case 'defending':
            return `defending the village: ${event.why}`;
        case 'located':
            return `${event.spot.kind} found at ${event.spot.x} ${event.spot.z} (${event.spot.dimension}), ${event.spot.away} blocks away`;
        case 'summoning':
            return `building the ${event.mob} at ${Math.round(event.at.x)} ${Math.round(event.at.y)} ${Math.round(event.at.z)}`;
        case 'heading':
            return `heading for ${event.what} at ${event.x} ${event.z}, ${event.away} blocks away (${event.source})`;
        case 'chest_opened':
            return `${event.block} opened: ${chestContents(event.items)}`;
        case 'task_finished': {
            const { report } = event;
            return report.outcome === 'done'
                ? `task done: ${task(report.task)}`
                : `task BLOCKED (${report.reason}, ${report.subject}): ${task(report.task)} ${report.detail}`;
        }
        case 'plan':
            return `plan (${event.steps} steps): ${event.outline.slice(0, 200)}`;
        case 'after_death':
            return `after the death: ${event.decision === 'go_on' ? 'the work goes on as it was' : event.decision === 'stop' ? 'the work is stopped and put aside' : `first ${event.tasks.join(', ')}, then the work`}`;
        case 'language_failed':
            return `LANGUAGE ${event.code} not spoken: ${event.error}`;
        case 'llm_failed':
            return `LLM FAILED: ${event.error.split('\n')[0]}`;
        case 'brick':
            return `brick ${event.brick} ${event.target}: ${event.ok ? 'ok' : `FAILED ${event.why}${event.detail ? ` ${event.detail}` : ''}`} (${event.took} ms)`;
        case 'path':
            return `path ${event.goal}: ${event.ok ? 'ok' : `FAILED ${event.error ?? ''}`} (${event.took} ms)`;
        case 'flight':
            return `flew from ${event.from} to ${event.to}, ${event.rockets} rocket(s), ${(event.took / 1000).toFixed(0)} s${event.ok ? '' : `: STOPPED ${event.reason ?? ''}`}`;
        case 'gateway':
            return event.ok ? `through the gateway at ${event.at}, now at ${event.to}` : `gateway not crossed: ${event.reason ?? ''}`;
        case 'deflect':
            return `struck a ${event.ball} ${event.distance} blocks away, towards ${event.at}`;
        case 'kill':
            return `a ${event.shooter} died ${event.after} ticks after a ball was sent back at it`;
        case 'ball':
            return `${event.ball} gone: came within ${event.closest}, ${event.blows} blow(s), ${event.lost} health lost`;
        case 'wounded':
            return `the ${event.mob.replaceAll('_', ' ')} is down to ${event.health} health`;
        case 'shield':
            return `shield raised against a ${event.missile} ${event.distance} blocks away`;
        case 'placed':
            return `placed ${event.item} at ${event.at} (was ${event.was})`;
        case 'laying':
            return `laying ${event.cells.length} cells in ${event.dimension}`;
        case 'dug':
            return `dug ${event.block} at ${event.at} holding ${event.holding}`;
        case 'refused':
            return `rule ${event.rule} refused ${event.act}${event.at ? ` at ${event.at}` : ''}: ${event.reason}`;
        case 'rule_failed':
            return `RULE ${event.rule} THREW after ${event.act}: ${event.error.split('\n')[0]}`;
        case 'warning':
            return `WARN ${event.code}: ${event.message}${where(event)}`;
        case 'error':
            return `ERROR ${event.code}: ${event.message}${where(event)}`;
        case 'stall':
            return `STALL: held up ${(event.ms / 1000).toFixed(1)} s in ${event.frames.slice(0, 6).join(' < ')}`;
        case 'session':
            return `new agent process ${event.pid}${event.resumed ? ' (resumed)' : ''}`;
        case 'restart':
            return `restart: ${event.reason}`;
        case 'exit':
            return `agent process exits with code ${event.code}`;
        case 'process_exit':
            return `MindServer: agent process ended (code ${event.code}, signal ${event.signal ?? 'none'}), ${event.message}`;
        case 'interrupted':
            return event.why ? `interrupted: ${event.why}` : 'interrupted: stopped from outside the engine';
        case 'bedtime':
            return `going to bed: ${event.player} is asleep`;
        case 'sleepless':
            return `could not go to bed (${event.code})`;
        case 'resumed':
        case 'queue_empty':
        case 'settled':
            return event.type;
    }
}

/** Where the bot was when a warning or error was raised, and what it was doing. */
function where(event: MonitorRecord): string {
    const context = event.context;
    if (!context) return '';
    const at = context.at ? `${context.at.x},${context.at.y},${context.at.z}` : '?';
    return ` [at ${at}, health ${context.health ?? '?'}, food ${context.food ?? '?'}${context.doing ? `, doing ${context.doing}` : ''}${context.keys?.length ? `, keys ${context.keys.join('+')}` : ''}${context.walking ? `, walking to ${context.walking}` : ''}${context.task ? `, task ${JSON.stringify(context.task)}` : ''}]`;
}
