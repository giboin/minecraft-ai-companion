import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/view/patterns_screen.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../helpers/mocks.dart';
import '../../../helpers/pattern_fixtures.dart';
import '../../../helpers/pump_app.dart';

extension on WidgetTester {
  Future<void> pumpPatternsScreen(
    WindowConfigData variant,
    FakeMindServerService server,
  ) async {
    await pumpApp(
      const PatternsScreen(agentNames: testAgentNames, leading: null),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();
  }
}

void main() {
  group('PatternsScreen', () {
    testAdaptiveWidgets('renders the patterns by owner', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternsScreen(variant, PatternsMindServer());

      await tester.expectGolden<PatternsScreen>(variant, suffix: 'patterns');
    });

    testAdaptiveWidgets('renders the patterns that the bot checks now', (
      tester,
      variant,
    ) async {
      final server = FakeMindServerService()
        ..respond('list-patterns', uncheckedPatternsJson);
      await tester.pumpPatternsScreen(variant, server);

      await tester.expectGolden<PatternsScreen>(variant, suffix: 'checking');
    });

    testAdaptiveWidgets('renders no pattern', (tester, variant) async {
      final server = FakeMindServerService()
        ..respond('list-patterns', const {'patterns': <Object?>[]});
      await tester.pumpPatternsScreen(variant, server);

      await tester.expectGolden<PatternsScreen>(variant, suffix: 'empty');
    });

    testAdaptiveWidgets('renders an error when the server is offline', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternsScreen(
        variant,
        FakeMindServerService(isConnected: false),
      );

      await tester.expectGolden<PatternsScreen>(variant, suffix: 'offline');
    });

    testAdaptiveWidgets('keeps the patterns whose name holds the search', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternsScreen(variant, PatternsMindServer());

      await tester.enterText(find.byType(TextField), 'base');
      await tester.pumpAndSettle();

      expect(find.text('starter_base'), findsOneWidget);
      expect(find.text('pen'), findsNothing);
      expect(find.text('prepare_nether'), findsNothing);
    });
  });
}
