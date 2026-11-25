# Where this copy of cubiomes comes from

[Conflux-Union/cubiomes](https://github.com/Conflux-Union/cubiomes) at commit
`954000e106d178019b7acb0002212459325d0ad6` (November 2026), an active fork by xpple and others of
[Cubitect/cubiomes](https://github.com/Cubitect/cubiomes) (MIT, see `LICENSE`). It knows the game up to
26.3 (upstream stops at 1.21.3 and has not changed since November 2024) and adds terrain generation,
cave and canyon carvers, strongholds and abandoned camps.

Only what the module is built from is kept here, unchanged:

    finders.c terrain_features.c carver.c generator.c layers.c biomenoise.c biomes.c noise.c terrainnoise.c util.c
    features/{abandoned_camp,end_city,fortress,ore,stronghold}.c
    their headers, rng.h, xrms.h and tables/

Left out: the GPU code (`gpu*`, `opencl*`), the loot tables (`loot/`), `quadbase.c` (searches on several
threads), `xradv.c` (a one-off generator of `xrms.h`), the tests and the docs. `CUBIOMES_ENABLE_GPU` is
never defined, which keeps `biomenoise.c` from reaching for `gpu.h`.

## Review before it was run

An agent read the files above for anything that does not belong in a biome and structure generator,
without running or compiling them. Found: no network, no process execution, no dynamic loading, no
environment access, no threads, no inline assembly, no obfuscated data. What it flagged, and what is done
about it:

- `exit()` on bad input or an unsupported version, structure or biome (`biomenoise.c`, `layers.c`,
  `finders.c`, `features/ore.c`, `terrainnoise.c`). In WebAssembly it ends the module, so the callers in
  `src/shim.c` only pass what the library is made for.
- `biomenoise.c` reads past an array on purpose to mirror the GPU kernel (not built here).
- `rand()` in a candidate-shuffle finder of `finders.c`, not called.
- File input and output in `util.c` (`loadSavedSeeds`, `savePPM`): not exported, and the module has no
  directory to reach.

It did not check the numbers, the tables, or the buffer sizes of the carver and terrain code: those are
checked against the game instead (see ../../README.md).

Built with `-fwrapv -ffp-contract=off -fno-fast-math`, as the fork asks of whoever builds the CPU side.
