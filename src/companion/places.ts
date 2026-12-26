// The places the bot knows, as a player would: not a list of coordinates, but things that mean
// something (a bed, a chest, a field, a portal, a spot someone named), and the sites they make
// when they stand together (a base, a farm). Pure: the landmarks come from memory, the sites are
// worked out again whenever they are asked for, so that they follow what is built.
//
// Everything that decides what a block or a group means is a table below: a new kind of landmark
// or of site is one line, never a new branch in the code.
import { CROPS, fieldWord } from './crops.ts';
import type { BlockName, Landmark, Position, Whereabouts } from './types.ts';

// ---- tables -----------------------------------------------------------------------

/** What a block the bot put down means to a player. A block that is not here means nothing on its own. */
const LANDMARK_BLOCKS: readonly { readonly kind: string; readonly match: (block: BlockName) => boolean }[] = [
    { kind: 'bed', match: block => block.endsWith('_bed') },
    { kind: 'chest', match: block => block === 'chest' || block === 'trapped_chest' || block === 'barrel' },
    { kind: 'furnace', match: block => block === 'furnace' || block === 'blast_furnace' || block === 'smoker' },
    { kind: 'crafting_table', match: block => block === 'crafting_table' },
    { kind: 'nether_portal', match: block => block === 'nether_portal' },
    { kind: 'end_portal', match: block => block === 'end_portal' },
    { kind: 'field', match: block => CROPS.some(crop => crop.block === block) },
    // A gate is what the bot puts in a fence: where there is one, animals are kept.
    { kind: 'pen', match: block => block.endsWith('_fence_gate') },
];

/** A landmark only the player can tell: a spot where mobs come down to be killed for their experience. */
export const XP_FARM = 'xp_farm';
const WORLDS = ['overworld', 'the_nether', 'the_end'] as const;

/** The xp farms known in every world, where the bot stands to strike at each. */
export function xpFarms(known: ((kind: string, dimension: string) => readonly Position[]) | undefined): { at: Position; dimension: string }[] {
    return WORLDS.flatMap(dimension => (known?.(XP_FARM, dimension) ?? []).map(at => ({ at, dimension })));
}

/**
 * What a group of landmarks is, the first line that fits winning. Each inner list is "one of
 * these"; a line fits when the group holds one of each of its lists.
 */
const SITE_KINDS: readonly { readonly kind: string; readonly needs: readonly (readonly string[])[] }[] = [
    { kind: 'base', needs: [['bed', 'shelter'], ['chest', 'furnace', 'crafting_table']] },
    { kind: 'farm', needs: [['field', 'pen']] },
    { kind: 'portal', needs: [['nether_portal', 'end_portal']] },
    { kind: 'camp', needs: [['bed', 'shelter']] },
    { kind: XP_FARM, needs: [[XP_FARM]] },
    { kind: 'storage', needs: [['chest']] },
    { kind: 'workshop', needs: [['crafting_table', 'furnace']] },
];
/** A group with nothing of the table: spots that were named, and nothing built. */
const PLAIN_SITE = 'spot';

/**
 * The words a player uses for a kind of site or of landmark, in the languages the bot is spoken
 * to in. A player rarely calls a place by the same name twice: "the base", "home", "la maison"
 * are the same place when there is one base. A word may mean several kinds: "home" is a camp
 * as long as there is no base.
 */
const PLACE_WORDS: readonly { readonly words: readonly string[]; readonly kinds: readonly string[] }[] = [
    { words: ['base', 'home', 'house', 'maison', 'hq', 'chez'], kinds: ['base', 'camp'] },
    { words: ['camp', 'campement', 'shelter', 'abri', 'cabane', 'hut'], kinds: ['camp', 'base', 'shelter'] },
    { words: ['farm', 'ferme', 'ranch'], kinds: ['farm'] },
    { words: ['portal', 'portail', 'nether'], kinds: ['portal', 'nether_portal'] },
    { words: ['stronghold', 'fort'], kinds: ['end_portal'] },
    { words: ['storage', 'stockage', 'entrepot', 'warehouse'], kinds: ['storage', 'chest'] },
    { words: ['workshop', 'atelier', 'forge'], kinds: ['workshop'] },
    { words: ['bed', 'lit'], kinds: ['bed'] },
    { words: ['chest', 'chests', 'coffre', 'coffres'], kinds: ['chest'] },
    { words: ['furnace', 'four', 'fourneau'], kinds: ['furnace'] },
    { words: ['crafting', 'workbench', 'etabli'], kinds: ['crafting_table'] },
    { words: ['field', 'fields', 'champ', 'champs', 'crops', 'cultures', 'potager', 'garden'], kinds: ['field'] },
    { words: ['pen', 'enclos', 'paddock', 'corral'], kinds: ['pen'] },
    { words: ['xp', 'experience', 'exp', 'grinder'], kinds: [XP_FARM] },
];
/**
 * The words for where the bot last died: not a landmark (nothing stands there, and it is no site to list), but a spot a player
 * sends a friend back to ("go back where you died", "retourne où tu es mort").
 */
