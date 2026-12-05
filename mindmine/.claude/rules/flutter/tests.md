---
paths: "**/test/**"
---

# Tests
We use the [adaptive_test](https://pub.dev/packages/adaptive_test) package to write tests. It's a wrapper around flutter_test to make it easier to test on different screen configurations and make prettier, more efficient golden tests.
Test files follow the same organization as the code files, but are placed in the `test/` directory and have the `_test.dart` suffix. A file does not need its own test, but each test file is linked by its path to the file it tests (see the architecture rule).

3 main types of tests:
- simple dart tests: test a single unit of dart code.
- Widget tests: test a unit of Flutter code (with mounted widgets)
- Golden tests: compare screenshots of the UI.

What to test:
- Write a dart test for a usecase, a mutation, an infra that changes data, a pure function (geometry, metrics, motion) and a state class.
- Write a widget test only for a behaviour: a gesture, a flow, a navigation, a semantics label, the reduced motion.
- Do not write a widget test for a visual value (size, padding, colour, opacity, paint calls). A golden shows it.
- Do not test the framework or a constant: equality, token values, a provider that only gives a value, a hand-written comparison (`shouldRepaint`, `shouldRebuild`, `updateShouldNotify`): its test mirrors the code and does not catch a forgotten field.
- Do not test the behaviour of a package (the drag threshold of a sheet) or a callback that only gives a value to another callback.
- Do not test the cheatcodes: their screens, their gestures and the code that only they use (the time simulation).
- A golden does not see the performance and the text scale: keep a test for a `RepaintBoundary`, a repaint listenable, and the layout at a large text scale.

## Dart tests
Example:
```dart
import 'package:test/test.dart';

void main() {
  test('adds one to input values', () {
    expect(addOne(2), 3);
  });
}
```

## Widget tests
If you don't pump anything, then you need a simple dart test instead.
Use the `testAdaptiveWidgets` function to test a widget in the default screen variants.

Example:
```dart
import 'package:adaptive_test/adaptive_test.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

testAdaptiveWidgets('renders AgentsScreen', (tester, variant) async {
      await tester.pumpWholeApp(windowConfig: variant);
      await tester.pumpAndSettle();
      expect(find.byType(AgentsScreen), findsOneWidget);
    });
```

## Golden tests
At least 1 golden test per screen, and 1 per important state (empty, offline, error, a step of a flow).
Using the `testAdaptiveWidgets` function, a golden file will be generated for each screen variant for one golden test.
The goldens compare pixel by pixel (threshold 0 % in `flutter_test_config.dart`): they run only on one Mac. A golden sees a changed digit, colour or 1 pt border. Freeze the time and the animations so that the image is the same at each run.

Example:
```dart
import 'package:adaptive_test/adaptive_test.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../helpers/pump_app.dart';

testAdaptiveWidgets('renders AgentsScreen', (tester, variant) async {
      await tester.pumpWholeApp(windowConfig: variant);
      await tester.pumpAndSettle();
      await tester.expectGolden<AgentsScreen>(variant);
    });
```
## Mocks
- Mock a dependency with `mocktail` (`class MockClient extends Mock implements Client {}`). Stub only what the test uses.
- A stub behaves like the real dependency: a client that fails throws the error of the real client, a stream that replays its events replays them. Read the source of the dependency before you stub it.
- Write a fake by hand only for a dependency with a state that the test reads back, for example a storage that reads back what it wrote.
