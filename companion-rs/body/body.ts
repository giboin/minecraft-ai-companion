// The body of the Rust bot: the mineflayer bot, Mindcraft's reflexes and action manager around it,
// and the two ports of `src/companion/adapter.ts` over them. It is what `src/agent/agent.ts` is to
// the Node bot, minus everything that decides: no model, no engine, no memory. What it hears it
// passes on (`emit`); what it is asked it does (`call`).
import type { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSkills, createWorldView, type AgentHandle } from '../../src/companion/adapter.ts';
import { keepOwnBlocks, ownBlocksOf, traceTo, type BrickBot } from '../../src/companion/bricks/index.ts';
import { mayTake } from '../../src/companion/chests.ts';
import type { CompanionBot } from '../../src/companion/compositions.ts';
import type { Skills, Stump, WorldView } from '../../src/companion/types.ts';
import { ActionManager } from '../../src/agent/action_manager.js';
import { parseKickReason } from '../../src/agent/connection_handler.js';
import { getFullState } from '../../src/agent/library/full_state.js';
import { initModes } from '../../src/agent/modes.js';
import { initBot } from '../../src/utils/mcdata.js';
import { dumpGameData } from './game_data_dump.ts';
import type { Access, BodyEvent, FromBody, Port } from './protocol.ts';

/** The mineflayer bot with the plugins and fields Mindcraft adds to it. */
type MindcraftBot = CompanionBot & {
    modes: { update(): Promise<void>; unPauseAll(): void; flushBehaviorLog(): string };
    autoEat: { disable(): void };
    collectBlock: { cancelTask(): void };
    pvp: { stop(): void };
    lastDamageTime: number;
    lastDamageTaken: number;
};

export interface BodyOptions {
    readonly name: string;
    readonly modes: Readonly<Record<string, boolean>> | null;
    readonly ownBlocks: readonly string[];
    readonly access: Access;
    readonly spawnTimeout: number;
    readonly send: (message: FromBody) => void;
}

