// Check pattern files without starting the game: what is wrong with each, or what it is made
// of and the tasks it turns into with its default parameters.
//
//   node scripts/check-pattern.ts [file.json…] [--mc <version>]   (default: the oldest version the bot plays)
//   node scripts/check-pattern.ts --schema     prints the JSON schema of a pattern, to constrain a model that writes one
//
// With no file, checks the library and the default patterns. Exit code 1 when a pattern is refused.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createGameData } from '../src/companion/game_data.ts';
import versions from '../src/mindcraft/game_versions.json' with { type: 'json' };
import { checkPattern } from '../src/companion/patterns/check.ts';
import { BLANK_WORLD } from '../src/companion/patterns/blank_world.ts';
import { bind, expand, type PlainRequest } from '../src/companion/patterns/expand.ts';
import { DEFAULT_LIBRARY, DEFAULT_PATTERNS, loadLibrary } from '../src/companion/patterns/library.ts';
import type { Pattern } from '../src/companion/patterns/schema.ts';
import { layOut, materialsOf } from '../src/companion/patterns/structure.ts';
import { describeTask } from '../src/companion/progress.ts';
import { PatternSchema } from '../src/companion/patterns/schema.ts';
import { resolveTask } from '../src/companion/validate.ts';

const args = process.argv.slice(2);
if (args.includes('--schema')) {
    console.log(JSON.stringify(PatternSchema, null, 2));
    process.exit(0);
}
const versionAt = args.indexOf('--mc');
const version = versionAt === -1 ? versions.oldest : (args.splice(versionAt, 2)[1] ?? versions.oldest);
const data = createGameData(version);
const library = loadLibrary([DEFAULT_LIBRARY, DEFAULT_PATTERNS], data);

const resolve = (request: PlainRequest, places: readonly string[]) => resolveTask(request, { data, world: BLANK_WORLD, player: 'player', knownPlaces: places, hasRoom: true });

function show(pattern: Pattern, patterns: ReadonlyMap<string, Pattern>): void {
    console.log(`OK  ${pattern.name}: ${pattern.doc}`);
    const laid = layOut(pattern.structures ?? {}, bind(pattern, {}).env, pattern.anchor);
    for (const [name, cells] of Object.entries(laid.structures)) {
        // What goes only where the cell is open is a most: the rock in place stays.
        const most = Object.entries(materialsOf(cells.filter(cell => cell.only === 'open'))).map(([block, count]) => `up to ${count} ${block} where open`);
        const sure = Object.entries(materialsOf(cells.filter(cell => cell.only !== 'open'))).map(([block, count]) => `${count} ${block}`);
        console.log(`    ${name}: ${[...sure, ...most].join(', ') || 'digging only'}`);
    }
    const expansion = expand(pattern, {}, { data, library: patterns, at: null, direction: null, resolve });
    if (!expansion.ok) return;
    expansion.tasks.forEach((task, index) => console.log(`    ${index + 1}. ${describeTask(task)}`));
    // In a world with nothing in it, from the overworld: worth reading, a misspelt item is left out the same way.
    for (const { step, why } of expansion.left) console.log(`    optional, left out from a blank overworld: ${step}: ${why}`);
}

let refused = 0;
const reject = (file: string, problems: readonly { path: string; message: string }[]) => {
    refused++;
    console.log(`REFUSED  ${file}`);
    for (const problem of problems) console.log(`    ${problem.path}: ${problem.message}`);
};

if (args.length === 0) {
    for (const pattern of library.patterns.values()) show(pattern, library.patterns);
    for (const { file, problems } of library.rejected) reject(file, problems);
} else {
    // The files given are read together: one may call another, as the player's own folder of patterns does.
    const given: { file: string; raw: unknown }[] = [];
    for (const file of args) {
        try {
            given.push({ file, raw: JSON.parse(readFileSync(file, 'utf8')) });
        } catch (err) {
            reject(basename(file), [{ path: '/', message: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` }]);
        }
    }
    const named = (raw: unknown): raw is Pattern => typeof raw === 'object' && raw !== null && typeof (raw as Pattern).name === 'string';
    const patterns = new Map([...library.patterns, ...given.flatMap(({ raw }) => (named(raw) ? [[raw.name, raw] as const] : []))]);
    for (const { file, raw } of given) {
        const problems = checkPattern(raw, { data, library: patterns });
        if (problems.length > 0) reject(basename(file), problems);
        else show(raw as Pattern, patterns);
    }
}
process.exit(refused > 0 ? 1 : 0);
