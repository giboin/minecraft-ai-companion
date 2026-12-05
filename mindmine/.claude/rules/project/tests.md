---
paths: "**/test/**"
---

# Project tests

## Pump helpers

Helpers of `test/helpers/pump_app.dart`:
- `pumpApp`: pumps a widget in the same context as in the app: the providers, a `MaterialApp` with the theme and the translations, and a `Scaffold`. Use it for a widget, a dialog or a screen part.
- `pumpRouterApp`: pumps one page in a `GoRouter` with only this page. Use it for a page that navigates, without the mocks of the other pages. `stubRoutesOfOtherPages` gives simple stand-ins for the pages it opens.
- `pumpWholeApp`: pumps the real `App` at `initialLocation`, with all its routes. Use it for navigation and screen goldens.

The three helpers take the same parameters: `windowConfig`, `localStorageService` and `overrides`. A test override replaces the default override of the same provider. The only screen variant is `desktop`.

## MindServer

- `FakeMindServerService` (`test/helpers/mocks.dart`) is the only fake of the MindServer. `receive` plays an event of the server, `emittedEvents` reads back what the app sent, each as `[event, ...arguments]`.
- An event that no provider listens to yet is lost, as with the real socket: pump between the agents and their states. `receiveAgents` (`test/helpers/agent_fixtures.dart`) does it with the fixtures.
- The default overrides give a fake server with the fixtures and replace the item icons, which come from the network.

## Accessibility tests
`test/accessibility/accessibility_test.dart` checks each screen state: tap targets of at least 48x48, a label on each tap target, and no overflow at a text scale of 2. Add each new screen, dialog or important state to its list.
