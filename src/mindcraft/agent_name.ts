// The name of an agent is its player name in the game and the folder of its memory (bots/<name>/):
// the MindServer checks it before an agent takes it, whichever client asked.
import { existsSync, renameSync, statSync } from 'fs';
import path from 'path';

// The names a Minecraft account may have: 3 to 16 letters, digits or underscores. They are safe as a folder too.
const PLAYER_NAME = /^[A-Za-z0-9_]{3,16}$/;

export type NameRefusal = { success: false, reason: 'name_invalid' | 'name_taken', error: string };

export function nameRefusal(name: unknown, takenNames: readonly string[]): NameRefusal | null {
    if (typeof name !== 'string' || !PLAYER_NAME.test(name)) {
        return { success: false, reason: 'name_invalid', error: 'A name has 3 to 16 letters, digits or underscores.' };
    }
    // the folders of the memory do not tell Andy from andy on every system
    if (takenNames.some(taken => taken.toLowerCase() === name.toLowerCase())) {
        return { success: false, reason: 'name_taken', error: `An agent is already named ${name}.` };
    }
    return null;
}

// The memory follows the agent to its new name. A folder that a removed agent left under that name is
// kept aside, never mixed with this one nor deleted.
export function moveBotFolder(oldName: string, newName: string, root = './bots'): void {
    const from = path.join(root, oldName);
    const to = path.join(root, newName);
    if (!existsSync(from)) return;
    // on a system that does not tell Andy from andy, the new folder of a change of case is the old one
    if (existsSync(to) && statSync(to).ino !== statSync(from).ino) renameSync(to, `${to}.old-${Date.now()}`);
    renameSync(from, to);
}
