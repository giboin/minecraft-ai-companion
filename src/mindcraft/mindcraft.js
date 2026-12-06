import { createMindServer, registerAgent, numStateListeners } from './mindserver.js';
import { AgentProcess } from '../process/agent_process.js';
import { getServer, UNPLAYED_VERSION } from './mcserver.js';
import open from 'open';
import { savedAgents, markPlayed } from './saved_agents.ts';

let mindserver;
let connected = false;
let agent_processes = {};
let agent_count = 0;
let mindserver_port = 8080;

export async function init(host_public=false, port=8080, auto_open_ui=true) {
    if (connected) {
        console.error('Already initiliazed!');
        return;
    }
    mindserver = createMindServer(host_public, port);
    mindserver_port = port;
    connected = true;
    for (const settings of savedAgents()) addAgent(settings);
    if (auto_open_ui) {
        setTimeout(() => {
            // check if browser listener is already open
            if (numStateListeners() === 0) {
                open('http://localhost:'+port);
            }
        }, 3000);
    }
}

// byClient: kept in bots/ (saved_agents.ts), and it plays alone. The profile files of the command line are where
// their agents come from, and they all play: a player may set several companions on purpose.
export async function createAgent(settings, byClient = false) {
    if (!settings.profile.name) {
        console.error('Agent name is required in profile');
        return {
            success: false,
            error: 'Agent name is required in profile'
        };
    }
    settings = JSON.parse(JSON.stringify(settings));
    let agent_name = settings.profile.name;
    const agentIndex = agent_count++;
    const viewer_port = 3000 + agentIndex;
    registerAgent(settings, viewer_port, byClient);
    let load_memory = settings.load_memory || false;
    let init_message = settings.init_message || null;

    try {
        try {
            const server = await getServer(settings.host, settings.port, settings.minecraft_version);
            settings.host = server.host;
            settings.port = server.port;
            settings.minecraft_version = server.version;
        } catch (error) {
            // a world too old is refused: joining anyway would only crash on game data the bot does not have
            if (error.code === UNPLAYED_VERSION) throw error;
            console.warn(`Error getting server:`, error);
            if (settings.minecraft_version === "auto") {
                settings.minecraft_version = null;
            }
            console.warn(`Attempting to connect anyway...`);
        }

        const agentProcess = new AgentProcess(agent_name, mindserver_port);
        if (byClient) playAlone(agent_name);
        agentProcess.start(load_memory, init_message, agentIndex);
        agent_processes[settings.profile.name] = agentProcess;
    } catch (error) {
        console.error(`Error creating agent ${agent_name}:`, error);
        destroyAgent(agent_name);
        return {
            success: false,
            error: error.message
        };
    }
    return {
        success: true,
        error: null
    };
}

// An agent the MindServer kept from an earlier run comes back stopped: the world it played has likely closed,
// or opened again to LAN on another port. It starts when a client asks (join-world, start-agent).
function addAgent(settings) {
    const count_id = agent_count++;
    registerAgent(settings, 3000 + count_id, true);
    const agentProcess = new AgentProcess(settings.profile.name, mindserver_port);
    agentProcess.count_id = count_id;
    agent_processes[settings.profile.name] = agentProcess;
}

export function getAgentProcess(agentName) {
    return agent_processes[agentName];
}

// One companion plays at a time when a client starts it: two in the same world do not answer the player. Every start
// of a client goes through here, so a client only has to start the one it wants. Which one plays is kept, for a world joined after a restart.
function playAlone(agentName) {
    for (const name in agent_processes) {
        if (name !== agentName) agent_processes[name].stop();
    }
    markPlayed(agentName);
}

export function startAgent(agentName) {
    if (agent_processes[agentName]) {
        playAlone(agentName);
        agent_processes[agentName].forceRestart();
    }
    else {
        console.error(`Cannot start agent ${agentName}; not found`);
    }
}

export function stopAgent(agentName) {
    if (agent_processes[agentName]) {
        agent_processes[agentName].stop();
    }
}

// Stops the process of the agent and gives it the new name; it starts again only if it ran.
// Between the two, the MindServer moves the settings and the memory to the new name.
export async function renameAgent(oldName, newName, moveAgent) {
    const old = agent_processes[oldName];
    const wasRunning = old ? await old.stopAndWait() : false;
    try {
        moveAgent();
    } catch (error) {
        // the memory could not move (a file still open): the agent keeps its name and plays on
        if (wasRunning) old.start(true, null, old.count_id);
        throw error;
    }
    delete agent_processes[oldName];
    const agentProcess = new AgentProcess(newName, mindserver_port);
    agentProcess.count_id = old?.count_id ?? agent_count++;
    agent_processes[newName] = agentProcess;
    if (wasRunning) agentProcess.start(true, null, agentProcess.count_id);
}

export function destroyAgent(agentName) {
    if (agent_processes[agentName]) {
        agent_processes[agentName].stop();
        delete agent_processes[agentName];
    }
}

export function shutdown() {
    console.log('Shutting down');
    for (let agentName in agent_processes) {
        agent_processes[agentName].stop();
    }
    setTimeout(() => {
        process.exit(0);
    }, 2000);
}