const UPDATE_INTERVAL_MS = 300;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class Body {
    readonly name: string;
    /** Read by Mindcraft's reflexes before they narrate; nothing silences this bot. */
    readonly shut_up = false;
    bot!: MindcraftBot;
    readonly actions: ActionManager;
    /** What `modes.js` and the action manager ask of an agent's prompter and history. */
    readonly prompter: { getInitModes(): Readonly<Record<string, boolean>> | null };
    readonly history: { add(name: string, content: string): void };

    private readonly options: BodyOptions;
    private access: Access;
    private world: WorldView | null = null;
    private skills: Skills | null = null;
    private ended = false;

    constructor(options: BodyOptions) {
        this.options = options;
        this.name = options.name;
        this.access = options.access;
        this.actions = new ActionManager(this);
        this.prompter = { getInitModes: () => options.modes };
        this.history = { add: (name, content) => this.emit({ type: 'history', name, content }) };
    }

    private emit(event: BodyEvent): void {
        this.options.send({ t: 'event', event });
    }

    setAccess(access: Access): void {
        this.access = access;
    }

    /** Log in, and say so once the bot stands in the world. */
    start(): void {
        console.log(this.name, 'logging into minecraft...');
        this.bot = initBot(this.name) as unknown as MindcraftBot;
        const events = this.bot as unknown as EventEmitter;

        const leave = (reason: unknown) => this.end('disconnected', describeReason(reason), parseKickReason(reason).msg);
        events.once('kicked', leave);
        events.once('end', leave);
        events.on('error', (err: unknown) => {
            if (String(err).includes('Duplicate') || String(err).includes('ECONNREFUSED')) leave(err);
            else this.emit({ type: 'bot_error', message: describeReason(err) });
        });

        initModes(this);

        events.on('login', () => console.log(this.name, 'logged in!'));

        const spawnTimeout = setTimeout(() => this.end('killed', `not spawned after ${this.options.spawnTimeout} s`), this.options.spawnTimeout * 1000);
        events.once('spawn', async () => {
            clearTimeout(spawnTimeout);
            try {
                // wait for a bit so stats are not undefined
                await sleep(1000);
                console.log(`${this.name} spawned.`);
                this.clearBotLogs();
                this.createPorts();
                this.listen();
                this.options.send({ t: 'spawned', version: this.bot.version, gameData: dumpGameData(this.bot.version) });
            } catch (error) {
                console.error('Error in spawn event:', error);
                this.end('killed', `the spawn handler threw: ${describeReason(error)}`, undefined, 0);
            }
        });
    }

    private createPorts(): void {
        const bot = this.bot;
        const handle: AgentHandle = {
            bot,
            actions: this.actions as unknown as AgentHandle['actions'],
            isIdle: () => this.isIdle(),
        };
        // What the bot put down stays its own across restarts: the list is kept by the Rust side, in its memory.
        keepOwnBlocks(bot as unknown as BrickBot, { load: () => this.options.ownBlocks, save: keys => this.emit({ type: 'own_blocks', keys }) });
        traceTo(bot, trace => this.emit({ type: 'trace', trace }));
        this.world = createWorldView(handle);
        this.skills = createSkills(handle, {
            seen: seen => this.emit({ type: 'container_seen', seen }),
            gone: (at, dimension) => this.emit({ type: 'container_gone', at, dimension }),
            // Asked in the middle of a gesture, so answered here, from the rules the Rust side keeps us told of.
            may: (container, item) => mayTake(this.access.rules, this.access.chestsOpen, ownBlocksOf(bot as unknown as BrickBot), container, item),
        });
    }

    private listen(): void {
        const bot = this.bot;
        const events = bot as unknown as EventEmitter;
        events.on('whisper', (username: string, message: string) => this.emit({ type: 'chat', username, message, whisper: true }));
        events.on('chat', (username: string, message: string) => this.emit({ type: 'chat', username, message, whisper: false }));
        // The engine keeps the bot fed: the plugin ate in the off-hand at the same time and cut its meals short (see agent.ts).
        bot.autoEat.disable();

        let prevHealth = bot.health;
        bot.lastDamageTime = 0;
        bot.lastDamageTaken = 0;
        events.on('health', () => {
            if (bot.health < prevHealth) {
                bot.lastDamageTime = Date.now();
                bot.lastDamageTaken = prevHealth - bot.health;
            }
            prevHealth = bot.health;
        });
        events.on('death', () => {
            this.actions.cancelResume();
            void this.actions.stop();
        });
        events.on('messagestr', (message: string, _position: unknown, jsonMsg: { translate?: string }) => {
            if (!jsonMsg.translate?.startsWith('death') || !message.startsWith(this.name)) return;
            console.log('Agent died: ', message);
            const { x, y, z } = bot.entity.position;
            // Not floored: the sentence the model reads rounds them, as the Node bot's does.
            this.emit({ type: 'death', at: { x, y, z }, dimension: String(bot.game.dimension), message });
        });
        events.on('idle', () => {
            bot.clearControlStates();
            bot.pathfinder.stop(); // clear any lingering pathfinder
            bot.modes.unPauseAll();
        });

        // One update at a time, even when one takes longer than the interval.
        void (async () => {
            await sleep(UPDATE_INTERVAL_MS);
            while (true) {
                const start = Date.now();
                await bot.modes.update();
                // The reflexes narrate in chat already; their log has no other reader.
                bot.modes.flushBehaviorLog();
                const remaining = UPDATE_INTERVAL_MS - (Date.now() - start);
                if (remaining > 0) await sleep(remaining);
            }
        })();

        events.emit('idle');
    }

    /** One call of a port. `id` is the call's own, for what a gesture tells while it runs. */
    async call(id: number, port: Port, method: string, args: readonly unknown[]): Promise<unknown> {
        if (port === 'bot') return this.callBot(method, args);
        const target = port === 'world' ? this.world : this.skills;
        if (!target) throw new Error('the bot has not spawned yet');
        if (port === 'world' && method === 'lookup') return this.lookup(args);
        if (port === 'skills' && method === 'mine') {
            const [blocks, item, count] = args as Parameters<Skills['mine']>;
            return this.skills!.mine(blocks, item, count, (stump: Stump) => this.emit({ type: 'felled', call: id, stump }));
        }
        const fn = (target as unknown as Record<string, unknown>)[method];
        if (typeof fn !== 'function' || method === 'surroundings') throw new Error(`no ${port}.${method}`);
        return (fn as (...a: unknown[]) => unknown).apply(target, [...args]);
    }

    /**
     * `surroundings()` hands out three lookups that answer lazily: over the wire each question is its own call,
     * put to the look around of this moment (the adapter keeps one per second and spot).
     */
    private lookup(args: readonly unknown[]): unknown {
        const [which, question, subject] = args as ['nearbyBlocks' | 'stations' | 'nearbyMobs', 'scan' | 'has' | 'distance', string | readonly string[]];
        const lookup = this.world!.surroundings()[which];
        if (question === 'scan') return lookup.scan?.(subject as readonly string[]) ?? null;
        if (question === 'has') return lookup.has(subject as string);
        return lookup.distance?.(subject as string) ?? null;
    }

    private callBot(method: string, args: readonly unknown[]): unknown {
        const bot = this.bot;
        switch (method) {
            case 'chat':
                return bot.chat(String(args[0]));
            case 'whisper':
                return bot.whisper(String(args[0]), String(args[1]));
            case 'players':
                return Object.keys(bot.players);
            // What the monitor's watchdog looks at every couple of seconds (see agent.ts, `watch`).
            case 'sample': {
                const position = bot.entity?.position;
                if (!position) return null;
                const keys = Object.entries((bot.controlState ?? {}) as unknown as Record<string, unknown>).flatMap(([key, held]) => (held === true ? [key] : []));
                const goal = bot.pathfinder?.goal as { constructor?: { name?: string }; x?: number; y?: number; z?: number } | null | undefined;
                return {
                    at: { x: Math.floor(position.x), y: Math.floor(position.y), z: Math.floor(position.z) },
                    health: bot.health ?? null,
                    food: bot.food ?? null,
                    air: bot.oxygenLevel ?? null,
                    dimension: bot.game?.dimension ?? null,
                    carried: bot.inventory.items().reduce((sum, stack) => sum + stack.count, 0),
                    walking: goal ? `${goal.constructor?.name ?? 'goal'} ${[goal.x, goal.y, goal.z].filter(n => n !== undefined).join(',')}`.trim() : null,
                    doing: this.actions.executing ? String(this.actions.currentActionLabel) : null,
                    keys,
                };
            }
            // What the MindServer shows of a bot every second, to the clients that listen.
            case 'fullState':
                return getFullState(this);
            case 'texture':
                return texture(String(args[0]), args[1] == null ? null : String(args[1]));
            case 'quit':
                return this.end(args[2] ? 'restart' : 'killed', String(args[0] ?? 'Killing agent process...'), undefined, Number(args[1] ?? 1));
            default:
                throw new Error(`no bot.${method}`);
        }
    }

    // ---- what Mindcraft's action manager and reflexes ask of an agent ---------------------

    openChat(message: string): void {
        this.emit({ type: 'narrate', message });
    }

    requestInterrupt(): void {
        this.bot.interrupt_code = true;
        this.bot.stopDigging();
        this.bot.collectBlock.cancelTask();
        this.bot.pathfinder.stop();
        this.bot.pvp.stop();
    }

    clearBotLogs(): void {
        this.bot.output = '';
        this.bot.interrupt_code = false;
    }

    isIdle(): boolean {
        return !this.actions.executing;
    }

    cleanKill(msg = 'Killing agent process...', code = 1, expected = false): void {
        this.end(expected ? 'restart' : 'killed', msg, undefined, code);
    }

    /** Say why, then exit: the Rust side decides what comes next from the event and the code. */
    private end(kind: 'disconnected' | 'killed' | 'restart', message: string, shown?: string, code = 1): void {
        if (this.ended) return;
        this.ended = true;
        if (shown) console.error(shown);
        this.emit({ type: 'ending', kind, message, code });
        // Left to the socket to flush: the last word is the one that matters.
        setTimeout(() => process.exit(code), 100);
    }
}

