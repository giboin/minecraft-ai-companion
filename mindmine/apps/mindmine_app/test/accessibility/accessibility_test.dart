import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/agent_settings_dialog.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../helpers/agent_fixtures.dart';
import '../helpers/pump_app.dart';
import '../helpers/tester_localizations.dart';

Future<void> _pumpAgents(WidgetTester tester) async {
  final server = buildFakeMindServerService();
  await tester.pumpWholeApp(
    overrides: [mindServerServiceProvider.overrideWithValue(server)],
  );
  await tester.pumpAndSettle();
  await tester.receiveAgents(server);
}

final _screenStates = <String, Future<void> Function(WidgetTester tester)>{
  'agents screen with no agent': (tester) async {
    await tester.pumpWholeApp();
    await tester.pumpAndSettle();
  },
  'agents screen with no server': (tester) async {
    await tester.pumpWholeApp(
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          buildFakeMindServerService(isConnected: false),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'agents screen': _pumpAgents,
  'agents screen with an open inventory': (tester) async {
    await _pumpAgents(tester);
    await tester.tap(find.text(tester.l10n.inventoryTitle).first);
    await tester.pumpAndSettle();
  },
  'shutdown confirmation': (tester) async {
    await tester.pumpWholeApp();
    await tester.pumpAndSettle();
    await tester.tap(find.text(tester.l10n.fullShutdown));
    await tester.pumpAndSettle();
  },
  'agent creation dialog': (tester) async {
    await tester.pumpApp(const CreateAgentDialog());
    await tester.pumpAndSettle();
  },
  'agent settings dialog with no server': (tester) async {
    await tester.pumpApp(
      const AgentSettingsDialog(agentName: 'andy'),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          buildFakeMindServerService(isConnected: false),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'agent settings dialog': (tester) async {
    await tester.pumpApp(const AgentSettingsDialog(agentName: 'andy'));
    await tester.pumpAndSettle();
  },
};

void main() {
  group('Accessibility', () {
    for (final MapEntry(key: name, value: pumpScreen)
        in _screenStates.entries) {
      testWidgets('$name has large and labelled tap targets', (tester) async {
        final semantics = tester.ensureSemantics();
        await pumpScreen(tester);
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        semantics.dispose();
      });

      testWidgets('$name fits a text twice as large', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

        await pumpScreen(tester);

        expect(tester.takeException(), isNull);
      });
    }
  });
}
