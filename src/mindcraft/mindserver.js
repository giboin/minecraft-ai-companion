import { modelImage } from './item_image.ts';
import { createGameData } from '../companion/game_data.ts';
import { familyNamed } from '../companion/items.ts';
import { structureLooks } from './block_looks.ts';
import { renderedImage } from './item_render.ts';
import { Server } from 'socket.io';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import * as mindcraft from './mindcraft.js';
import { findServers, getServer as findWorld, OLDEST_VERSION } from './mcserver.js';
import { readFileSync } from 'fs';
import { nameRefusal, moveBotFolder } from './agent_name.ts';
import { saveAgent, forgetAgent } from './saved_agents.ts';
import { feedbackIssueUrl, readRecentEvents } from './feedback.ts';
import { choiceRefusal, DEFAULT_CHOICE, listServerModels, modelSources, profileModel, profileOf, readModel, saveModel, serviceOf, testModel } from './bot_model.ts';
import { hasKey, saveKey, withKey } from '../utils/keys.js';
import { checkPatternFor, deletePattern, importSchematic, layoutStructure, listCheckedPatterns, listPatterns, patternNames, patternSchema, readPattern, warmPatterns, writePattern } from './patterns_door.ts';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Mindserver is:
// - central hub for communication between all agent processes
// - api to control from other languages and remote users 
//
// The client (the desktop app of mindmine/) only knows this file: its socket events and its two HTTP routes.
// Nothing here may depend on what is in mindmine/.

let io;
let server;
const agent_connections = {};
const agent_listeners = [];
// The names of the agents that are being created or renamed: a second request on one of them waits for the first.
const busy_names = new Set();

// One scan of the ports at a time, shared by the clients that ask while it runs.
const LOCAL_HOST = '127.0.0.1';
let worlds_scan = null;

const settings_spec = JSON.parse(readFileSync(path.join(__dirname, 'settings_spec.json'), 'utf8'));
// The persona a profile that gives none plays with. It is served with the default profile, and filled in the settings a
// client reads, so that a player starts from the persona the bot really has instead of an empty field.
const default_persona = JSON.parse(
    readFileSync(path.join(__dirname, '../../profiles/defaults/_default.json'), 'utf8')).persona;
settings_spec.profile.default.persona = default_persona;

// A persona that a client sends back as it read it stays out of the profile: the profile then follows the default
// persona when it changes, as a profile that never had one.
function withoutDefaultPersona(profile) {
    if (profile.persona?.trim() !== default_persona.trim()) return profile;
    const { persona, ...rest } = profile;
    return rest;
}

class AgentConnection {
    constructor(settings, viewer_port, saved) {
        this.socket = null;
        this.settings = settings;
        // made by a client, so kept in bots/ (saved_agents.ts); an agent of a profile file is not
        this.saved = saved;
        this.in_game = false;
        // why the agent is out of the game when it did not choose to be: 'name_taken', else null
        this.offline_reason = null;
        this.full_state = null;
        this.viewer_port = viewer_port;
    }
    setSettings(settings) {
        this.settings = settings;
        if (this.saved) saveAgent(settings);
    }
}

export function registerAgent(settings, viewer_port, saved = false) {
    let agentConnection = new AgentConnection(settings, viewer_port, saved);
    agent_connections[settings.profile.name] = agentConnection;
}

export function logoutAgent(agentName, offlineReason = null) {
    if (agent_connections[agentName]) {
        agent_connections[agentName].in_game = false;
        agent_connections[agentName].offline_reason = offlineReason;
        agentsStatusUpdate();
    }
}

// A start, asked or a restart, leaves behind why the agent was out.
export function agentStarting(agentName) {
    const agent = agent_connections[agentName];
    if (agent?.offline_reason) {
        agent.offline_reason = null;
        agentsStatusUpdate();
    }
}

