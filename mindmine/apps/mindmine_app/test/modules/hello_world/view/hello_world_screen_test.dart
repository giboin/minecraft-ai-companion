import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/app/navigation/routes.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/mocks.dart';
import '../../../helpers/pump_app.dart';

void main() {
  group('HelloWorldScreen', () {
    testAdaptiveWidgets('increments and stores the count', (
      tester,
      variant,
    ) async {
      final localStorageService = buildMockLocalStorageService(helloCount: 2);
      await tester.pumpWholeApp(
        initialLocation: Routes.helloWorld.location,
        windowConfig: variant,
        localStorageService: localStorageService,
      );
      await tester.pumpAndSettle();

      expect(find.text('Hello world'), findsWidgets);
      expect(find.text('MMKV count: 2'), findsOneWidget);

      await tester.tap(find.text('Increment'));
      await tester.pump();

      expect(find.text('MMKV count: 3'), findsOneWidget);
      verify(() => localStorageService.writeHelloCount(3)).called(1);
    });
  });
}
