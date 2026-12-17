import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatModel, ChatTurn } from './brain.ts';
import { recentChat, Voice, voicePrompt } from './voice.ts';

interface Said {
    readonly text: string;
    readonly fact: string;
    readonly took?: number;
    readonly canned?: string;
}

/** A model whose answers are given one call at a time: each call waits for `answer` or `fail`. */
class HeldModel implements ChatModel {
    calls: { system: string; turns: ChatTurn[]; signal?: AbortSignal; temperature?: number }[] = [];
    private pending: { resolve: (text: string) => void; reject: (err: Error) => void }[] = [];
    sendRequest(): Promise<string> {
        throw new Error('the structured call should be used');
    }
    sendStructured(turns: ChatTurn[], system: string, _schema: object, signal?: AbortSignal, sampling?: { readonly temperature?: number }): Promise<string> {
        this.calls.push({ system, turns, ...(signal ? { signal } : {}), ...(sampling?.temperature !== undefined ? { temperature: sampling.temperature } : {}) });
        return new Promise((resolve, reject) => this.pending.push({ resolve, reject }));
    }
    answer(reply: string): void {
        this.pending.shift()!.resolve(JSON.stringify({ reply }));
    }
    fail(): void {
        this.pending.shift()!.reject(new Error('server down'));
    }
}

const until = async (condition: () => boolean) => {
    for (let i = 0; i < 200 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 2));
    assert.ok(condition());
};

function setup(model: ChatModel, turns: ChatTurn[] = [], timeoutMs?: number) {
    const said: Said[] = [];
    const voice = new Voice({ model, name: 'andy', persona: 'A cheeky companion who always speaks French.', recent: () => turns, say: (text, spoken) => said.push({ text, ...spoken }), ...(timeoutMs ? { timeoutMs } : {}) });
    return { voice, said };
}

const raid = { fact: 'Right now a raid on the village: you go and fight the raiders.', line: 'A raid on the village: I am going to fight the raiders.' };

test('the persona comes first in what the voice is told, and rules every word', () => {
    const prompt = voicePrompt('andy', 'A cheeky companion who always speaks French.');
    assert.ok(prompt.indexOf('A cheeky companion') < prompt.indexOf('WHAT YOU SAY'));
    assert.match(prompt, /Every word you say sounds like this character/);
    assert.match(prompt, /You speak English\./);
    assert.match(voicePrompt('andy', 'A cheeky companion.', 'Français (France)'), /You speak Français \(France\)\./);
});

test('the voice reads the last lines exchanged as chat: replies, not turns, and no SYSTEM line', () => {
    const turns: ChatTurn[] = [
        { role: 'user', content: 'louis: salut' },
        { role: 'assistant', content: '{"reply":"Salut toi !"}' },
        { role: 'user', content: 'louis: fabrique-moi une pioche en fer' },
        { role: 'assistant', content: '{"queue":"replace","tasks":[{"type":"obtain"}],"reply":"J\'y vais !"}' },
        { role: 'system', content: 'TASK DONE: obtain 1 iron_pickaxe.' },
        { role: 'assistant', content: '{"queue":"keep"}' },
        { role: 'user', content: 'louis: merci' },
    ];
    assert.deepEqual(recentChat(turns), [
        { role: 'assistant', content: 'Salut toi !' },
        { role: 'user', content: 'louis: fabrique-moi une pioche en fer' },
        { role: 'assistant', content: "J'y vais !" },
        { role: 'user', content: 'louis: merci' },
    ]);
});

test('what the model says is said, with the fact it says', async () => {
    const model = new HeldModel();
    const { voice, said } = setup(model, [{ role: 'user', content: 'louis: salut' }]);
    voice.speak(raid);
    await until(() => model.calls.length === 1);
    assert.deepEqual(model.calls[0]!.turns.at(-1), { role: 'system', content: `NOW: ${raid.fact}` });
    // Said as it is meant: little left to chance, or the words come apart.
    assert.ok(model.calls[0]!.temperature! < 0.5);
    model.answer('Un raid ! J\'y vais, garde mes affaires.');
    await until(() => said.length === 1);
    assert.equal(said[0]!.text, "Un raid ! J'y vais, garde mes affaires.");
    assert.equal(said[0]!.fact, raid.fact);
    assert.equal(typeof said[0]!.took, 'number');
});

test('a model that fails, answers nothing or takes too long leaves the canned line said', async () => {
    const failing = new HeldModel();
    const one = setup(failing);
    one.voice.speak(raid);
    await until(() => failing.calls.length === 1);
    failing.fail();
    await until(() => one.said.length === 1);
    assert.deepEqual(one.said[0], { text: raid.line, fact: raid.fact, canned: 'server down' });

    const silent = new HeldModel();
    const two = setup(silent);
    two.voice.speak(raid);
    await until(() => silent.calls.length === 1);
    silent.answer('  ');
    await until(() => two.said.length === 1);
    assert.equal(two.said[0]!.text, raid.line);

    const slow = new HeldModel();
    const three = setup(slow, [], 20);
    three.voice.speak(raid);
    await until(() => three.said.length === 1);
    assert.equal(three.said[0]!.text, raid.line);
    // The call is given up, not left writing.
    assert.equal(slow.calls[0]!.signal?.aborted, true);
});

test('a model that cannot be held to the shape of the answer says the canned line at once', () => {
    const { voice, said } = setup({ sendRequest: () => Promise.resolve('') });
    voice.speak(raid);
    assert.deepEqual(said, [{ text: raid.line, fact: raid.fact, canned: 'the model cannot be held to a schema' }]);
});

test('what comes while a line is being written waits, and only the latest', async () => {
    const model = new HeldModel();
    const { voice, said } = setup(model);
    voice.speak({ fact: 'first', line: 'First.' });
    voice.speak({ fact: 'second', line: 'Second.' });
    voice.speak({ fact: 'third', line: 'Third.' });
    await until(() => model.calls.length === 1);
    model.answer('Premier.');
    await until(() => model.calls.length === 2);
    assert.equal(model.calls[1]!.turns.at(-1)!.content, 'NOW: third');
    model.answer('Troisième.');
    await until(() => said.length === 2);
    assert.deepEqual(
        said.map(entry => entry.text),
        ['Premier.', 'Troisième.'],
    );
});
