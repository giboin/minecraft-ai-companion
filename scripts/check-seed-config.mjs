// Does the seed module place structures as the game does? Compares, for a version, the placement the module has (salt,
// spacing and range of each kind) with the data in that version's client jar (worldgen/structure_set).
//
//   node scripts/check-seed-config.mjs <path to the client .jar> <version, like 26.3>
//
// The jar of a version the launcher has not downloaded is at the URL given in its versions/<v>/<v>.json (downloads.client).
// Only the JSON data of the jar is read, through `unzip -p`. The buried treasure is expected to differ: the game places it
// with another kind of placement that cubiomes handles by itself.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';

const [jar, version] = process.argv.slice(2);
if (!jar || !version) {
    console.error('usage: node scripts/check-seed-config.mjs <client.jar> <version>');
    process.exit(2);
}
const SETS = { village: 'villages', desert_pyramid: 'desert_pyramids', jungle_temple: 'jungle_temples', swamp_hut: 'swamp_huts', igloo: 'igloos', pillager_outpost: 'pillager_outposts', ocean_monument: 'ocean_monuments', woodland_mansion: 'woodland_mansions', ruined_portal: 'ruined_portals', shipwreck: 'shipwrecks', ocean_ruin: 'ocean_ruins', buried_treasure: 'buried_treasures', mineshaft: 'mineshafts', ancient_city: 'ancient_cities', trail_ruins: 'trail_ruins', trial_chambers: 'trial_chambers', nether_fortress: 'nether_complexes', bastion_remnant: 'nether_complexes', end_city: 'end_cities', abandoned_camp: 'abandoned_camp' };
const fromJar = name => {
    try {
        return JSON.parse(execFileSync('unzip', ['-p', jar, `data/minecraft/worldgen/structure_set/${name}.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
        return null;
    }
};
const wasi = new WASI({ version: 'preview1' });
const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('../src/companion/seedtools.wasm', import.meta.url))), wasi.getImportObject());
wasi.initialize(instance);
const tools = instance.exports;
const [major, minor, patch] = version.split('.').map(Number);
if (tools.seedtools_init(major, minor, patch ?? 0, 1, 0) !== 0) throw new Error(`the module knows no version ${version}`);
const out = tools.seedtools_alloc(16);
const text = pointer => {
    const bytes = new Uint8Array(tools.memory.buffer, pointer);
    return new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0)));
};
const mine = {};
for (let index = 0; index < tools.seedtools_kind_count(); index++) {
    if (!tools.seedtools_kind_config(index, out)) continue;
    const [salt, spacing, range] = new Int32Array(tools.memory.buffer, out, 4);
    mine[text(tools.seedtools_kind_name(index))] = { salt, spacing, range };
}
let agree = 0;
for (const [kind, set] of Object.entries(SETS)) {
    const data = fromJar(set)?.placement;
    if (!data) {
        if (mine[kind]) console.log(`  ${kind}: the module has it, the jar has no ${set}`);
        continue;
    }
    if (!mine[kind]) {
        console.log(`  ${kind}: in the jar (${set}), not given by the module for ${version}`);
        continue;
    }
    const range = data.spacing - data.separation;
    if (mine[kind].salt === data.salt && mine[kind].spacing === data.spacing && mine[kind].range === range) agree++;
    else console.log(`  ${kind}: DIFFERS: module salt ${mine[kind].salt} spacing ${mine[kind].spacing} range ${mine[kind].range}; game salt ${data.salt} spacing ${data.spacing} range ${range}`);
}
console.log(`${version}: ${agree} kinds placed as the game does`);
