import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';
import 'package:mindmine/modules/bot_server/view/bot_server_status_bar.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../helpers/agent_fixtures.dart';
import '../../../helpers/bot_server_fakes.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<void> pumpAppWithFailedBotServer(
    WindowConfigData variant,
    FakeBotServerService server,
  ) async {
    await pumpWholeApp(
      windowConfig: variant,
      overrides: [
        botServerServiceProvider.overrideWithValue(server),
        mindServerServiceProvider.overrideWithValue(
          buildFakeMindServerService(isConnected: false),
        ),
      ],
    );
    await pumpAndSettle();
  }
}

void main() {
  group('BotServerStatusBar', () {
    testAdaptiveWidgets('renders a server that failed', (
      tester,
      variant,
    ) async {
      await tester.pumpAppWithFailedBotServer(
        variant,
        FakeBotServerService(
          startFailure: const BotServerException(testBotServerFailure),
        ),
      );

      await tester.expectGolden<BotServerStatusBar>(variant, suffix: 'failed');
    });

    testAdaptiveWidgets('starts again a server that failed', (
      tester,
      variant,
    ) async {
      final server = FakeBotServerService(
        startFailure: const BotServerException(testBotServerFailure),
      );
      await tester.pumpAppWithFailedBotServer(variant, server);

      await tester.tap(find.text(tester.l10n.botServerRestart));
      await tester.pumpAndSettle();

      expect(server.startCount, equals(2));
    });

    testAdaptiveWidgets('shows nothing when the server is online', (
      tester,
      variant,
    ) async {
      await tester.pumpWholeApp(windowConfig: variant);
      await tester.pumpAndSettle();

      expect(find.text(tester.l10n.botServerStarting), findsNothing);
      expect(find.text(tester.l10n.botServerRestart), findsNothing);
    });
  });
}
