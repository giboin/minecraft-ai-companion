// A thin door to cubiomes: its structures (Generator, StructureConfig, Pos) stay on this side, and
// what Rust sees is numbers. One world at a time: `shim_init` gives the seed and the version.
#include "finders.h"
#include "generator.h"
#include "util.h"
#include "rng.h"
#include "terrainnoise.h"
#include "carver.h"
#include <stdlib.h>
#include <string.h>

/* Defined in finders.c of cubiomes, declared in none of its headers. */
uint64_t getPopulationSeed(int mc, uint64_t ws, int x, int z);

static Generator g;
static int g_mc = MC_NEWEST;
static uint64_t g_seed = 0;
/* The dimension the generator is applied to; applying the seed again is slow, so it is done on a change only. */
static int g_dim = 99;
static SurfaceNoise g_end_noise;
static int g_end_noise_ready = 0;

/* The strongholds of the world, worked out once: each asks for a search of the biomes around. */
#define STRONGHOLDS 128
static Pos g_strongholds[STRONGHOLDS];
static int g_stronghold_count = -1;

static void use_dim(int dim)
{
    if (g_dim != dim) {
        applySeed(&g, dim, g_seed);
        g_dim = dim;
    }
}

typedef struct { const char *name; int type; } Kind;
/* The structures a player asks for, by the names the game gives them. */
static const Kind KINDS[] = {
    {"village", Village},
    {"desert_pyramid", Desert_Pyramid},
    {"jungle_temple", Jungle_Temple},
    {"swamp_hut", Swamp_Hut},
    {"igloo", Igloo},
    {"pillager_outpost", Outpost},
    {"ocean_monument", Monument},
    {"woodland_mansion", Mansion},
    {"ruined_portal", Ruined_Portal},
    {"shipwreck", Shipwreck},
    {"ocean_ruin", Ocean_Ruin},
    {"buried_treasure", Treasure},
    {"mineshaft", Mineshaft},
    {"ancient_city", Ancient_City},
    {"trail_ruins", Trail_Ruins},
    {"trial_chambers", Trial_Chambers},
    {"nether_fortress", Fortress},
    {"bastion_remnant", Bastion},
    {"end_city", End_City},
    {"abandoned_camp", Abandoned_Camp},
};
#define KIND_COUNT ((int)(sizeof(KINDS) / sizeof(KINDS[0])))

/* The version of the library for a version of the game; -1 below the oldest it knows, the newest above the newest. */
int shim_version(int major, int minor, int patch)
{
    if (major == 26) return minor <= 1 ? MC_26_1 : minor == 2 ? MC_26_2 : MC_26_3;
    if (major != 1) return MC_NEWEST;
    if (minor < 16) return -1;
    switch (minor) {
    case 16: return patch >= 2 ? MC_1_16_5 : MC_1_16_1;
    case 17: return MC_1_17_1;
    case 18: return MC_1_18_2;
    case 19: return patch >= 3 ? MC_1_19_4 : MC_1_19_2;
    case 20: return MC_1_20_6;
    case 21: return patch >= 11 ? MC_1_21_11 : patch >= 9 ? MC_1_21_9 : patch >= 6 ? MC_1_21_6 : patch == 5 ? MC_1_21_5 : patch == 4 ? MC_1_21_WD : patch >= 2 ? MC_1_21_3 : MC_1_21_1;
    default: return MC_NEWEST;
    }
}

static void terrain_reset(void);

void shim_init(int mc, unsigned int seed_lo, unsigned int seed_hi)
{
    g_mc = mc;
    g_seed = ((uint64_t)seed_hi << 32) | seed_lo;
    g_dim = 99;
    g_end_noise_ready = 0;
    g_stronghold_count = -1;
    terrain_reset();
    setupGenerator(&g, mc, 0);
}

/* Is this chunk one where slimes spawn underground? Needs no world: the seed is given each time. */
int shim_slime(unsigned int seed_lo, unsigned int seed_hi, int chunk_x, int chunk_z)
{
    return isSlimeChunk(((uint64_t)seed_hi << 32) | seed_lo, chunk_x, chunk_z);
}

/* The kinds of the table, and one more that is not a region's attempt: the strongholds, which come in rings. */
int shim_kind_count(void) { return KIND_COUNT + 1; }

