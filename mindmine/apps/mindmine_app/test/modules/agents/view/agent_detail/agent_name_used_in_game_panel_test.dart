import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_name_used_in_game_panel.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/agent_fixtures.dart';
import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<FakeMindServerService> pumpNameUsedInGame(
    WindowConfigData variant,
  ) async {
    final server = buildFakeMindServerService();
    await pumpWholeApp(
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();
    await receiveNameUsedInGameAgents(server);
    server.emittedEvents.clear();

    return server;
  }
}

void main() {
  group('AgentNameUsedInGamePanel', () {
    testAdaptiveWidgets('tells that the name is taken in the game', (
      tester,
      variant,
    ) async {
      await tester.pumpNameUsedInGame(variant);

      expect(find.byType(AgentNameUsedInGamePanel), findsOneWidget);
      await tester.expectGolden<AgentsScreen>(
        variant,
        suffix: 'name_used_in_game',
      );
    });

    testAdaptiveWidgets('connects the agent in place of the other player', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpNameUsedInGame(variant);

      await tester.tap(find.text(tester.l10n.connectInPlaceOf('andy')));
      await tester.pump();

      expect(
        server.emittedEvents,
        equals([
          ['start-agent', 'andy'],
        ]),
      );
    });

    testAdaptiveWidgets('opens the name field of the agent with the keys', (
      tester,
      variant,
    ) async {
      await tester.pumpNameUsedInGame(variant);
      Focus.of(tester.element(find.text(tester.l10n.renameAgent)))
          .requestFocus();
      await tester.pump();

      await tester.sendKeyEvent(.enter);
      await tester.pumpAndSettle();

      final nameField = tester.widget<TextField>(find.byType(TextField).first);
      expect(FocusManager.instance.primaryFocus, equals(nameField.focusNode));
    });
  });
}
