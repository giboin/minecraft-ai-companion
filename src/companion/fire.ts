// How near lava or fire a block that burns catches: the `kindling` rule refuses to put one down
// within this reach, and the engine does not choose a spot for a station within it. One figure for
// both, so that the engine never picks a spot the rule then refuses.

/** Across, and from below the block to above it: flames rise. */
export const FIRE_REACH = { across: 2, above: 3, below: 1 } as const;
