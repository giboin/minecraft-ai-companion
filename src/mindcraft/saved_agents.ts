// The agents a client made live only in the MindServer: they are kept beside their memory (bots/<name>/agent.json),
// so that they come back when the MindServer starts again. The agents of a profile file are not kept here: the file
// is where they come from.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { nameRefusal } from './agent_name.ts';

const FILE = 'agent.json';

type Settings = { profile: { name: string }, [key: string]: unknown };

export function saveAgent(settings: Settings, root = './bots'): void {
    const folder = path.join(root, settings.profile.name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, FILE), JSON.stringify(settings, null, 4));
}

// The memory of a removed agent stays (Mindcraft never deleted it); only its settings go, or it would come back.
export function forgetAgent(name: string, root = './bots'): void {
    rmSync(path.join(root, name, FILE), { force: true });
}

export function isSaved(name: string, root = './bots'): boolean {
    return existsSync(path.join(root, name, FILE));
}

// A folder set aside by a rename (andy.old-...) is not a name, and a file that does not read is left where it is.
export function savedAgents(root = './bots'): Settings[] {
    if (!existsSync(root)) return [];
    return readdirSync(root)
        .filter(name => nameRefusal(name, []) === null && isSaved(name, root))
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