int shim_kind_is_stronghold(int index) { return index == KIND_COUNT; }

const char *shim_kind_name(int index)
{
    if (index == KIND_COUNT) return "stronghold";
    return index >= 0 && index < KIND_COUNT ? KINDS[index].name : 0;
}

/* The dimension a kind is in (-1 nether, 0 overworld, 1 end); 99 when the version of the game has no such structure. */
int shim_kind_dim(int index)
{
    StructureConfig sc;
    if (index == KIND_COUNT) return DIM_OVERWORLD;
    if (index < 0 || index >= KIND_COUNT || !getStructureConfig(KINDS[index].type, g_mc, &sc)) return 99;
    return sc.dim;
}

/* How the game places a kind: salt, spacing in chunks, and how far in a region the attempt can fall (spacing minus separation). 0 when this version has no such structure. */
int shim_kind_config(int index, int *out)
{
    StructureConfig sc;
    if (index < 0 || index >= KIND_COUNT || !getStructureConfig(KINDS[index].type, g_mc, &sc)) return 0;
    out[0] = sc.salt;
    out[1] = sc.regionSize;
    out[2] = sc.chunkRange;
    out[3] = (int)(sc.rarity * 1000.0f + 0.5f);
    return 1;
}

/* Side of the regions that hold one attempt each, in blocks; 0 when the structure does not exist in this version. */
int shim_region_blocks(int index)
{
    StructureConfig sc;
    if (index < 0 || index >= KIND_COUNT || !getStructureConfig(KINDS[index].type, g_mc, &sc)) return 0;
    return sc.regionSize * 16;
}

/* Where the attempt of region (rx, rz) is: out gets x and z, the return is zero when there is none. */
int shim_pos(int index, int rx, int rz, int *out)
{
    Pos p;
    if (index < 0 || index >= KIND_COUNT) return 0;
    if (!getStructurePos(KINDS[index].type, g_mc, g_seed, rx, rz, &p)) return 0;
    out[0] = p.x;
    out[1] = p.z;
    return 1;
}

/* Does the biome there let the structure generate? */
int shim_viable(int index, int x, int z)
{
    StructureConfig sc;
    if (index < 0 || index >= KIND_COUNT || !getStructureConfig(KINDS[index].type, g_mc, &sc)) return 0;
    use_dim(sc.dim);
    if (!isViableStructurePos(KINDS[index].type, &g, x, z, 0)) return 0;
    /* What the biome does not tell: an end city needs a surface high enough, and some structures a sufficiently high ground. */
    if (KINDS[index].type == End_City) {
        if (!g_end_noise_ready) {
            initSurfaceNoise(&g_end_noise, DIM_END, g_seed);
            g_end_noise_ready = 1;
        }
        return isViableEndCityTerrain(&g, &g_end_noise, x, z);
    }
    return isViableStructureTerrain(KINDS[index].type, &g, x, z);
}

/*
 * The attempts of the two monster room features in a chunk: where the game draws a room's centre, ten
 * tries high up and four deep down. Only the first of each is exact: the game places a room, or
 * finds the terrain unfit, before it draws the next, and a room placed draws a lot more. These are the
 * attempts as they come when every one before failed on its way in, which is what a room that does not fit
 * costs: two draws of its size. Salts are step 3 (the underground structures) of the order the game sorts
 * its features in, which for the overworld of 26.x is fossil_upper, fossil_lower, monster_room, monster_room_deep.
 * Out gets x, y, z, 1 for the deep ones, and the two half sizes of the room (2 or 3) that the game draws
 * next, per attempt: six ints; the return is how many attempts.
 */
#define SALT_MONSTER_ROOM 30002
#define SALT_MONSTER_ROOM_DEEP 30003
int shim_dungeon_attempts(int chunk_x, int chunk_z, int *out, int max)
{
    uint64_t population = getPopulationSeed(g_mc, g_seed, chunk_x * 16, chunk_z * 16);
    int n = 0;
    for (int deep = 0; deep < 2; deep++) {
        Xoroshiro xr;
        int count = deep ? 4 : 10;
        int low = deep ? -58 : 0;
        int high = deep ? -1 : 319;
        xSetSeed(&xr, population + (deep ? SALT_MONSTER_ROOM_DEEP : SALT_MONSTER_ROOM));
        for (int i = 0; i < count && n < max; i++) {
            out[n * 6 + 0] = chunk_x * 16 + xNextIntJ(&xr, 16);
            out[n * 6 + 2] = chunk_z * 16 + xNextIntJ(&xr, 16);
            out[n * 6 + 1] = low + xNextIntJ(&xr, high - low + 1);
            out[n * 6 + 3] = deep;
            out[n * 6 + 4] = xNextIntJ(&xr, 2) + 2;
            out[n * 6 + 5] = xNextIntJ(&xr, 2) + 2;
            n++;
        }
    }
    return n;
}

