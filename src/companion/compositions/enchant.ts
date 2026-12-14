// An item enchanted at the table nearby: walked to, then worked.
import type { Block } from 'prismarine-block';
import * as skills from '../../agent/library/skills.js';
import * as bricks from '../bricks/index.ts';
import { UNWANTED } from '../bricks/blocks.ts';
import type { EnchantChoice, ItemName } from '../types.ts';
import type { PlannedCell } from '../shapes.ts';
import { build } from './build.ts';
import { type CompanionBot, STATION_RANGE } from './shared.ts';
import { walk } from './sail.ts';

const TABLE = 'enchanting_table';
const SHELF = 'bookshelf';
const LAPIS = 'lapis_lazuli';
/** What the offers of a table are turned over with: the cheapest of them taken on it, and the book kept for an anvil. */
const FODDER = 'book';
const SETTLE_MS = 500;
/** How near the table the bot stands: the ring of shelves is two blocks out, and the table is still within reach from beyond it. */
const STAND_OFF = 3;
/** The game counts no more bookshelves than this round a table. */
const MOST_SHELVES = 15;

/** The enchanting table nearest the bot, within the reach of a station. */
export function tableNearby(bot: CompanionBot): Block | null {
    const id = bot.registry.blocksByName[TABLE]?.id;
    return id === undefined ? null : bot.findBlock({ matching: id, maxDistance: STATION_RANGE });
}

type Spot = Block['position'];

/** The cells round a table where a bookshelf counts: the ring two blocks out, at its level or one above. */
function ring(center: Spot): { at: Spot; between: Spot }[] {
    const cells: { at: Spot; between: Spot }[] = [];
    for (const dy of [0, 1]) {
        for (let dx = -2; dx <= 2; dx++) {
            for (let dz = -2; dz <= 2; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== 2) continue;
                cells.push({ at: center.offset(dx, dy, dz), between: center.offset(Math.trunc(dx / 2), dy, Math.trunc(dz / 2)) });
            }
        }
    }
    return cells;
}

/**
 * What the game puts a block in place of, and what lets a bookshelf's power through to the table (its tag
 * `enchantment_power_transmitter` is the replaceable blocks): air, and what grows or lies thin on the ground. Air alone
 * was taken for it, and on snowy ground the cells under a layer of snow were left out: one shelf short of level 30.
 */
const OPEN = new Set(['air', 'cave_air', 'void_air', 'snow', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'vine', 'glow_lichen', 'short_dry_grass', 'tall_dry_grass']);
const open = (bot: CompanionBot, at: Block['position']) => OPEN.has(bot.blockAt(at)?.name ?? '');

/** The bookshelves that count for a table, as the game counts them: on its ring, with nothing solid between. */
export function shelvesRound(bot: CompanionBot, table: Block): number {
    return shelvesAt(bot, table.position);
}

function shelvesAt(bot: CompanionBot, center: Spot): number {
    const counted = ring(center).filter(({ at, between }) => bot.blockAt(at)?.name === SHELF && open(bot, between)).length;
    return Math.min(MOST_SHELVES, counted);
}

/** How far bookshelves already standing are looked for, when no table is in sight. */
const LIBRARY_RANGE = 16;
/** How many of the best-scored centres are read in the world before giving up. */
const LIBRARY_CANDIDATES = 12;

/**
 * Where bookshelves already stand round a cell a table could go in (open, on ground), the one most of them count for:
 * the table put back where it stood. Without it the bot took the shelves of its own last enchanting for books, and made
 * fifteen new ones beside them.
 */