const DEATH_WORDS = new Set(['death', 'died', 'die', 'dead', 'grave', 'tomb', 'corpse', 'mort', 'morte', 'mourir', 'tombe', 'cadavre', 'deces']);

/** Does this name mean the spot where the bot last died? */
export function meansDeathSpot(name: string): boolean {
    return name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z]+/)
        .some(word => DEATH_WORDS.has(word));
}

/** Words that say nothing about which place is meant. */
const FILLER_WORDS = new Set(['the', 'my', 'our', 'your', 'a', 'to', 'at', 'la', 'le', 'les', 'l', 'ma', 'mon', 'mes', 'notre', 'nos', 'ta', 'ton', 'de', 'du', 'des', 'd', 'old', 'new']);

// ---- landmarks ----------------------------------------------------------------------

/** The kind of landmark a block put down makes, null when it makes none. */
export function landmarkKindOf(block: BlockName): string | null {
    return LANDMARK_BLOCKS.find(entry => entry.match(block))?.kind ?? null;
}

/** Two landmarks of a kind this close together are one: the two halves of a double chest, a field sown again. */
export const SAME_LANDMARK = 4;

// ---- sites --------------------------------------------------------------------------

/** Landmarks this close to one another, across, belong to one site. */
const LINK = 24;
/** And this close in height: a cellar under a house is the house, a mine far below is not. */
const LINK_HEIGHT = 24;
/** How far beyond its outermost landmark the bot still counts as being at a site. */
const SITE_MARGIN = 8;

export interface Site extends Whereabouts {
    /** "<kind>@<id of its first landmark>": what the model writes to name it when the player gave it no name. */
    readonly key: string;
    readonly kind: string;
    /** The names the player gave to spots of it: each one names the whole site. */
    readonly names: readonly string[];
    readonly landmarks: readonly Landmark[];
    /** A real spot to go to: the landmark nearest the middle of the site. */
    readonly at: Position;
    /** From the middle to the outermost landmark, plus a margin. */
    readonly radius: number;
}

const across = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.z - b.z);
const linked = (a: Landmark, b: Landmark) => a.dimension === b.dimension && across(a.at, b.at) <= LINK && Math.abs(a.at.y - b.at.y) <= LINK_HEIGHT;

function kindOfGroup(landmarks: readonly Landmark[]): string {
    const kinds = new Set(landmarks.map(landmark => landmark.kind));
    return SITE_KINDS.find(entry => entry.needs.every(oneOf => oneOf.some(kind => kinds.has(kind))))?.kind ?? PLAIN_SITE;
}

/** The sites the landmarks make: those within reach of one another, one hop after the other, are one site. */
export function sitesOf(landmarks: readonly Landmark[]): Site[] {
    const groups: Landmark[][] = [];
    for (const landmark of landmarks) {
        const touching = groups.filter(group => group.some(member => linked(member, landmark)));
        const merged = [...touching.flat(), landmark];
        for (const group of touching) groups.splice(groups.indexOf(group), 1);
        groups.push(merged);
    }
    return groups.map(group => {
        // The oldest landmark gives the site its key, which so stays the same as the site grows.
        const members = [...group].sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
        const first = members[0]!;
        const middle = {
            x: members.reduce((sum, member) => sum + member.at.x, 0) / members.length,
            y: members.reduce((sum, member) => sum + member.at.y, 0) / members.length,
            z: members.reduce((sum, member) => sum + member.at.z, 0) / members.length,
        };
        const central = members.reduce((best, member) => (across(member.at, middle) < across(best.at, middle) ? member : best));
        const kind = kindOfGroup(members);
        const biomes = members.map(member => member.biome).filter((biome): biome is string => biome !== null);
        return {
            key: `${kind}@${first.id}`,
            kind,
            names: members.filter(member => member.source === 'player' && member.name).map(member => member.name!),
            landmarks: members,
            at: central.at,
            radius: Math.max(...members.map(member => across(member.at, middle))) + SITE_MARGIN,
            dimension: first.dimension,
            biome: mostCommon(biomes),
        };
    });
}

