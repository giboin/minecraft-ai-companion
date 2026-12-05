# Choose a tool for its purpose

- **tool for its purpose** Choose a widget or a package for the job that it
  is made for. Read its internal behaviour only after that, to check it or
  to fix an edge case. Code that you build from low level parts works, but
  it is hard to read and to change.
- **packages first** before you write a standard behaviour (a bottom sheet,
  a drag to dismiss, a carousel, a pull to refresh, a gesture that a scroll
  view shares), search the package registry (pub.dev) for a maintained
  package. Propose it to the user with its version, its date and its limits.
  Write your own code only when the user refuses the package or when no
  package fits.
