// Textures of one Minecraft version for prismarine-viewer, which ships an atlas up to 1.21.4 only: its own `viewer/prerender.js`,
// for the versions asked. Run by the agent the first time the bot looks (src/agent/vision/assets.ts), or by hand:
//
//   node scripts/viewer-assets.mjs 26.1
//
// The version has to be in the list of `patches/prismarine-viewer`, and in `minecraft-assets`.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const versions = process.argv.slice(2);
if (versions.length === 0) {
    console.error('Usage: node scripts/viewer-assets.mjs <version>...');
    process.exit(1);
}
const require = createRequire(import.meta.url);
const root = path.dirname(require.resolve('prismarine-viewer/package.json'));
const { makeTextureAtlas } = require(path.join(root, 'viewer/lib/atlas'));
const { prepareBlocksStates } = require(path.join(root, 'viewer/lib/modelsBuilder'));
const mcAssets = require('minecraft-assets');

for (const version of versions) {
    const png = path.join(root, 'public/textures', `${version}.png`);
    const states = path.join(root, 'public/blocksStates', `${version}.json`);
    const assets = mcAssets(version);
    const atlas = makeTextureAtlas(assets);
    fs.mkdirSync(path.dirname(png), { recursive: true });
    fs.mkdirSync(path.dirname(states), { recursive: true });
    fs.writeFileSync(states, JSON.stringify(prepareBlocksStates(assets, atlas)));
    fs.cpSync(assets.directory, path.join(root, 'public/textures', version), { recursive: true });
    fs.writeFileSync(png, atlas.canvas.toBuffer('image/png'));
    console.log(`viewer assets: ${version} done`);
}
