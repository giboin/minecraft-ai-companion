import 'dart:async';

import 'package:mindmine/modules/bot_server/domain/models/bot_server_state.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'bot_server_providers.g.dart';

@Riverpod(keepAlive: true)
BotServerService botServerService(Ref _) =>
    throw StateError('The bootstrap of the app gives the bot server service');

@riverpod
class BotServerRestarts extends _$BotServerRestarts {
  @override
  int build() => 0;

  void restart() => state++;
}

@riverpod
Stream<BotServerState> botServer(Ref ref) async* {
  ref.watch(botServerRestartsProvider);
  final service = ref.watch(botServerServiceProvider);
  ref.onDispose(() => unawaited(service.stop()));
  try {
    await service.start();
    yield const BotServerRunning();
    await service.waitForExit();
  } on BotServerException catch (exception) {
    yield BotServerFailed(reason: exception.lastLogLine);
  }
}
