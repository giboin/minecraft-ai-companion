import type { EventEmitter } from 'node:events';
import { createSkills, createWorldView, type AgentHandle } from '../companion/adapter.ts';
import type { ChatModel } from '../companion/brain.ts';
import { keepOwnBlocks, traceTo, type BrickBot } from '../companion/bricks/index.ts';
import { Decider } from '../companion/decider.ts';
import { Companion } from '../companion/companion.ts';
import { createGameData, creatureIds } from '../companion/game_data.ts';
import { createLanguages } from '../companion/names.ts';
import { loadLibrary, patternFolders } from '../companion/patterns/library.ts';
import { type CompanionBot, keepMounts, keepSightings } from '../companion/compositions.ts';
import { Memory } from '../companion/memory.ts';
import { createRanker, type Ranker } from '../companion/embeddings.ts';
import { createWiki } from '../companion/wiki.ts';
import { createSeed, parseSeed } from '../companion/seed.ts';
import { openWorld, type Structures } from '../companion/seed_wasm.ts';
import type { Seed } from '../companion/types.ts';
import { Monitor } from '../companion/monitor/monitor.ts';
import type { ProgressLines } from '../companion/progress.ts';
import { Prompter } from '../models/prompter.js';
import { initBot } from '../utils/mcdata.js';
import { ActionManager } from './action_manager.js';
import { handleDisconnection, log, validateNameFormat } from './connection_handler.js';
import { NAME_TAKEN_EXIT } from '../process/exit_codes.js';
import { History } from './history.js';
import { sendOutputToServer, serverProxy } from './mindserver_proxy.js';
import { initModes } from './modes.js';
import rawSettings from './settings.js';
import { speak } from './speak.js';

// settings.js is filled at runtime from the MindServer, so its type cannot be inferred: these are
// the fields read here, as the MindServer fills them.
interface AgentSettings {
    /** The profile, as JSON or as a path; Prompter reads it. */
    profile: unknown;
    spawn_timeout: number;
    render_bot_view: boolean;
    /** True: a player may type `!look` and see what the bot sees (see vision/look.ts, VISION.md). */
    allow_vision?: boolean;
    only_chat_with: string[];
    speak: boolean;
    chat_ingame: boolean;
    /** True: the companion may use the seed in `world_seed` to find slime chunks and structures (see companion/seed.ts). */
    seed_tools?: boolean;
    world_seed?: string | number;
    /** The language the player set for the bot (`fr_fr`): empty, the bot speaks English and may change it (see companion/names.ts). */
    language?: string;
    /** False: the bot only takes out of the chests it put down, and those the player opened to it (see companion/chests.ts). */
    bot_takes_from_chests?: boolean;
    /** False: the companion never looks anything up on the Minecraft wiki (see companion/reference.ts). */
    wiki?: boolean;
}
const settings = rawSettings as AgentSettings;

/** The mineflayer bot with the plugins and fields Mindcraft adds to it. */
type MindcraftBot = CompanionBot & {
    modes: { update(): Promise<void>; unPauseAll(): void; flushBehaviorLog(): string };
    autoEat: { options: object; disable(): void };
    collectBlock: { cancelTask(): void };
    pvp: { stop(): void };
    lastDamageTime: number;
    lastDamageTaken: number;
};

interface Profile {
    companion: string;
    persona: string;
    progress_lines?: ProgressLines;
    /** False to let the model decide what kind of message it answers as it writes its turn (companion/triage.ts). */
    decider?: boolean;
    speak_model?: string;
    skin?: { model: string; path: string };
}

