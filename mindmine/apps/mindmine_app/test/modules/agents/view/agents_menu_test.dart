import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agents_menu.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../helpers/agent_fixtures.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

void main() {
  group('AgentsMenu', () {
    testAdaptiveWidgets('renders the advanced actions', (
      tester,
      variant,
    ) async {
      await tester.pumpWholeApp(windowConfig: variant);
      await tester.pumpAndSettle();

      await tester.tap(find.byType(AgentsMenu));
      await tester.pumpAndSettle();

      await tester.expectGolden<AgentsScreen>(variant, suffix: 'menu');
    });

    testAdaptiveWidgets('opens the agent creation dialog', (
      tester,
      variant,
    ) async {
      await tester.pumpWholeApp(windowConfig: variant);
      await tester.pumpAndSettle();

      await tester.tap(find.byType(AgentsMenu));
      await tester.pumpAndSettle();
      await tester.tap(find.text(tester.l10n.newAgent));
      await tester.pumpAndSettle();

      expect(find.byType(CreateAgentDialog), findsOneWidget);
    });

    testAdaptiveWidgets('disconnects all the agents', (tester, variant) async {
      final server = buildFakeMindServerService();
      await tester.pumpWholeApp(
        windowConfig: variant,
        overrides: [mindServerServiceProvider.overrideWithValue(server)],
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(AgentsMenu));
      await tester.pumpAndSettle();
      await tester.tap(find.text(tester.l10n.disconnectAllAgents));
      await tester.pumpAndSettle();

      expect(server.emittedEvents, contains(equals(['stop-all-agents'])));
    });
  });
}
