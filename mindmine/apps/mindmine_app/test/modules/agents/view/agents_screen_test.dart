import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../helpers/agent_fixtures.dart';
import '../../../helpers/mocks.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<FakeMindServerService> pumpAgentsScreen(
    WindowConfigData variant, {
    bool isConnected = true,
  }) async {
    final server = buildFakeMindServerService(isConnected: isConnected);
    await pumpWholeApp(
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();

    return server;
  }
}

void main() {
  group('AgentsScreen', () {
    testAdaptiveWidgets('renders no agent when the server is offline', (
      tester,
      variant,
    ) async {
      await tester.pumpAgentsScreen(variant, isConnected: false);

      await tester.expectGolden<AgentsScreen>(variant, suffix: 'offline');
    });

    testAdaptiveWidgets('renders the agents with an open inventory', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentsScreen(variant);
      await tester.receiveAgents(server);
      await tester.tap(find.text(tester.l10n.inventoryTitle).first);
      await tester.pumpAndSettle();

      await tester.expectGolden<AgentsScreen>(variant, suffix: 'agents');
    });

    testAdaptiveWidgets('sends the message of the field to the agent', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentsScreen(variant);
      await tester.receiveAgents(server);
      server.emittedEvents.clear();

      await tester.enterText(find.byType(TextField).first, ' come here ');
      await tester.pump();
      await tester.tap(find.text(tester.l10n.send).first);
      await tester.pump();

      expect(
        server.emittedEvents,
        equals([
          [
            'send-message',
            'andy',
            {'from': 'ADMIN', 'message': 'come here'},
          ],
        ]),
      );
      expect(find.text(' come here '), findsNothing);
    });

    testAdaptiveWidgets('connects an agent that is offline', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentsScreen(variant);
      await tester.receiveAgents(server);
      server.emittedEvents.clear();

      await tester.tap(find.text('carl'));
      await tester.pump();
      await tester.tap(find.text(tester.l10n.connect));
      await tester.pump();

      expect(
        server.emittedEvents,
        equals([
          ['start-agent', 'carl'],
        ]),
      );
    });

    testAdaptiveWidgets('removes an agent only after a confirmation', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentsScreen(variant);
      await tester.receiveAgents(server);
      server.emittedEvents.clear();

      await tester.tap(find.text(tester.l10n.remove));
      await tester.pumpAndSettle();
      expect(server.emittedEvents, isEmpty);

      await tester.tap(find.text(tester.l10n.remove).last);
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents,
        equals([
          ['destroy-agent', 'andy'],
        ]),
      );
    });

    testAdaptiveWidgets('forgets the agents when the connection stops', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentsScreen(variant);
      await tester.receiveAgents(server);

      server.changeConnection(isConnected: false);
      await tester.pumpAndSettle();

      expect(find.text(tester.l10n.agentsEmpty), findsOneWidget);
    });

    testAdaptiveWidgets('shuts the server down only after a confirmation', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentsScreen(variant);
      server.emittedEvents.clear();

      await tester.tap(find.byTooltip(tester.l10n.serverMenu));
      await tester.pumpAndSettle();
      await tester.tap(find.text(tester.l10n.fullShutdown));
      await tester.pumpAndSettle();
      expect(server.emittedEvents, isEmpty);

      await tester.tap(find.text(tester.l10n.fullShutdown).last);
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents,
        equals([
          ['shutdown'],
        ]),
      );
    });
  });
}
