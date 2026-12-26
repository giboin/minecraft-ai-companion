import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ChatModel, ChatTurn, TokenLogprob } from './brain.ts';
import { Decider } from './decider.ts';
import { answersRefusal, Companion, type ConversationLog, type ObserverEvent, queueAfterDeath, relocated } from './companion.ts';
import { data, FakeGame } from './fake_game.ts';
import { ENGLISH, type Languages, namesFrom } from './names.ts';
import { Memory } from './memory.ts';
import type { Turn } from './schema.ts';
import type { Task } from './types.ts';
import type { Excerpt, Wiki } from './wiki.ts';

const turn = (partial: Partial<Turn>): Turn => ({ queue: 'keep', tasks: [], stance: 'keep', remember: [], reply: '', ...partial });

class FakeHistory implements ConversationLog {
    memory = '';
    turns: ChatTurn[] = [];
    async add(name: string, content: string) {
        if (name === 'system') this.turns.push({ role: 'system', content });
        else if (name === 'andy') this.turns.push({ role: 'assistant', content });
        else this.turns.push({ role: 'user', content: `${name}: ${content}` });
    }
    getHistory() {
        return this.turns.map(t => ({ ...t }));
    }
    save() {}
}

/** A model that plays a script: each call consumes the next answer. */
class ScriptedModel implements ChatModel {
    calls: { system: string; turns: ChatTurn[] }[] = [];
    script: (Turn | string | (() => Promise<string>))[] = [];
    /** True for a model that goes on writing whatever it is told: the signal to give up is not heard. */
    deaf = false;
    sendRequest(): Promise<string> {
        throw new Error('the structured call should be used');
    }
    /** The schema each call was held to. */
    schemas: object[] = [];
    async sendStructured(turns: ChatTurn[], system: string, schema: object, signal?: AbortSignal): Promise<string> {
        this.calls.push({ system, turns });
        this.schemas.push(schema);
        const next = this.script.shift();
        assert.ok(next !== undefined, 'the model was called more often than scripted');
        if (typeof next === 'function') {
            if (this.deaf) return next();
            return Promise.race([
                next(),
                new Promise<string>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
            ]);
        }
        return typeof next === 'string' ? next : JSON.stringify(next);
    }
}

/** A model that also reads messages: each one as the kind and with the confidence `reads` gives. */
class ReadingModel extends ScriptedModel {
    asked: string[] = [];
    private readonly reads: (message: string) => readonly [kind: string, confidence: number];
    constructor(reads: (message: string) => readonly [kind: string, confidence: number]) {
        super();
        this.reads = reads;
    }
    /** The chance the wiki is needed, by message; left out, never. */
    needs: (message: string) => number = () => 0;
    /** The page asked for, by message. */
    pages: (message: string) => { page: string; about: string } = message => ({ page: message, about: message });
    /** The messages a page was asked for. */
    lookups: string[] = [];
    override async sendStructured(turns: ChatTurn[], system: string, schema: object, signal?: AbortSignal): Promise<string> {
        if (!system.startsWith('The player asks something about Minecraft')) return super.sendStructured(turns, system, schema, signal);
        this.lookups.push(turns[0]!.content);
        return JSON.stringify(this.pages(turns[0]!.content));
    }
    async firstToken(_system: string, user: string): Promise<TokenLogprob[]> {
        if (user.includes('look something up in the Minecraft wiki')) {
            const wiki = this.needs(user.match(/The player now says: "(.*)"/)![1]!);
            // The decider asks in both orders: the letters follow the names.
            return [...user.matchAll(/^([A-Z])\. (\w+):/gm)].map(match => ({ token: match[1]!, logprob: Math.log(match[2] === 'wiki' ? wiki : 1 - wiki) }));
        }
        this.asked.push(user);
        const [kind, confidence] = this.reads(user.match(/The player now says: "(.*)"/)![1]!);
        const letters = [...user.matchAll(/^([A-Z])\. (\w+):/gm)].map(match => ({ letter: match[1]!, kind: match[2]! }));
        return letters.map(({ letter, kind: name }) => ({ token: letter, logprob: Math.log(name === kind ? confidence : (1 - confidence) / (letters.length - 1)) }));
    }
}

/** What a process that starts again is given: the file of the one before, its queue taken up, what it carries, its own pause. */
interface Restart {
    readonly path?: string;
    readonly resume?: boolean;
    readonly inv?: Record<string, number>;
    readonly sleep?: (ms: number) => Promise<void>;
    /** The language the player set, and where the names of each come from. */
    readonly language?: string;
    readonly languages?: Languages;
}

/**
 * `turns`: the conversation saved by a process that stopped, for the one that starts.
 * `reads`: how the model reads a player's message; left out, it cannot, and there is no decider.
 */
function setup(reportTimeoutMs = 10_000, turns: ChatTurn[] = [], reads?: (message: string) => readonly [kind: string, confidence: number], wiki?: Wiki, restart: Restart = {}) {
    const game = new FakeGame();
    if (restart.inv) game.inv = { ...restart.inv };
    const model = reads ? new ReadingModel(reads) : new ScriptedModel();
    const events: ObserverEvent[] = [];
    const history = new FakeHistory();
    history.turns = turns;
    const said: string[] = [];
    const path = restart.path ?? join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
    const memory = new Memory(path);
    const companion = new Companion({
        name: 'andy',
        data,
        world: game,
        skills: game,
        memory,
        history,
        model,
        decider: Decider.for(model),
        ...(wiki ? { wiki } : {}),
        observe: event => events.push(event),
        template: 'You are $NAME. $PERSONA Facts: $FACTS Places: $PLACES Summary: $SUMMARY',
        persona: 'Grumpy but loyal.',
        say: message => said.push(message),
        reportTimeoutMs,
        sleep: restart.sleep ?? (() => new Promise(resolve => setImmediate(resolve))),
        ...(restart.language !== undefined ? { language: restart.language } : {}),
        ...(restart.languages ? { languages: restart.languages } : {}),
    });
    companion.start(restart.resume === true);
    return { game, model, history, said, memory, companion, path, events };
}

async function until(condition: () => boolean, label: string, debug?: () => string): Promise<void> {
    for (let i = 0; i < 400; i++) {
        if (condition()) return;
        await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail(`timed out waiting for: ${label}${debug ? ` | ${debug()}` : ''}`);
}

test('one call for the order, one for the report, nothing in between', async () => {
    const { game, model, said, companion } = setup();
    game.visible.add('oak_log').add('stone');
    game.player!.distance = 3;
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone pickaxe', count: null }, { type: 'give', item: 'stone_pickaxe', count: null }], reply: 'On it.' }),
        turn({ reply: 'Here is your pickaxe.' }),
    ];
    await companion.onPlayerMessage('louis', 'make me a stone pickaxe and give it to me');
    await until(() => said.includes('Here is your pickaxe.'), 'the report');
    assert.equal(model.calls.length, 2);
    assert.equal(game.given.stone_pickaxe, 1);
    assert.equal(said[0], 'On it.');
    const reportCall = model.calls[1]!;
    assert.ok(reportCall.turns.some(t => t.content.includes('TASK DONE: give all stone_pickaxe to louis')));
    assert.ok(reportCall.turns.at(-1)!.content.startsWith('[STATE]'));
    assert.ok(model.calls[0]!.system.includes('Grumpy but loyal.'));
});

