---
name: tappable-widgets
description: Use whenever you make a Flutter widget react to a tap, a press or another gesture (drag, pinch).
---

# Tappable widgets

## Rule

Never use `GestureDetector` or `InkWell` to make something tappable. Always use
`AppTap` from `package:mindmine_theme/mindmine_theme.dart`
(`packages/mindmine_theme/lib/src/theme/widgets/app_tap.dart`).

## Why

`GestureDetector` only handles the pointer. Screen readers (VoiceOver, TalkBack)
don't announce the widget as a button, and it cannot be focused or activated
with a keyboard or a switch device.

`AppTap`:

- exposes the `button` role and its enabled/disabled state to accessibility,
- merges the child's texts into a single label (e.g. "Rachelle Alison, button"),
- is focusable and activable with the keyboard (Enter / Space),
- shows a click cursor on pointer devices.

## Usage

```dart
AppTap(
  onTap: () => ArtistDetailsSheet.show(context, artist),
  child: ArtistImage(artist: artist),
)
```

- `onTap: null` renders a disabled button.
- Pass `semanticLabel` when the child has no meaningful text (image or icon
  only). It must come from the l10n files, never hardcoded.

## Exceptions

- A standard Material/Cupertino button already fits the design: use
  `ThemeButton`, `IconButton`, `ListTile`, etc. They
  are already accessible.
- A gesture that is not a tap (drag, long press only, double tap, pinch, hidden
  gestures like the cheatcodes `DoubleTapOpenCheatcodes`): a `GestureDetector`
  is acceptable.
- A gesture or an interaction that adds state to a screen goes in its own
  widget. The screen keeps only the value that it shows, for example
  `ScheduleZoomGesture` keeps the scale at the start of the pinch and gives
  the zoom to `ScheduleScreen`.

## Edge cases to check

- A double tap on a widget that pushes a route: keep a `bool` in the state,
  set it before the push and reset it when the `Future` of the push
  completes.
- A tap while the action runs (a send, a loading state): the widget is
  disabled or the second tap does nothing.
- A label at a text scale of 2: it wraps or it shrinks, and the tap target
  stays 48x48 or more.
- An icon only widget: it has a `semanticLabel`, and a label that each item
  of a list repeats names its item.
- A tap on a widget inside another tappable widget (a heart on a card): only
  the inner widget reacts.
- The reduced motion: the press effect does not play, the action still runs.

## Tests

Find tappable widgets by text or type and tap them with `tester.tap`. To check
accessibility, use `tester.ensureSemantics()` with
`matchesSemantics(isButton: true, ...)`, as in
`packages/mindmine_theme/test/src/theme/widgets/app_tap_test.dart`.
