import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';

final botServerMutation = Mutation<void>();

Future<void> runRestartBotServer(MutationTarget target) {
  return botServerMutation.run(target, (tsx) async {
    tsx.get(botServerRestartsProvider.notifier).restart();
  });
}

Future<void> runStopBotServer(MutationTarget target) {
  return botServerMutation.run(
    target,
    (tsx) => tsx.get(botServerServiceProvider).stop(),
  );
}
