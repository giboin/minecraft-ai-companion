// Writes fixtures/game_data_<version>.json: the game data the Rust tests run against, the same
// tables the body sends when it connects. Run from anywhere: `node companion-rs/body/dump_fixture.ts [version]`.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dumpGameData } from './game_data_dump.ts';

const version = process.argv[2] ?? '1.21.1';
const path = fileURLToPath(new URL(`../fixtures/game_data_${version}.json`, import.meta.url));
writeFileSync(path, JSON.stringify(dumpGameData(version)));
console.log(`wrote ${path}`);
