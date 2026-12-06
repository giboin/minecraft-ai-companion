import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { cut, feedbackIssueUrl, formatEvent, readRecentEvents, type Feedback } from './feedback.ts';

function event(seq: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { type: 'said', text: `line ${seq} ${'x'.repeat(120)}`, seq, t: '2026-12-05T17:16:39.843Z', ms: 1, level: 'info', session: 's', ...extra };
}

function feedback(changes: Partial<Feedback> = {}): Feedback {
    return { agentName: 'andy', description: '', inGame: false, settings: { minecraft_version: '26.1', profile: { model: 'm' } }, snapshot: null, events: [], ...changes };
}

const bodyOf = (url: string) => decodeURIComponent(new URL(url).searchParams.get('body') ?? '');
const titleOf = (url: string) => new URL(url).searchParams.get('title');

test('an event is one line with its time, its level when it is a warning, its type and the rest', () => {
    assert.equal(formatEvent(event(1, { text: 'hi' })), '12-05 17:16:39 said {text:"hi"}');
    assert.equal(formatEvent({ type: 'warning', level: 'warn', code: 'blocked' }), '-- WARN warning {code:"blocked"}');
});

test('the issue holds the description, the state, the view and the events', () => {
    const url = feedbackIssueUrl(feedback({
        description: 'It walks in circles\nnear the lake',
        inGame: true,
        snapshot: { state: { gameplay: { position: { x: 1.4, y: 64, z: -3 }, dimension: 'overworld', health: 18 }, inventory: { counts: { dirt: 3 } } }, view: ['Blocks in view: water (3 m).'] },
        events: [event(1)],
    }));
    assert.ok(url.startsWith('https://github.com/giboin/minecraft-ai-companion/issues/new?'));
    assert.equal(titleOf(url), '[feedback] It walks in circles');
    const body = bodyOf(url);
    for (const part of ['near the lake', 'in game', 'at 1 64 -3 in overworld', 'inventory: dirt 3', 'Blocks in view: water (3 m).', 'line 1']) {
        assert.ok(body.includes(part), part);
    }
});

test('with no description the title names the agent', () => {
    const url = feedbackIssueUrl(feedback());
    assert.equal(titleOf(url), '[feedback] andy behaves strangely');
    assert.ok(bodyOf(url).includes('_No description._'));
});

test('the oldest events go until the address fits, the newest stay', () => {
    const events = Array.from({ length: 400 }, (_, seq) => event(seq));
    const url = feedbackIssueUrl(feedback({ events }));
    assert.ok(url.length <= 7800);
    const body = bodyOf(url);
    assert.ok(body.includes('line 399 '));
    assert.ok(!body.includes('line 0 '));
});

test('a warning older than the events shown stays, a long description is cut', () => {
    const events = [event(0, { type: 'warning', level: 'warn', code: 'blocked' }), ...Array.from({ length: 400 }, (_, seq) => event(seq + 1))];
    const body = bodyOf(feedbackIssueUrl(feedback({ events })));
    assert.ok(body.includes('### Older warnings and errors'));
    assert.ok(body.includes('code:"blocked"'));
    const long = feedbackIssueUrl(feedback({ description: 'y'.repeat(20000) }));
    assert.ok(long.length <= 7800);
});

test('the recent events are read from the end of the journal, broken lines left out', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    mkdirSync(path.join(root, 'andy'));
    writeFileSync(path.join(root, 'andy', 'events.jsonl'), `${JSON.stringify(event(1))}\nnot json\n${JSON.stringify(event(2))}\n`);
    assert.deepEqual(readRecentEvents('andy', root).map(record => record.seq), [1, 2]);
    assert.deepEqual(readRecentEvents('nobody', root), []);
});

test('a cut never splits an emoji, so the address can always be written', () => {
    assert.equal(cut('ab😀cd', 3), 'ab😀…');
    assert.equal(cut('abc', 3), 'abc');
    const description = `${'a'.repeat(69)}😀 then ${'🙂'.repeat(5000)}`;
    const events = [event(1, { text: `${'b'.repeat(270)}😀😀😀😀😀😀😀😀😀😀😀😀😀😀` })];
    assert.doesNotThrow(() => feedbackIssueUrl(feedback({ description, events })));
});

test('a state too large to fit still gives an address, and returns', () => {
    const counts = Object.fromEntries(Array.from({ length: 2000 }, (_, index) => [`item_${index}`, index]));
    const url = feedbackIssueUrl(feedback({ description: 'abcd', snapshot: { state: { inventory: { counts } }, view: ['x'.repeat(9000)] } }));
    assert.ok(url.includes('abc'));
});
