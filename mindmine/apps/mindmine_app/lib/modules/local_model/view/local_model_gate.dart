import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_setup_screen.dart';
import 'package:mindmine/modules/local_model/view/model_status_bar.dart';
import 'package:mindmine/shared/view/stop_at_exit.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class LocalModelGate extends ConsumerWidget {
  const LocalModelGate({required this.builder, super.key});

  final Widget Function(Widget modelStatus) builder;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final models$ = ref.watch(localModelsProvider);
    final models = models$.value;

    return StopAtExit(
      onExit: () => runStopModelServer(ref),
      child: switch ((models, models$.hasError)) {
        (null, false) => Scaffold(
          body: AppBackdrop(
            child: Center(
              child: CircularProgressIndicator(
                semanticsLabel: l10n.modelsLoading,
              ),
            ),
          ),
        ),
        (null, true) || (IList(isEmpty: true), _) => const ModelSetupScreen(),
        (final foundModels?, _) => builder(ModelStatusBar(models: foundModels)),
      },
    );
  }
}
