---
paths: "**/*.dart"
---

# Project architecture

- **one door to the MindServer** `MindServerService` is the only code that
  holds the socket and the HTTP client. A test replaces it with
  `FakeMindServerService`.
- **the protocol stays in infra** the names of the events and the JSON of
  the server are in the `infra/` of a module: an adapter reads a JSON into a
  model, a mutation sends an event. The view and the domain get models and
  never a JSON or an event name. A settings map that goes back to the server
  as it came is the only JSON that the other layers carry.
- **config files** the files of `app/config/` hold what an installation can
  change (the address of the MindServer). The bootstrap gives them to the
  providers of `shared/`.
- **architecture tests** `test/architecture/` checks the import rules, the
  shared rule, the test file paths and the number of files in a view folder.
  The app and the theme package both check the test file paths.
