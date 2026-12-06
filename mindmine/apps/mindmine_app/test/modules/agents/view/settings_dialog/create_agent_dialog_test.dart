import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/agent_fixtures.dart';
import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<FakeMindServerService> pumpCreateAgentDialog(
    WindowConfigData variant,
  ) async {
    final server = buildFakeMindServerService();
    await pumpApp(
      const CreateAgentDialog(),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();

    return server;
  }

  Future<void> enterProfile({
    required String name,
    required String persona,
  }) async {
    await enterText(find.widgetWithText(TextField, l10n.profileName), name);
    await enterText(find.widgetWithText(TextField, l10n.persona), persona);
    await pump();
  }

  bool get canCreateAgent =>
      widget<FilledButton>(find.widgetWithText(FilledButton, l10n.createAgent))
          .onPressed !=
      null;
}

void main() {
  group('CreateAgentDialog', () {
    testAdaptiveWidgets('asks a name before it creates the bot', (
      tester,
      variant,
    ) async {
      await tester.pumpCreateAgentDialog(variant);

      expect(tester.canCreateAgent, isFalse);
      await tester.expectGolden<CreateAgentDialog>(variant);
    });

    testAdaptiveWidgets('shows the settings under the advanced settings', (
      tester,
      variant,
    ) async {
      await tester.pumpCreateAgentDialog(variant);
      expect(find.byKey(const ValueKey('port')), findsNothing);

      await tester.tap(find.text(tester.l10n.advancedSettings));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('port')), findsOneWidget);
    });

    testAdaptiveWidgets(
      'sends the profile and shows a name refusal of the server',
      (tester, variant) async {
        final server = await tester.pumpCreateAgentDialog(variant);
        await tester.enterProfile(name: ' andy ', persona: 'A calm bot.');
        expect(tester.canCreateAgent, isTrue);

        await tester.tap(find.text(tester.l10n.createAgent).last);
        await tester.pumpAndSettle();

        expect(
          server.emittedEvents,
          contains(
            equals([
              'create-agent',
              {
                'host': '127.0.0.1',
                'port': 55916,
                'load_memory': false,
                'only_chat_with': <Object?>[],
                'profile': {'name': 'andy', 'persona': 'A calm bot.'},
              },
            ]),
          ),
        );
        expect(find.text(tester.l10n.nameTaken('andy')), findsOneWidget);

        await tester.enterText(
          find.widgetWithText(TextField, tester.l10n.profileName),
          'max',
        );
        await tester.pumpAndSettle();
        expect(find.text(tester.l10n.nameTaken('andy')), findsNothing);
        await tester.enterText(
          find.widgetWithText(TextField, tester.l10n.profileName),
          'andy',
        );
        await tester.pumpAndSettle();
        await tester.expectGolden<CreateAgentDialog>(
          variant,
          suffix: 'refused',
        );
      },
    );
  });
}
