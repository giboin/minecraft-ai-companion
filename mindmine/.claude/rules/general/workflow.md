# Usual build workflow

- **user request** The user asks you to implement a new feature.
- **maquettes** If they seem unsure about how it should look in the end, propose to make several propositions on a web maquette. If they agree, make the maquettes with the `maquettes` skill and wait for the user to validate them before going to the next step. When the user chooses or mixes variants, first update the canvas to the chosen version and remove the other variants. Write the code only after that.
- **fast implementation and iterations** Implement the code. Don't touch any tests for now, just do something that works and that passes the minimal static analysis of the checks rule. Before the first validation only, read the new files of the diff together once, with no agent: merge two files that do the same job, and split a file or a function that does two jobs. Then ask the user for validation. The user might ask for some iterations before agreeing to continue. If you implemented a lot of new behaviors, validate them in the app with the `flutter-qa` skill.
- **tests and code quality** Write the tests that the tests rules (each `tests.md` of `.claude/rules/`) ask for the new code, and make them pass the minimal static analysis. Update the goldens (see the checks rule), and look at each new image. Then, run in parallel the full check and the reviewers of `.claude/agents/` that the diff needs (see the checks rule). Fix the analyzer and test issues. Accept or reject each remark with a reason, and fix the accepted ones. Then run the full check again until it passes.
- **commit** Commit your changes with a one-line conventional commit message. Don't mention any co-author.

# Poc branch

- **poc branch** When the user asks for a poc, work on a branch named `poc/<subject>`. There, commit after each step that passes the minimal static analysis of the checks rule: no tests, no goldens, no reviewers. Commit often, without asking: each commit is a working state that the user can come back to. Run the full check and the reviewers only before the merge of the branch into main.

Notes:
- The goal of this workflow is to iterate as fast as possible while ensuring good quality. The user might want to skip some steps for small changes.
- There is no CI, everything must be perfect when committing on main.
