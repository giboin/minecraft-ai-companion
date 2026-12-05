import { Vision } from './vision.ts';

// The `!look [grounded]` command of a player, typed by hand: no LLM turn, nothing kept in the conversation, nothing the
// engine reads. The agent loads this file only when `allow_vision` is on and a player types it; see VISION.md.

export interface LookPorts {
    readonly bot: unknown;
    readonly folder: string;
    readonly ask: (question: string, image: Buffer) => Promise<string>;
    readonly say: (message: string) => void;
}

// One bot per process, one camera for it: starting it again would listen to every chunk twice.
let eyes: Vision | null = null;

export async function look(ports: LookPorts, text: string): Promise<void> {
    try {
        eyes ??= new Vision({ bot: ports.bot, folder: ports.folder, ask: ports.ask });
        const sight = await eyes.look(/\bgrounded\b/i.test(text) ? 'grounded' : 'plain');
        ports.say(`[look] ${sight.text.replaceAll('\n', ' ')}`);
        ports.say(`[look-measures] ${JSON.stringify({ file: sight.file, startMs: sight.startMs, captureMs: sight.captureMs, askMs: sight.askMs, facts: sight.facts })}`);
    } catch (error) {
        ports.say(`[look] failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}