test('an invalid turn is retried once with the error, and nothing is said meanwhile', async () => {
    const { game, model, said, companion } = setup();
    game.visible.add('oak_log').add('stone');
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pikaxe', count: 1 }], reply: 'Sure!' }),
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pickaxe', count: 1 }], reply: 'Going.' }),
        turn({ reply: 'Done.' }),
    ];
    await companion.onPlayerMessage('louis', 'stone pikaxe please');
    await until(() => said.includes('Done.'), 'the report');
    assert.ok(!said.includes('Sure!'));
    assert.ok(model.calls[1]!.turns.some(t => t.content.includes('Closest names: stone_pickaxe')));
    assert.equal(game.inv.stone_pickaxe, 1);
});

test('refused twice: a third answer that sends no task speaks in its own words; one that still sends tasks is not believed', async () => {
    const egg = turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'heart_of_the_sea', count: 1 }], reply: 'On it!' });
    const honest = setup();
    honest.model.script = [egg, egg, turn({ reply: 'I cannot get ender pearls, sorry.' })];
    await honest.companion.onPlayerMessage('louis', 'find me an ender pearl');
    await until(() => honest.said.length > 0, 'a reply');
    assert.deepEqual(honest.said, ['I cannot get ender pearls, sorry.']);
    assert.ok(honest.model.calls[2]!.turns.some(t => t.content.startsWith('REJECTED again')));
    assert.deepEqual(honest.game.calls, []);

    const stubborn = setup();
    stubborn.model.script = [egg, egg, turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'heart_of_the_sea', count: 1 }], reply: 'Found one, coming!' })];
    await stubborn.companion.onPlayerMessage('louis', 'find me an ender pearl');
    await until(() => stubborn.said.length > 0, 'a reply');
    assert.deepEqual(stubborn.said, ['I cannot do that.']);
    assert.deepEqual(stubborn.game.calls, []);
});

test('an item with no known source is refused instead of promised', async () => {
    const { model, said, companion, game } = setup();
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'heart_of_the_sea', count: 1 }], reply: 'I will find one!' }),
        turn({ reply: 'I cannot get ender pearls, sorry.' }),
    ];
    await companion.onPlayerMessage('louis', 'find me an ender pearl');
    await until(() => said.length > 0, 'a reply');
    assert.deepEqual(said, ['I cannot get ender pearls, sorry.']);
    assert.deepEqual(game.calls, []);
});

test('chatting during a task does not interrupt it', async () => {
    const { game, model, said, companion } = setup();
    // No tree in sight: the task keeps exploring while the player chats.
    game.hidden.set('oak_log', 6);
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'wood', count: 3 }], reply: 'Looking for trees.' }),
        turn({ reply: 'Still looking!' }),
        turn({ reply: 'Got the wood.' }),
    ];
    await companion.onPlayerMessage('louis', 'get some wood');
    await until(() => said.includes('Looking for trees.'), 'first reply');
    await companion.onPlayerMessage('louis', 'how is it going?');
    // The question may land while the task runs or just as it ends; either way it is answered
    // and the task is carried through rather than dropped.
    await until(() => game.inv.oak_log === 3 && said.includes('Still looking!'), 'the answer and the wood');
    assert.equal(game.hops, 6);
});

test('a new message aborts the answer being generated', async () => {
    const { model, said, companion, history } = setup();
    model.script = [() => new Promise<string>(() => {}), turn({ reply: 'Hello twice.' })];
    await companion.onPlayerMessage('louis', 'hello');
    await until(() => model.calls.length === 1, 'first call');
    await companion.onPlayerMessage('louis', 'are you there?');
    await until(() => said.length === 1, 'the reply');
    assert.deepEqual(said, ['Hello twice.']);
    assert.equal(model.calls.length, 2);
    assert.equal(history.turns.filter(t => t.role === 'user').length, 2);
});

test('facts and places survive a restart', async () => {
    const first = setup();
    first.model.script = [turn({ tasks: [{ type: 'mark', place: 'Base', at: null, kind: null }], queue: 'append', remember: ['Their name is Louis'], reply: 'Noted.' }), turn({ reply: 'Marked.' })];
    first.game.here = { x: 5, y: 70, z: 9 };
    await first.companion.onPlayerMessage('louis', 'my name is Louis, my base is here');
    await until(() => first.said.includes('Marked.'), 'the report');

    const memory = new Memory(first.path);
    assert.deepEqual(memory.facts('louis'), ['Their name is Louis']);
    assert.deepEqual(memory.get('base'), { x: 5, y: 70, z: 9 });
    // The spot, and the site it makes on its own.
    assert.deepEqual(memory.placeNames(), ['base', 'spot@base']);
});

test('a slow LLM does not hold back the report', async () => {
    const { game, model, said, companion } = setup(30);
    game.inv.oak_log = 2;
    model.script = [turn({ queue: 'replace', tasks: [{ type: 'store', item: 'oak_log', count: null, into: null }], reply: 'Storing.' }), () => new Promise<string>(() => {})];
    await companion.onPlayerMessage('louis', 'store the logs');
    await until(() => said.length === 2, 'the canned report');
    assert.match(said[1]!, /there is no chest nearby/);
});

test('debug commands run without the LLM', async () => {
    const { game, model, said, companion } = setup();
    game.visible.add('oak_log');
    await companion.onPlayerMessage('louis', '!obtain("oak_log", 4)');
    await until(() => said.some(line => line.startsWith('Done:')), 'the canned report');
    assert.equal(game.inv.oak_log, 4);
    assert.equal(model.calls.length, 0);
    await companion.onPlayerMessage('louis', '!plan stone_pickaxe');
    assert.match(said.at(-1)!, /^Plan: craft oak_planks/);
    await companion.onPlayerMessage('louis', '!obtain nonsense');
    assert.match(said.at(-1)!, /is not an item/);
});

test('a finished task does not let the model start something nobody asked for', async () => {
    const { game, model, said, companion } = setup();
    game.visible.add('oak_log').add('iron_ore').add('stone');
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'oak_log', count: 2 }], reply: 'Getting wood.' }),
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'raw_iron', count: 3 }], stance: 'follow', reply: 'Wood is here.' }),
    ];
    await companion.onPlayerMessage('louis', 'get me two logs');
    await until(() => said.some(line => line.startsWith('Done:')), 'the report');
    await new Promise(resolve => setTimeout(resolve, 30));
    // Its reply came with tasks nobody asked for: what happened is said instead, so nothing is promised.
    assert.ok(!said.includes('Wood is here.'));
    assert.equal(model.calls.length, 2);
    assert.equal(game.inv.raw_iron, undefined);
    assert.ok(!game.calls.includes('follow'));
});

