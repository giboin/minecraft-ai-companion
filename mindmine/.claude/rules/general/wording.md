# Code documentation and wording

- **Never document anything as a base.** No doc comments on classes, methods,
  fields, or widgets by default.
- **The only good reason to document:** when a line does something that does not
  follow the normal behaviour of the framework (a hack, a workaround, a
  non-obvious route). Then add a one-sentence doc comment directly on top of
  that line, and only there, to explain why the usual route cannot be used.
- **The style of the surrounding code never overrides this rule.** Heavily
  documented neighbours are not a licence to document. Before the first commit,
  re-read this section and strip the doc comments you wrote by habit.
- **Fix things while you are there.** When you edit a file, you may remove or
  rewrite the doc comments around your change that this rule forbids, even on
  code you did not touch otherwise.
- **Write the comment with the hack.** Examples: a widget that paints
  outside its parent (`clipBehavior: .none` with a negative offset), a
  `DateTime` that rolls an out-of-range value over (hour 24).
- **All written code follows the ASD-STE100 (Simplified Technical English)
  lexic:** identifiers, comments, strings, and commit messages use the STE
  approved words and rules (short sentences, one instruction per sentence,
  active voice, approved verbs only). A comment uses the active voice too:
  "the back button shows on top", not "the back button is drawn on top".
- **prefer codebase coherency over user wording** The user often reinvent some words 
  to talk about some of the app's concepts. Don't trust him to find good namings,
  always search for an existing naming in the codebase before creating a new one,
  and don't hesitate to propose some better wording to the user if there is not already some decided.
