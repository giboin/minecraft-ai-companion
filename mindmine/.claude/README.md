# The `.claude` folder

Claude does not load this file. It tells the human reader where each piece of
guidance goes, and what can move to another project.

| Layer | Use | Rules | Skills | Agents |
|---|---|---|---|---|
| general | any project, any language | `rules/general/` | `project-writing-guidance` (the `writing-guidance` skill is in `~/.claude/skills/`) | |
| flutter | a Flutter project with the same stack (riverpod, melos, dcm, adaptive_test, marionette) | `rules/flutter/` | `custom-painters`, `gestures`, `flutter-qa`, `tappable-widgets` | `bug-reviewer`, `performance-reviewer`, `accessibility-reviewer` |
| project | only this app | `rules/project/`, `CLAUDE.md` | `maquettes` (the URL of the canvas), in `.claude/skills/` of the repo root: it loads in a session that starts at the root too | |
| flutter + project | the rule is general, the code is of this app | | | `code-quality-reviewer` (the lints of `mindmine_lints`) |

The rules, the skills and the reviewers cite code of the app where they come
from as examples. Replace them with examples of this app when you meet them.

## When the rules load

This folder is inside the repo of the bot. A session that starts at the root
of the repo loads these rules and skills only when it reads or changes a file
of `mindmine/`, and it does not see the agents. Start the session in
`mindmine/` to work on the app.

| Scope | Files |
|---|---|
| each start | `CLAUDE.md`, `general/workflow.md`, `general/wording.md`, `general/design.md`, `general/tools.md`, `flutter/checks.md` |
| any Dart file | `flutter/dart-style.md`, `flutter/architecture.md`, `flutter/isolates.md`, `project/architecture.md` |
| Dart file of an app (`apps/`) | `flutter/riverpod.md` |
| view, `widgets/`, theme package | `flutter/widgets.md`, `flutter/accessibility.md` |
| `test/` | `flutter/tests.md`, `project/tests.md` |
| `services/` | `general/services.md` |
| `packages/mindmine_lints/` | its own `CLAUDE.md` |

A rule with `paths:` loads when Claude reads or changes a matching file. A
skill loads when its description matches the task.

## Other folders

- `agents/`: the reviewers that the workflow runs before a commit.
