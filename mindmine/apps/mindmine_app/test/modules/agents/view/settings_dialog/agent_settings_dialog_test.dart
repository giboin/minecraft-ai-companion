import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/agent_settings_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/agent_fixtures.dart';
import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<FakeMindServerService> pumpAgentSettingsDialog(
    WindowConfigData variant,
  ) async {
    final server = buildFakeMindServerService();
    await pumpApp(
      const AgentSettingsDialog(agentName: 'andy'),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();
    server.emittedEvents.clear();

    return server;
  }

  Future<void> enterPort(String port) async {
    await tap(find.text(l10n.advancedSettings));
    await pumpAndSettle();
    await enterText(
      find.descendant(
        of: find.byKey(const ValueKey('port')),
        matching: find.byType(TextField),
      ),
      port,
    );
    await pump();
  }

  bool isEnabled(String buttonLabel) =>
      widget<ButtonStyleButton>(
        find.ancestor(
          of: find.text(buttonLabel),
          matching: find.bySubtype<ButtonStyleButton>(),
        ),
      ).onPressed !=
      null;
}

void main() {
  group('AgentSettingsDialog', () {
    testAdaptiveWidgets('renders the settings of the agent', (
      tester,
      variant,
    ) async {
      await tester.pumpAgentSettingsDialog(variant);

      expect(tester.isEnabled(tester.l10n.applyAndRestart), isFalse);
      await tester.expectGolden<AgentSettingsDialog>(variant);
    });

    testAdaptiveWidgets('renders an error when the server is offline', (
      tester,
      variant,
    ) async {
      await tester.pumpApp(
        const AgentSettingsDialog(agentName: 'andy'),
        windowConfig: variant,
        overrides: [
          mindServerServiceProvider.overrideWithValue(
            buildFakeMindServerService(isConnected: false),
          ),
        ],
      );
      await tester.pumpAndSettle();

      await tester.expectGolden<AgentSettingsDialog>(variant, suffix: 'error');
    });

    testAdaptiveWidgets('applies the changed settings with the profile', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpAgentSettingsDialog(variant);

      await tester.enterPort('25565');
      await tester.tap(find.text(tester.l10n.applyAndRestart));
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents,
        equals([
          [
            'set-agent-settings',
            'andy',
            {
              'host': '127.0.0.1',
              'port': 25565,
              'load_memory': true,
              'only_chat_with': <Object?>[],
              'profile': {'name': 'andy', 'persona': 'A cheerful companion.'},
            },
          ],
        ]),
      );
    });

    testAdaptiveWidgets('applies a new persona', (tester, variant) async {
      final server = await tester.pumpAgentSettingsDialog(variant);
      expect(find.text('A cheerful companion.'), findsOneWidget);

      await tester.enterText(
        find.widgetWithText(TextField, 'A cheerful companion.'),
        'A quiet companion.',
      );
      await tester.pump();
      expect(find.text(tester.l10n.settingsChangedCount(1)), findsOneWidget);
      await tester.tap(find.text(tester.l10n.applyAndRestart));
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents,
        equals([
          [
            'set-agent-settings',
            'andy',
            containsPair('profile', {
              'name': 'andy',
              'persona': 'A quiet companion.',
            }),
          ],
        ]),
      );
    });

    testAdaptiveWidgets('discards the changes of the fields', (
      tester,
      variant,
    ) async {
      await tester.pumpAgentSettingsDialog(variant);

      await tester.enterPort('25565');
      await tester.tap(find.text(tester.l10n.discardChanges));
      await tester.pump();

      expect(find.text('55916'), findsOneWidget);
      expect(tester.isEnabled(tester.l10n.applyAndRestart), isFalse);
    });
  });
}