test('the report of tasks done is held to a turn with nothing new in it: no task, or the handing over of what was obtained', async () => {
    const tasksOf = (schema: object) => (schema as { properties: { tasks: { maxItems?: number; items: { properties?: { type: { const: string } } } } } }).properties.tasks;
    const marked = setup();
    marked.model.script = [turn({ queue: 'replace', tasks: [{ type: 'mark', place: 'home', at: null, kind: null }], reply: 'Noted.' }), turn({ reply: 'Home it is.' })];
    await marked.companion.onPlayerMessage('louis', 'this is home');
    await until(() => marked.said.includes('Home it is.'), 'the report');
    assert.deepEqual([tasksOf(marked.model.schemas[0]!).maxItems, tasksOf(marked.model.schemas[1]!).maxItems], [undefined, 0]);
    // Something was obtained: it may be handed over, and nothing else.
    const fetched = setup();
    fetched.game.visible.add('oak_log');
    fetched.model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'oak_log', count: 2 }], reply: 'Getting wood.' }), turn({ reply: 'Got it.' })];
    await fetched.companion.onPlayerMessage('louis', 'get two logs');
    await until(() => fetched.said.includes('Got it.'), 'the report');
    const report = tasksOf(fetched.model.schemas[1]!);
    assert.deepEqual([report.maxItems, report.items.properties?.type.const], [2, 'give']);
    // A task blocked: no way around it may be started either (MAX_UNPROMPTED_TASK_TURNS), so none can be written.
    const stuck = setup();
    stuck.game.inv = { cobblestone: 5 };
    stuck.model.script = [turn({ queue: 'replace', tasks: [{ type: 'store', item: 'all', count: null, into: null }], reply: 'Storing.' }), turn({ reply: 'No chest around.' })];
    await stuck.companion.onPlayerMessage('louis', 'put it all away');
    await until(() => stuck.said.includes('No chest around.'), 'the report');
    assert.ok(stuck.history.turns.some(t => t.content.startsWith('TASK BLOCKED')));
    assert.equal(tasksOf(stuck.model.schemas[1]!).maxItems, 0);
});

test('handing over what was just obtained is the end of the request, not something nobody asked for', async () => {
    const { game, model, said, companion } = setup();
    game.visible.add('oak_log');
    game.player!.distance = 3;
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'oak_log', count: 2 }], reply: 'Getting wood.' }),
        turn({ queue: 'replace', tasks: [{ type: 'give', item: 'oak_log', count: 2 }], reply: 'Here you go.' }),
        turn({ reply: 'All yours.' }),
    ];
    await companion.onPlayerMessage('louis', 'get me two logs');
    await until(() => said.includes('All yours.'), 'the second report');
    assert.equal(game.given.oak_log, 2);
    assert.ok(said.includes('Here you go.'));
});

test('after a death the bot goes back to where it died, and the player hears about it', async () => {
    const { game, model, history, said, companion } = setup();
    model.script = [turn({ reply: 'I died, going back for my things.' }), turn({ reply: 'Got them.' }), turn({ reply: 'Got them.' })];
    // It was carrying something the last time it worked: that is what there is to go back for.
    game.inv = { oak_log: 3 };
    await companion.onPlayerMessage('louis', '!mark camp');
    await until(() => said.some(line => line.startsWith('Done:')), 'the first task');
    game.inv = {};
    const grave = { x: 40, y: 30, z: -12 };
    await companion.onDeath(grave, 'You died.');
    await until(() => history.turns.some(t => t.content.startsWith('TASK DONE: go back for what was dropped')), 'the walk back');
    assert.deepEqual(game.here, grave);
    assert.ok(history.turns.some(t => t.content.includes('on your way back to pick your things up')));
    assert.ok(history.turns.some(t => t.content.startsWith('TASK DONE: go back for what was dropped')));
});

test('after a death the work waits for a turn that decides about it: go on, get ready first, or stop', async () => {
    const wood: Task = { type: 'obtain', items: ['oak_log'], count: 2, id: 7 };
    const dying = async (decision: Turn) => {
        const path = join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
        new Memory(path).saveExecutorState({ queue: [wood], stance: { kind: 'free' } });
        const bot = setup(10_000, [], undefined, undefined, { path, resume: true });
        bot.game.visible.add('oak_log');
        bot.model.script = [decision, turn({ reply: 'Done.' }), turn({ reply: 'Done.' }), turn({ reply: 'Done.' })];
        await bot.companion.onDeath({ x: 40, y: 30, z: -12 }, 'You died.');
        await until(() => bot.events.some(event => event.type === 'after_death'), 'the decision');
        const told = bot.model.calls[0]!.turns.map(t => t.content).join('\n');
        assert.match(told, /waits for your decision: #7 /);
        // A turn of its own, with every task the player could ask for: not the report's, which only hands things over.
        assert.equal((bot.model.schemas[0] as { properties: { tasks: { maxItems?: number } } }).properties.tasks.maxItems, undefined);
        return bot;
    };
    // Nothing said: it goes on as it was, once it is decided and not before.
    const goOn = await dying(turn({ reply: 'Back to the wood.' }));
    assert.ok(goOn.events.some(event => event.type === 'after_death' && event.decision === 'go_on'));
    await until(() => goOn.events.some(event => event.type === 'task_started' && event.task.id === 7), 'the work taken up');
    assert.equal(goOn.memory.afterDeath(), null);
    // Got ready first: what it sent comes before the work, sent again or not.
    const ready = await dying(turn({ queue: 'append', tasks: [{ type: 'obtain', item: 'stick', count: 4 }, { type: 'obtain', item: 'oak_log', count: 2 }], reply: 'Sticks first.' }));
    // What started before the death (the work, cut short by it) does not count.
    const since = () => ready.events.slice(ready.events.findIndex(event => event.type === 'after_death')).flatMap(event => (event.type === 'task_started' ? [event.task] : []));
    await until(() => since().length >= 2, 'both tasks');
    assert.deepEqual(since().map(task => (task.type === 'obtain' ? task.items[0] : task.type)), ['stick', 'oak_log']);
    assert.equal(since()[1]!.id, 7);
    // Stopped: put aside, for the player to have it resumed.
    const stopped = await dying(turn({ queue: 'replace', reply: 'I stop here.' }));
    assert.ok(stopped.events.some(event => event.type === 'after_death' && event.decision === 'stop'));
    assert.deepEqual(stopped.memory.aside().map(entry => entry.task.id), [7]);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(!stopped.events.slice(stopped.events.findIndex(event => event.type === 'after_death')).some(event => event.type === 'task_started'));
});

test('a player who speaks before the turn about a death has their word about the whole work', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
    new Memory(path).saveExecutorState({ queue: [{ type: 'obtain', items: ['oak_log'], count: 2, id: 7 }], stance: { kind: 'free' } });
    const { companion, memory } = setup(10_000, [], undefined, undefined, { path, resume: true });
    // The model is slow: the player speaks first.
    await companion.onDeath({ x: 40, y: 30, z: -12 }, 'You died.');
    assert.equal(memory.afterDeath()?.length, 1);
    await companion.onPlayerMessage('louis', 'hello');
    assert.equal(memory.afterDeath(), null);
    assert.equal(companion.currentTask()?.id ?? memory.executorState().queue[0]?.id, 7);
});

test('dying on the way back to its things, the bot leaves them there', () => {
    const grave = { x: 40, y: 30, z: -12 };
    const wood = { type: 'obtain' as const, items: ['oak_log'], count: 2 };
    assert.deepEqual(queueAfterDeath([wood], grave), [{ type: 'recover', at: grave }, wood]);
    assert.deepEqual(queueAfterDeath([{ type: 'recover', at: grave }, wood], { x: 41, y: 30, z: -12 }), [wood]);
    assert.deepEqual(queueAfterDeath([], grave), [{ type: 'recover', at: grave }]);
});

test('a death with empty bags, or far from where the bot respawns, is not worth a trip back', async () => {
    const { game, model, history, companion } = setup();
    model.script = [turn({ reply: 'Ouch.' })];
    await companion.onDeath({ x: 40, y: 30, z: -12 }, 'You died.');
    await until(() => model.calls.length === 1, 'the report');
    assert.ok(!game.calls.includes('goTo'));
    assert.ok(history.turns.some(t => t.content.includes('not worth the trip back')));
});