/*
 * The terrain of the overworld as the seed makes it, before the caves a carver cuts and the water an
 * aquifer holds: a block is solid where the density function is above nothing, and every other is taken
 * for air. Chunks are worked out once and kept a while, a room reaching at most four blocks across.
 */
#define TERRAIN_HEIGHT 384
#define TERRAIN_MIN_Y (-64)
#define TERRAIN_CACHE 16
typedef struct { int chunk_x, chunk_z, valid; uint8_t (*blocks)[TERRAIN_HEIGHT]; uint8_t *carved; } TerrainChunk;
#define CARVED_BYTES (256 * TERRAIN_HEIGHT / 8)
static TerrainNoise g_terrain;
static int g_terrain_ready = 0;
static TerrainChunk g_chunks[TERRAIN_CACHE];
static int g_chunk_next = 0;

static void terrain_reset(void)
{
    int i;
    g_terrain_ready = 0;
    for (i = 0; i < TERRAIN_CACHE; i++) g_chunks[i].valid = 0;
}

static int floor_div16(int v) { return v >= 0 ? v / 16 : -((-v + 15) / 16); }

/*
 * What the carvers of the game cut out of a chunk before anything is built on it: the caves, the deep
 * caves and the canyons that start within eight chunks of it. Where they reach is the seed's, whatever
 * is there to carve: what the game refuses to cut (water, an aquifer, some blocks) is not told here.
 */
static void carve_chunk(uint8_t *carved, int cx, int cz)
{
    int biomes[17][17], i, j;
    Pos3List poses;
    CaveCarverConfig cave;
    CanyonCarverConfig canyon;
    int types[2] = { CAVE_CARVER, CAVE_EXTRA_UNDERGROUND_CARVER };
    memset(carved, 0, CARVED_BYTES);
    for (i = 0; i < 17; i++) for (j = 0; j < 17; j++) biomes[i][j] = -1;
    createPos3List(&poses, 4096);
    for (i = 0; i < 3; i++) {
        poses.size = 0;
        if (i < 2) {
            if (!getCaveCarverConfig(types[i], g_mc, -1, &cave)) continue;
            carveCave(g_seed, g_mc, cx, cz, cave, types[i], biomes, &poses);
        } else {
            if (!getCanyonCarverConfig(CANYON_CARVER, g_mc, &canyon)) continue;
            carveCanyon(g_seed, g_mc, cx, cz, canyon, CANYON_CARVER, biomes, &poses);
        }
        for (j = 0; j < poses.size; j++) {
            int y = poses.pos3s[j].y - TERRAIN_MIN_Y;
            int bit = (poses.pos3s[j].x & 15) | ((poses.pos3s[j].z & 15) << 4) | (y << 8);
            if (y >= 0 && y < TERRAIN_HEIGHT) carved[bit >> 3] |= 1 << (bit & 7);
        }
    }
    freePos3List(&poses);
}

static uint8_t (*terrain_chunk(int cx, int cz))[TERRAIN_HEIGHT]
{
    int i;
    if (!g_terrain_ready) {
        /* A world given after another one starts from nothing: the splines are pushed on a stack that setting up never empties. */
        memset(&g_terrain, 0, sizeof g_terrain);
        setupTerrainNoise(&g_terrain, g_mc, 0);
        initTerrainNoise(&g_terrain, g_seed, DIM_OVERWORLD);
        g_terrain_ready = 1;
    }
    for (i = 0; i < TERRAIN_CACHE; i++)
        if (g_chunks[i].valid && g_chunks[i].chunk_x == cx && g_chunks[i].chunk_z == cz) return g_chunks[i].blocks;
    i = g_chunk_next;
    g_chunk_next = (g_chunk_next + 1) % TERRAIN_CACHE;
    if (!g_chunks[i].blocks) {
        g_chunks[i].blocks = malloc(256 * TERRAIN_HEIGHT);
        g_chunks[i].carved = malloc(CARVED_BYTES);
    }
    generateRegion(&g_terrain, cx, cz, 1, 1, (uint8_t (*)[])g_chunks[i].blocks, 0, 48, NULL, 0);
    carve_chunk(g_chunks[i].carved, cx, cz);
    g_chunks[i].chunk_x = cx;
    g_chunks[i].chunk_z = cz;
    g_chunks[i].valid = 1;
    return g_chunks[i].blocks;
}

