import { Vec3 } from 'vec3';

// What the game itself can say of the view the camera is about to show: rays cast across the field of view hit blocks whose
// names the engine knows, and the mobs in front of the bot are listed. It gives a vision model the names, so that it describes
// how things look instead of guessing what they are. Nothing here reads the image.

interface ViewBlock {
    readonly name: string;
    readonly position: Vec3;
}
interface ViewEntity {
    readonly name?: string;
    readonly type?: string;
    readonly position: Vec3;
}
export interface ViewBot {
    readonly entity: { readonly position: Vec3; readonly yaw: number; readonly pitch: number; readonly height: number };
    readonly world: { raycast(from: Vec3, direction: Vec3, range: number): ViewBlock | null };
    readonly entities: Record<string, ViewEntity>;
}

/** Half the field of view the camera draws, in radians: vertical 75 degrees, on an 800 by 512 picture. */
const HALF_VERTICAL = (37.5 * Math.PI) / 180;
const HALF_HORIZONTAL = Math.atan(Math.tan(HALF_VERTICAL) * (800 / 512));
const COLUMNS = 15;
const ROWS = 9;
const RANGE = 48;
const SHOWN = 8;
const NOT_WORTH_SAYING = new Set(['air', 'cave_air', 'void_air']);

function direction(yaw: number, pitch: number): Vec3 {
    return new Vec3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
}

/** Where `at` lies in the view, as a word: the angle to the heading, left and right as the player sees them. */
function side(bot: ViewBot, at: Vec3): string {
    const dx = at.x - bot.entity.position.x;
    const dz = at.z - bot.entity.position.z;
    // Mineflayer's yaw is zero facing north (-z) and grows counter-clockwise: the heading minus the bearing is positive to the left.
    let angle = bot.entity.yaw - Math.atan2(-dx, -dz);
    angle = Math.atan2(Math.sin(angle), Math.cos(angle));
    return Math.abs(angle) < 0.25 ? 'ahead' : angle > 0 ? 'on the left' : 'on the right';
}

/** The lines of facts about what is in view, nearest first. Empty when the sky is all there is. */
export function describeView(bot: ViewBot): string[] {
    const eye = new Vec3(bot.entity.position.x, bot.entity.position.y + bot.entity.height, bot.entity.position.z);
    const hits = new Map<string, { nearest: number; count: number }>();
    for (let row = 0; row < ROWS; row++) {
        for (let column = 0; column < COLUMNS; column++) {
            const pitch = bot.entity.pitch + HALF_VERTICAL * (1 - (2 * row) / (ROWS - 1));
            const yaw = bot.entity.yaw + HALF_HORIZONTAL * (1 - (2 * column) / (COLUMNS - 1));
            const block = bot.world.raycast(eye, direction(yaw, pitch), RANGE);
            if (!block || NOT_WORTH_SAYING.has(block.name)) continue;
            const distance = eye.distanceTo(block.position.offset(0.5, 0.5, 0.5));
            const seen = hits.get(block.name);
            if (seen) {
                seen.count++;
                seen.nearest = Math.min(seen.nearest, distance);
            } else hits.set(block.name, { nearest: distance, count: 1 });
        }
    }
    const lines: string[] = [];
    // Rare things first: a crafting table must not drown under the grass that fills most of the picture.
    const blocks = [...hits.entries()].sort((a, b) => a[1].count - b[1].count || a[1].nearest - b[1].nearest).slice(0, SHOWN);
    if (blocks.length > 0) lines.push(`Blocks in view: ${blocks.map(([name, seen]) => `${name} (${Math.round(seen.nearest)} m)`).join(', ')}.`);
    const mobs = Object.values(bot.entities)
        .filter(entity => entity.position !== bot.entity.position && entity.name !== undefined && entity.name !== 'item')
        .map(entity => ({ entity, distance: eye.distanceTo(entity.position) }))
        .filter(({ entity, distance }) => {
            if (distance > RANGE || distance < 0.5) return false;
            const heading = direction(bot.entity.yaw, bot.entity.pitch);
            const toward = entity.position.offset(0, 1, 0).minus(eye).normalize();
            return heading.dot(toward) > Math.cos(HALF_HORIZONTAL);
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, SHOWN);
    if (mobs.length > 0) lines.push(`Creatures in view: ${mobs.map(({ entity, distance }) => `${entity.name} (${Math.round(distance)} m, ${side(bot, entity.position)})`).join(', ')}.`);
    return lines;
}
