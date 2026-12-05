---
name: custom-painters
description: Use whenever you write or change a CustomPainter, a clip, a shader, a blur or a layer (BackdropFilter, ShaderMask, saveLayer, Opacity) in the Flutter code.
---

# Custom painters

## Rules

- **Fixed paths once.** A path or a shader that does not depend on the size
  is a top-level `final` value. A painter builds only what depends on the
  size or on an animation in `paint`.
- **Split what moves from what stays.** A painter that listens to an
  animation draws only the parts that change. Put the still parts in another
  painter that does not listen to it.
- **Repaint without rebuild.** Give the animation to the painter with
  `super(repaint: animation)`. Do not rebuild a widget at each frame to give
  a new value to a painter. To give an animation to a painter deep in the
  tree, use an inherited widget that does not notify
  (`getInheritedWidgetOfExactType`), as `PressAmountScope` does.
- **One boundary for the animated layer.** Put a `RepaintBoundary` around the
  painter that repaints at each frame, not around the whole widget. Do not
  add a `RepaintBoundary` around a part that repaints rarely.
- **Fast clips.** Clip a rounded shape with `ClipRRect` or
  `ClipRSuperellipse`. Use `ClipPath` with a `ShapeBorderClipper` only for a
  shape that has no fast clip.
- **Small layers.** A mask or a layer (`ShaderMask`, `saveLayer`, `Opacity`,
  `BackdropFilter`) covers only the zone that needs it, not a whole section.
  Draw one costly effect for all the items, not one for each item, when the
  items share it.
- **Backdrop reads.** A `BackdropFilter` reads and filters the backdrop at
  each frame while its zone moves (a scroll, an animation). Do not use
  `BackdropFilter.grouped` when content paints between the members of the
  group: they share one capture of the backdrop.
- **Named shaders.** In `paint`, a gradient or a path that takes more than
  one line goes in a named function, as `themeGlassGlowGradient` does. Then
  `paint` only computes the animated values and draws. When you move a
  gradient into a painter, put it in a function at its new place.
- **Loops.** A painter can use a `for` statement.

## Edge cases to check

- A size of zero (a first layout, a hidden widget): no division by zero, no
  `NaN` in a gradient or a path.
- A size taller than wide (a label on two lines at a text scale of 2): a
  value that uses `height / width` stays in its range, and the stops of a
  gradient stay in order.
- A radius larger than half of the short side: the engine scales it down for
  an `RRect` and an `RSuperellipse`, not for a hand-made path.
- An animation value out of `0..1` (a spring overshoots): clamp it before you
  use it as an alpha.
- The reduced motion (`MediaQuery.disableAnimationsOf`): the painter shows its
  rest state.
- The high contrast (`MediaQuery.highContrastOf`): a translucent surface that
  holds text becomes opaque.

## Tests

A golden shows what a painter draws: do not test the paint calls. Keep a
widget test for a repaint listenable or a `RepaintBoundary`, as in
`packages/liquid_glass/test/src/glass/clear_glass_test.dart`.
Test the pure functions that compute a matrix, a geometry or a gradient with
a dart test.
