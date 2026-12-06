import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { saveAgent, forgetAgent, savedAgents, markPlayed } from './saved_agents.ts';
import { moveBotFolder } from './agent_name.ts';

const andy = { host: '127.0.0.1', port: 55916, profile: { name: 'andy', persona: 'kind' } };

test('a saved agent comes back with its settings', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    saveAgent(andy, root);
    assert.deepEqual(savedAgents(root), [andy]);
});

test('a change of settings replaces the saved ones', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    saveAgent(andy, root);
    saveAgent({ ...andy, port: 60000 }, root);
    assert.equal(savedAgents(root)[0].port, 60000);
});

test('a name that is not a player name saves nothing outside bots', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    saveAgent({ profile: { name: '../outside' } }, path.join(root, 'bots'));
    assert.deepEqual(readdirSync(root), []);
});

test('the agent that played last comes back first', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    saveAgent(andy, root);
    saveAgent({ profile: { name: 'max' } }, root);
    markPlayed('max', root);
    assert.deepEqual(savedAgents(root).map(settings => settings.profile.name), ['max', 'andy']);
});

test('a removed agent does not come back, and its memory stays', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    saveAgent(andy, root);
    writeFileSync(path.join(root, 'andy', 'memory.json'), '{}');
    forgetAgent('andy', root);
    assert.deepEqual(savedAgents(root), []);
    assert.deepEqual(readdirSync(path.join(root, 'andy')), ['memory.json']);
});

test('a renamed agent comes back under its new name, and a folder set aside does not come back', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    saveAgent(andy, root);
    saveAgent({ ...andy, profile: { name: 'max' } }, root);
    forgetAgent('max', root);
    moveBotFolder('andy', 'max', root);
    assert.deepEqual(savedAgents(root).map(settings => settings.profile.name), ['max']);
});

test('the memory of an agent of a profile file, or a file that does not read, brings back nothing', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bots-'));
    mkdirSync(path.join(root, 'andy'));
    writeFileSync(path.join(root, 'andy', 'memory.json'), '{}');
    mkdirSync(path.join(root, 'max'));
    writeFileSync(path.join(root, 'max', 'agent.json'), '{ broken');
    assert.deepEqual(savedAgents(root), []);
    assert.deepEqual(savedAgents(path.join(root, 'none')), []);
});
