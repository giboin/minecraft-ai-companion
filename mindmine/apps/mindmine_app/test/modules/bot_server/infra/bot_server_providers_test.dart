import 'package:collection/collection.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/bot_server/domain/models/bot_server_state.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';

import '../../../helpers/bot_server_fakes.dart';

List<BotServerState> _listenToBotServer(ProviderContainer container) {
  final states = <BotServerState>[];
  container.listen(botServerProvider, (_, server$) {
    final state = server$.value;
    if (state != null) states.add(state);
  }, fireImmediately: true);

  return states;
}

void main() {
  group('botServer', () {
    test('starts the server', () async {
      final server = FakeBotServerService();
      final container = buildBotServerContainer(server);

      final states = _listenToBotServer(container);
      await pumpEventQueue();

      expect(server.startCount, equals(1));
      expect(states, equals(const [BotServerRunning()]));
    });

    test('tells why the server did not start', () async {
      final container = buildBotServerContainer(
        FakeBotServerService(
          startFailure: const BotServerException('/node/node is missing'),
        ),
      );

      final states = _listenToBotServer(container);
      await pumpEventQueue();

      expect(
        states,
        equals(const [BotServerFailed(reason: '/node/node is missing')]),
      );
    });

    test('tells why a running server stopped', () async {
      final server = FakeBotServerService();
      final container = buildBotServerContainer(server);

      final states = _listenToBotServer(container);
      await pumpEventQueue();
      server.exit('Exiting MindServer');
      await pumpEventQueue();

      expect(
        states.lastOrNull,
        equals(const BotServerFailed(reason: 'Exiting MindServer')),
      );
    });

    test('starts the server again after a restart', () async {
      final server = FakeBotServerService();
      final container = buildBotServerContainer(server);

      _listenToBotServer(container);
      await pumpEventQueue();
      container.read(botServerRestartsProvider.notifier).restart();
      await pumpEventQueue();

      expect(server.startCount, equals(2));
      expect(server.stopCount, equals(1));
    });
  });
}
