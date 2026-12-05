import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/bot_server/infra/mutations/bot_server_mutations.dart';

import '../../../../helpers/bot_server_fakes.dart';

void main() {
  group('runStopBotServer', () {
    test('stops the server', () async {
      final server = FakeBotServerService();

      await runStopBotServer(buildBotServerContainer(server));

      expect(server.stopCount, equals(1));
    });
  });
}
