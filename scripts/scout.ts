// Look at the game from outside the bot: a second player, a spectator, joins, answers one
// question about the world and leaves. What the companion reports is what it believes; this is
// what the game holds, read by a client that has just received the chunks.
//
//   node scripts/scout.ts at <x> <y> <z>                 the block, its six neighbours, their light
//   node scripts/scout.ts find <regex> [--radius 8]      the blocks whose name matches, nearest first
//   node scripts/scout.ts layers [--radius 3] [--height 2]  the blocks around, one grid per level
//   node scripts/scout.ts bot                            where the bot is, what it stands in and holds
//   node scripts/scout.ts entities [<regex>] [--radius 16]  mobs, players and items on the ground, by name, type or item
//   node scripts/scout.ts run "/command" ["/command"...] server commands, without going through the bot
//   node scripts/scout.ts built                          the last build the bot set out to lay, against the world, one grid per level
//
//   --around <x> <y> <z> | <player>   the centre for find, layers and entities (default: the bot)
//   --in <dimension>                  overworld (default), the_nether, the_end; with coordinates only
//   --bot <name>                      the companion (default andy)
//   --limit <n>                       how many lines find and entities print (default 40)
//   --json                            the answer as JSON, for jq
//   --host, --port, --as <name>       the game (default: settings.js) and the scout's name (scout)
//   --lane <n>                        the bot and the scout of lane n (scripts/lane.ts): two scouts of one name kick each other
//
// The scout needs the right to run commands (a LAN world with cheats): it puts itself in
// spectator mode and teleports. Exit code 0 answered, 1 bad usage or game unreachable, 2 timeout.
import mineflayer from 'mineflayer';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import { readFileSync } from 'node:fs';
import settings from '../settings.js';
import { lane } from './lane.ts';

const USAGE = 'Usage: node scripts/scout.ts at|find|layers|bot|entities|run|built ... (see the head of the file)';
const ABOVE = 4;
const NEIGHBOURS = [['above', 0, 1, 0], ['below', 0, -1, 0], ['east', 1, 0, 0], ['west', -1, 0, 0], ['south', 0, 0, 1], ['north', 0, 0, -1]] as const;

const args = process.argv.slice(2);
// Takes an option and its values out of the arguments, so that what is left is positional.
function option(name: string, count = 1): string[] | undefined {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return undefined;
    const values = args.splice(index, count + 1).slice(1);
    if (values.length < count) fail(`--${name} needs ${count} value(s)`);
    return values;
}
function fail(message: string, code = 1): never {
    console.error(message);
    process.exit(code);
}
const isNumber = (text: string | undefined) => text !== undefined && text.trim() !== '' && Number.isFinite(Number(text));

const asJson = option('json', 0) !== undefined;
const laneNumber = option('lane')?.[0];
const ours = laneNumber ? lane(Number(laneNumber)) : undefined;
const companion = option('bot')?.[0] ?? ours?.bot ?? 'andy';
const username = option('as')?.[0] ?? ours?.scout ?? 'scout';
const host = option('host')?.[0] ?? String(settings.host);
const port = Number(option('port')?.[0] ?? ours?.game ?? settings.port);
let dimension = (option('in')?.[0] ?? 'overworld').replace(/^minecraft:/, '');
const radiusOption = option('radius')?.[0];
const heightOption = option('height')?.[0];
const limit = Number(option('limit')?.[0] ?? 40);

// A centre is a point of a dimension, or wherever a player stands.
type Centre = { player: string } | { point: Vec3 };
function readAround(): Centre {
    const index = args.indexOf('--around');
    if (index === -1) return { player: companion };
    if (isNumber(args[index + 1])) return { point: toPoint(option('around', 3) ?? []) };
    return { player: option('around')?.[0] ?? companion };
}
function toPoint(values: string[]): Vec3 {
    if (values.length < 3 || !values.slice(0, 3).every(isNumber)) fail(`Three coordinates expected, got "${values.join(' ')}"`);
    const [x, y, z] = values.slice(0, 3).map(value => Math.floor(Number(value)));
    return new Vec3(x ?? 0, y ?? 0, z ?? 0);
}
const around = readAround();
const [command, ...rest] = args;
const COMMANDS: Record<string, () => Promise<void>> = { at, find, layers, bot, entities, run, built };
const chosen = COMMANDS[command ?? ''] ?? fail(command ? `Unknown command "${command}". ${USAGE}` : USAGE);