static int solid_at(int x, int y, int z)
{
    int cx = floor_div16(x), cz = floor_div16(z);
    uint8_t (*blocks)[TERRAIN_HEIGHT];
    if (y < TERRAIN_MIN_Y || y >= TERRAIN_MIN_Y + TERRAIN_HEIGHT) return 0;
    blocks = terrain_chunk(cx, cz);
    {
        int bit = ((x - cx * 16) & 15) | (((z - cz * 16) & 15) << 4) | ((y - TERRAIN_MIN_Y) << 8);
        TerrainChunk *c = &g_chunks[(g_chunk_next + TERRAIN_CACHE - 1) % TERRAIN_CACHE];
        int i;
        /* The chunk just found or made is the one before the next to be replaced, except when it was already kept. */
        for (i = 0; i < TERRAIN_CACHE; i++) if (g_chunks[i].valid && g_chunks[i].blocks == blocks) c = &g_chunks[i];
        if (c->carved[bit >> 3] & (1 << (bit & 7))) return 0;
    }
    return blocks[(x - cx * 16) * 16 + (z - cz * 16)][y - TERRAIN_MIN_Y];
}

/*
 * Would the terrain take a monster room centred here, with these half sizes? The game's own test: a solid floor
 * and a solid ceiling over the whole room, and between one and five places on its wall ring, at the height of
 * the centre, where two blocks one above the other are open.
 */
int shim_dungeon_fits(int x, int y, int z, int half_x, int half_z)
{
    int openings = 0, dx, dy, dz;
    for (dx = -half_x - 1; dx <= half_x + 1; dx++) {
        for (dy = -1; dy <= 4; dy++) {
            for (dz = -half_z - 1; dz <= half_z + 1; dz++) {
                int solid = solid_at(x + dx, y + dy, z + dz);
                if ((dy == -1 || dy == 4) && !solid) return 0;
                if ((dx == -half_x - 1 || dx == half_x + 1 || dz == -half_z - 1 || dz == half_z + 1) && dy == 0 && !solid && !solid_at(x + dx, y + 1, z + dz))
                    openings++;
            }
        }
    }
    return openings >= 1 && openings <= 5;
}

/* Is this block solid by the terrain of the seed? For checking the terrain against the game. */
int shim_solid(int x, int y, int z) { return solid_at(x, y, z); }

/* The biome of a dimension (0 overworld, -1 nether, 1 end) at a block, and its name: what a search heads for, and a check of the generator against the game. */
int shim_biome(int dim, int x, int y, int z)
{
    use_dim(dim);
    return getBiomeAt(&g, 1, x, y, z);
}

const char *shim_biome_name(int id) { return biome2str(g_mc, id); }

/* How many strongholds the world has (128 since 1.9), their places found on the first call. */
int shim_stronghold_count(void)
{
    if (g_stronghold_count < 0) {
        StrongholdIter sh;
        int more;
        use_dim(DIM_OVERWORLD);
        initFirstStronghold(&sh, g_mc, g_seed);
        g_stronghold_count = 0;
        do {
            more = nextStronghold(&sh, &g);
            if (g_stronghold_count < STRONGHOLDS) g_strongholds[g_stronghold_count++] = sh.pos;
        } while (more > 0 && g_stronghold_count < STRONGHOLDS);
    }
    return g_stronghold_count;
}

int shim_stronghold_pos(int index, int *out)
{
    if (index < 0 || index >= shim_stronghold_count()) return 0;
    out[0] = g_strongholds[index].x;
    out[1] = g_strongholds[index].z;
    return 1;
}