test('died in the End and back to life by its portal, the bot goes back through it for its things', async () => {
    const { game, model, history, memory, events, companion } = setup();
    model.script = [turn({ reply: 'Going back in.' }), turn({ reply: 'Got them.' }), turn({ reply: 'Got them.' })];
    game.inv = { oak_log: 3 };
    await companion.onPlayerMessage('louis', '!mark camp');
    await until(() => history.turns.some(t => t.content.startsWith('TASK DONE')), 'the first task');
    game.inv = {};
    // The spawn was set by the portal: the bot comes back to life a few blocks from it.
    memory.set('stronghold', { x: 500, y: 30, z: 500 }, { dimension: 'overworld', biome: null }, 'built', 'end_portal');
    game.dimension = 'the_end';
    const grave = { x: 40, y: 60, z: 3 };
    // Told of the death while still lying there.
    game.here = { ...grave };
    const dying = companion.onDeath(grave, 'You died.');
    game.dimension = 'overworld';
    game.here = { x: 503, y: 30, z: 498 };
    await dying;
    assert.ok(history.turns.some(t => t.content.includes('on your way back to pick your things up')), history.turns.map(t => t.content).join('\n'));
    await until(() => events.some(event => event.type === 'task_started' && event.task.type === 'recover'), 'the way back');
    const recover = events.flatMap(event => (event.type === 'task_started' && event.task.type === 'recover' ? [event.task] : []))[0];
    assert.deepEqual(recover, { type: 'recover', at: grave, dimension: 'the_end' });

    // No End portal near where it came back to life (the spawn of the world): the things stay in the End.
    const far = setup();
    far.model.script = [turn({ reply: 'Ouch.' })];
    far.game.inv = { oak_log: 3 };
    await far.companion.onPlayerMessage('louis', '!mark camp');
    await until(() => far.history.turns.some(t => t.content.startsWith('TASK DONE')), 'the first task');
    far.game.dimension = 'the_end';
    far.game.here = { ...grave };
    const lost = far.companion.onDeath(grave, 'You died.');
    far.game.dimension = 'overworld';
    far.game.here = { x: 0, y: 64, z: 0 };
    await lost;
    assert.ok(far.history.turns.some(t => t.content.includes('not worth the trip back')));
});

test('a process that stopped before answering answers when it starts again, as many tries in as it was', async () => {
    const asked: ChatTurn[] = [{ role: 'user', content: 'louis: come here' }];
    const fresh = setup(10_000, asked);
    fresh.model.script = [turn({ reply: 'Coming!' })];
    await until(() => fresh.said.includes('Coming!'), 'the answer owed');

    // Stopped after a second refusal: the last try, then the player is told.
    const refused: ChatTurn[] = [...asked, { role: 'assistant', content: '{}' }, { role: 'system', content: 'REJECTED again, nothing was said or done: no.' }];
    const late = setup(10_000, refused);
    late.model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'heart_of_the_sea', count: 1 }], reply: 'Found one!' })];
    await until(() => late.said.length > 0, 'the last answer');
    assert.deepEqual(late.said, ['I cannot do that.']);

    // Answered already: nothing is asked.
    const answered = setup(10_000, [...asked, { role: 'assistant', content: '{}' }]);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(answered.model.calls.length, 0);
});

test('after a death far from a build, the build is laid out again from where the bot came back', () => {
    const frame = { origin: { x: 2000, y: 70, z: 0 }, facing: 'south' as const };
    const build = { type: 'build', shape: { kind: 'single' }, block: 'fire', where: { kind: 'here' }, direction: null, cells: [{ x: 2000, y: 71, z: 1, block: 'fire' }], site: { key: 'portal', frame } } as const;
    const [far] = relocated([build as never], { x: 0, y: 70, z: 0 });
    assert.deepEqual(far, { ...build, cells: null, site: { key: 'portal', frame: null } });
    // Close by, the build stays where it was laid out.
    const [near] = relocated([build as never], { x: 1950, y: 70, z: 0 });
    assert.deepEqual(near, build);
});

test('after a death far from where the bot comes back to life, a far search and a walk to a structure are given up', () => {
    const search = { type: 'search', items: ['totem_of_undying'], count: 1 } as const;
    const locate = { type: 'locate', what: 'woodland_mansion', go: true, y: null } as const;
    const found = { type: 'locate', what: 'village', go: false, y: null } as const;
    assert.deepEqual(relocated([locate, search, found] as never, { x: 0, y: 70, z: 0 }), [found]);
});

test('what grows around is said, the fruit beside a stem as the ripe crop, saplings left to the trees', async () => {
    const { game, model, companion } = setup();
    game.visible.add('wheat').add('pumpkin_stem').add('pumpkin').add('oak_sapling');
    model.script = [turn({ reply: 'Not yet.' })];
    await companion.onPlayerMessage('louis', 'is there anything to eat?');
    await until(() => model.calls.length === 1, 'the call');
    const state = model.calls[0]!.turns.at(-1)!.content;
    assert.match(state, /In sight: wheat growing, pumpkin \(ripe\)\./);
});

test('a message read as talk cannot start a task nor change the stance; the reading is said with the state only', async () => {
    const { model, said, companion, history, events } = setup(10_000, [], () => ['talk', 0.95]);
    model.script = [turn({ reply: 'You are welcome.' })];
    await companion.onPlayerMessage('louis', 'thanks, that is perfect');
    await until(() => said.length > 0, 'a reply');
    const schema = model.schemas[0] as { properties: { queue: { const?: string }; tasks: { maxItems?: number }; stance: { const?: string } } };
    assert.equal(schema.properties.tasks.maxItems, 0);
    assert.equal(schema.properties.queue.const, 'keep');
    assert.equal(schema.properties.stance.const, 'keep');
    assert.match(model.calls[0]!.turns.at(-1)!.content, /\[STATE\][\s\S]*read this way: they are only talking\.$/);
    assert.ok(!history.turns.some(t => t.content.includes('read this way')));
    const decision = events.find(event => event.type === 'decision');
    assert.ok(decision?.type === 'decision' && decision.reading === 'talk' && Math.abs(decision.confidence - 0.95) < 1e-9);
});

test('an order is held to replacing or adding; a message the model is not sure of holds the turn to nothing', async () => {
    const { game, model, said, companion, events } = setup(10_000, [], message => (message.includes('pickaxe') ? ['order', 0.9] : ['talk', 0.6]));
    game.visible.add('oak_log').add('stone');
    model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pickaxe', count: 1 }], reply: 'On it.' }), turn({ reply: 'Done.' }), turn({ reply: 'Right behind you.' })];
    await companion.onPlayerMessage('louis', 'make a stone pickaxe');
    await until(() => said.includes('Done.'), 'the report');
    const order = model.schemas[0] as { properties: { queue: { anyOf?: { const: string }[] }; tasks: { maxItems?: number } } };
    assert.deepEqual(order.properties.queue.anyOf?.map(mode => mode.const), ['replace', 'append']);
    assert.equal(order.properties.tasks.maxItems, undefined);

    // Talk, at six in ten: not enough to forbid the model what the player may have asked for.
    await companion.onPlayerMessage('louis', 'follow me');
    await until(() => said.includes('Right behind you.'), 'the answer');
    const unsure = model.schemas[2] as { properties: { queue: { const?: string }; stance: { const?: string } } };
    assert.equal(unsure.properties.queue.const, undefined);
    assert.equal(unsure.properties.stance.const, undefined);
    assert.ok(!model.calls[2]!.turns.at(-1)!.content.includes('read this way'));
    assert.deepEqual(events.flatMap(event => (event.type === 'decision' ? [event.reading] : [])), ['order', 'unclear']);
    // The report of the task answers no player: nothing is read for it. Two messages, each asked in both orders.
    assert.equal((model as unknown as { asked: string[] }).asked.length, 4);
});