const scout: Bot = mineflayer.createBot({
    host, port, username, auth: 'offline',
    ...(settings.minecraft_version === 'auto' ? {} : { version: String(settings.minecraft_version) }),
});
// What the server answers to the scout's commands: the reason, when one of them is refused.
const heard: string[] = [];
scout.on('messagestr', message => void heard.push(message));
scout.on('kicked', reason => fail(`The game kicked the scout: ${JSON.stringify(reason)}`));
scout.on('error', error => fail(`Game not reachable on ${host}:${port}: ${error.message}`));
setTimeout(() => fail(`TIMEOUT: no answer after 60 s. The game said: ${heard.join(' | ') || 'nothing'}`, 2), 60000);

const ticks = (count: number) => scout.waitForTicks(count);
async function until(condition: () => boolean, seconds: number, otherwise: string): Promise<void> {
    for (let waited = 0; !condition(); waited++) {
        if (waited >= seconds * 4) fail(`${otherwise}. The game said: ${heard.join(' | ') || 'nothing'}`, 2);
        await ticks(5);
    }
}
const text = (point: Vec3) => `${point.x} ${point.y} ${point.z}`;
const rounded = (point: Vec3) => ({ x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10, z: Math.round(point.z * 10) / 10 });

// Moves the scout to the centre and waits for the game to have sent the blocks `reach` around
// it: a block not received yet reads as nothing, which would pass for air.
async function travel(centre: Centre, reach: number): Promise<Vec3> {
    let point: Vec3;
    if ('player' in centre) {
        const name = centre.player;
        if (!scout.players[name]) fail(`No player named ${name} in the game. Is the bot running?`);
        // Above the player, not on it: a companion makes room for whoever stands in its cell, and
        // the scout must not move what it has come to look at.
        scout.chat(`/execute at ${name} run tp @s ~ ~${ABOVE} ~`);
        await until(() => scout.players[name]?.entity !== undefined, 10, `The scout could not reach ${name} (cheats off?)`);
        point = scout.players[name]?.entity?.position.floored() ?? fail(`${name} left`);
    } else {
        point = centre.point;
        scout.chat(`/execute in minecraft:${dimension} run tp @s ${point.x + 0.5} ${point.y} ${point.z + 0.5}`);
        await until(() => scout.entity.position.distanceTo(point) < 3 && scout.game.dimension === dimension, 10, `The scout could not teleport to ${text(point)} in ${dimension} (cheats off?)`);
    }
    const corners = [-reach, reach].flatMap(dx => [-reach, reach].map(dz => point.offset(dx, 0, dz)));
    await until(() => corners.every(corner => scout.blockAt(corner) !== null), 20, `The game did not send the blocks ${reach} around ${text(point)}`);
    return point;
}

type Cell = { name: string; x: number; y: number; z: number; light: number; skyLight: number; properties: Record<string, unknown> };
function cell(point: Vec3): Cell {
    const block = scout.blockAt(point);
    return {
        name: block?.name ?? 'unloaded', x: point.x, y: point.y, z: point.z,
        light: block?.light ?? 0, skyLight: block?.skyLight ?? 0,
        properties: (block?.getProperties() ?? {}) as Record<string, unknown>,
    };
}
function describeCell(found: Cell): string {
    const properties = Object.entries(found.properties).map(([key, value]) => `${key}=${String(value)}`).join(',');
    return `${found.name}${properties ? ` [${properties}]` : ''}  light ${found.light} sky ${found.skyLight}`;
}

