// Check pattern files without starting the game: what is wrong with each, or what it is made
// of and the tasks it turns into with its default parameters.
//
//   node scripts/check-pattern.ts [file.json…] [--mc <version>]
//   node scripts/check-pattern.ts --schema     prints the JSON schema of a pattern, to constrain a model that writes one
//
// With no file, checks the whole library. Exit code 1 when a pattern is refused.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createGameData } from '../src/companion/game_data.ts';
import { checkPattern } from '../src/companion/patterns/check.ts';
import { BLANK_WORLD } from '../src/companion/patterns/blank_world.ts';
import { bind, expand, type PlainRequest } from '../src/companion/patterns/expand.ts';
import { DEFAULT_LIBRARY, loadLibrary } from '../src/companion/patterns/library.ts';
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
const version = versionAt === -1 ? '1.21.1' : (args.splice(versionAt, 2)[1] ?? '1.21.1');
const data = createGameData(version);
const library = loadLibrary(DEFAULT_LIBRARY, data);

const resolve = (request: PlainRequest, places: readonly string[]) => resolveTask(request, { data, world: BLANK_WORLD, player: 'player', knownPlaces: places, hasRoom: true });

function show(pattern: Pattern, patterns: ReadonlyMap<string, Pattern>): void {
    console.log(`OK  ${pattern.name}: ${pattern.doc}`);
    const laid = layOut(pattern.structures ?? {}, bind(pattern, {}).env);
    for (const [name, cells] of Object.entries(laid.structures)) {
        console.log(`    ${name}: ${Object.entries(materialsOf(cells)).map(([block, count]) => `${count} ${block}`).join(', ') || 'digging only'}`);
    }
    const expansion = expand(pattern, {}, { data, library: patterns, at: null, direction: null, resolve });
    if (expansion.ok) expansion.tasks.forEach((task, index) => console.log(`    ${index + 1}. ${describeTask(task)}`));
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
    for (const file of args) {
        let raw: unknown;
        try {
            raw = JSON.parse(readFileSync(file, 'utf8'));
        } catch (err) {
            reject(basename(file), [{ path: '/', message: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` }]);
            continue;
        }
        const problems = checkPattern(raw, { data, library: library.patterns });
        if (problems.length > 0) reject(basename(file), problems);
        else show(raw as Pattern, new Map([...library.patterns, [(raw as Pattern).name, raw as Pattern]]));
    }
}
process.exit(refused > 0 ? 1 : 0);