// Initialize the server
export function createMindServer(host_public = false, port = 8080) {
    const app = express();
    server = http.createServer(app);
    io = new Server(server);

    // the settings a client may give to an agent: every client builds its form from it
    app.get('/settings_spec.json', (req, res) => res.json(settings_spec));

    // where the model of the agents may come from: every client builds its choice of a model from it
    app.get('/model_sources.json', (req, res) => res.json(modelSources));

    // Texture proxy: resolve item/block textures using minecraft-assets with version fallback
    // A family that a pattern writes ("fence", "bed": any wood, any colour) has no image of its own: it is shown
    // as its first member. The game data of a version is read once, it holds every recipe.
    const gameDataByVersion = new Map();
    const assetsByVersion = new Map();
    async function assetsOf(version) {
        if (!assetsByVersion.has(version)) {
            const mod = await import('minecraft-assets');
            assetsByVersion.set(version, (mod.default || mod)(version));
        }
        return assetsByVersion.get(version);
    }
    function shownItem(name, version) {
        let data = gameDataByVersion.get(version);
        if (!data) {
            data = createGameData(version);
            gameDataByVersion.set(version, data);
        }
        if (data.hasItem(name)) return name;
        return familyNamed(name, data)?.members.values().next().value ?? name;
    }

    // A texture the looks of a structure name ("block/oak_planks"): the first picture of it, a strip of pictures for
    // what moves (water, fire) left whole.
    app.get('/assets/texture/:agent/:folder/:name.png', async (req, res) => {
        const { folder, name } = req.params;
        if (!/^(block|item)$/.test(folder) || !/^[a-z0-9_]+$/.test(name)) return res.status(404).end();
        try {
            const assets = await assetsOf(versionOf(agent_connections[req.params.agent] ? req.params.agent : null));
            const buffer = readFileSync(path.join(assets.directory, folder === 'item' ? 'items' : 'blocks', `${name}.png`));
            res.setHeader('Content-Type', 'image/png');
            res.setHeader('Cache-Control', 'max-age=86400');
            return res.end(buffer);
        } catch {
            return res.status(404).end();
        }
    });

    app.get('/assets/item/:agent/:name.png', async (req, res) => {
        try {
            const agentName = req.params.agent;
            const rawName = req.params.name;
            const writtenName = String(rawName).toLowerCase();
            // A name of the game only: the name makes a path to a file below.
            if (!/^[a-z0-9_]+$/.test(writtenName)) return res.status(404).end();
            const conn = agent_connections[agentName];
            const preferred = conn?.settings?.minecraft_version;
            const candidates = [];
            if (preferred && preferred !== 'auto') candidates.push(preferred);
            candidates.push(OLDEST_VERSION);
            const itemName = shownItem(writtenName, candidates[0]);

            // Lazy import to avoid ESM/CJS conflicts
            const mod = await import('minecraft-assets');
            const mcAssetsFactory = mod.default || mod;

            for (const ver of candidates) {
                try {
                    const assets = mcAssetsFactory(ver);
                    // The item's own image first: the index of textures gives some items another one (potion: the
                    // liquid alone, without its bottle).
                    try {
                        const fsMod = await import('fs');
                        const buf = fsMod.readFileSync(path.join(assets.directory, 'items', `${itemName}.png`));
                        res.setHeader('Content-Type', 'image/png');
                        return res.end(buf);
                    } catch { /* not an item image: the index below */ }
                    // A block is drawn as the game draws it in the bags: its model, not one of its textures.
                    const drawn = await renderedImage(assets, itemName);
                    if (drawn) {
                        res.setHeader('Content-Type', 'image/png');
                        return res.end(drawn);
                    }
                    // Prefer items path first, then blocks
                    const item = assets.items[itemName];
                    const block = assets.blocks[itemName];
                    const tex = assets.textureContent?.[itemName]?.texture
                        || (item ? assets.textureContent?.[itemName]?.texture : null)
                        || (block ? assets.textureContent?.[itemName]?.texture : null);
                    if (tex) {
                        // textureContent already provides a data URL in many versions
                        if (tex.startsWith('data:image')) {
                            const base64 = tex.split(',')[1];
                            const img = globalThis.Buffer.from(base64, 'base64');
                            res.setHeader('Content-Type', 'image/png');
                            return res.end(img);
                        }
                    }
                    // If textureContent missing, try static path resolution inside package
                    // Helps with some strange blocks like Leaf Litter
                    const guessPaths = [];
                    const base = assets.directory;
                    guessPaths.push(path.join(base, 'items', `${itemName}.png`));
                    guessPaths.push(path.join(base, 'blocks', `${itemName}.png`));
                    const modelled = modelImage(assets, itemName);
                    if (modelled) guessPaths.push(modelled);
                    for (const p of guessPaths) {
                        try {
                            const fsMod = await import('fs');
                            const buf = fsMod.readFileSync(p);
                            res.setHeader('Content-Type', 'image/png');
                            return res.end(buf);
                        } catch { /* ignore */ }
                    }
                } catch { /* ignore */ }
            }
            // Not found, fallback svg
            res.setHeader('Content-Type', 'image/svg+xml');
            res.status(404).send('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="55%" font-size="12" fill="#bbb" text-anchor="middle">?</text></svg>');
        } catch (e) {
            res.setHeader('Content-Type', 'image/svg+xml');
            res.status(500).send('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="55%" font-size="12" fill="#bbb" text-anchor="middle">!</text></svg>');
        }
    });

    // A client's malformed call (an argument missing, or one too many, which leaves the reply in the wrong place)
    // must not bring the server down for every other client: what a handler throws is logged, and answered when a
    // reply is there to answer with.
    function guardHandlers(socket) {
        const on = socket.on.bind(socket);
        socket.on = (event, handler) => on(event, async (...args) => {
            try {
                await handler(...args);
            } catch (error) {
                console.error(`MindServer: '${event}' failed:`, error);
                const reply = args.findLast((arg) => typeof arg === 'function');
                reply?.({ success: false, error: String(error?.message ?? error) });
            }
        });
        return socket;
    }

    // Socket.io connection handling
    io.on('connection', (socket) => {
        guardHandlers(socket);
        let curAgentName = null;
        console.log('Client connected');

        agentsStatusUpdate(socket);

        socket.on('create-agent', async (settings, callback) => {
            console.log('API create agent...');
            callback(await createAgent(settings));
        });

        // One click for a player: the agents go to this world. With no agent yet, the default one is made.
        // The agents that exist are moved: a world opened to LAN again has a new port, and the same companions.
        // Only one plays (startAgent stops the others): the one in game, else the first.
        socket.on('join-world', async (world, callback) => {
            try {
                // asked first: a world closed since it was listed is told to the player, not found out by a dying agent
                const server = await findWorld(world?.host, world?.port, 'auto');
                const names = Object.keys(agent_connections);
                if (names.length === 0) {
                    callback(await createAgent({ host: server.host, port: server.port }));
                    return;
                }
                for (const name of names) {
                    const agent = agent_connections[name];
                    agent.setSettings({ ...agent.settings, host: server.host, port: server.port, minecraft_version: server.version });
                }
                // started again whether it runs or not: it reads its settings when it starts
                mindcraft.startAgent(playingAgent()[0]);
                callback({ success: true, error: null });
            } catch (error) {
                callback({ success: false, error: error.message });
            }
        });

        // the worlds open on this machine, for a client that lets the player pick one instead of typing a port
        socket.on('list-worlds', async (callback) => {
            worlds_scan ??= findServers(LOCAL_HOST).finally(() => { worlds_scan = null; });
            try {
                const worlds = await worlds_scan;
                callback({ worlds: worlds.map(({ host, port, name, version }) => ({ host, port, name, version })) });
            } catch (error) {
                callback({ worlds: [], error: String(error) });
            }
        });

        socket.on('rename-agent', async (agentName, newName, callback) => {
            const reply = await renameAgent(agentName, newName);
            // the answer first: the client that asked follows the agent to its new name before the list changes
            callback(reply);
            agentsStatusUpdate();
        });

        socket.on('get-settings', (agentName, callback) => {
            if (agent_connections[agentName]) {
                const settings = agent_connections[agentName].settings;
                callback({ settings: { ...settings, profile: { persona: default_persona, ...settings.profile } } });
            } else {
                callback({ error: `Agent '${agentName}' not found.` });
            }
        });

        socket.on('connect-agent-process', (agentName) => {
            if (agent_connections[agentName]) {
                agent_connections[agentName].socket = socket;
                agentsStatusUpdate();
            }
        });

        socket.on('login-agent', (agentName) => {
            if (agent_connections[agentName]) {
                agent_connections[agentName].socket = socket;
                agent_connections[agentName].in_game = true;
                curAgentName = agentName;
                agentsStatusUpdate();
            }
            else {
                console.warn(`Unregistered agent ${agentName} tried to login`);
            }
        });

        socket.on('disconnect', () => {
            // An agent process that dies before it logs in (no game to join) owns this
            // socket too: it is found by its socket, not by its login.
            for (const [name, agent] of Object.entries(agent_connections)) {
                if (agent.socket !== socket) continue;
                console.log(`Agent ${name} disconnected`);
                agent.in_game = false;
                agent.socket = null;
                agentsStatusUpdate();
            }
            if (agent_listeners.includes(socket)) {
                removeListener(socket);
            }
        });

        socket.on('chat-message', (agentName, json) => {
            if (!agent_connections[agentName]) {
                console.warn(`Agent ${agentName} tried to send a message but is not logged in`);
                return;
            }
            console.log(`${curAgentName} sending message to ${agentName}: ${json.message}`);
            agent_connections[agentName].socket.emit('chat-message', curAgentName, json);
        });

        socket.on('set-agent-settings', (agentName, settings) => {
            const agent = agent_connections[agentName];
            if (agent) {
                // the agent is the one the event names: settings a client read before a rename keep the old name
                agent.setSettings({ ...settings, profile: withoutDefaultPersona({ ...settings.profile, name: agentName }) });
                // A stopped agent has no socket: it reads its settings when it starts.
                agent.socket?.emit('restart-agent');
            }
        });

        socket.on('restart-agent', (agentName) => {
            console.log(`Restarting agent: ${agentName}`);
            agent_connections[agentName]?.socket?.emit('restart-agent');
        });

        socket.on('stop-agent', (agentName) => {
            mindcraft.stopAgent(agentName);
        });

        socket.on('start-agent', (agentName) => {
            mindcraft.startAgent(agentName);
        });

        socket.on('destroy-agent', (agentName) => {
            if (agent_connections[agentName]) {
                mindcraft.destroyAgent(agentName);
                delete agent_connections[agentName];
                forgetAgent(agentName);
            }
            agentsStatusUpdate();
        });

        socket.on('stop-all-agents', () => {
            console.log('Killing all agents');
            for (let agentName in agent_connections) {
                mindcraft.stopAgent(agentName);
            }
        });

        socket.on('shutdown', () => {
            console.log('Shutting down');
            for (let agentName in agent_connections) {
                mindcraft.stopAgent(agentName);
            }
            // wait 2 seconds
            setTimeout(() => {
                console.log('Exiting MindServer');
                globalThis.process.exit(0);
            }, 2000);
            
        });

		socket.on('send-message', (agentName, data) => {
			if (!agent_connections[agentName]) {
				console.warn(`Agent ${agentName} not in game, cannot send message via MindServer.`);
                return;
			}
			try {
                agent_connections[agentName].socket.emit('send-message', data);
			} catch (error) {
				console.error('Error: ', error);
			}
		});

        socket.on('bot-output', (agentName, message) => {
            io.emit('bot-output', agentName, message);
        });

        // companion events and readiness, relayed for tools that drive a bot from outside (scripts/ask.ts)
        socket.on('companion-event', (agentName, event) => {
            io.emit('companion-event', agentName, event);
        });
        socket.on('companion-ping', (agentName, callback) => {
            const agentSocket = agent_connections[agentName]?.socket;
            if (!agentSocket) return callback({ ready: false });
            agentSocket.timeout(2000).emit('companion-ping', (err, status) => callback(err ? { ready: false } : status));
        });

        // A report of a strange behaviour: the address of a GitHub issue filled with the player's words, the state and
        // view of the bot and its last events. The client opens it, and the player sends it from the browser.
        socket.on('feedback-issue', async (agentName, description, callback) => {
            const agent = agent_connections[agentName];
            if (!agent) return callback({ error: `Agent '${agentName}' not found.` });
            const snapshot = agent.in_game && agent.socket
                ? await new Promise((resolve) => agent.socket.timeout(3000).emit('feedback-snapshot', (err, s) => resolve(err ? null : s)))
                : null;
            try {
                const url = feedbackIssueUrl({
                    agentName,
                    description: typeof description === 'string' ? description : '',
                    inGame: agent.in_game,
                    settings: agent.settings,
                    snapshot,
                    events: readRecentEvents(agentName),
                });
                callback({ url });
            } catch (error) {
                callback({ error: error.message });
            }
        });

        // The model of the agents a client made, one for all of them (bot_model.ts). A key is never sent back:
        // the client only learns whether the service of the choice has one.
        socket.on('get-model', (callback) => {
            const stored = readModel();
            const choice = stored?.choice ?? DEFAULT_CHOICE;
            callback({ choice, decider: stored?.decider ?? true, has_key: Boolean(hasKey(serviceOf(choice.api)?.key)) });
        });

        socket.on('list-server-models', async (url, callback) => {
            try {
                callback({ models: await listServerModels(String(url)) });
            } catch (error) {
                callback({ error: error.message });
            }
        });

        socket.on('test-model', async (choice, key, callback) => {
            const refusal = choiceRefusal(choice);
            callback(refusal ? { result: 'failed', reason: 'unreachable', detail: refusal, took: null } : await tryModel(choice, key));
        });

        socket.on('set-model', async (choice, key, callback) => {
            const refusal = choiceRefusal(choice);
            if (refusal) return callback({ success: false, error: refusal });
            callback(await setModel(choice, key));
        });

        // The player's patterns: every one, with whose it is (shipped, shared by every bot, or one bot's own) and what is
        // wrong with it, so that a client shows which; one read whole, checked or written from an editor; a schematic made
        // into one, for a bot or for all; one taken away. A bot reads its patterns when it starts: those that know the
        // pattern changed are started again, and take their queue back. Each change says which bots started again.
        // The list comes at once, with the patterns whose check is under way left unchecked; the checked list, when it is over.
        socket.on('list-patterns', (callback) => {
            callback({ patterns: listPatterns(Object.keys(agent_connections), OLDEST_VERSION) });
        });

        socket.on('check-patterns', async (callback) => {
            try {
                callback({ patterns: await listCheckedPatterns(Object.keys(agent_connections), OLDEST_VERSION) });
            } catch (error) {
                callback({ patterns: null, error: String(error?.message ?? error) });
            }
        });

        socket.on('pattern-schema', (callback) => {
            callback({ schema: patternSchema() });
        });

        socket.on('pattern-names', (bot, callback) => {
            callback({ names: patternNames(versionOf(bot ?? null)) });
        });

        // What each cell of a laid out structure looks like, built: the faces of its block, for a client that draws it.
        socket.on('structure-looks', async (bot, cells, callback) => {
            try {
                const version = versionOf(bot ?? null);
                callback({ success: true, ...structureLooks(await assetsOf(version), Array.isArray(cells) ? cells : [], name => shownItem(name, version)) });
            } catch (error) {
                callback({ success: false, error: String(error?.message ?? error) });
            }
        });

        socket.on('layout-structure', (pattern, name, args, callback) => {
            callback(layoutStructure(pattern, name, args ?? null));
        });

        socket.on('read-pattern', (name, owner, bot, callback) => {
            callback(readPattern(name, owner, bot ?? null));
        });

        socket.on('check-pattern', (pattern, bot, callback) => {
            callback({ problems: checkPatternFor(pattern, bot ?? null, versionOf(bot ?? null)) });
        });

        // A pattern saved under a new name says the name it had (`replaces`): the old one goes, and its callers follow.
        socket.on('save-pattern', (pattern, bot, replaces, callback) => {
            if (typeof replaces === 'function') [replaces, callback] = [null, replaces];
            const reply = writePattern(pattern, bot ?? null, versionOf(bot ?? null), replaces ?? null);
            callback({ ...reply, restarted: reply.success ? restartPatternReaders(bot ?? null) : [] });
        });

        socket.on('import-schematic', async (request, callback) => {
            const bot = request?.bot ?? null;
            try {
                const reply = await importSchematic({ ...request, bot, minecraft_version: versionOf(bot) });
                callback({ ...reply, restarted: reply.success ? restartPatternReaders(bot) : [] });
            } catch (error) {
                callback({ success: false, error: error.message, problems: [], restarted: [] });
            }
        });

        socket.on('delete-pattern', (name, bot, callback) => {
            const reply = deletePattern(name, bot ?? null);
            callback({ ...reply, restarted: reply.success ? restartPatternReaders(bot ?? null) : [] });
        });

        socket.on('listen-to-agents', () => {
            addListener(socket);
        });
    });

    if (host_public) {
        console.log('Public hosting not supported yet. Using localhost.');
    }
    const host = 'localhost';
    server.listen(port, host, () => {
        console.log(`MindServer running on port ${port} on host ${host}`);
        // A client lists the patterns soon after it comes: their check is under way by then.
        warmPatterns(OLDEST_VERSION);
    });

    return server;
}