test('a refused turn is written again under the same reading, without asking what the message was again', async () => {
    const { game, model, said, companion } = setup(10_000, [], () => ['order', 0.9]);
    game.visible.add('oak_log').add('stone');
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pikaxe', count: 1 }], reply: 'Sure!' }),
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pickaxe', count: 1 }], reply: 'Going.' }),
        turn({ reply: 'Done.' }),
    ];
    await companion.onPlayerMessage('louis', 'stone pikaxe please');
    await until(() => said.includes('Done.'), 'the report');
    assert.equal((model as unknown as { asked: string[] }).asked.length, 2);
    assert.match(model.calls[1]!.turns.at(-1)!.content, /read this way: they want something done now\.$/);
});

test('a message that could not be read is answered as before, and the failure is said', async () => {
    const { model, said, companion, events } = setup(10_000, [], () => {
        throw new Error('no log probabilities');
    });
    model.script = [turn({ reply: 'Hello.' })];
    await companion.onPlayerMessage('louis', 'hello');
    await until(() => said.length > 0, 'a reply');
    assert.equal((model.schemas[0] as { properties: { tasks: { maxItems?: number } } }).properties.tasks.maxItems, undefined);
    assert.ok(events.some(event => event.type === 'llm_failed' && event.error.startsWith('decision:')));
});

test('a task keeps what it answers, saved with the queue, and the model reads it with where the work is at', async () => {
    const { game, model, said, companion, memory, events } = setup();
    // No tree in sight, and the search held at its first step: the task is still exploring when the
    // player asks, however fast the rest runs.
    game.hidden.set('oak_log', 6);
    game.player!.distance = 3;
    const explore = game.explore.bind(game);
    let searching = false;
    let goOn = (): void => {};
    const held = new Promise<void>(resolve => (goOn = resolve));
    game.explore = async () => {
        searching = true;
        await held;
        return explore();
    };
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'wood', count: 3 }, { type: 'give', item: 'wood', count: 3 }], reply: 'Looking for trees.' }),
        turn({ reply: 'Still looking!' }),
        turn({ reply: 'Here is the wood.' }),
    ];
    await companion.onPlayerMessage('louis', 'get me some wood');
    await until(() => searching, 'the search under way');
    // Saved with the queue: a process that starts again knows what its tasks are for.
    assert.deepEqual(memory.executorState().queue.at(-1)?.purpose, { asked: 'get me some wood', by: 'louis', nth: 2, of: 2 });
    await companion.onPlayerMessage('louis', 'how is it going?');
    await until(() => said.includes('Still looking!'), 'the answer');
    goOn();
    await until(() => said.includes('Here is the wood.'), 'the report');
    assert.deepEqual(events.flatMap(event => (event.type === 'task_finished' ? [event.report.task.purpose] : [])), [
        { asked: 'get me some wood', by: 'louis', nth: 1, of: 2 },
        { asked: 'get me some wood', by: 'louis', nth: 2, of: 2 },
    ]);
    assert.match(model.calls[1]!.turns.at(-1)!.content, /Current task: #1 obtain 3 any log \(task 1 of 2, asked by louis: "get me some wood"\), then: #2 give 3 any log to louis\. Right now: looking further away for oak log\./);
});

test('a task cut short by another request is put aside, and taken back where it stood', async () => {
    const { game, model, said, companion, memory, events } = setup();
    // No tree in sight, and the search held until the bot is told to stop: the task is under way when the player cuts in.
    game.hidden.set('oak_log', 6);
    game.player!.distance = 3;
    const explore = game.explore.bind(game);
    let searching = false;
    let release = (): void => {};
    game.explore = async () => {
        searching = true;
        await new Promise<void>(resolve => (release = resolve));
        return explore();
    };
    const stop = game.stop.bind(game);
    game.stop = () => {
        release();
        return stop();
    };
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'wood', count: 3 }], reply: 'Looking for trees.' }),
        turn({ queue: 'replace', tasks: [{ type: 'come' }], reply: 'Coming.' }),
        turn({ reply: 'Here I am.' }),
        turn({ queue: 'replace', tasks: [{ type: 'resume', task: 1 }], reply: 'Back to the wood.' }),
        turn({ reply: 'Got the wood.' }),
    ];
    await companion.onPlayerMessage('louis', 'get some wood');
    await until(() => searching, 'the search under way');
    await companion.onPlayerMessage('louis', 'come here first');
    await until(() => said.includes('Here I am.'), 'the report of the come');
    // Not dropped: kept as it stood, with what it was at, and said to the model by its number.
    assert.deepEqual(memory.aside().map(entry => [entry.task.id, entry.task.type, entry.note]), [[1, 'obtain', 'looking further away for oak log']]);
    assert.match(model.calls[2]!.turns.at(-1)!.content, /Put aside when the player asked for something else, most recent first: #1 obtain 3 any log \(looking further away for oak log when put aside\)\./);

    game.explore = explore;
    await companion.onPlayerMessage('louis', 'now go on with the wood');
    await until(() => said.includes('Got the wood.'), 'the wood');
    assert.equal(game.inv.oak_log, 3);
    assert.deepEqual(memory.aside(), []);
    // The same task, with the words that started it: "go on" says nothing of what it is.
    const finished = events.flatMap(event => (event.type === 'task_finished' ? [event.report.task] : []));
    assert.deepEqual(finished.map(task => [task.id, task.type, task.purpose?.asked]), [[2, 'come', 'come here first'], [1, 'obtain', 'get some wood']]);
});

