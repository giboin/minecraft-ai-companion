// The agents a client made live only in the MindServer: they are kept beside their memory (bots/<name>/agent.json),
// so that they come back when the MindServer starts again. The agents of a profile file are not kept here: the file
// is where they come from.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { nameRefusal } from './agent_name.ts';

const FILE = 'agent.json';
// not a player name (it has a dot), so never taken for the folder of an agent
const LAST_PLAYED = 'last_played.json';

type Settings = { profile: { name: string }, [key: string]: unknown };

// A save that fails (a full disk) is told, never thrown: the agent plays on, and only the next start forgets it.
export function saveAgent(settings: Settings, root = './bots'): void {
    const name = settings.profile.name;
    // the name is a folder: one a client made up (../x) would write outside bots/
    if (nameRefusal(name, [])) return;
    try {
        mkdirSync(path.join(root, name), { recursive: true });
        writeFileSync(path.join(root, name, FILE), JSON.stringify(settings, null, 4));
    } catch (error) {
        console.error(`The agent ${name} could not be saved:`, error);
    }
}

// The memory of a removed agent stays (Mindcraft never deleted it); only its settings go, or it would come back.
export function forgetAgent(name: string, root = './bots'): void {
    if (nameRefusal(name, [])) return;
    rmSync(path.join(root, name, FILE), { force: true });
}

// The agent that played last is the one a world joined after a restart starts (savedAgents gives it first).
export function markPlayed(name: string, root = './bots'): void {
    try {
        mkdirSync(root, { recursive: true });
        writeFileSync(path.join(root, LAST_PLAYED), JSON.stringify({ name }));
    } catch (error) {
        console.error(`The agent that plays could not be saved:`, error);
    }
}

function lastPlayed(root: string): string | null {
    try {
        return JSON.parse(readFileSync(path.join(root, LAST_PLAYED), 'utf8')).name ?? null;
    } catch {
        return null;
    }
}

// A folder set aside by a rename (andy.old-...) is not a name, and a file that does not read is left where it is.
export function savedAgents(root = './bots'): Settings[] {
    if (!existsSync(root)) return [];
    const last = lastPlayed(root);
    return readdirSync(root)
        .filter(name => nameRefusal(name, []) === null && existsSync(path.join(root, name, FILE)))
        .sort((one, other) => Number(other === last) - Number(one === last))
        .flatMap(name => {
            try {
                const settings = JSON.parse(readFileSync(path.join(root, name, FILE), 'utf8'));
                // the folder is the name: a rename moves the folder first
                return [{ ...settings, profile: { ...settings.profile, name } }];
            } catch (error) {
                console.warn(`The saved agent ${name} does not read:`, error);
                return [];
            }
        });
}
