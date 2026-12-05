// What the layers above the bricks read of `src/companion/bricks/light.ts`. The light engine
// itself (light is worked out, never read: see CLAUDE.md) stays in TypeScript, with the bricks;
// it reaches Rust through the ports (`WorldView::light`, `WorldView::light_at`).

/** Below this light level monsters spawn, and a player does not see: such a floor wants a torch. */
pub const DARK: i64 = 8;