test('a stop puts the work aside too, and a number that names nothing is refused with those there are', async () => {
    const { game, said, companion, memory } = setup();
    game.hidden.set('oak_log', 6);
    let release = (): void => {};
    const explore = game.explore.bind(game);
    game.explore = async () => {
        await new Promise<void>(resolve => (release = resolve));
        return explore();
    };
    const stop = game.stop.bind(game);
    game.stop = () => {
        release();
        return stop();
    };
    await companion.onPlayerMessage('louis', '!obtain wood 3');
    await until(() => said.some(line => line.startsWith('OK')), 'the command taken');
    await companion.onPlayerMessage('louis', '!stop');
    await until(() => said.includes('Stopped.'), 'the stop');
    assert.deepEqual(memory.aside().map(entry => entry.task.id), [1]);
    await companion.onPlayerMessage('louis', '!resume 7');
    assert.match(said.at(-1)!, /There is no task #7 in progress or put aside\. Those there are: #1 obtain 3 any log\./);
});

test('an answer to what a refusal made the bot ask is not read on its own', async () => {
    assert.equal(answersRefusal([{ role: 'user', content: 'louis: build a paddock' }, { role: 'system', content: 'REJECTED, nothing was said or done: ...' }, { role: 'assistant', content: '{"reply":"Which animal?"}' }, { role: 'user', content: 'louis: cows' }]), true);
    assert.equal(answersRefusal([{ role: 'user', content: 'louis: hello' }, { role: 'assistant', content: '{"reply":"Hi."}' }, { role: 'user', content: 'louis: cows' }]), false);
    assert.equal(answersRefusal([{ role: 'system', content: 'REJECTED, ...' }, { role: 'user', content: 'louis: cows' }]), true);
    assert.equal(answersRefusal([]), false);

    // Read alone, "stone" is talk; held to talk, the turn could not send the task it completes.
    const { game, model, said, companion } = setup(10_000, [], message => (message.includes('pickaxe') ? ['order', 0.9] : ['talk', 0.95]));
    game.visible.add('oak_log').add('stone');
    model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pikaxe', count: 1 }], reply: 'Sure!' }), turn({ queue: 'replace', reply: 'Which pickaxe: wooden or stone?' })];
    await companion.onPlayerMessage('louis', 'a pickaxe would be nice');
    await until(() => said.includes('Which pickaxe: wooden or stone?'), 'the question');
    model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pickaxe', count: 1 }], reply: 'Stone it is.' }), turn({ reply: 'Done.' })];
    await companion.onPlayerMessage('louis', 'stone');
    await until(() => said.includes('Done.'), 'the report');
    assert.equal(game.inv.stone_pickaxe, 1);
});

// ---- the wiki ----------------------------------------------------------------------

const AXOLOTL: Excerpt = { page: 'Axolotl', text: '[Intro] An axolotl is a passive aquatic mob.\n[Breeding] They cannot be bred again for 5 minutes.', sections: ['Intro', 'Breeding'], cached: false };

/** A wiki that answers `found`, or fails, and counts what it was asked. */
function fakeWiki(found: Excerpt | null | Error) {
    const asked: { page: string; about: string }[] = [];
    const wiki: Wiki = {
        async lookup(request) {
            asked.push(request);
            if (found instanceof Error) throw found;
            return found;
        },
    };
    return { wiki, asked };
}
const talking = (message: string): readonly [string, number] => (message.length > 0 ? ['talk', 0.95] : ['talk', 0.95]);

test('a message that needs the wiki gets the page in this turn only', async () => {
    const { wiki, asked } = fakeWiki(AXOLOTL);
    const { model, said, companion, history, events } = setup(10_000, [], talking, wiki);
    (model as ReadingModel).needs = () => 0.6;
    (model as ReadingModel).pages = () => ({ page: 'Axolotl', about: 'breeding' });
    model.script = [turn({ reply: 'Five minutes between two litters.' })];
    await companion.onPlayerMessage('louis', 'comment on fait se reproduire des axolotls ?');
    await until(() => said.length > 0, 'the answer');
    assert.deepEqual(asked, [{ page: 'Axolotl', about: 'breeding' }]);
    const state = model.calls[0]!.turns.at(-1)!.content;
    assert.match(state, /WIKI \(page "Axolotl"/);
    assert.match(state, /5 minutes/);
    // For this answer only: neither the conversation nor the memory keeps it.
    assert.ok(!history.turns.some(t => t.content.includes('WIKI')));
    assert.ok(model.calls.every(call => !call.system.includes('5 minutes')));
    const event = events.find(e => e.type === 'wiki');
    assert.ok(event && event.type === 'wiki' && event.looked && event.page === 'Axolotl' && event.sections?.includes('Breeding'));
});

test('a message that needs nothing asks nothing of the wiki', async () => {
    const { wiki, asked } = fakeWiki(AXOLOTL);
    const { model, said, companion, events } = setup(10_000, [], talking, wiki);
    (model as ReadingModel).needs = () => 0.02;
    model.script = [turn({ reply: 'Salut !' })];
    await companion.onPlayerMessage('louis', 'salut');
    await until(() => said.length > 0, 'the answer');
    assert.equal(asked.length, 0);
    assert.equal((model as ReadingModel).lookups.length, 0);
    assert.ok(!model.calls[0]!.turns.at(-1)!.content.includes('WIKI'));
    const event = events.find(e => e.type === 'wiki');
    assert.ok(event && event.type === 'wiki' && !event.looked);
});

test('a wiki that cannot be reached is said to the model, and the turn goes on', async () => {
    const { wiki } = fakeWiki(new Error('offline'));
    const { model, said, companion, events } = setup(10_000, [], talking, wiki);
    (model as ReadingModel).needs = () => 0.6;
    model.script = [turn({ reply: 'Je ne suis pas sûr.' })];
    await companion.onPlayerMessage('louis', 'comment on bat le dragon ?');
    await until(() => said.length > 0, 'the answer');
    assert.match(model.calls[0]!.turns.at(-1)!.content, /could not be reached/);
    assert.ok(events.some(e => e.type === 'wiki_failed'));
});

test('a refused turn is asked again with the same page, without a second lookup', async () => {
    const { wiki, asked } = fakeWiki(AXOLOTL);
    const { game, model, said, companion } = setup(10_000, [], message => (message.includes('pickaxe') ? ['order', 0.9] : ['talk', 0.9]), wiki);
    game.visible.add('oak_log').add('stone');
    (model as ReadingModel).needs = () => 0.6;
    model.script = [
        turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'stone_pikaxe', count: 1 }], reply: 'Sure!' }),
        // An order replaces the queue, even with nothing to put in it.
        turn({ queue: 'replace', reply: 'Je ne peux pas.' }),
    ];
    await companion.onPlayerMessage('louis', 'make me a stone pickaxe');
    await until(() => said.length > 0, 'the answer');
    assert.equal(asked.length, 1);
    assert.ok(model.calls.every(call => call.turns.at(-1)!.content.includes('WIKI (page "Axolotl"')));
});

test('what the wiki said is never remembered as a fact, and a request the model cannot write sends nothing', async () => {
    const { wiki, asked } = fakeWiki(AXOLOTL);
    const { model, said, companion, memory } = setup(10_000, [], talking, wiki);
    (model as ReadingModel).needs = () => 0.6;
    (model as ReadingModel).pages = () => ({ page: '', about: '' });
    model.script = [turn({ reply: 'Je ne sais pas.', remember: ['the player owes the wiki ten diamonds'] })];
    await companion.onPlayerMessage('louis', 'comment on fait se reproduire des axolotls ? ma base est en 120 64 -30');
    await until(() => said.length > 0, 'the answer');
    // Nothing of what the player said went to the wiki: the model's request was empty, so there was none.
    assert.equal(asked.length, 0);
    assert.deepEqual(memory.facts('louis'), []);
});

// ---- what a restart must not lose ----------------------------------------------------

test('a second death after a restart still trips the breaker', async () => {
    const first = setup();
    first.model.script = [turn({ reply: 'Ouch.' })];
    await first.companion.onDeath({ x: 40, y: 30, z: -12 }, 'You died.');
    await until(() => first.said.includes('Ouch.'), 'the first death told');

    const second = setup(10_000, [], undefined, undefined, { path: first.path, resume: true });
    second.model.script = [turn({ reply: 'I keep getting killed.' })];
    await second.companion.onDeath({ x: 40, y: 30, z: -12 }, 'You died.');
    await until(() => second.said.includes('I keep getting killed.'), 'the second death told');
    assert.ok(second.history.turns.some(t => t.content.includes('That is 2 deaths in a few minutes')));
});

test('a search the player was told of is still agreed to after a restart', async () => {
    const search = turn({ queue: 'replace', tasks: [{ type: 'search', item: 'carrot', count: 2 }], reply: 'Off I go.' });
    const first = setup();
    first.model.script = [search, turn({ reply: 'That means a long search. Shall I?' })];
    await first.companion.onPlayerMessage('louis', 'find me carrots');
    await until(() => first.said.includes('That means a long search. Shall I?'), 'the offer');
    assert.ok(first.history.turns.some(t => t.content.includes('The player has not agreed to a search yet')));

    // The process starts again before the player answers: their yes is still a yes.
    const second = setup(10_000, [], undefined, undefined, { path: first.path, resume: true });
    second.game.hidden.set('carrots:ripe', 2);
    second.model.script = [search, turn({ reply: 'Found some.' })];
    await second.companion.onPlayerMessage('louis', 'yes, go');
    await until(() => second.said.includes('Found some.'), 'the search done');
    assert.ok(!second.history.turns.some(t => t.content.startsWith('REJECTED')));
    assert.equal(second.game.inv.carrot, 2);
});

