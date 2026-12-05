import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_setup_screen.dart';
import 'package:mindmine/modules/local_model/view/model_status_bar.dart';

class LocalModelGate extends ConsumerStatefulWidget {
  const LocalModelGate({required this.child, super.key});

  final Widget child;

  @override
  ConsumerState<LocalModelGate> createState() => _LocalModelGateState();
}

class _LocalModelGateState extends ConsumerState<LocalModelGate> {
  late final AppLifecycleListener _exitListener;

  @override
  void initState() {
    super.initState();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The model server is another process: it does not stop with the app.
    _exitListener = AppLifecycleListener(
      onExitRequested: () async {
        await runStopModelServer(ref);

        return .exit;
      },
    );
  }

  @override
  void dispose() {
    _exitListener.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final models$ = ref.watch(localModelsProvider);
    final models = models$.value;

    if (models == null) {
      return models$.hasError
          ? const ModelSetupScreen()
          : Scaffold(
              body: Center(
                child: CircularProgressIndicator(
                  semanticsLabel: l10n.modelsLoading,
                ),
              ),
            );
    }

    return models.isEmpty
        ? const ModelSetupScreen()
        : Column(
            children: [
              Expanded(child: widget.child),
              ModelStatusBar(models: models),
            ],
          );
  }
}
