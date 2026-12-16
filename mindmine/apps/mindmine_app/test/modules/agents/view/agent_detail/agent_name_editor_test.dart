import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_name_editor.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/agent_fixtures.dart';
import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<List<String>> pumpNameEditor(
    WindowConfigData variant,
    FakeMindServerService server,
  ) async {
    final newNames = <String>[];
    await pumpApp(
      AgentNameEditor(
        agentName: 'andy',
        onRenamed: newNames.add,
        renameRequests: RenameRequests(),
      ),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await tap(find.byTooltip(l10n.renameOf('andy')));
    await pumpAndSettle();

    return newNames;
  }

  Future<void> submitName(String newName) async {
    await enterText(find.byType(TextField), newName);
    await testTextInput.receiveAction(.done);
    await pumpAndSettle();
  }
}

void main() {
  group('AgentNameEditor', () {
    testAdaptiveWidgets('renames the bot when the player presses Enter', (
      tester,
      variant,
    ) async {
      final server = FakeMindServerService(
        responses: const IMapConst({
          'rename-agent': {'success': true},
        }),
      );
      final newNames = await tester.pumpNameEditor(variant, server);
      expect(find.text(tester.l10n.renameHint), findsOneWidget);
      await tester.expectGolden<AgentNameEditor>(variant, suffix: 'editing');

      await tester.submitName(' max ');

      expect(
        server.emittedEvents,
        equals([
          ['rename-agent', 'andy', 'max'],
        ]),
      );
      expect(newNames, equals(['max']));
      expect(find.byType(TextField), findsNothing);
    });

    testAdaptiveWidgets('shows a name refusal and stays open', (
      tester,
      variant,
    ) async {
      final newNames = await tester.pumpNameEditor(
        variant,
        buildFakeMindServerService(),
      );

      await tester.submitName('bob');

      expect(find.text(tester.l10n.nameTaken('bob')), findsOneWidget);
      expect(newNames, isEmpty);
    });

    testAdaptiveWidgets('cancels on Escape and sends nothing', (
      tester,
      variant,
    ) async {
      final server = FakeMindServerService();
      await tester.pumpNameEditor(variant, server);

      await tester.enterText(find.byType(TextField), 'max');
      await tester.sendKeyEvent(.escape);
      await tester.pumpAndSettle();

      expect(find.byType(TextField), findsNothing);
      expect(find.text('andy'), findsOneWidget);
      expect(server.emittedEvents, isEmpty);
    });
  });
}