test('a task finished and not yet reported is reported after a restart', async () => {
    const first = setup();
    first.game.visible.add('oak_log');
    let answer = (_text: string): void => {};
    first.model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'oak_log', count: 2 }], reply: 'Getting wood.' }), () => new Promise<string>(resolve => (answer = resolve))];
    await first.companion.onPlayerMessage('louis', 'get two logs');
    await until(() => first.model.calls.length === 2, 'the report being written');
    // The process stops here, the report still being written: its file as it is now is what the next one finds.
    const left = join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
    copyFileSync(first.path, left);
    const conversation = first.history.turns.map(t => ({ ...t }));
    answer(JSON.stringify(turn({ reply: 'Here.' })));
    await until(() => first.said.includes('Here.'), 'the first process done');

    const second = setup(10_000, conversation, undefined, undefined, { path: left, resume: true });
    second.model.script = [turn({ reply: 'Two logs, here they are.' })];
    await until(() => second.said.length > 0, 'the report owed');
    // Told by the model, in its words, as the report the first process was writing would have been.
    assert.deepEqual(second.said, ['Two logs, here they are.']);
    assert.match(second.model.calls[0]!.turns.map(t => t.content).join('\n'), /TASK DONE/);
    // Said, it is owed no more.
    assert.deepEqual(new Memory(left).unreported(), []);
});

test('a bot that starts with full bags and dies before its first task goes back for them', async () => {
    const { game, model, history, companion } = setup(10_000, [], undefined, undefined, { inv: { oak_log: 3 } });
    model.script = [turn({ reply: 'Going back.' }), turn({ reply: 'Got them.' }), turn({ reply: 'Got them.' })];
    game.inv = {};
    const grave = { x: 40, y: 30, z: -12 };
    await companion.onDeath(grave, 'You died.');
    await until(() => history.turns.some(t => t.content.startsWith('TASK DONE: go back for what was dropped')), 'the walk back');
    assert.ok(history.turns.some(t => t.content.includes('on your way back to pick your things up')));
});

// ---- language ------------------------------------------------------------------------

/** French, and English: the only languages these tests speak. */
const languages: Languages = {
    load: async code => (code.startsWith('fr') ? namesFrom('fr_fr', { 'language.name': 'Français', 'language.region': 'France', 'item.minecraft.oak_log': 'Bûche de chêne' }, []) : code === '' || code.startsWith('en') ? ENGLISH : null),
};
const languageOf = (schema: object) => (schema as { properties: { language: { type?: string; anyOf?: unknown[] } } }).properties.language;
const stateOf = (model: ScriptedModel, call: number) => [model.calls[call]!.system, ...model.calls[call]!.turns.map(t => t.content)].join('\n');

test('the bot speaks English, until the player writes in another language and the model says so: kept after a restart', async () => {
    const first = setup(10_000, [], undefined, undefined, { languages });
    first.model.script = [turn({ language: 'fr', reply: 'Salut !' }), turn({ reply: 'Ça va.' })];
    await first.companion.onPlayerMessage('louis', 'salut');
    await until(() => first.said.includes('Salut !'), 'the answer');
    assert.match(stateOf(first.model, 0), /Language: you speak English\./);
    await until(() => first.memory.language() === 'fr_fr', 'the language kept');
    await first.companion.onPlayerMessage('louis', 'ça va ?');
    await until(() => first.said.includes('Ça va.'), 'the second answer');
    assert.match(stateOf(first.model, 1), /Language: you speak Français \(France\)\./);
    // The model may change it again: the field is open.
    assert.ok(languageOf(first.model.schemas[1]!).anyOf);

    const second = setup(10_000, [], undefined, undefined, { path: first.path, languages });
    second.model.script = [turn({ reply: 'Re !' })];
    await second.companion.onPlayerMessage('louis', 're');
    await until(() => second.said.includes('Re !'), 'the answer after the restart');
    assert.match(stateOf(second.model, 0), /Language: you speak Français \(France\)\./);
});

