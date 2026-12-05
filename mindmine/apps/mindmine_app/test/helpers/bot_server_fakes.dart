import 'dart:async';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';

const testBotServerFailure =
    'Error: listen EADDRINUSE: address already in use ::1:8080';

class FakeBotServerService implements BotServerService {
  FakeBotServerService({this.startFailure});

  final BotServerException? startFailure;
  int startCount = 0;
  int stopCount = 0;

  @override
  final File node = File('/node/node');

  @override
  final Directory botDirectory = Directory('/bot');

  @override
  final Directory dataDirectory = Directory('/data/bot');

  @override
  final int port = 8080;

  final _exit = Completer<void>();

  @override
  Future<void> start() async {
    startCount++;
    final failure = startFailure;
    if (failure != null) throw failure;
  }

  void exit(String lastLogLine) =>
      _exit.completeError(BotServerException(lastLogLine));

  @override
  Future<void> waitForExit() => _exit.future;

  @override
  Future<void> stop() async => stopCount++;
}

ProviderContainer buildBotServerContainer(FakeBotServerService server) {
  final container = ProviderContainer(
    overrides: [botServerServiceProvider.overrideWithValue(server)],
  );
  addTearDown(container.dispose);

  return container;
}
