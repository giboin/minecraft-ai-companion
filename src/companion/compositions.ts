// Compositions: bricks strung together into the gestures the engine asks for (mine a vein,
// hunt, dig a gallery, explore, build a list of cells, guard). A composition walks to its
// target, picks the tool, tries again, and knows when to stop: everything a brick does not do.
//
// The newer ones are written with the bricks of ./bricks. The older ones still lean on the
// skill library Mindcraft came with (path-finding with door opening, the block-collecting
// plugin, its combat loop); they follow its conventions: stop as soon as
// `bot.interrupt_code` is set, and report through `skills.log`.
//
// Each kind of gesture lives in its own module under ./compositions; this file gathers their
// public face so that callers import one place.
export type { CompanionBot } from './compositions/shared.ts';
export { CHEST_RANGE, SCAN_RANGE, STATION_RANGE, blockInRange, containersInRange, containersNear, nearestInSight, nearestOfEach, workable } from './compositions/shared.ts';
export * from './compositions/mine.ts';
export * from './compositions/dig.ts';
export * from './compositions/build.ts';
export * from './compositions/hunt.ts';
export { throughGateway } from './compositions/gateway.ts';
export { biomeNear, explore, inLineOfSight, restartSpiral } from './compositions/explore.ts';
export * from './compositions/hand.ts';
export * from './compositions/shelter.ts';
export * from './compositions/tunnel.ts';
export * from './compositions/guard_store.ts';
export * from './compositions/farm.ts';
export * from './compositions/sail.ts';
export { gallop, getOff, isOwn, keepMounts, loadPack, ownMounts, packsInSight, tame, type MountStore } from './compositions/ride.ts';
export { isSitting, orderPets, ownPets, shoulderParrots } from './compositions/pet.ts';
export { watchFireballs } from './compositions/deflect.ts';
export { watchBreath } from './compositions/breath.ts';
export { watchFalls } from './compositions/fall.ts';
export { climbDown } from './compositions/pillar.ts';
export { levitating, watchLevitation } from './compositions/levitation.ts';
export { landingNear, soar, watchGlide } from './compositions/glide.ts';
export { cross, fillFrame, reachDeep } from './compositions/portal.ts';
export { topple } from './compositions/topple.ts';
export { summon } from './compositions/summon.ts';
export { raid } from './compositions/raid.ts';
export { omenOn, trial } from './compositions/trial.ts';
export { bottleBreath } from './compositions/bottle.ts';
export { loose } from './compositions/loose.ts';
export { fish } from './compositions/fish.ts';
export { ashore } from './compositions/wade.ts';
export { barter } from './compositions/barter.ts';
export { sightEye } from './compositions/eye.ts';
export { darkCells, ownTorches, quell, unlight } from './compositions/spawner.ts';
export { bedSpot, goToBed, sleepers } from './compositions/bed.ts';
export { findCover, mendInCover, takeCover } from './compositions/cover.ts';
export { watchMissiles } from './compositions/shield.ts';
export { fight } from './compositions/fight.ts';
export { LYING_RANGE, droppedItem, gather, lyingAround } from './compositions/gather.ts';
export { slay } from './compositions/slay.ts';
export { enchant, libraryNearby, shelvesRound, tableNearby } from './compositions/enchant.ts';
export { anvil, grindstone } from './compositions/anvil.ts';
export { brew } from './compositions/brew.ts';
export { smith } from './compositions/smith.ts';
export { grind } from './compositions/grind.ts';
export { canShoot } from './compositions/archery.ts';
export { drinkFireResistance, fireResistance, watchDives } from './compositions/potion.ts';
export { dimensionOf } from './compositions/shared.ts';
export { keepSightings } from './compositions/sightings.ts';
