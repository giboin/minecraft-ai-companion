---
paths: "**/*.dart"
---

# Architecture

## Monorepo
```mermaid
flowchart LR
    subgraph Monorepo["Monorepo"]
        direction LR
        App["Application"]
        Theme["Theme"]
        Packages["packages..."]
        App -.->|depends on| Theme
        Theme -.->|depends on| Packages
        App -.->|depends on| Packages
    end
```
Packages : contains strongly isolated logic. for example, it can be a package exposing the API to connect to the backend or the local storage.
Theme : doesn't hold business logic. Does not depend on data packages (like riverpod, or hive). Does not handle navigation. Doesn't handle translation.
App : main project application


## Application
```mermaid
flowchart LR
    subgraph Application["Application"]
        direction LR
        AppLayer["App"]
        Modules["Modules"]
        Shared["Shared"]
        AppLayer -.->|depends on| Modules
        Modules -.->|depends on| Shared
        AppLayer -.->|depends on| Shared
    end
```
App : orchestrate and initialize modules. Handle translation, routing and config.
Modules : holds business logic. One feature corresponds to one module.
Shared : code that at least two consumers (App or modules) use. Code that one module uses lives in that module. Does not hold business logic. Typically holds services (see the services rule).

## Modules
```mermaid
flowchart LR
    subgraph Modules["Modules"]
        direction LR
        View["View"]
        Usecases["domain/usecases"]
        Infra["infra"]
        Models["domain/models"]
        View -.->|depends on| Usecases
        View -.->|depends on| Infra
        Usecases -.->|depends on| Infra
        Infra -.->|depends on| Models
    end
```
View : User interface, widgets. UI state. Controllers.
Domain : holds business logic (usecases). Models definition (models).
Infra : interface between the modules and the rest. No UI, no business logic. API calls.

A layer can also import any layer below the layers it depends on.
A module does not import another module, except `cheatcodes` (debug only).
From App, a module imports only the routes and the config.

files organization in a module:
```
modules/
└── {module_name}/
    ├── domain/
    │   ├── usecases/
    │   │   ├── {usecase1_name}.dart/
    │   │   ├── {usecase2_name}.dart/
    │   │   └── ...
    │   └── models/
    │       ├── {model1_name}.dart/
    │       ├── {model2_name}.dart/
    │       └── ...
    ├── infra/
    │    ├── dtos/  # Only if needed. Dtos are most often extracted in a separate package, with the rest of the associated api's logic.
    │    │   ├── {dto1_name}.dart/
    │    │   ├── {dto2_name}.dart/
    │    │   └── ...
    │    ├── adapters/  # Only if needed. We consider using the dto directly in the other layers when it's more pragmatic.
    │    │   ├── {adapter1_name}.dart/
    │    │   ├── {adapter2_name}.dart/
    │    │   └── ...
    │    ├── mutations/
    │    │   ├── {mutation1_name}.dart/
    │    │   ├── {mutation2_name}.dart/
    │    │   └── ...
    │    └── {module_name}_providers.dart
    └── view/
        ├── {module_name}_screen.dart
        ├── {single_file_component}.dart
        ├── {component1_name}/
        │   ├── {component1_name}.dart
        │   ├── {component1_name}_painter.dart
        │   ├── {component1_name}_constants.dart
        │   └── ...
        └── {component2_name}/
            └── ...

```

The view has no `widgets/` folder. A folder holds one visual component: its
widgets, its painters, its geometry and its constants. A component of one file
stays at the root of `view/`. A view folder holds 10 Dart files or less. When it
holds more, split it into sub-components.

## Files
- One public widget per file. A widget that only this public widget uses is a
  private widget in the same file.
- A file has 200 lines or less (dcm `avoid-long-files`). When a file is longer,
  move a part with one responsibility to a new file.
- A constant or a style that one file uses goes in this file. The styles of one
  concept go in one file.
- Painters and complex code stay in their own files.
- Complex code (maths, custom animations): small pure functions with full names, each tested.
  Before you write one, list the values at its limits (zero, empty, negative,
  out of range, equal bounds) and handle each one.
- Two widgets with the same structure and no business rule to tell them apart are one widget.
- A file does not need its own test. Each test file is linked by its path to the
  file it tests: `test/<path>/<name>_test.dart` tests `lib/<path>/<name>.dart`.
  To split the tests of one file, name the test files
  `<name>_<behaviour>_test.dart` in the same folder, and import `<name>.dart`
  in each of them. Only `test/architecture/` and `test/accessibility/` are
  suites that test no single file.
