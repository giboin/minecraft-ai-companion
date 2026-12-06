import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_setup_screen.dart';
import 'package:mindmine/modules/local_model/view/model_status_bar.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine/shared/view/stop_at_exit.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class LocalModelGate extends ConsumerWidget {
  const LocalModelGate({required this.builder, super.key});

  final Widget Function(Widget modelStatus) builder;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final models$ = ref.watch(localModelsProvider);
    final botsModel$ = ref.watch(savedBotsModelProvider);
    final isConnected = ref.watch(mindServerConnectionProvider).value ?? false;

    return StopAtExit(
      onExit: () => runStopModelServer(ref),
      child: switch ((
        botsModel$.value?.choice,
        botsModel$.hasError,
        isConnected,
        models$.value,
        models$.hasError,
      )) {
        (ServerModelChoice() || ServiceModelChoice(), _, _, _, _) => builder(
          const ModelStatusBar(),
        ),
        (null, false, true, _, _) || (_, _, _, null, false) => Scaffold(
          body: AppBackdrop(
            child: Center(
              child: CircularProgressIndicator(
                semanticsLabel: l10n.modelsLoading,
              ),
            ),
          ),
        ),
        (_, _, _, null, true) ||
        (_, _, _, IList(isEmpty: true), _) => const ModelSetupScreen(),
        _ => builder(const ModelStatusBar()),
      },
    );
  }
}