// Fills what a client left out from the spec, drops what the spec does not know, and starts the agent.
async function createAgent(settings) {
    for (let key in settings_spec) {
        if (!(key in settings) || settings[key] === undefined) {
            if (settings_spec[key].required) {
                return { success: false, error: `Setting ${key} is required` };
            }
            // a copy: the agent changes its settings, never the spec that every client reads
            settings[key] = structuredClone(settings_spec[key].default);
        }
    }
    for (let key in settings) {
        if (!(key in settings_spec)) {
            delete settings[key];
        }
    }
    // a client may give only what the player chose (a name, a persona): the rest of the profile is the default one
    settings.profile = withoutDefaultPersona({ ...structuredClone(settings_spec.profile.default), ...profileOf(readModel()), ...settings.profile });
    // The agents play one world (join-world moves them all): a new one goes where the others are, not to the
    // port of the spec, which a world opened to LAN again has long left.
    const world = playingAgent()[1]?.settings;
    if (world) {
        settings.host = world.host;
        settings.port = world.port;
        settings.minecraft_version = world.minecraft_version;
    }
    const name = settings.profile.name;
    const refusal = nameRefusal(name, [...Object.keys(agent_connections), ...busy_names]);
    if (refusal) return refusal;
    busy_names.add(name);
    const returned = await mindcraft.createAgent(settings, true).finally(() => busy_names.delete(name));
    if (!returned.success && agent_connections[name]) {
        mindcraft.destroyAgent(name);
        delete agent_connections[name];
        // a join-world during the creation saved it already
        forgetAgent(name);
    }
    // saved as soon as it is made: the MindServer may stop before the agent plays. A client may have removed it
    // while the world was looked for.
    if (returned.success && agent_connections[name]) saveAgent(agent_connections[name].settings);
    agentsStatusUpdate();
    return { success: returned.success, error: returned.error };
}

