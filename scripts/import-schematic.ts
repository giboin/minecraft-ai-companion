// A schematic (.schem of WorldEdit and most tools, .litematic of Litematica) made into a pattern the bot can be asked
// for by name: checked as any pattern is, then written among the player's patterns, for one bot or for all of them.
//
//   node scripts/import-schematic.ts house.schem --name small_house (--bot andy | --shared) [--dry]
//
// --dry prints what the pattern would be and writes nothing. Exit code 1 when the file cannot be made into a pattern.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createGameData } from '../src/companion/game_data.ts';
import { importFile } from '../src/companion/patterns/import.ts';
import { DEFAULT_LIBRARY, DEFAULT_PATTERNS, loadLibrary, SHARED_PATTERNS, savePattern } from '../src/companion/patterns/library.ts';
import versions from '../src/mindcraft/game_versions.json' with { type: 'json' };

const args = process.argv.slice(2);
const option = (flag: string): string | null => {
    const at = args.indexOf(flag);
    return at === -1 ? null : (args.splice(at, 2)[1] ?? null);
};
const name = option('--name');
const bot = option('--bot');
const version = option('--mc') ?? versions.oldest;
const shared = args.includes('--shared');
const dry = args.includes('--dry');
const file = args.find(arg => !arg.startsWith('--'));
if (!file || !name || (bot === null) === !shared) {
    console.error('usage: node scripts/import-schematic.ts <file.schem|file.litematic> --name <pattern_name> (--bot <name> | --shared) [--dry]');
    process.exit(2);
}

const data = createGameData(version);
const library = loadLibrary([DEFAULT_LIBRARY, DEFAULT_PATTERNS, SHARED_PATTERNS], data);
const result = await importFile(readFileSync(file), { name, source: basename(file), data, library: library.patterns });
const list = (counts: Readonly<Record<string, number>>) =>
    Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([what, cells]) => `${what}: ${cells}`)
        .join(', ');
if ('error' in result) {
    console.log(`REFUSED  ${file}: ${result.error}`);
    for (const problem of result.problems ?? []) console.log(`    ${problem.path}: ${problem.message}`);
    process.exit(1);
}
const { pattern } = result;
console.log(`${pattern.name}: ${pattern.doc}`);
console.log(`    ${Object.keys(pattern.structures ?? {}).length} part(s), built bottom up`);
for (const [param, value] of Object.entries(pattern.params ?? {})) console.log(`    parameter ${param}: ${'choices' in value ? value.choices.join(' | ') : ''} (${String(value.default)} by default)`);
if (Object.keys(result.renamed).length > 0) console.log(`    renamed: ${list(result.renamed)}`);
if (Object.keys(result.leftOut).length > 0) console.log(`    left out: ${list(result.leftOut)}`);
if (Object.keys(result.statesDropped).length > 0) console.log(`    put down without: ${list(result.statesDropped)}`);
if (dry) process.exit(0);
console.log(`    written to ${savePattern(pattern, shared ? null : bot)}`);