function mostCommon(values: readonly string[]): string | null {
    const counts = new Map<string, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The site a position is in, if any. */
export function siteAt(sites: readonly Site[], position: Position, where: Whereabouts): Site | undefined {
    return sites.find(site => site.dimension === where.dimension && across(site.at, position) <= site.radius);
}

/** The landmark of a site with this key, whatever kind the site has become since the key was written. */
export function siteByKey(sites: readonly Site[], key: string): Site | undefined {
    const at = key.lastIndexOf('@');
    if (at < 0) return undefined;
    const anchor = key.slice(at + 1);
    return sites.find(site => site.landmarks.some(landmark => landmark.id === anchor));
}

// ---- what the model is told ---------------------------------------------------------

/** How the model names a site: the first name the player gave it, its key otherwise. */
export const siteLabel = (site: Site) => site.names[0] ?? site.key;
const landmarkLabel = (landmark: Landmark) => landmark.name ?? landmark.id;

function contents(site: Site): string {
    const counts = new Map<string, number>();
    for (const landmark of site.landmarks) {
        if (landmark.kind === 'mark') continue;
        const label = landmark.detail ? `${fieldWord(landmark.detail)} ${landmark.kind}` : landmark.kind.replaceAll('_', ' ');
        counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].map(([label, count]) => (count > 1 ? `${count} ${label}` : label)).join(', ');
}

function describe(site: Site, from: Position | null, where: Whereabouts): string {
    const what = [site.kind === PLAIN_SITE ? 'a spot' : `a ${site.kind}`, site.biome ? `in ${site.biome.replaceAll('_', ' ')}` : ''].filter(Boolean).join(' ');
    const holding = contents(site);
    const far =
        site.dimension !== where.dimension
            ? `, in ${site.dimension.replaceAll('_', ' ')}`
            : from
              ? `, ${Math.round(across(site.at, from))} blocks away`
              : '';
    const aka = site.names.length > 1 ? `, also called ${site.names.slice(1).join(', ')}` : '';
    return `${siteLabel(site)} (${what}${holding ? `: ${holding}` : ''}${aka}${far})`;
}

/**
 * The places as the model sees them. A site far away is one line; the site the bot stands in is
 * spelled out spot by spot, since that is where the player says "by the chest", "next to the bed".
 */
export function placesView(sites: readonly Site[], position: Position, where: Whereabouts): { readonly far: readonly string[]; readonly here: string | null } {
    const current = siteAt(sites, position, where);
    const far = sites.filter(site => site !== current).map(site => describe(site, null, where));
    if (!current) return { far, here: null };
    const spots = current.landmarks.map(landmark => (landmark.kind === 'mark' ? landmarkLabel(landmark) : `${landmarkLabel(landmark)} (${landmark.detail ? fieldWord(landmark.detail) : landmark.kind.replaceAll('_', ' ')})`));
    return { far, here: `${describe(current, null, where)}. Its spots: ${spots.join(', ')}` };
}

// ---- finding the place a word means -------------------------------------------------

export type PlaceFound =
    | { readonly kind: 'one'; readonly key: string; readonly dimension: string }
    | { readonly kind: 'many'; readonly candidates: readonly string[] }
    | { readonly kind: 'none'; readonly known: readonly string[] };

export const placeKey = (name: string) => name.trim().toLowerCase().replace(/[\s-]+/g, '_');
const words = (name: string) =>
    placeKey(name)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .split(/[_'.]+/)
        .filter(word => word.length > 0 && !FILLER_WORDS.has(word));

/**
 * The place a player means by a word. An exact name, a landmark or a site key first; then a word
 * for a kind of place ("home" for the one base); then a name sharing a word with it. When that
 * leaves several, the ones of the site the bot stands in win; otherwise the player has to say.
 */
export function findPlace(name: string, sites: readonly Site[], position: Position, where: Whereabouts): PlaceFound {
    const wanted = placeKey(name);
    const one = (key: string, dimension: string): PlaceFound => ({ kind: 'one', key, dimension });
    for (const site of sites) {
        if (site.key === wanted || site.names.includes(wanted)) return one(siteLabel(site), site.dimension);
        const landmark = site.landmarks.find(member => member.id === wanted || member.name === wanted);
        if (landmark) return one(landmarkLabel(landmark), site.dimension);
    }
    const said = words(name);
    const kinds = new Set(PLACE_WORDS.filter(entry => entry.words.some(word => said.includes(word))).flatMap(entry => entry.kinds));
    type Candidate = { readonly key: string; readonly site: Site; readonly at: Position; readonly label: string };
    const candidates: Candidate[] = [];
    for (const site of sites) {
        const named = site.names.some(siteName => words(siteName).some(word => said.includes(word)));
        if (kinds.has(site.kind) || named) candidates.push({ key: siteLabel(site), site, at: site.at, label: describe(site, position, where) });
        else {
            for (const landmark of site.landmarks.filter(member => kinds.has(member.kind))) {
                candidates.push({ key: landmarkLabel(landmark), site, at: landmark.at, label: `${landmarkLabel(landmark)} (the ${landmark.detail ? fieldWord(landmark.detail) : landmark.kind.replaceAll('_', ' ')} of ${describe(site, position, where)})` });
            }
        }
    }
    if (candidates.length === 1) return one(candidates[0]!.key, candidates[0]!.site.dimension);
    if (candidates.length > 1) {
        // "The chest" in a base with one chest is that chest, whatever other chests are known elsewhere.
        const current = siteAt(sites, position, where);
        const local = candidates.filter(candidate => candidate.site === current);
        if (local.length > 0) {
            const nearest = local.reduce((best, candidate) => (across(candidate.at, position) < across(best.at, position) ? candidate : best));
            return one(nearest.key, nearest.site.dimension);
        }
        const byDistance = [...candidates].sort((a, b) => distanceFrom(a.at, a.site, position, where) - distanceFrom(b.at, b.site, position, where));
        return { kind: 'many', candidates: byDistance.map(candidate => candidate.label) };
    }
    return { kind: 'none', known: sites.map(site => describe(site, position, where)) };
}

const distanceFrom = (at: Position, site: Site, position: Position, where: Whereabouts) => (site.dimension === where.dimension ? across(at, position) : Infinity);
