---
name: project-writing-guidance
description: The places of the guidance in this project. The writing-guidance skill reads this file.
disable-model-invocation: true
---

# Places of the guidance in this project

`.claude/README.md` lists each rule, skill and agent with its layer. Keep it up to date when you add, move or delete one.

## Choose the layer

Choose the layer for the reuse in other projects:

- **general**: true for any project, any language (the workflow, the wording).
- **flutter**: true for any Flutter project with the same stack (riverpod, melos, dcm, adaptive_test).
- **project**: true only here (a provider, a helper, a package of this repo, the limit with the bot).

Put the project example of a general rule in the rule, not in the project layer. Put a rule in the project layer when its subject only exists here.

## Choose the place

- **A rule**: in `.claude/rules/general/`, `.claude/rules/flutter/` or `.claude/rules/project/`, for its layer.
- **A skill or an agent**: write its layer in `.claude/README.md`.
- **A lint**: in `packages/mindmine_lints`, after its `CLAUDE.md`.
- **A reviewer prompt**: in `.claude/agents/`. The checks rule tells when each reviewer runs.
