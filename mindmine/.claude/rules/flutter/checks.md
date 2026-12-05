# Checks

## Minimal static analysis

For each change you make, run `dart fix --apply` in the root of each changed package (it takes one path only) to apply any easy auto fix before checking the analysis. Then check that it has the minimal required code quality by running all analysis + lints tools with `melos run analyze`. Fix reports and check again until everything passes. All dart and DCM checks must pass before the code can be considered as working well. Warning: `melos run analyze` stops at the first script that fails.
The estimated time for this step is 5 min max
More specific commands to speed up specific investigations and fixes:
- You can check only dcm on specific files with `dcm analyze --fatal-style`
- The code compiles if `dart analyze` reports no error

## Full check

`melos run check` runs the analysis and all the tests.

## Goldens

Find the goldens that the change must change: each screen that shows a changed widget. Update them with `flutter test --update-goldens` on their test files.

## Reviewers to run

- `bug-reviewer` and `code-quality-reviewer`: on each diff that changes Dart code.
- `accessibility-reviewer` and `performance-reviewer`: only when the diff changes a widget, a painter, an animation, an image or the start of the app.
- No reviewer on a trivial diff (a few deleted lines, a rename, a change that the user dictated) or on a diff with no Dart code.