function answer(result: unknown, lines: string[]): void {
    console.log(asJson ? JSON.stringify(result, null, 2) : lines.join('\n'));
}

async function at(): Promise<void> {
    const point = await travel({ point: toPoint(rest) }, 1);
    const here = cell(point);
    const neighbours = NEIGHBOURS.map(([side, dx, dy, dz]) => ({ side, ...cell(point.offset(dx, dy, dz)) }));
    answer({ dimension: scout.game.dimension, ...here, neighbours }, [
        `${text(point)} in ${scout.game.dimension}: ${describeCell(here)}`,
        ...neighbours.map(neighbour => `  ${neighbour.side.padEnd(5)} ${describeCell(neighbour)}`),
    ]);
}

async function find(): Promise<void> {
    const pattern = new RegExp(rest[0] ?? fail('find needs a regular expression over block names, for example "iron_ore"'));
    const radius = Number(radiusOption ?? 8);
    const centre = await travel(around, radius);
    const found: (Cell & { distance: number })[] = [];
    for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) for (let dz = -radius; dz <= radius; dz++) {
        const point = centre.offset(dx, dy, dz);
        const name = scout.blockAt(point)?.name;
        if (name && pattern.test(name)) found.push({ ...cell(point), distance: Math.round(point.distanceTo(centre) * 10) / 10 });
    }
    found.sort((a, b) => a.distance - b.distance);
    const counts = new Map<string, number>();
    for (const one of found) counts.set(one.name, (counts.get(one.name) ?? 0) + 1);
    answer({ dimension: scout.game.dimension, centre: rounded(centre), radius, counts: Object.fromEntries(counts), blocks: found }, [
        `${found.length} block(s) matching /${pattern.source}/ within ${radius} of ${text(centre)} in ${scout.game.dimension}` +
            (counts.size > 1 ? `: ${[...counts].map(([name, count]) => `${count} ${name}`).join(', ')}` : ''),
        ...found.slice(0, limit).map(one => `  ${one.name} at ${one.x} ${one.y} ${one.z}  dist ${one.distance}  light ${one.light} sky ${one.skyLight}`),
        ...(found.length > limit ? [`  ... ${found.length - limit} more (--limit)`] : []),
    ]);
}

// One grid per level, from the top down, north at the top and west on the left as on a map.
async function layers(): Promise<void> {
    const radius = Number(radiusOption ?? 3);
    const height = Number(heightOption ?? 2);
    const centre = await travel(around, radius);
    const levels: { y: number; rows: string[][] }[] = [];
    for (let dy = height; dy >= -height; dy--) {
        const rows: string[][] = [];
        for (let dz = -radius; dz <= radius; dz++) {
            const row: string[] = [];
            for (let dx = -radius; dx <= radius; dx++) row.push(scout.blockAt(centre.offset(dx, dy, dz))?.name ?? 'unloaded');
            rows.push(row);
        }
        levels.push({ y: centre.y + dy, rows });
    }
    const width = Math.min(14, Math.max(...levels.flatMap(level => level.rows.flat()).map(name => name.length)));
    const short = (name: string) => (name === 'air' ? '.' : name).slice(0, width).padEnd(width);
    answer({ dimension: scout.game.dimension, centre: rounded(centre), radius, levels }, [
        `Around ${text(centre)} in ${scout.game.dimension}, x ${centre.x - radius}..${centre.x + radius} left to right, z ${centre.z - radius}..${centre.z + radius} top to bottom`,
        ...levels.flatMap(level => [`y=${level.y}`, ...level.rows.map(row => `  ${row.map(short).join(' ')}`)]),
    ]);
}

