import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';
import 'package:mindmine/shared/services/helper_process/helper_process_service.dart';

void main() {
  group('BotServerService', () {
    test('tells which file of the app is missing', () async {
      final service = BotServerService(
        node: File('/no-folder/node'),
        botDirectory: Directory('/no-folder/bot'),
        dataDirectory: Directory('/no-folder/data'),
        port: 8080,
        processes: const HelperProcessService(),
      );

      await expectLater(
        service.start,
        throwsA(
          isA<BotServerException>().having(
            (exception) => exception.lastLogLine,
            'lastLogLine',
            '/no-folder/node is missing',
          ),
        ),
      );
    });
  });
}
