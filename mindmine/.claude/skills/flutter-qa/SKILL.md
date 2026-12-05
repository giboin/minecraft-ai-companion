---
name: flutter-qa
description: Use whenever you check a change in the running Flutter app - launch it, tap, scroll, take a screenshot - with marionette or the simulator.
---

# QA in the running app

Read the `App` section of `.claude/CLAUDE.md` first: it gives the launch command and the notes of this app.

- **marionette** When needed, use `marionette_flutter` to interact with the app.
  Before launching a brand new app instance, check if the app is already
  running. If it is, use the existing instance instead of launching a new one.
  `set_device_config` changes the text scale and the dark mode of the app.
- **overscroll** For each scroll view that the change adds or changes, pull
  past each edge: the top and the bottom, and the left and the right of a
  horizontal scroll. A colour band, a grid or a background continues into the
  overscroll: no blank zone, no cut decoration. To see the overscroll, take
  the screenshot with `xcrun simctl io booted screenshot` while a `swipe` of
  marionette runs in the background, not after it.
- **native views** marionette sends Flutter events: it cannot tap a native
  view (`CNTabBar`, `CNButton`), and its screenshot does not show it. Take
  the screenshot of a native view with `xcrun simctl io booted screenshot`.
