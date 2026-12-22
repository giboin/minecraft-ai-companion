// Calling a brick by hand, from the chat: `!brick break 10 64 -3`. For trying bricks out one
// by one in the game; nothing else goes through here.
import { activateBlock, breakBlock, brew, placeBlock, useOnBlock } from './blocks.ts';
import { attack, trade, useOnEntity } from './entities.ts';
import { hold, moveItems, pickUp, toss, transform, useItem, type Wear } from './items.ts';
import { lightOf } from './light.ts';
import { goTo } from './move.ts';
import { row } from './row.ts';
import { blockAt, creatures, look, say, wait, write } from './senses.ts';
import type { BrickBot, Cell, Done } from './types.ts';

export const BRICK_USAGE =
    'goto x y z [within] [ways] | away distance | row x z | break x y z | place item x y z | use item x y z | activate x y z | attack kind | ' +
    'useon item|hand kind | trade give get [count] | hold item [where] | eat | press [ms] | craft item [times] [x y z] | put item count x y z [slot] | ' +
    'take item count x y z [slot] | brew bottles count ingredient x y z | toss item [count] | pickup | wait ms | look | light x y z | block x y z | creatures kind [range] | say text | write x y z text';

const report = (result: Done): string => (result.ok ? 'ok' : `failed (${result.why})${result.detail ? `: ${result.detail}` : ''}`);

export async function runBrick(bot: BrickBot, words: readonly string[]): Promise<string> {
    const [name = '', ...args] = words;
    const number = (index: number, fallback = NaN): number => (args[index] === undefined ? fallback : Number(args[index]));
    const cell = (from: number): Cell | null => {
        const [x, y, z] = [number(from), number(from + 1), number(from + 2)];
        return [x, y, z].every(Number.isFinite) ? { x, y, z } : null;
    };
    const nearest = (kind: string) => creatures(bot, [kind], 32)[0];
    const missing = `Usage: !brick ${BRICK_USAGE}`;

    switch (name) {
        case 'goto': {
            const to = cell(0);
            // "ways": along what is open already, nothing broken nor put down, as a build walks first.
            return to ? report(await goTo(bot, { cell: to, within: number(3, 1) }, args[4] === 'ways' ? { dig: false, build: false, swim: true } : undefined)) : missing;
        }
        case 'away': {
            const { x, y, z } = bot.entity.position;
            return report(await goTo(bot, { awayFrom: { x, y, z }, distance: number(0, 8) }));
        }
        case 'row':
            return Number.isFinite(number(0)) && Number.isFinite(number(1)) ? report(await row(bot, { x: number(0), z: number(1) })) : missing;
        case 'break': {
            const at = cell(0);
            return at ? report(await breakBlock(bot, at)) : missing;
        }
        case 'place': {
            const at = cell(1);
            return at && args[0] ? report(await placeBlock(bot, args[0], at)) : missing;
        }
        case 'use': {
            const at = cell(1);
            return at && args[0] ? report(await useOnBlock(bot, args[0], at)) : missing;
        }
        case 'activate': {
            const at = cell(0);
            return at ? report(await activateBlock(bot, at)) : missing;
        }
        case 'attack': {
            const target = nearest(args[0] ?? '');
            return target ? report(await attack(bot, target)) : `no ${args[0]} within 32 blocks`;
        }
        case 'useon': {
            const target = nearest(args[1] ?? '');
            if (!args[0] || !target) return target ? missing : `no ${args[1]} within 32 blocks`;
            return report(await useOnEntity(bot, args[0] === 'hand' ? null : args[0], target));
        }
        case 'trade': {
            const target = nearest('villager');
            return args[0] && args[1] && target ? report(await trade(bot, target, args[0], args[1], number(2, 1))) : target ? missing : 'no villager within 32 blocks';
        }
        case 'hold':
            return args[0] ? report(await hold(bot, args[0], (args[1] as Wear | undefined) ?? 'hand')) : missing;
        case 'eat':
            return report(await useItem(bot, 'eat'));
        case 'press':
            return report(await useItem(bot, 'press', number(0, 250)));
        case 'craft':
            return args[0] ? report(await transform(bot, args[0], number(1, 1), cell(2))) : missing;
        case 'put':
        case 'take': {
            const at = cell(2);
            if (!args[0] || !at) return missing;
            const slot = args[5] === 'input' || args[5] === 'fuel' || args[5] === 'output' ? args[5] : undefined;
            return report(await moveItems(bot, at, [{ item: args[0], count: number(1, 1), way: name === 'put' ? 'in' : 'out', ...(slot ? { slot } : {}) }]));
        }
        case 'brew': {
            const at = cell(3);
            return args[0] && args[2] && at ? report(await brew(bot, at, args[0], number(1, 3), args[2])) : missing;
        }
        case 'toss':
            return args[0] ? report(await toss(bot, args[0], number(1, 1))) : missing;
        case 'pickup':
            return report(await pickUp(bot));
        case 'wait':
            return report(await wait(bot, number(0, 1000)));
        case 'look':
            return JSON.stringify(look(bot));
        case 'light': {
            const at = cell(0);
            return at ? JSON.stringify(lightOf(bot, at)) : missing;
        }
        case 'block': {
            const at = cell(0);
            return at ? String(blockAt(bot, at)) : missing;
        }
        case 'creatures': {
            const found = creatures(bot, [args[0] ?? ''], number(1, 32));
            return `${found.length} ${args[0]}: ${found.slice(0, 5).map(entity => `${entity.position.floored()}`).join(' ')}`;
        }
        case 'say':
            return report(say(bot, args.join(' ')));
        case 'write': {
            const at = cell(0);
            return at ? report(await write(bot, at, args.slice(3).join(' '))) : missing;
        }
        default:
            return missing;
    }
}