// The model that the app serves itself is the one it starts: it reads log probabilities, and it is not up yet when
// the player chooses it. Every other model answers both calls of an agent once before it is kept.
async function tryModel(choice, key) {
    const { selectAPI, createModel } = await import('../models/_model_map.js');
    return withKey(serviceOf(choice.api)?.key, key, async () => {
        try {
            return await testModel(createModel(selectAPI(structuredClone(profileModel(choice)))));
        } catch (error) {
            return { result: 'failed', reason: 'unreachable', detail: error.message, took: null };
        }
    });
}

async function setModel(choice, key) {
    const test = choice.source === 'app' ? null : await tryModel(choice, key);
    if (test?.result === 'failed') return { success: false, error: test.detail, test };
    const service = serviceOf(choice.api);
    if (choice.source === 'service' && service && key) saveKey(service.key, key);
    const stored = { choice, decider: test === null || test.result === 'complete' };
    saveModel(stored);
    const { model, decider } = profileOf(stored);
    for (const agent of Object.values(agent_connections)) {
        if (!agent.saved) continue;
        const { decider: _, ...profile } = agent.settings.profile;
        agent.setSettings({ ...agent.settings, profile: { ...profile, model, ...(decider === false ? { decider } : {}) } });
        // A stopped agent has no socket: it reads its settings when it starts.
        agent.socket?.emit('restart-agent');
    }
    return { success: true, error: null, test };
}