/**
 * The picture of an item or a block, as base64 PNG: `minecraft-assets` is a Node package, so the
 * MindServer's texture route asks here. Same search as `mindserver.js`: the bot's version, then one known to have most.
 */
async function texture(name: string, version: string | null): Promise<string | null> {
    const itemName = name.toLowerCase();
    // Names come from a URL: nothing but a name of the game may reach a path.
    if (!/^[a-z0-9_]+$/.test(itemName)) return null;
    // The package has no types: named through a variable, it is loaded as it is.
    const packageName: string = 'minecraft-assets';
    const mod = (await import(packageName)) as { default?: AssetsFactory } & AssetsFactory;
    const factory = mod.default ?? mod;
    const candidates = [...(version && version !== 'auto' ? [version] : []), '1.21.8'];
    for (const candidate of candidates) {
        try {
            const assets = factory(candidate);
            const content = assets.textureContent?.[itemName]?.texture;
            if (content?.startsWith('data:image')) return content.split(',')[1] ?? null;
            for (const folder of ['items', 'blocks']) {
                try {
                    return readFileSync(join(assets.directory, folder, `${itemName}.png`)).toString('base64');
                } catch {
                    /* not there: the next place */
                }
            }
        } catch {
            /* a version the package does not know: the next one */
        }
    }
    return null;
}

type AssetsFactory = (version: string) => { textureContent?: Record<string, { texture?: string | null } | undefined>; directory: string };

/** A disconnection reason or an error, as one line: mineflayer hands over strings, errors and chat components alike. */
function describeReason(reason: unknown): string {
    if (reason instanceof Error) return reason.message;
    if (typeof reason === 'string') return reason;
    try {
        return JSON.stringify(reason);
    } catch {
        return String(reason);
    }
}