test("a first message in the player's language is read with the languages kept, while the bot still speaks English", async () => {
    const french = namesFrom('fr_fr', { 'language.name': 'Français', 'language.region': 'France', 'item.minecraft.oak_log': 'Bûche de chêne' }, []);
    const { model, companion } = setup(10_000, [], () => ['order', 0.95], undefined, { languages: { ...languages, kept: async () => [french] } });
    model.script = [turn({ language: 'fr', reply: 'Je regarde.' }), turn({ language: 'fr', reply: 'Je regarde.' }), turn({ language: 'fr', reply: 'Je regarde.' })];
    await new Promise(resolve => setTimeout(resolve, 10));
    await companion.onPlayerMessage('louis', 'ramène deux bûches de chêne');
    await until(() => model.calls.length > 0, 'the turn asked');
    assert.match(stateOf(model, 0), /Language: you speak English\./);
    assert.match(stateOf(model, 0), /The player's message names: Bûche de chêne = oak_log\./);
});

test('a thing named after the wither (its rose) does not tell how the wither is called up', async () => {
    const french = namesFrom('fr_fr', { 'language.name': 'Français', 'language.region': 'France', 'block.minecraft.wither_rose': 'Rose de Wither', 'entity.minecraft.wither': 'Wither' }, ['wither']);
    const { model, companion } = setup(10_000, [], () => ['order', 0.95], undefined, { language: 'fr_fr', languages: { load: async () => french } });
    model.script = [turn({ reply: 'Je regarde.' }), turn({ reply: 'Je regarde.' }), turn({ reply: 'Je regarde.' })];
    await companion.onPlayerMessage('louis', 'trouve-moi deux roses de wither');
    await until(() => model.calls.length > 0, 'the turn asked');
    assert.match(stateOf(model, 0), /Rose de Wither = wither_rose/);
    assert.doesNotMatch(stateOf(model, 0), /The wither is built out of blocks/);
});

test('a language the player set is kept to: the model can neither write another one nor change it', async () => {
    const { model, said, memory, companion } = setup(10_000, [], undefined, undefined, { language: 'fr_fr', languages });
    model.script = [turn({ language: 'es', reply: '¡Hola!' })];
    await companion.onPlayerMessage('louis', 'hola');
    await until(() => said.includes('¡Hola!'), 'the answer');
    assert.equal(languageOf(model.schemas[0]!).type, 'null');
    assert.match(stateOf(model, 0), /Language: you speak Français \(France\), as the player set it\./);
    // A model not held to the schema wrote it anyway: it changes nothing.
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(memory.language(), null);
});

test("in another language than English, the state names the things of the tasks as the player's game does", async () => {
    const { game, model, said, companion } = setup(10_000, [], undefined, undefined, { language: 'fr_fr', languages });
    game.visible.add('oak_log');
    model.script = [turn({ queue: 'replace', tasks: [{ type: 'obtain', item: 'oak_log', count: 2 }], reply: 'Du bois, j\'y vais.' }), turn({ reply: 'Voilà tes bûches de chêne.' })];
    await companion.onPlayerMessage('louis', 'ramène du bois');
    await until(() => said.includes('Voilà tes bûches de chêne.'), 'the report');
    assert.doesNotMatch(stateOf(model, 0), /Names in the player's game/);
    assert.match(stateOf(model, 1), /Names in the player's game: oak_log = Bûche de chêne\./);
});

// ---- debug commands ------------------------------------------------------------------

test('!dig takes a direction with or without a depth', async () => {
    const dug = async (command: string) => {
        const { companion, events, said } = setup();
        await companion.onPlayerMessage('louis', command);
        const begun = () => events.flatMap(event => (event.type === 'task_started' && event.task.type === 'dig' ? [event.task] : []))[0];
        await until(() => begun() !== undefined || said.some(line => line.startsWith('Usage')), 'the room begun, or the usage said');
        const started = begun();
        await companion.onPlayerMessage('louis', '!stop');
        return started ? { ...started.room, direction: started.direction } : said.at(0);
    };
    assert.deepEqual(await dug('!dig 3 4 3 north'), { width: 3, length: 4, height: 3, depth: 0, direction: 'north' });
    assert.deepEqual(await dug('!dig 3 4 3 2 north'), { width: 3, length: 4, height: 3, depth: 2, direction: 'north' });
    assert.deepEqual(await dug('!dig 3 4 3 2'), { width: 3, length: 4, height: 3, depth: 2, direction: null });
    assert.deepEqual(await dug('!dig 3 4 3'), { width: 3, length: 4, height: 3, depth: 0, direction: null });
    // A size that is no number is no size.
    assert.match(String(await dug('!dig 3 wide 3')), /^Usage: !dig/);
    assert.match(String(await dug('!dig 3 4')), /^Usage: !dig/);
});

test('!SAY is the same command as !say', async () => {
    const { companion, said } = setup();
    await companion.onPlayerMessage('louis', '!SAY /time set day');
    await companion.onPlayerMessage('louis', '!say hi');
    assert.deepEqual(said, ['/time set day', 'hi']);
});

test('a search typed by hand needs no agreement, one the model sends does', async () => {
    const typed = setup();
    typed.game.hidden.set('carrots:ripe', 2);
    await typed.companion.onPlayerMessage('louis', '!search carrot 2');
    await until(() => typed.said.some(line => line.startsWith('Done:')), 'the search');
    assert.equal(typed.said[0], 'OK: !search carrot 2');

    const written = setup();
    written.model.script = [turn({ queue: 'replace', tasks: [{ type: 'search', item: 'carrot', count: 2 }], reply: 'Off I go.' }), turn({ reply: 'Shall I?' })];
    await written.companion.onPlayerMessage('louis', 'find me carrots');
    await until(() => written.said.includes('Shall I?'), 'the offer');
    assert.ok(!written.said.includes('Off I go.'));
});

// ---- the loop ------------------------------------------------------------------------

test('the last words after two refusals are said trimmed', async () => {
    // Nobody has spoken yet: a stance that needs a player is refused, three times over, with no task in the turn.
    const { model, said, companion } = setup();
    model.script = [turn({ stance: 'follow', reply: 'Coming.' }), turn({ stance: 'follow', reply: 'Coming.' }), turn({ stance: 'follow', reply: '  I have nobody to follow.\n' })];
    await companion.onGameEvent('You woke up.');
    await until(() => said.length > 0, 'a reply');
    assert.deepEqual(said, ['I have nobody to follow.']);
});

test('the respawn is waited for with the pause the companion was given', async () => {
    const pauses: number[] = [];
    const { game, model, history, companion } = setup(10_000, [], undefined, undefined, {
        sleep: ms => {
            pauses.push(ms);
            return Promise.resolve();
        },
    });
    model.script = [turn({ reply: 'Ouch.' })];
    // The bot never leaves the spot it died on: the whole wait is sat through, and none of it on the clock.
    const grave = { ...game.here };
    const started = Date.now();
    await companion.onDeath(grave, 'You died.');
    assert.ok(Date.now() - started < 1000);
    assert.deepEqual(pauses.filter(ms => ms === 200).length, 25);
    assert.ok(history.turns.some(t => t.content.includes('not worth the trip back')));
});

test('a command that ends at once says settled once', async () => {
    const { companion, events } = setup();
    const settled = () => events.filter(event => event.type === 'settled').length;
    // The stance wakes the engine, which finds nothing to do, while the command returns: one quiet moment, seen twice.
    await companion.onPlayerMessage('louis', '!stance follow');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(settled(), 1);
    // A second command is a second quiet moment.
    await companion.onPlayerMessage('louis', '!stance free');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(settled(), 2);
});

test('a report the model will not let go of does not hold the next message', async () => {
    const { game, model, said, companion } = setup(30);
    game.inv.oak_log = 2;
    model.deaf = true;
    model.script = [turn({ queue: 'replace', tasks: [{ type: 'store', item: 'oak_log', count: null, into: null }], reply: 'Storing.' }), () => new Promise<string>(() => {}), turn({ reply: 'Still here.' })];
    await companion.onPlayerMessage('louis', 'store the logs');
    await until(() => said.length === 2, 'the canned report');
    await companion.onPlayerMessage('louis', 'are you there?');
    await until(() => said.includes('Still here.'), 'the answer to the next message');
});

test('started afresh, the bot starts nothing of its own: neither the queue of the day before nor what the greeting turn makes up', async () => {
    // A player saw a fresh bot set off to build a nether portal as soon as it joined: the greeting turn is no request.
    const portal = { type: 'do' as const, pattern: 'nether_portal', args: {}, at: null, direction: null, site: null, terrain: null };
    const path = join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
    new Memory(path).saveExecutorState({ queue: [portal as never], stance: { kind: 'free' } });
    const { model, said, memory, companion, events } = setup(30, [], undefined, undefined, { path });
    assert.deepEqual(memory.executorState().queue, []);
    // The greeting turn is held to a schema with no task: a portal the model writes all the same is refused, and it says hello.
    model.script = [turn({ queue: 'replace', tasks: [portal], reply: 'Hello! Let us build a portal.' }), turn({ reply: 'Hello, I am andy.' })];
    await companion.onGameEvent('Respond with hello world and your name');
    await until(() => said.includes('Hello, I am andy.'), 'the greeting', () => JSON.stringify(events));
    assert.equal((model.schemas[0] as { properties: { tasks: { maxItems: number } } }).properties.tasks.maxItems, 0);
    assert.ok(!said.includes('Hello! Let us build a portal.'));
    assert.deepEqual(memory.executorState().queue, []);
    assert.ok(!events.some(event => event.type === 'task_started'));
});

test('started again the next day, the bot goes back to the post it was told to mind', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'companion-')), 'companion.json');
    new Memory(path).saveExecutorState({ queue: [{ type: 'come', player: 'louis' } as never], stance: { kind: 'stay', at: { x: 30, y: 64, z: 30 }, dimension: 'overworld' } });
    const { game, memory, companion } = setup(10_000, [], undefined, undefined, { path });
    await until(() => game.calls.includes('stay 30 64 30'), 'the post held', () => game.calls.join(', '));
    // The queue of the day before is gone all the same.
    assert.deepEqual(memory.executorState().queue, []);
    // Let go of the post, or the stance keeps the test running.
    const { executor } = companion as unknown as { executor: { setStance(stance: { kind: 'free' }): Promise<void>; settled(): Promise<void> } };
    await executor.setStance({ kind: 'free' });
    (game as unknown as { releaseStance?: () => void }).releaseStance?.();
    await executor.settled();
});
