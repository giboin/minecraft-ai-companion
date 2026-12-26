// A world with nothing in it, to check a pattern without the game: empty bags, nothing in
// sight, nobody around. Enough to ask "is there any way at all to do this?", which is all
// the checker asks; what is really around is only known when the pattern is called.
import { cropKind } from '../crops.ts';
import type { WorldView } from '../types.ts';

const nothing = { has: () => false };
// "Is there any way at all": what grows can be harvested somewhere, some day.
const fields = { has: (kind: string) => cropKind(kind)?.stage === 'ripe' };

export const BLANK_WORLD: WorldView = {
    inventory: () => ({}),
    worn: () => ({}),
    light: () => 15,
    surroundings: () => ({ nearbyBlocks: fields, stations: nothing, nearbyMobs: nothing }),
    position: () => ({ x: 0, y: 64, z: 0 }),
    distanceToPlayer: () => null,
    playerPosition: () => null,
    // "Is there any way at all": the player can always show a block; one struck just now, in front.
    struck: () => ({ at: { x: 0, y: 63, z: 3 }, facing: 'north', ago: 0 }),
    nearestBlock: () => null,
    endFrames: () => [],
    spawners: () => [],
    // "Is there any way at all": there are animals somewhere.
    creatures: () => ({ adults: 2, young: 0 }),
    hostiles: () => 0,
    nicheNear: () => false,
    fireResistance: () => 'none',
    coverNear: () => false,
    threats: () => [],
    chestNearby: () => false,
    lying: () => ({}),
    containersAround: () => [],
    vitals: () => ({ health: 20, food: 20, air: 20, night: false }),
    facing: () => 'north',
    blockAt: () => 'air',
    openSpace: () => [],
    solidCount: () => 0,
    lightAt: () => 15,
    whereabouts: () => ({ dimension: 'overworld', biome: null }),
    biomeNear: () => null,
    charted: () => null,
};
