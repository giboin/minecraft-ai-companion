// The bricks, in one place. See types.ts for what a brick is and is not.
//
// Every brick that reports whether it did its one thing is handed out traced (trace.ts):
// whoever strings bricks together goes through this file, so whatever watches the bot sees
// each gesture and its outcome without the compositions saying anything.
import * as blocks from './blocks.ts';
import * as entities from './entities.ts';
import * as items from './items.ts';
import * as flying from './fly.ts';
import * as move from './move.ts';
import * as riding from './ride.ts';
import * as rowing from './row.ts';
import * as senses from './senses.ts';
import { traced } from './trace.ts';

export { addRule, hasPermit, installHands, permitted, Refused, refusals, rulesInForce, type Act, type Rule } from './hands.ts';
export { BURROW, DESCENT, PORTAL, SPAWNER, carriers, lastCarrier, enforceCaution, CAUTION, CLEARING, HAZARD, MAX_DROP, fieldWater, breachesOf, walkPropsOf, building, keepOwnBlocks, ownBlocksOf, penned, spared, displayed, type OwnStore, type SiteBox } from './rules.ts';
export { trace, traceTo, type Trace } from './trace.ts';
export { halt, movementsFor, DETERMINED, DROWNING, LIGHT_FOOTED, type Destination, type Gait } from './move.ts';
export { TAKEN_BACK, TOP } from './blocks.ts';
export { boatOf } from './row.ts';
export { bodyOf, footing, mountOf, steered, type Body, type Footing } from './ride.ts';
export { airborne, flightLeft, isPlainRocket, piloted, rocketsInHand, rocketsOf, steer, wingsWorn, type Look } from './fly.ts';
export { enchantmentsOf, isEnchanted, kindOf, wearOf, type Move, type Wear } from './items.ts';
export { look, blockAt, creatures, framedIn, FRAMES, guardsYoung, inWater, isYoung, kindsOf, professionOf, raidOn, say, type Glance } from './senses.ts';
export { airToSpare, bubblesToSurface, CAN_SPRINT_ABOVE, wayUp } from './breath.ts';
export { DARK, SPAWNER_QUIET, forgetLight, lightAround, lightOf, skyAround, type Light } from './light.ts';
export { type BrickBot, type Cell, type Done, type Failure, done, failed, REACH, sleep } from './types.ts';
export { type Part } from './entities.ts';

export const goTo = traced('go_to', move.goTo);
export const breakBlock = traced('break', blocks.breakBlock);
export const placeBlock = traced('place', blocks.placeBlock);
export { clicksTo, settable, unlike } from './orientation.ts';
export const useOnBlock = traced('use_on_block', blocks.useOnBlock);
export const activateBlock = traced('activate', blocks.activateBlock);
export const enchant = traced('enchant', blocks.enchant);
export const combine = traced('combine', blocks.combine);
export const brew = traced('brew', blocks.brew);
export const attack = traced('attack', entities.attack);
export const useOnEntity = traced('use_on_entity', entities.useOnEntity);
export const trade = traced('trade', entities.trade);
export const hold = traced('hold', items.hold);
export const useItem = traced('use_item', items.useItem);
export const transform = traced('transform', items.transform);
export const moveItems = traced('move_items', items.moveItems);
export const toss = traced('toss', items.toss);
export const pickUp = traced('pick_up', items.pickUp);
export const wait = traced('wait', senses.wait);
export const write = traced('write', senses.write);
export const row = traced('row', rowing.row);
export const ride = traced('ride', riding.ride);
export const fly = traced('fly', flying.fly);
export { TREE } from './wayback.ts';
