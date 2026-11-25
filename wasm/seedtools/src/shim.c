// A thin door to cubiomes: its structures (Generator, StructureConfig, Pos) stay on this side, and
// what Rust sees is numbers. One world at a time: `shim_init` gives the seed and the version.
#include "finders.h"
#include "generator.h"

static Generator g;
static int g_mc = MC_NEWEST;
static uint64_t g_seed = 0;
/* The dimension the generator is applied to; applying the seed again is slow, so it is done on a change only. */
static int g_dim = 99;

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
    {"ancient_city", Ancient_City},
    {"trail_ruins", Trail_Ruins},
    {"trial_chambers", Trial_Chambers},
    {"nether_fortress", Fortress},
    {"bastion_remnant", Bastion},
    {"end_city", End_City},
};
#define KIND_COUNT ((int)(sizeof(KINDS) / sizeof(KINDS[0])))

/* The version of the library for a version of the game; -1 below the oldest it knows, the newest above the newest. */
int shim_version(int major, int minor, int patch)
{
    if (major != 1) return MC_NEWEST;
    if (minor < 16) return -1;
    switch (minor) {
    case 16: return patch >= 2 ? MC_1_16_5 : MC_1_16_1;
    case 17: return MC_1_17_1;
    case 18: return MC_1_18_2;
    case 19: return patch >= 3 ? MC_1_19_4 : MC_1_19_2;
    case 20: return MC_1_20_6;
    case 21: return patch >= 4 ? MC_1_21_WD : patch >= 2 ? MC_1_21_3 : MC_1_21_1;
    default: return MC_NEWEST;
    }
}

void shim_init(int mc, unsigned int seed_lo, unsigned int seed_hi)
{
    g_mc = mc;
    g_seed = ((uint64_t)seed_hi << 32) | seed_lo;
    g_dim = 99;
    g_stronghold_count = -1;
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
    return isViableStructurePos(KINDS[index].type, &g, x, z, 0);
}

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