// The agent in game, else the first: the agents a restart brought back come with the one that played last first.
function playingAgent() {
    const agents = Object.entries(agent_connections);
    return agents.find(([, agent]) => agent.in_game) ?? agents[0] ?? [];
}

// The agent leaves the game and comes back under its new name, with its settings and its memory.
async function renameAgent(oldName, newName) {
    const agent = agent_connections[oldName];
    if (!agent) return { success: false, reason: 'not_found', error: `Agent '${oldName}' not found.` };
    if (newName === oldName) return { success: true, error: null };
    if (busy_names.has(oldName)) return { success: false, error: `${oldName} is starting or being renamed.` };
    const others = [...Object.keys(agent_connections), ...busy_names].filter(name => name !== oldName);
    const refusal = nameRefusal(newName, others);
    if (refusal) return refusal;
    busy_names.add(oldName).add(newName);
    try {
        await mindcraft.renameAgent(oldName, newName, () => {
            moveBotFolder(oldName, newName);
            delete agent_connections[oldName];
            agent.setSettings({ ...agent.settings, profile: { ...agent.settings.profile, name: newName } });
            agent.in_game = false;
            // the game refused the old name: nothing is known yet of the new one
            agent.offline_reason = null;
            agent.socket = null;
            agent_connections[newName] = agent;
        });
    } catch (error) {
        return { success: false, error: error.message };
    } finally {
        busy_names.delete(oldName);
        busy_names.delete(newName);
    }
    return { success: true, error: null };
}