async function bot(): Promise<void> {
    await travel({ player: companion }, 1);
    // Two looks half a second apart: the speed the game sends is not reliable, the distance is.
    const entity = scout.players[companion]?.entity ?? fail(`${companion} left`);
    const before = entity.position.clone();
    await ticks(10);
    const position = entity.position.clone();
    const feet = position.floored();
    const held = entity.heldItem ? `${entity.heldItem.name} x${entity.heldItem.count}` : 'nothing';
    const result = {
        name: companion, dimension: scout.game.dimension, position: rounded(position),
        movedInHalfASecond: Math.round(position.distanceTo(before) * 100) / 100,
        yaw: Math.round(entity.yaw * 100) / 100, pitch: Math.round(entity.pitch * 100) / 100,
        held, gameMode: scout.players[companion]?.gamemode,
        head: cell(feet.offset(0, 1, 0)), feet: cell(feet), ground: cell(feet.offset(0, -1, 0)),
    };
    answer(result, [
        `${companion} at ${result.position.x} ${result.position.y} ${result.position.z} in ${result.dimension}, moved ${result.movedInHalfASecond} in half a second`,
        `  holds ${held}`,
        `  head   ${describeCell(result.head)}`,
        `  feet   ${describeCell(result.feet)}`,
        `  ground ${describeCell(result.ground)}`,
    ]);
}

async function entities(): Promise<void> {
    const pattern = new RegExp(rest[0] ?? '.');
    const radius = Number(radiusOption ?? 16);
    const centre = await travel(around, 1);
    // Entities come after the blocks, one packet each.
    await ticks(20);
    const found = Object.values(scout.entities)
        .filter(entity => entity !== scout.entity && entity.position.distanceTo(centre) <= radius)
        .map(entity => {
            const dropped = entity.name === 'item' ? entity.getDroppedItem() : null;
            return {
                name: entity.username ?? entity.name ?? 'unknown', type: entity.type,
                item: dropped ? `${dropped.name} x${dropped.count}` : undefined,
                position: rounded(entity.position), distance: Math.round(entity.position.distanceTo(centre) * 10) / 10,
            };
        })
        .filter(entity => [entity.name, entity.type, entity.item ?? ''].some(word => pattern.test(word)))
        .sort((a, b) => a.distance - b.distance);
    const counts = new Map<string, number>();
    for (const one of found) counts.set(one.name, (counts.get(one.name) ?? 0) + 1);
    answer({ dimension: scout.game.dimension, centre: rounded(centre), radius, counts: Object.fromEntries(counts), entities: found }, [
        `${found.length} entit${found.length === 1 ? 'y' : 'ies'} within ${radius} of ${text(centre)} in ${scout.game.dimension}: ${[...counts].map(([name, count]) => `${count} ${name}`).join(', ') || 'none'}`,
        ...found.slice(0, limit).map(one => `  ${one.name}${one.item ? ` (${one.item})` : ''} at ${one.position.x} ${one.position.y} ${one.position.z}  dist ${one.distance}`),
        ...(found.length > limit ? [`  ... ${found.length - limit} more (--limit)`] : []),
    ]);
}

async function run(): Promise<void> {
    if (rest.length === 0) fail('run needs at least one command, for example "/time set day"');
    const results: { command: string; said: string[] }[] = [];
    for (const line of rest) {
        const sent = line.startsWith('/') ? line : `/${line}`;
        heard.length = 0;
        scout.chat(sent);
        await ticks(20);
        results.push({ command: sent, said: [...heard] });
    }
    answer(results, results.flatMap(result => [result.command, ...result.said.map(said => `  ${said}`)]));
}

scout.once('spawn', async () => {
    // A spectator falls through nothing, is hit by nothing and pushes nothing.
    scout.chat('/gamemode spectator');
    await ticks(10);
    await chosen();
    scout.quit();
    process.exit(0);
});

