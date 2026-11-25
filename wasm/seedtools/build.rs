// Compiles cubiomes (vendor/cubiomes, MIT, by Cubitect) and the shim that hides its structures.
// For WebAssembly the C compiler is the wasi-sdk one, which scripts/build-seed-wasm.sh points
// `CC_wasm32_wasip1`, `AR_wasm32_wasip1` and `CFLAGS_wasm32_wasip1` at.
fn main() {
    let dir = "vendor/cubiomes";
    // The core of Conflux-Union/cubiomes: not its GPU code, its loot tables, quadbase.c (quad huts, on several
    // threads), nor xradv.c (a one-off generator of xrms.h); the review that cleared it is in vendor/cubiomes/VENDORED.md.
    let sources = [
        "finders.c", "terrain_features.c", "carver.c", "generator.c", "layers.c", "biomenoise.c", "biomes.c", "noise.c", "terrainnoise.c", "util.c",
        "features/abandoned_camp.c", "features/end_city.c", "features/fortress.c", "features/ore.c", "features/stronghold.c",
    ];
    cc::Build::new()
        .files(sources.iter().map(|file| format!("{dir}/{file}")))
        .file("src/shim.c")
        .include(dir)
        .opt_level(2)
        // As in the makefile of cubiomes: the generators lean on integers that wrap around, as Java's do. Without it the optimiser may compute otherwise, and a wrong chunk comes out.
        .flag("-fwrapv")
        // As the fork asks of whoever builds the CPU side: no fused multiply-add, no fast maths, so that the floating point noise comes out as the game's.
        .flag("-ffp-contract=off")
        .flag("-fno-fast-math")
        .warnings(false)
        .compile("cubiomes");
    println!("cargo:rerun-if-changed=src/shim.c");
    println!("cargo:rerun-if-changed={dir}");
}
