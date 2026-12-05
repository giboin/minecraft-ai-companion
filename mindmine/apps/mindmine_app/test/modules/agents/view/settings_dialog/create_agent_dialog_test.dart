import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/agent_fixtures.dart';
import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<FakeMindServerService> pumpDialogAndPickProfile(
    WindowConfigData variant,
    String profileText,
  ) async {
    final server = buildFakeMindServerService();
    await pumpApp(
      const CreateAgentDialog(),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(server),
        profileFileReaderProvider.overrideWithValue(() async => profileText),
      ],
    );
    await pumpAndSettle();
    await tap(find.text(l10n.pickProfile));
    await pumpAndSettle();

    return server;
  }

  bool get canCreateAgent =>
      widget<FilledButton>(find.widgetWithText(FilledButton, l10n.createAgent))
          .onPressed !=
      null;
}

void main() {
  group('CreateAgentDialog', () {
    testAdaptiveWidgets('renders the settings and waits for a profile', (
      tester,
      variant,
    ) async {
      await tester.pumpApp(const CreateAgentDialog(), windowConfig: variant);
      await tester.pumpAndSettle();

      expect(tester.canCreateAgent, isFalse);
      await tester.expectGolden<CreateAgentDialog>(variant);
    });

    testAdaptiveWidgets('refuses a profile that is not a JSON object', (
      tester,
      variant,
    ) async {
      await tester.pumpDialogAndPickProfile(variant, '["andy"]');

      expect(find.text(tester.l10n.profileInvalid), findsOneWidget);
      expect(tester.canCreateAgent, isFalse);
    });

    testAdaptiveWidgets(
      'sends the profile and shows the refusal of the server',
      (tester, variant) async {
        final server = await tester.pumpDialogAndPickProfile(
          variant,
          '{"name": "andy"}',
        );
        expect(find.text(tester.l10n.profilePicked('andy')), findsOneWidget);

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
                'profile': {'name': 'andy'},
              },
            ]),
          ),
        );
        expect(find.text('Agent already exists'), findsOneWidget);
        await tester.expectGolden<CreateAgentDialog>(
          variant,
          suffix: 'refused',
        );
      },
    );
  });
}
