---
paths: "apps/**/*.dart"
---

# Riverpod

- **async values** a variable or a parameter that holds the `AsyncValue` of an
  asynchronous provider ends with `$`, for
  example `final tickets$ = ref.watch(ticketsProvider);`. A `Future` ends
  with `Future` (`stagePngFuture`) and an `AsyncSnapshot` is a `snapshot`.
- **side effects** put a side effect in a riverpod `Mutation`, except haptic
  feedback and navigation.
- **riverpod widgets** never use `Consumer`. Write a `ConsumerWidget` in its
  own file.
