// What a bundle of the bot leaves out because of the versions of the game it plays (src/mindcraft/game_versions.json).
// Called by scripts/bundle-bot.sh, twice:
//
//   node scripts/bundle-versions.mjs excludes          the rsync patterns of the game data and textures left out
//   node scripts/bundle-versions.mjs stubs <bundle>    empty files where a package reads a version at load
//
// The tables of a version borrow from older ones (26.1 reads its loot under pc/1.20), so the folders kept are
// read from the index of minecraft-data, never guessed from their names.
import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const minecraftData = require('minecraft-data');
const { oldest } = JSON.parse(readFileSync(path.join(root, 'src/mindcraft/game_versions.json'), 'utf8'));

const DATA = 'node_modules/minecraft-data/minecraft-data/data';
const ASSETS = 'node_modules/minecraft-assets/minecraft-assets/data';
// The files minecraft-assets reads for every version when it loads, whichever version is asked for.
const ASSET_FILES = ['blocks_textures', 'items_textures', 'texture_content', 'blocks_states', 'blocks_models'];

const known = minecraftData.versionsByMinecraftVersion.pc;
const played = (version) => known[version]?.dataVersion >= known[oldest].dataVersion;

// The folders of minecraft-data the played versions read, their own or borrowed.
const dataPaths = JSON.parse(readFileSync(path.join(root, DATA, 'dataPaths.json'), 'utf8')).pc;
const keptData = new Set(['common']);
for (const [version, tables] of Object.entries(dataPaths)) {
    if (!played(version)) continue;
    for (const folder of Object.values(tables)) keptData.add(folder.replace(/^pc\//, ''));
}
const droppedData = readdirSync(path.join(root, DATA, 'pc')).filter(folder => !keptData.has(folder));
const droppedAssets = readdirSync(path.join(root, ASSETS)).filter(version => version !== 'common' && !played(version));

const [command, bundle] = process.argv.slice(2);
if (command === 'excludes') {
    for (const folder of droppedData) console.log(`/${DATA}/pc/${folder}`);
    for (const version of droppedAssets) console.log(`/${ASSETS}/${version}/*`);
} else if (command === 'stubs' && bundle) {
    for (const version of droppedAssets) {
        const folder = path.join(bundle, ASSETS, version);
        mkdirSync(folder, { recursive: true });
        for (const file of ASSET_FILES) {
            if (existsSync(path.join(root, ASSETS, version, `${file}.json`))) writeFileSync(path.join(folder, `${file}.json`), '{}');
        }
    }
} else {
    console.error('usage: node scripts/bundle-versions.mjs excludes | stubs <bundle>');
    process.exit(1);
}
