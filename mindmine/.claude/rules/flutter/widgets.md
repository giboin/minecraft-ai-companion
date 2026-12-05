---
paths:
  - "**/view/**/*.dart"
  - "**/widgets/**/*.dart"
  - "**/*_theme/**/*.dart"
---

# Widgets

- **no widget functions** never write a function or a method that returns a
  widget, private or public. To split a `build` method, write a widget class.
  A private widget in the same file is correct. A closure given to a builder
  (`itemBuilder`, `builder`) and the `of` and `maybeOf` of an inherited widget
  are correct. In a test too, DCM refuses a function that returns a widget:
  write a private widget class (`_NativeGlass`), not `_withNativeGlass()`.
- **theme and localization** use `final theme = Theme.of(context);` and
  `final l10n = context.l10n;` at the top of the build method to get the theme
  or localization when needed. A closure in the build method (a `builder`) can
  have another context: there, use its own context directly.
- **double tap** a tap that pushes a route does nothing while this route
  is open: keep a `bool` in the state of the widget, set it before the
  push and reset it when the `Future` of the push completes.
  `ModalRoute.of(context).isCurrent` does not work: a page of the root
  navigator does not change the current route of a branch.
- **animations** use the declarative widgets. Use `flutter_animate` for a chain
  of effects that plays at mount. Use an implicit widget (`AnimatedScale`,
  `TweenAnimationBuilder`) for a value that changes when a state changes. Its
  `onEnd` does not run at mount, so it can start the next step.
  `flutter_animate` with `target:` calls `onComplete` at mount and after each
  change of `target`. Do not use it to start a side effect. Use an `AnimationController` only for a
  replay on an event, a loop with a random wait, a physics spring or a
  per-frame simulation. Keep it in one small widget or one motion class. During
  the wait of a loop, stop the controller and use a `Timer`, never `repeat()`.
  Each widget or state that animates reads `MediaQuery.disableAnimationsOf`.
  A motion class gets this value from its widget. With a zero duration, an
  implicit widget calls `onEnd` during the build: when the animations are
  off, start the next step from the event, not from `onEnd`.
- **painters** before you write a painter, a clip, a shader, a blur or a
  layer, load the `custom-painters` skill. A part that repaints at each move
  of the finger (a scratch card, a drag) goes in its own `RepaintBoundary`.
- **empty wrappers** after a refactor, a public widget that only puts another
  widget in a parent has no responsibility. Delete it. Move its logic to the
  widget that owns this responsibility.