const UPDATE_INTERVAL_MS = 300;
const IGNORED_MESSAGES = [
    'Set own game mode to',
    'Set the time to',
    'Set the difficulty to',
    'Teleported ',
    'Set the weather to',
    'Gamerule ',
];

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class Agent {
    name = '';
    count_id = 0;
    shut_up = false;
    bot!: MindcraftBot;
    actions!: ActionManager;
    prompter!: Prompter;
    history!: History;
    companion: Companion | null = null;
    /** Journal, watchdog and live stream of everything the bot does (bots/<name>/events.jsonl). */
    monitor: Monitor | null = null;
    private disconnectHandled = false;

    async start(load_mem = false, init_message: string | null = null, count_id = 0): Promise<void> {
        this.count_id = count_id;
        this.actions = new ActionManager(this);
        this.prompter = new Prompter(this, settings.profile);
        this.name = String(this.prompter.getName() ?? '').trim();
        console.log(`Initializing agent ${this.name}...`);

        const nameCheck = validateNameFormat(this.name);
        if (!nameCheck.success) {
            log(this.name, nameCheck.msg);
            process.exit(1);
        }

        // As early as the name is known: a crash while logging in is recorded too.
        const monitor = new Monitor({
            path: `./bots/${this.name}/events.jsonl`,
            broadcast: record => serverProxy.getSocket()?.emit('companion-event', this.name, record),
        });
        monitor.guardProcess();
        monitor.begin(load_mem);
        this.monitor = monitor;

        this.history = new History(this);
        if (load_mem) this.history.load();

        console.log(this.name, 'logging into minecraft...');
        this.bot = initBot(this.name) as unknown as MindcraftBot;
        const events = this.bot as unknown as EventEmitter;

        const onDisconnect = (reason: unknown) => {
            if (this.disconnectHandled) return;
            this.disconnectHandled = true;
            monitor.error('disconnected', `could not join the game: ${describeReason(reason)}`, reason);
            const { type } = handleDisconnection(this.name, reason);
            process.exit(type === 'name_conflict' ? NAME_TAKEN_EXIT : 1);
        };
        events.once('kicked', onDisconnect);
        events.once('end', onDisconnect);
        events.on('error', (err: unknown) => {
            if (String(err).includes('Duplicate') || String(err).includes('ECONNREFUSED')) onDisconnect(err);
            else {
                monitor.error('bot_error', `connection error while logging in: ${String(err)}`, err);
                log(this.name, `[LoginGuard] Connection Error: ${String(err)}`);
            }
        });

        initModes(this);

        events.on('login', () => {
            console.log(this.name, 'logged in!');
            serverProxy.login();
            // Set skin for profile, requires Fabric Tailor. (https://modrinth.com/mod/fabrictailor)
            const skin = this.profile.skin;
            this.bot.chat(skin ? `/skin set URL ${skin.model} ${skin.path}` : '/skin clear');
        });

        const spawnTimeout = setTimeout(() => {
            log(this.name, `Bot has not spawned after ${settings.spawn_timeout} seconds. Exiting.`);
            monitor.error('killed', `not spawned after ${settings.spawn_timeout} s`);
            process.exit(1);
        }, settings.spawn_timeout * 1000);

        events.once('spawn', async () => {
            try {
                clearTimeout(spawnTimeout);
                if (settings.render_bot_view) {
                    // Loaded on demand: the viewer needs native modules that are not always built.
                    const { addBrowserViewer } = await import('./vision/browser_viewer.js');
                    addBrowserViewer(this.bot, count_id);
                }
                // wait for a bit so stats are not undefined
                await sleep(1000);
                console.log(`${this.name} spawned.`);
                this.clearBotLogs();

                this.companion = this.createCompanion();
                this.listenToChat();
                this.startEvents();
                this.companion.start(load_mem);
                this.watch(monitor, this.companion);

                if (load_mem) console.log(`${this.name} resumed after a restart.`);
                else if (init_message) await this.companion.onGameEvent(init_message);
                else this.openChat(`Hello world! I am ${this.name}`);
            } catch (error) {
                console.error('Error in spawn event:', error);
                monitor.error('killed', `the spawn handler threw: ${describeReason(error)}`, error);
                process.exit(0);
            }
        });
    }

    private get profile(): Profile {
        return this.prompter.profile as Profile;
    }

    private createCompanion(): Companion {
        const handle: AgentHandle = {
            bot: this.bot,
            actions: this.actions as unknown as AgentHandle['actions'],
            isIdle: () => this.isIdle(),
        };
        const data = createGameData(this.bot.version);
        const library = loadLibrary(patternFolders(this.name), data);
        for (const { file, problems } of library.rejected) {
            console.warn(`Pattern ${file} left out:`, problems.map(problem => `${problem.path} ${problem.message}`).join('; '));
        }
        const memory = new Memory(`./bots/${this.name}/companion.json`, { chestsOpen: settings.bot_takes_from_chests !== false });
        // What the bot put down stays its own across restarts: it may break it again.
        keepOwnBlocks(this.bot as unknown as BrickBot, { load: () => memory.ownBlocks(), save: keys => memory.saveOwnBlocks(keys), loadSites: () => memory.builtSites(), saveSites: sites => memory.saveBuiltSites(sites) });
        // So do the creatures it tamed: its own horse is the one it rides.
        keepMounts(this.bot as unknown as CompanionBot, { load: () => memory.mounts(), save: records => memory.saveMounts(records) });
        // What it has seen of the world (the blocks worth coming back to, the ground a search went over) is not seen again after a restart.
        keepSightings(this.bot as unknown as CompanionBot, `./bots/${this.name}/seen.json`);
        return new Companion({
            name: this.name,
            data,
            patterns: library.patterns,
            world: createWorldView(handle),
            // Each chest the bot opens tells it what it holds, and what may be taken out of it is asked of the same memory.
            skills: createSkills(handle, { seen: seen => memory.opened(seen), gone: (at, dimension) => memory.gone(at, dimension), may: (container, item) => memory.mayTake(container, item) }),
            memory,
            seed: this.createSeedTools(),
            // The pages are shared by the bots: what the wiki says does not depend on who asks.
            wiki: settings.wiki === false ? null : createWiki({ dir: './bots/_wiki', ...this.embeddingRanker() }),
            // The game's names in each language, shared by the bots: they depend on the version only.
            language: String(settings.language ?? ''),
            languages: createLanguages({ dir: './bots/_lang', version: this.bot.version, creatures: creatureIds(this.bot.version) }),
            history: this.history,
            model: this.prompter.chat_model as ChatModel,
            // On unless the profile says no, and only with a model whose first token can be read.
            decider: this.profile.decider === false ? null : Decider.for(this.prompter.chat_model as ChatModel),
            template: this.profile.companion,
            persona: this.profile.persona,
            ...(this.profile.progress_lines ? { progressLines: this.profile.progress_lines } : {}),
            say: message => void this.openChat(message),
            voiced: true,
            logPrompt: (system, turns, answer) => void this.prompter.saveLog(system, turns, answer, 'companion'),
            // The monitor journals every event and sends it on to the MindServer (scripts/ask.ts).
            observe: event => this.monitor?.observe(event),
        });
    }

    /**
     * Which sections of a wiki page answer a question is told by meaning when the chat model is served by
     * LM Studio, which serves an embedding model too (`embedding_model` in the profile, the nomic one by default).
     * Anywhere else the sections are chosen by the words they share: a little worse, and nothing to set up.
     */
    private embeddingRanker(): { rank?: Ranker } {
        const chat = this.prompter.chat_model as unknown as { constructor: { prefix?: string }; openai?: { baseURL?: string } };
        const baseURL = chat.openai?.baseURL;
        if (chat.constructor.prefix !== 'lmstudio' || !baseURL) return {};
        return { rank: createRanker({ baseURL, model: (this.profile as { embedding_model?: string }).embedding_model ?? 'text-embedding-nomic-embed-text-v1.5' }) };
    }

    /**
     * What the world's seed tells, when the player turned it on and gave the seed: the server does
     * not tell a client the seed, so it is read as given in the interface. A failure leaves the bot
     * without the tools, never without the game.
     */
    private createSeedTools(): Seed | null {
        if (!settings.seed_tools) return null;
        // A number written without quotes in settings.js has lost its last digits before it gets here: a seed is up to 19 of them.
        if (typeof settings.world_seed === 'number' && !Number.isSafeInteger(settings.world_seed)) {
            console.warn('world_seed was written as a number and is too large for one: the seed tools stay off. Write it between quotes, as text.');
            return null;
        }
        const seed = parseSeed(String(settings.world_seed ?? ''));
        if (seed === null) {
            console.warn('seed_tools is on but world_seed is empty: the seed tools stay off.');
            return null;
        }
        let structures: Structures | null = null;
        try {
            structures = openWorld(seed, this.bot.version);
        } catch (err) {
            console.warn('The structure rules could not be loaded; only slime chunks can be found:', err);
        }
        if (!structures) console.warn(`The structure rules know no version as old as ${this.bot.version}: only slime chunks can be found.`);
        return createSeed(seed, structures);
    }

    // ---- chat --------------------------------------------------------------------

    /** Entry point for a message from a player, in game or from the MindServer UI. */
    respondFunc = async (username: string, message: string): Promise<void> => {
        if (message === '' || username === this.name) return;
        if (settings.only_chat_with.length > 0 && !settings.only_chat_with.includes(username)) return;
        if (IGNORED_MESSAGES.some(prefix => message.startsWith(prefix))) return;
        // Feedback of a command run by a player, echoed as "[player: Set … to …]": what is left of it
        // ends on a bracket that nothing opened. It may hold brackets of its own ("Gave 1 [Stick] to
        // andy]"), which a player's "look at this [thing]" closes as many times as it opens.
        if (message.endsWith(']') && message.split(']').length > message.split('[').length) return;
        try {
            this.shut_up = false;
            console.log(this.name, 'received message from', username, ':', message);
            await this.handleMessage(username, message);
        } catch (error) {
            console.error('Error handling message:', error);
        }
    };

    private listenToChat(): void {
        const events = this.bot as unknown as EventEmitter;
        events.on('whisper', this.respondFunc);
        events.on('chat', (username: string, message: string) => {
            // only respond to open chat messages when there are no other agents
            if (serverProxy.getNumOtherAgents() > 0) return;
            void this.respondFunc(username, message);
        });

        // The engine keeps the bot fed (its `fed` vital, `eat` through the hands). The plugin ate in the off-hand at the same
        // time: its deactivateItem cut short the engine's own meal (`Promise timed out`, every three seconds, a bot starving
        // with food in its bags), and it left a pickaxe in the off-hand for the bricks not to see.
        this.bot.autoEat.disable();
    }

    /** The eyes are not part of the companion loop: loaded only when someone asks, and heard by the monitor like a companion's answer. */
    private async look(text: string): Promise<void> {
        const { look } = await import('./vision/look.ts');
        const say = (message: string) => {
            this.monitor?.observe({ type: 'said', text: message });
            void this.openChat(message);
        };
        await look({ bot: this.bot, folder: `./bots/${this.name}/screenshots/`, ask: (question, image) => this.prompter.promptVision(question, image) as Promise<string>, say }, text);
        this.monitor?.observe({ type: 'settled' });
    }

    /** Everything a player says goes to the companion loop; it decides what to answer and do. */
    async handleMessage(source: string, message: string): Promise<void> {
        if (!this.companion || !source || !message) return;
        if (settings.allow_vision && /^!look\b/i.test(message.trim())) {
            await this.look(message.trim());
            return;
        }
        await this.companion.onPlayerMessage(source, message);
    }

    async openChat(message: string): Promise<void> {
        if (this.shut_up) return;
        // newlines are interpreted as separate chats, which triggers spam filters. replace them with spaces
        const line = message.trim().replaceAll('\n', ' ');
        if (settings.only_chat_with.length > 0) {
            for (const username of settings.only_chat_with) this.bot.whisper(username, line);
            return;
        }
        if (settings.speak) speak(message, this.profile.speak_model);
        if (settings.chat_ingame) this.bot.chat(line);
        sendOutputToServer(this.name, line);
    }

    // ---- actions -----------------------------------------------------------------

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

    // ---- game events -------------------------------------------------------------

    private startEvents(): void {
        const bot = this.bot;
        const events = bot as unknown as EventEmitter;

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

        events.on('error', (err: unknown) => {
            console.error('Error event!', err);
            this.monitor?.error('bot_error', describeReason(err), err);
        });
        const onRuntimeDisconnect = (reason: unknown) => {
            if (this.disconnectHandled) return;
            this.monitor?.error('disconnected', describeReason(reason), reason);
            const { type, msg } = handleDisconnection(this.name, reason);
            this.cleanKill(msg, type === 'name_conflict' ? NAME_TAKEN_EXIT : 1);
        };
        events.on('end', onRuntimeDisconnect);
        events.on('kicked', onRuntimeDisconnect);

        events.on('death', () => {
            this.actions.cancelResume();
            void this.actions.stop();
        });
        events.on('messagestr', (message: string, _position: unknown, jsonMsg: { translate?: string }) => {
            // The name whole: "andy3 was slain" is another bot's death, not andy's (two bots of one game, a lane beside the other).
            if (!jsonMsg.translate?.startsWith('death') || !message.startsWith(`${this.name} `)) return;
            console.log('Agent died: ', message);
            this.monitor?.warn('died', message);
            const { x, y, z } = bot.entity.position;
            const dimension = bot.game.dimension;
            void this.companion?.onDeath(
                { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) },
                `You died at x: ${x.toFixed(0)}, y: ${y.toFixed(0)}, z: ${z.toFixed(0)} in the ${dimension} with the final message: '${message}'. ` +
                    'You have respawned and what you carried was dropped where you died. Any task in progress starts again afterwards.',
            );
        });
        events.on('idle', () => {
            bot.clearControlStates();
            bot.pathfinder.stop(); // clear any lingering pathfinder
            bot.modes.unPauseAll();
        });

        // This update loop ensures that each update() is called one at a time, even if it takes longer than the interval
        void (async () => {
            await sleep(UPDATE_INTERVAL_MS);
            while (true) {
                const start = Date.now();
                await this.update();
                const remaining = UPDATE_INTERVAL_MS - (Date.now() - start);
                if (remaining > 0) await sleep(remaining);
            }
        })();

        events.emit('idle');
    }

    private async update(): Promise<void> {
        await this.bot.modes.update();
        // The reflexes narrate in chat already; their log has no other reader.
        this.bot.modes.flushBehaviorLog();
    }

    /** `expected`: a restart someone asked for, not something gone wrong. */
    cleanKill(msg = 'Killing agent process...', code = 1, expected = false): void {
        if (expected) this.monitor?.record({ type: 'restart', reason: msg });
        else this.monitor?.error('killed', msg);
        void this.history.add('system', msg);
        this.bot.chat(code > 1 && code !== NAME_TAKEN_EXIT ? 'Restarting.' : 'Exiting.');
        void this.history.save();
        process.exit(code);
    }

    // ---- monitoring --------------------------------------------------------------

    /** Hand the hands and bricks to the monitor, and let it look at the bot every couple of seconds. */
    private watch(monitor: Monitor, companion: Companion): void {
        const bot = this.bot;
        traceTo(bot, monitor.trace);
        monitor.watchStalls();
        const at = () => {
            const position = bot.entity?.position;
            return position ? { x: Math.floor(position.x), y: Math.floor(position.y), z: Math.floor(position.z) } : null;
        };
        monitor.startSampling(
            () => {
                const here = at();
                return here ? { now: Date.now(), at: here, health: bot.health, food: bot.food, air: bot.oxygenLevel ?? 20, busy: companion.currentTask() !== null, carried: bot.inventory.items().reduce((sum, stack) => sum + stack.count, 0), walking: Boolean(bot.pathfinder?.goal) } : null;
            },
            () => {
                const keys = Object.entries((bot.controlState ?? {}) as unknown as Record<string, unknown>).flatMap(([key, held]) => (held === true ? [key] : []));
                const goal = bot.pathfinder?.goal as { constructor?: { name?: string }; x?: number; y?: number; z?: number } | null | undefined;
                return {
                    at: at(),
                    health: bot.health ?? null,
                    food: bot.food ?? null,
                    air: bot.oxygenLevel ?? null,
                    dimension: bot.game?.dimension ?? null,
                    task: companion.currentTask(),
                    ...(this.actions.executing ? { doing: String(this.actions.currentActionLabel) } : {}),
                    ...(keys.length > 0 ? { keys } : {}),
                    ...(goal ? { walking: `${goal.constructor?.name ?? 'goal'} ${[goal.x, goal.y, goal.z].filter(n => n !== undefined).join(',')}`.trim() } : {}),
                };
            },
        );
        const task = companion.currentTask();
        if (task) monitor.warn('resumed_mid_task', `the process restarted in the middle of ${JSON.stringify(task)}`);
    }
}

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
