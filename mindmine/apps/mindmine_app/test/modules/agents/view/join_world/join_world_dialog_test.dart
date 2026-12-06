import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/join_world/join_world_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const _world = {
  'host': '127.0.0.1',
  'port': 55916,
  'name': 'liandrox - New World',
  'version': '1.21.8',
};

extension on WidgetTester {
  Future<FakeMindServerService> pumpDialog(
    WindowConfigData variant, {
    required List<Object?> worlds,
    Object? creation,
  }) async {
    final server = FakeMindServerService(
      responses: {
        'list-worlds': {'worlds': worlds},
        'join-world': creation,
      }.lock,
    );
    await pumpApp(
      const JoinWorldDialog(),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();

    return server;
  }
}

void main() {
  group('JoinWorldDialog', () {
    testAdaptiveWidgets('renders no world', (tester, variant) async {
      await tester.pumpDialog(variant, worlds: const []);

      await tester.expectGolden<JoinWorldDialog>(variant, suffix: 'empty');
    });

    testAdaptiveWidgets('sends an agent to the world of the list', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpDialog(
        variant,
        worlds: const [_world],
        creation: const {'success': true},
      );
      await tester.expectGolden<JoinWorldDialog>(variant);

      await tester.tap(find.text(tester.l10n.worldJoin).first);
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents,
        contains(
          equals([
            'join-world',
            {'host': '127.0.0.1', 'port': 55916},
          ]),
        ),
      );
      expect(find.byType(JoinWorldDialog), findsNothing);
    });

    testAdaptiveWidgets('sends an agent to the address of the player', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpDialog(
        variant,
        worlds: const [],
        creation: const {'success': true},
      );

      await tester.enterText(
        find.widgetWithText(TextField, tester.l10n.worldPortField),
        '25565',
      );
      await tester.pump();
      await tester.tap(find.text(tester.l10n.worldJoin));
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents,
        contains(
          equals([
            'join-world',
            {'host': 'localhost', 'port': 25565},
          ]),
        ),
      );
      expect(find.byType(JoinWorldDialog), findsNothing);
    });

    testAdaptiveWidgets('shows the refusal of the server', (
      tester,
      variant,
    ) async {
      await tester.pumpDialog(
        variant,
        worlds: const [_world],
        creation: const {'success': false, 'error': 'Agent already exists'},
      );

      await tester.tap(find.text(tester.l10n.worldJoin).first);
      await tester.pumpAndSettle();

      expect(find.text('Agent already exists'), findsOneWidget);
    });
  });
}
