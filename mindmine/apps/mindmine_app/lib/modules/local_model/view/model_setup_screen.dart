import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _contentMaxWidth = 480.0;
const _bytesPerGigabyte = 1000 * 1000 * 1000;
const _percentScale = 100;

class ModelSetupScreen extends ConsumerWidget {
  const ModelSetupScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final download = ref.watch(downloadModelMutation);
    final import = ref.watch(importModelMutation);
    final isBusy = switch ((download, import)) {
      (MutationPending(), _) || (_, MutationPending()) => true,
      _ => false,
    };

    return Scaffold(
      body: Center(
        child: SingleChildScrollView(
          padding: theme.edgeInsets.p4,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: _contentMaxWidth),
            child: Column(
              crossAxisAlignment: .stretch,
              children: [
                Text(
                  l10n.modelSetupTitle,
                  style: theme.textStyles.title(),
                  textAlign: .center,
                ),
                const AppGap.g3(),
                Text(
                  l10n.modelSetupHint,
                  style: theme.textStyles.body(
                    color: theme.colors.mutedForeground,
                  ),
                  textAlign: .center,
                ),
                const AppGap.g4(),
                FilledButton(
                  onPressed: isBusy
                      ? null
                      : () => unawaited(runDownloadRecommendedModel(ref)),
                  child: Text(
                    l10n.modelDownloadRecommended(
                      recommendedModelLabel,
                      recommendedModelBytes / _bytesPerGigabyte,
                    ),
                  ),
                ),
                const AppGap.g3(),
                OutlinedButton(
                  onPressed: isBusy
                      ? null
                      : () => unawaited(runImportModel(ref)),
                  child: Text(l10n.modelPickFile),
                ),
                const AppGap.g4(),
                const _ModelSetupProgress(),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ModelSetupProgress extends ConsumerWidget {
  const _ModelSetupProgress();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final download = ref.watch(downloadModelMutation);
    final import = ref.watch(importModelMutation);
    final fraction = ref.watch(modelDownloadProgressProvider)?.fraction;

    final (message, isFailure, progressLabel) = switch ((download, import)) {
      (MutationPending(), _) => (
        l10n.modelDownloadProgress(((fraction ?? 0) * _percentScale).floor()),
        false,
        l10n.modelDownloadLabel,
      ),
      (_, MutationPending()) => (
        l10n.modelImportProgress,
        false,
        l10n.modelImportProgress,
      ),
      (MutationError(), _) => (l10n.modelDownloadFailed, true, null),
      (_, MutationError()) => (l10n.modelImportFailed, true, null),
      _ => (null, false, null),
    };
    if (message == null) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: .stretch,
      children: [
        if (progressLabel != null)
          LinearProgressIndicator(
            value: fraction,
            semanticsLabel: progressLabel,
          ),
        const AppGap.g2(),
        Semantics(
          liveRegion: isFailure,
          excludeSemantics: !isFailure,
          label: isFailure ? message : null,
          child: Text(
            message,
            style: theme.textStyles.caption(
              color: isFailure
                  ? theme.colors.destructive
                  : theme.colors.mutedForeground,
            ),
            textAlign: .center,
          ),
        ),
      ],
    );
  }
}