// The last build the bot set out to lay (its `laying` record in the journal), set against what the game holds: what is done,
// missing, wrong, and what stands round it that is no part of it (scaffolding left, a stray block), with the bot where it is.
// Levels the same as the one above are told as such, so that a tower forty blocks high reads in a screen.
async function built(): Promise<void> {
    const lines = readFileSync(`bots/${companion}/events.jsonl`, 'utf8').split('\n');
    let laying: { dimension: string; cells: string[]; t: string } | undefined;
    for (let index = lines.length - 1; index >= 0 && !laying; index--) {
        if (!lines[index]!.includes('"laying"')) continue;
        const record = JSON.parse(lines[index]!) as { type: string; dimension: string; cells: string[]; t: string };
        if (record.type === 'laying') laying = record;
    }
    if (!laying) fail(`No build laid by ${companion} in its journal yet.`);
    const plan = new Map<string, string>();
    for (const line of laying.cells) {
        const [at, block] = line.split(' ');
        plan.set(at!, block!);
    }
    const points = [...plan.keys()].map(key => key.split(',').map(Number) as [number, number, number]);
    const low = [0, 1, 2].map(axis => Math.min(...points.map(point => point[axis]!)) - (axis === 1 ? 0 : 1));
    const high = [0, 1, 2].map(axis => Math.max(...points.map(point => point[axis]!)) + (axis === 1 ? 0 : 1));
    const centre = new Vec3(Math.floor((low[0]! + high[0]!) / 2), low[1]!, Math.floor((low[2]! + high[2]!) / 2));
    const reach = Math.max(high[0]! - centre.x, high[2]! - centre.z, centre.x - low[0]!, centre.z - low[2]!);
    dimension = laying.dimension;
    await travel({ point: centre }, reach);
    const botAt = scout.players[companion]?.entity?.position.floored();
    let done = 0;
    const missing: string[] = [];
    const wrong: string[] = [];
    const levels: string[] = [];
    let previous = '';
    let same: number[] = [];
    const flush = () => {
        if (same.length > 0) levels.push(same.length === 1 ? `y=${same[0]} the same` : `y=${same[0]}..${same[same.length - 1]} the same`);
        same = [];
    };
    for (let y = high[1]!; y >= low[1]!; y--) {
        const rows: string[] = [];
        for (let z = low[2]!; z <= high[2]!; z++) {
            let row = '';
            for (let x = low[0]!; x <= high[0]!; x++) {
                const key = `${x},${y},${z}`;
                const wanted = plan.get(key);
                const there = scout.blockAt(new Vec3(x, y, z))?.name ?? 'unloaded';
                const open = there === 'air' || there === 'cave_air' || there === 'void_air';
                let mark: string;
                if (botAt && botAt.x === x && botAt.z === z && (botAt.y === y || botAt.y + 1 === y)) mark = '@';
                else if (wanted === undefined) mark = open ? '.' : there === 'unloaded' ? '?' : there === 'cobblestone' ? 'c' : '+';
                else if (wanted === there || (wanted === 'air' && open)) { mark = wanted === 'air' ? '_' : '#'; done++; }
                else if (open) { mark = 'o'; missing.push(`${key} ${wanted}`); }
                else { mark = 'x'; wrong.push(`${key} ${there}, ${wanted} wanted`); }
                row += mark;
            }
            rows.push(row);
        }
        const drawn = rows.join('\n');
        if (drawn === previous) {
            same.push(y);
            continue;
        }
        flush();
        levels.push(`y=${y}`, ...rows.map(row => `  ${row}`));
        previous = drawn;
    }
    flush();
    answer({ dimension: laying.dimension, laid: laying.t, total: plan.size, done, missing, wrong, bot: botAt ? rounded(botAt) : null }, [
        `The build laid ${laying.t} in ${laying.dimension}: ${done}/${plan.size} as planned, ${missing.length} missing, ${wrong.length} wrong. x ${low[0]}..${high[0]} left to right, z ${low[2]}..${high[2]} top to bottom`,
        '  # as planned  o missing  x wrong block  _ dug as planned  c cobblestone (scaffolding?)  + another block (or one laid before this try)  . air  @ the bot',
        ...levels,
        ...(missing.length > 0 ? [`missing: ${missing.slice(0, 12).join('; ')}${missing.length > 12 ? ' ...' : ''}`] : []),
        ...(wrong.length > 0 ? [`wrong: ${wrong.slice(0, 12).join('; ')}${wrong.length > 12 ? ' ...' : ''}`] : []),
    ]);
}
