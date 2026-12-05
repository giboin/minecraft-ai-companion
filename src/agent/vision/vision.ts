import fs from 'node:fs';
import path from 'node:path';
import { ensureViewerAssets } from './assets.ts';
import { describeView, type ViewBot } from './view.ts';

// What the bot sees, as words. The screenshot is drawn off screen by prismarine-viewer (camera.js), which needs the native
// modules `gl` and `canvas`: they are loaded on first use, so a bot that never looks never needs them.
// Nothing outside this folder reaches in but `look.ts`, loaded by the agent when a player types `!look`.

interface Camera {
    capture(): Promise<string>;
}
interface CameraModule {
    Camera: new (bot: unknown, folder: string) => Camera & { once(event: 'ready', listener: () => void): void };
}

export interface VisionOptions {
    readonly bot: unknown;
    readonly folder: string;
    /** Asks a model that reads images; the answer is text. */
    readonly ask: (question: string, image: Buffer) => Promise<string>;
}

/** `plain`: the picture alone. `grounded`: the picture and what the game says is in view. */
export type LookMode = 'plain' | 'grounded';

export interface Sight {
    readonly text: string;
    readonly facts: readonly string[];
    readonly file: string;
    /** Milliseconds: getting the camera ready (the first look only), drawing, asking the model. */
    readonly startMs: number;
    readonly captureMs: number;
    readonly askMs: number;
}

const QUESTION = 'You see through the eyes of a Minecraft player. Describe in two or three short sentences what is in front of you: blocks, mobs, items, structures, light. Say only what you see.';
const GROUNDING = 'The game itself reports what is in this view. Use these names for what you describe and do not name a block or a creature that is not listed; say how it looks, not what else it could be.';

export class Vision {
    private readonly options: VisionOptions;
    private camera: Promise<Camera> | null = null;

    constructor(options: VisionOptions) {
        this.options = options;
    }

    /** A screenshot of what the bot faces, and what a vision model makes of it. */
    async look(mode: LookMode = 'plain'): Promise<Sight> {
        const started = Date.now();
        const camera = await this.getCamera();
        const startMs = Date.now() - started;

        const captured = Date.now();
        const name = await camera.capture();
        const captureMs = Date.now() - captured;

        const file = path.join(this.options.folder, `${name}.jpg`);
        const facts = mode === 'grounded' ? describeView(this.options.bot as ViewBot) : [];
        const question = facts.length > 0 ? `${QUESTION}\n\n${GROUNDING}\n${facts.join('\n')}` : QUESTION;
        const asked = Date.now();
        const text = (await this.options.ask(question, fs.readFileSync(file))).trim();
        return { text, facts, file, startMs, captureMs, askMs: Date.now() - asked };
    }

    private getCamera(): Promise<Camera> {
        this.camera ??= (async () => {
            await ensureViewerAssets((this.options.bot as { version: string }).version);
            const { Camera } = (await import('./camera.js')) as unknown as CameraModule;
            const camera = new Camera(this.options.bot, this.options.folder);
            // The world of the camera is filled chunk by chunk once it is listening: a shot taken before is empty.
            await new Promise<void>(resolve => camera.once('ready', resolve));
            return camera;
        })();
        // A failure (no assets, no native module) is not kept: the next look tries again.
        this.camera.catch(() => {
            this.camera = null;
        });
        return this.camera;
    }
}
