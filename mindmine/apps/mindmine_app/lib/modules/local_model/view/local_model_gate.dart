import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/view/model_setup_screen.dart';
import 'package:mindmine/modules/local_model/view/model_status_bar.dart';

class LocalModelGate extends ConsumerWidget {
  const LocalModelGate({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final models$ = ref.watch(localModelsProvider);
    final models = models$.value;

    if (models == null) {
      return models$.hasError
          ? const ModelSetupScreen()
          : const Scaffold(body: Center(child: CircularProgressIndicator()));
    }

    return models.isEmpty
        ? const ModelSetupScreen()
        : Column(
            children: [
              Expanded(child: child),
              ModelStatusBar(models: models),
            ],
          );
  }
}
