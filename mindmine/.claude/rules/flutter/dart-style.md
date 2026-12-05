---
paths: "**/*.dart"
---

# Dart style

- **effective dart** follow the rules of effective dart.
- **naming and time** no abbreviations, except the standard ones of the
  ecosystem (`tsx`, `theme`, `l10n`). Use `clock.now()`, never `DateTime.now()`.
- **declarative code** no `for` or `while` statement that changes a variable or
  a collection: use `.map`, `.where`, `.fold`. A collection-for in a literal is
  correct. A canvas painter, a function that receives a `Canvas` and a
  generator (`sync*`) can use a `for` statement.
- **immutable collections** use `IList`, `ISet`, `IMap` of
  `fast_immutable_collections`, not `List`, `Set`, `Map`. A JSON map
  (`Map<String, dynamic>`), an `@override` signature and the tests can use
  them. Give a `List` to a Flutter or package API with `.unlock`, or with
  `.unlockView` when the API reads it rarely.
- **no asserts** never write `assert`. Handle the case, or make the types
  stricter so that the case cannot occur.
- **names** an identifier has 2 letters or more, also in a closure (`(named)
  => named.value`, not `(e) => e.value`). A field does not repeat the name
  of its owner: `period.dayPart`, not `period.period`. A domain name tells
  the business state, not the view: `ShowIdle`, not `ShowWithoutBadge`.
  Two values of time tell their clock: `simulatedTimeAtPick` and
  `realTimeAtPick`, not `startsAt` and `pickedAt`. A name tells what the
  value is, from its type: `_glassContent` for a widget, `_glassSize` for a
  `Size`. This rule applies in the tests too. When a line that you change
  reads a name that this rule forbids, rename it, also in old code.
- **duplication** write two similar codes only when they have different
  business meanings. Two codes with the same business meaning are one code:
  put it in `shared/` when two modules use it. Before you write a widget for
  an action, grep the module for the mutation or the use case that it calls
  (`runToggleFavoriteArtist`): reuse the code that already calls it.
  Before you add a class, a painter or a decoration, grep the folder for the
  one that does the same job: give it a parameter (an enum, a colour), do not
  copy it. When the user asks for a change "like X", reuse the code of X.
  Example: the two edge painters of the glass are one `GlassEdgePainter`
  with a `GlassRimPlacement`.
- **small functions** a function does one step. Split a function that finds,
  sorts, groups and filters into small named functions, each tested.
- **one switch per value** a value that depends on several cases comes from
  one `switch` on a record, for example `switch ((style, isEnabled,
  variant))`. Do not split its rule in two `switch` on the same field (a
  `hasOutline` and then a `BorderSide`).
- **dot shorthands** write a dot shorthand when the type is known: `.zero`,
  `.none`, `.center`, not `Duration.zero` or `BorderSide.none`.
- **time names** a function that rounds a time tells its rounding:
  `ceilToHour`, `floorToHour`, not `hourAfter`.
- **safe collections** do not use `first`, `last`, `single` or `firstWhere`
  without `orElse`: they throw on an empty collection. Use `firstOrNull`,
  `lastOrNull`, `firstWhereOrNull` of `package:collection`.
- **final fields** do not write a `late` field when the initializer list can
  set it. Do not keep in a field a value of an event that the next event
  gives again: read `DragEndDetails.localPosition`, do not keep a
  `_dragPosition` from the last `DragUpdateDetails`.
- **parameters** make a parameter required when each caller gives it. Do not
  give a default value that hides a missing argument.
- **extensions** an extension on a model (a style, a label) goes in its own
  file when two files or more use it. It holds all the values of this model
  for the view: colours and texts.
- **comment width** `dart format` does not wrap a comment. When a change
  moves code to the right (a new parent widget), wrap each comment of the
  moved code by hand to 80 characters or less.
