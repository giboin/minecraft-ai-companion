// Compiles cubiomes (vendor/cubiomes, MIT, by Cubitect) and the shim that hides its structures.
// For WebAssembly the C compiler is the wasi-sdk one, which scripts/build-seed-wasm.sh points
// `CC_wasm32_wasip1`, `AR_wasm32_wasip1` and `CFLAGS_wasm32_wasip1` at.
fn main() {
    let dir = "vendor/cubiomes";
    // Not quadbase.c: it searches for quad huts on several threads, which a module with one does not do and nothing here asks for.
    let sources = ["noise.c", "biomes.c", "layers.c", "biomenoise.c", "generator.c", "finders.c", "util.c"];
    cc::Build::new()
        .files(sources.iter().map(|file| format!("{dir}/{file}")))
        .file("src/shim.c")
        .include(dir)
        .opt_level(2)
        // As in the makefile of cubiomes: the generators lean on integers that wrap around, as Java's do. Without it the optimiser may compute otherwise, and a wrong chunk comes out.
        .flag("-fwrapv")
        .warnings(false)
        .compile("cubiomes");
    println!("cargo:rerun-if-changed=src/shim.c");
    println!("cargo:rerun-if-changed={dir}");
}