// The agents in game that read the patterns of `bot` (all of them for a shared one) start again to read them anew.
function restartPatternReaders(bot) {
    const restarted = [];
    for (const [name, agent] of Object.entries(agent_connections)) {
        if (agent.in_game && (bot === null || name === bot) && agent.socket) {
            agent.socket.emit('restart-agent');
            restarted.push(name);
        }
    }
    return restarted;
}

// The game version a pattern of `bot` is checked with: the bot's own, else the oldest the bot plays.
function versionOf(bot) {
    const version = (bot && agent_connections[bot]?.settings?.minecraft_version) || OLDEST_VERSION;
    return version === 'auto' ? OLDEST_VERSION : version;
}

function agentsStatusUpdate(socket) {
    if (!socket) {
        socket = io;
    }
    let agents = [];
    for (let agentName in agent_connections) {
        const conn = agent_connections[agentName];
        agents.push({
            name: agentName, 
            in_game: conn.in_game,
            viewerPort: conn.viewer_port,
            socket_connected: !!conn.socket,
            offline_reason: conn.offline_reason
        });
    };
    socket.emit('agents-status', agents);
}


let listenerInterval = null;
function addListener(listener_socket) {
    agent_listeners.push(listener_socket);
    if (agent_listeners.length === 1) {
        listenerInterval = setInterval(async () => {
            const states = {};
            for (let agentName in agent_connections) {
                let agent = agent_connections[agentName];
                if (agent.in_game) {
                    try {
                        const state = await new Promise((resolve) => {
                            agent.socket.emit('get-full-state', (s) => resolve(s));
                        });
                        states[agentName] = state;
                    } catch (e) {
                        states[agentName] = { error: String(e) };
                    }
                }
            }
            for (let listener of agent_listeners) {
                listener.emit('state-update', states);
            }
        }, 1000);
    }
}

function removeListener(listener_socket) {
    agent_listeners.splice(agent_listeners.indexOf(listener_socket), 1);
    if (agent_listeners.length === 0) {
        clearInterval(listenerInterval);
        listenerInterval = null;
    }
}
export const getServer = () => server;