export function libraryNearby(bot: CompanionBot): { at: Spot; shelves: number } | null {
    const id = bot.registry.blocksByName[SHELF]?.id;
    if (id === undefined) return null;
    const shelves = bot.findBlocks({ matching: id, maxDistance: LIBRARY_RANGE, count: 64 });
    if (shelves.length === 0) return null;
    // Asked on every look round while an enchanting is under way: the centres are scored from the shelves found, and the
    // world is read only for the best of them.
    const where = new Set(shelves.map(shelf => `${shelf.x},${shelf.y},${shelf.z}`));
    const score = new Map<string, { at: Spot; count: number }>();
    for (const shelf of shelves) {
        // The centres this shelf is on the ring of: two blocks off, at its level or one below.
        for (let dx = -2; dx <= 2; dx++) {
            for (let dz = -2; dz <= 2; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== 2) continue;
                for (const dy of [0, -1]) {
                    const center = shelf.offset(-dx, dy, -dz);
                    const key = `${center.x},${center.y},${center.z}`;
                    if (score.has(key)) continue;
                    const count = ring(center).filter(({ at }) => where.has(`${at.x},${at.y},${at.z}`)).length;
                    score.set(key, { at: center, count });
                }
            }
        }
    }
    const ranked = [...score.values()].sort((a, b) => b.count - a.count);
    for (const { at } of ranked.slice(0, LIBRARY_CANDIDATES)) {
        if (!open(bot, at) || OPEN.has(bot.blockAt(at.offset(0, -1, 0))?.name ?? 'air')) continue;
        return { at, shelves: shelvesAt(bot, at) };
    }
    return null;
}

/**
 * Put carried bookshelves round the table until `wanted` of them count: in the free cells of its ring, at its level first
 * (those above lean on them), the two cells in front of the bot left open for the way in.
 */
async function shelve(bot: CompanionBot, table: Block, wanted: number): Promise<void> {
    const present = shelvesRound(bot, table);
    const carried = bot.inventory.items().filter(stack => stack.name === SHELF).reduce((sum, stack) => sum + stack.count, 0);
    const missing = Math.min(wanted - present, carried);
    if (missing <= 0) return;
    const here = bot.entity.position;
    // The way in: the cell of the ring at the middle of the side the bot stands on.
    const side = Math.abs(here.x - table.position.x) >= Math.abs(here.z - table.position.z) ? { x: Math.sign(here.x - table.position.x) * 2, z: 0 } : { x: 0, z: Math.sign(here.z - table.position.z) * 2 };
    const door = (at: Block['position']) => at.x - table.position.x === side.x && at.z - table.position.z === side.z;
    // A cell above one that was not filled has nothing to lean on: the next free ones are tried in a second round.
    for (let round = 0; round < SHELVING_ROUNDS && !bot.interrupt_code; round++) {
        const short = Math.min(wanted, MOST_SHELVES) - shelvesRound(bot, table);
        const left = bot.inventory.items().filter(stack => stack.name === SHELF).reduce((sum, stack) => sum + stack.count, 0);
        const free = ring(table.position).filter(({ at, between }) => !door(at) && open(bot, at) && open(bot, between));
        const cells: PlannedCell[] = free.slice(0, Math.min(short, left)).map(({ at }) => ({ x: at.x, y: at.y, z: at.z, block: SHELF }));
        if (cells.length === 0) break;
        await build(bot, cells);
    }
    skills.log(bot, `Put bookshelves round the enchanting table: ${shelvesRound(bot, table)} count now.`);
}

/** How many times the free cells of the ring are gone over. */
const SHELVING_ROUNDS = 2;

/** How many of an item are carried, not enchanted. */
const held = (bot: CompanionBot, item: string) => bot.inventory.items().filter(stack => stack.name === item && !bricks.isEnchanted(stack)).reduce((sum, stack) => sum + stack.count, 0);

/**
 * Enchant one item of a kind that is not enchanted yet, at the nearest enchanting table: the offer that shows an
 * enchantment of `want`, the most wanted first, else the best, at no more than `spend` levels (see EnchantChoice). When no
 * offer shows one, a book is enchanted first with the cheapest offer, which turns the offers over, as many times as
 * `rerolls` allows and the books, the lapis and the levels held pay for. Bookshelves carried are put round the table first,
 * up to `shelves`. Returns the level the table asked for when none of its offers could be paid, so that the levels are
 * gathered first next time.
 */
