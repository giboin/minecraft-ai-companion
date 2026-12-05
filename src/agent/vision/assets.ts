import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// prismarine-viewer draws a Minecraft version from an atlas of its textures made in advance, and ships those up to 1.21.4.
// `patches/prismarine-viewer` adds newer versions to its list; the atlas is made here, the first time one is looked at,
// and not at install: it makes 13 MB that few will ever need. It is made by another process (`scripts/viewer-assets.mjs`):
// a couple of seconds of synchronous work, which would hold this process's event loop for as long.

const SCRIPT = fileURLToPath(new URL('../../../scripts/viewer-assets.mjs', import.meta.url));

export async function ensureViewerAssets(botVersion: string): Promise<void> {
    const require = createRequire(import.meta.url);
    const root = path.dirname(require.resolve('prismarine-viewer/package.json'));
    const { getVersion } = require(path.join(root, 'viewer/lib/version')) as { getVersion(version: string): string | null };
    const version = getVersion(botVersion);
    if (version === null) throw new Error(`prismarine-viewer cannot draw Minecraft ${botVersion}: add it to patches/prismarine-viewer`);
    if (fs.existsSync(path.join(root, 'public/textures', `${version}.png`)) && fs.existsSync(path.join(root, 'public/blocksStates', `${version}.json`))) return;
    await new Promise<void>((resolve, reject) => {
        execFile(process.execPath, [SCRIPT, version], { timeout: 300_000 }, (error, _out, stderr) => (error ? reject(new Error(`the textures of ${version} could not be made: ${stderr.trim().split('\n').at(-1) ?? error.message}`)) : resolve()));
    });
}
