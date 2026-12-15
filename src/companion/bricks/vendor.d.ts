// What the libraries do have at run time but leave out of their type declarations. Declared
// here once, so that the code using them stays typed instead of casting at each use.
import 'mineflayer-pathfinder';
import 'mineflayer';
import 'prismarine-entity';

declare module 'mineflayer-pathfinder' {
    interface Movements {
        /** Cost of a step through water or lava; 1 by default. */
        liquidCost: number;
        /** Added to a move that ends with the head under water (our patch of the path-finder); 3 by default. */
        submergedCost: number;
    }
}

declare module 'prismarine-entity' {
    interface Entity {
        /** Set by mineflayer's physics for the bot's own entity. */
        isInWater?: boolean;
    }
}

declare module 'mineflayer' {
    interface Bot {
        /** What the bot sits in (a boat, a horse), or null. */
        vehicle: import('prismarine-entity').Entity | null;
        /**
         * How fast a look that must be there turns, in radians a second (our patch of mineflayer: a wide turn is made over a
         * few ticks and waited for); 0 jumps round at once.
         */
        turnSpeed: number;
        /** A look there in the next tick whatever the turn, for a reflex that aims as its target moves. */
        lookNow(yaw: number, pitch: number): Promise<void>;
        lookAtNow(point: import('vec3').Vec3): Promise<void>;
    }
}
