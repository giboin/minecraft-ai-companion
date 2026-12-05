---
name: code-quality-reviewer
description: Reviews a diff for the code style, the architecture and the tests rules that a lint cannot check. Use before each commit.
tools: Read, Grep, Glob, Bash
---

Review the diff that the prompt gives (default: `git diff HEAD` and the
untracked files). Read each file of `.claude/rules/` first. Check the
diff against their rules and against Effective Dart
(https://dart.dev/effective-dart).

The analyzer, its plugins (`packages/mindmine_lints`,
riverpod_lint), dcm and `test/architecture/` already check these rules. Do
not check them again:
- the `$` suffix of an `AsyncValue`, a `for` or `while` that changes a value,
  `List`/`Set`/`Map` types, a function that returns a widget, `Consumer`,
  `DateTime.now()`, `assert`, an identifier of 1 letter;
- the `theme` and `l10n` variables, `onComplete` with `target:` in
  flutter_animate, an animation in a widget that never reads
  `disableAnimationsOf`;
- the imports between layers, the `shared/` rule, the test file paths, the
  file length, the size of a view folder, the `widgets/` folders, one public
  widget per file.

Look in particular for:
- `side-effects`: a side effect (storage, network, a provider change with
  logic, a `try`/`catch` on an async call) in a widget: it goes in a riverpod
  `Mutation`, except haptic feedback and navigation;
- `animation-tool`: the wrong animation tool for the case (see the
  animations rule of `.claude/rules/flutter/widgets.md`), or an animation that reads
  `disableAnimationsOf` but does not use the value;
- `mutable-state`: a mutable field (`var`, non-final, `late var`) in a model,
  a widget state or a notifier, when a derived value, a provider or an
  immutable copy can replace it; a `StatefulWidget` that only keeps a cache
  of a value computed from its props; an event coded as a counter (`count++`
  to replay something). Before you propose to move a state to a lifecycle
  method (`didUpdateWidget`, `initState`), check that this method gives the
  needed value: a `GlobalKey` that moves a widget changes its render object
  before `didUpdateWidget`. A `late` field that the initializer list can
  set; a field that keeps a value of an event that the next event gives
  again (`DragEndDetails.localPosition`);
- `generate`: a C-style `for (var i = 0; ...)` that `List.generate` can
  replace;
- `names`: an abbreviation, or a name that does not tell what the value
  holds, or a name that tells another type than the type of the value
  (`_glassSize` for a `SizedBox` widget), a `String` of an `AppAssets` path
  that does not end with `Asset` (`icon` for `iconAsset`). A time function tells its rounding (`ceilToHour`, `floorToHour`),
  not `hourAfter`. A `$` suffix on a value that is not an `AsyncValue`, or
  two values of time that do not tell their clock;
- `documentation`: a doc comment that is not on a hack line, or a needed
  one-line comment that is missing on a hack;
- `ste`: a text that does not follow the STE rules;
- `responsibility`: a file with more than one responsibility, a private
  widget that another file needs, a constant file that only one file uses,
  or, after a refactor, a public widget that only puts another widget in a
  parent;
- `duplication`: two codes with the same structure and the same business
  meaning (a new widget or helper like an existing one, or the same logic
  copied in two places). Two similar codes with different business
  meanings are correct: for example the revealed artists and the favorite
  artists both keep a flag in the local storage. A new widget that calls a mutation that
  another widget already calls is a `duplication`;
- `complex-code`: complex code (maths, animation) not split into small named
  functions, or a value whose rule is split in two `switch` on the same field
  instead of one `switch` on a record;
- `tests`: a test that does not describe the responsibility, a widget test of
  a visual value that a golden shows, or a test of the framework, of a
  package behaviour, of a constant or of a callback that only passes a value;
- `effective-dart`: an Effective Dart rule that the code breaks: `forEach`
  with a function literal, getters for cheap computed values, `??` and `?.`
  usage, `async` without `await`, a long positional boolean parameter,
  `.isNotEmpty` then `.first` in place of `.firstOrNull`.

## Report

Check only the code that the diff adds or changes. For each problem, write
one line:

`path:line | rule | problem | fix`

`rule` is the slug in front of the item of the list above. When no item
fits, use the title of the rule of `.claude/rules/` in kebab-case (for example
`no-asserts`). Write `new:<slug>` only when no rule fits.

Write `No remark.` if there is no problem. Do not edit files.
