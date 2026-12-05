# Lints package

This package holds the custom lint rules of the repo. The analysis server
loads it as a plugin: see `plugins:` in the root `analysis_options.yaml`.

- **Header of a rule file.** Each lint rule file starts with a comment. The
  comment tells what the rule protects against. Then it shows an example of
  code with the problem, and the same code with the fix. This is an exception
  to the documentation rule of the root CLAUDE.md.
- **One rule, one file, one test.** Write the rule in `lib/src/<rule>.dart`,
  register it in `lib/main.dart` and test it in `test/<rule>_test.dart` with
  `LintRuleTest`. When a rule reads a type of a new package, add a stub of
  this package in `test/helpers/lint_rule_test_case.dart`.
- **dcm first.** Before you write a rule, make sure that dcm cannot do it
  (`banned-usage`, `avoid-banned-types`, ...).
- **Outside the pub workspace.** `flutter_test` pins `test_api`, and
  `analyzer` 14 needs another version of `test`. `melos run check` runs the
  analysis and the tests of this package with `analyze:dcm:lints` and
  `test:lints`.
- **First analysis after a change.** The analysis server compiles the plugin
  again, so the next `dart analyze` takes about 20 s.