export async function enchant(bot: CompanionBot, item: ItemName, choice: EnchantChoice = { want: [], spend: 3 }): Promise<{ asked?: number }> {
    const { want } = choice;
    const found = tableNearby(bot);
    if (!found) {
        skills.log(bot, 'No enchanting table nearby.');
        return {};
    }
    const at = { x: found.position.x, y: found.position.y, z: found.position.z };
    // Within reach from outside the ring: a library closed all round is not dug into to stand beside its table.
    const walked = await walk(bot, { cell: at, within: STAND_OFF }, bricks.LIGHT_FOOTED);
    if (!walked.ok && !bot.interrupt_code) await walk(bot, { cell: at, within: STAND_OFF });
    if (bot.interrupt_code) return {};
    if ((choice.shelves ?? 0) > 0) {
        await shelve(bot, found, choice.shelves!);
        if (bot.interrupt_code) return {};
        const back = await walk(bot, { cell: at, within: STAND_OFF }, bricks.LIGHT_FOOTED);
        if (!back.ok || bot.interrupt_code) return {};
    }
    const before = bot.experience.level;
    let rerolled = 0;
    let worked: bricks.Done;
    for (;;) {
        // A reroll costs a book, a lapis and a level, and must leave what the offer aimed at asks for.
        const room = bot.experience.level - 1 >= Math.max(choice.level ?? 1, choice.spend) && held(bot, LAPIS) >= choice.spend + 1;
        const strict = want.length > 0 && rerolled < (choice.rerolls ?? 0) && item !== FODDER && held(bot, FODDER) > 0 && room;
        worked = await bricks.enchant(bot, at, item, { ...choice, strict });
        if (worked.ok || worked.why !== 'no_offer' || worked.detail !== UNWANTED || bot.interrupt_code) break;
        const turned = await bricks.enchant(bot, at, FODDER, { want: [], spend: 1 });
        if (!turned.ok) {
            worked = await bricks.enchant(bot, at, item, choice);
            break;
        }
        rerolled++;
        await bricks.wait(bot, SETTLE_MS);
    }
    const turnedOver = rerolled > 0 ? ` The offers were turned over ${rerolled} time(s) with a book.` : '';
    if (worked.ok) {
        // The item back in the bags and the levels taken are told by the game a moment later.
        await bricks.wait(bot, SETTLE_MS);
        const enchanted = bot.inventory.items().find(stack => stack.name === (item === FODDER ? 'enchanted_book' : item) && bricks.isEnchanted(stack));
        const names = enchanted ? describe(bot, enchanted) : '';
        // What was asked for and not had is said: the table only shows one enchantment of each offer.
        const missed = want.length > 0 && !want.some(name => names.includes(name.replaceAll('_', ' ')));
        skills.log(bot, `Enchanted ${item}${names ? ` with ${names}` : ''}, for ${before - bot.experience.level} level(s).${turnedOver}${missed ? ` None of the offers showed ${want.join(' or ').replaceAll('_', ' ')}: the best one was taken.` : ''}`);
        return {};
    }
    if (worked.why === 'too_low') {
        skills.log(bot, `The enchanting table asks for level ${worked.detail} at least, and I am level ${bot.experience.level}.${turnedOver}`);
        return { asked: Number(worked.detail) };
    }
    skills.log(bot, `Could not enchant ${item}: ${worked.why} ${worked.detail}`.trim());
    return {};
}

/** The enchantments on an item, in words ("sharpness 2, unbreaking 1"). */
export function describe(bot: CompanionBot, stack: Parameters<typeof bricks.isEnchanted>[0]): string {
    return bricks
        .enchantmentsOf(bot.registry, stack)
        .map(on => `${on.name.replaceAll('_', ' ')} ${on.level}`)
        .join(', ');
}
