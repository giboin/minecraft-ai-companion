import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/bot_server/infra/mutations/bot_server_mutations.dart';
import 'package:mindmine/modules/bot_server/view/bot_server_status_bar.dart';
import 'package:mindmine/shared/view/stop_at_exit.dart';

class BotServerGate extends ConsumerWidget {
  const BotServerGate({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return StopAtExit(
      onExit: () => runStopBotServer(ref),
      child: Column(
        children: [
          Expanded(child: child),
          const BotServerStatusBar(),
        ],
      ),
    );
  }
}
