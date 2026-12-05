---
paths:
  - "**/view/**/*.dart"
  - "**/widgets/**/*.dart"
  - "**/*_theme/**/*.dart"
---

# Accessibility

- **tap targets** each tap target is 48x48 or more
  (`kMinInteractiveDimension`), also when the visible shape is smaller: put
  the small shape in a `ConstrainedBox` with a minimum size.
- **repeated buttons** a button that each item of a list repeats names its
  item in its label: "Ajouter Nayra aux favoris", not "Ajouter aux favoris".
- **sheets** a sheet with no close button gives a close label to its barrier
  (`barrierLabel`) and to its grabber (`Semantics(button: true, onTap:)`):
  a screen reader cannot swipe the sheet down.
- **text scale** the layout works at a text scale of 2. Put a text of a row
  in a `Flexible`. Scale a fixed width that holds text with
  `MediaQuery.textScalerOf(context).scale(width)`.
