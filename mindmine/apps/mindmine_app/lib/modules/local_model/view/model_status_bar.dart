import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ModelStatusBar extends ConsumerWidget {
  const ModelStatusBar({required this.models, super.key});

  final IList<LocalModel> models;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final server$ = ref.watch(modelServerProvider);
    final selectedModel = ref.watch(selectedModelProvider).value;
    final isImporting = ref.watch(importModelMutation) is MutationPending;

    final (status, statusColor) = switch (server$.value) {
      ModelServerReady(:final model) => (
        l10n.modelReady(model.name),
        theme.colors.success,
      ),
      ModelServerFailed(:final model, :final reason) => (
        l10n.modelFailed(model.name, reason),
        theme.colors.destructive,
      ),
      ModelServerStarting(:final model) => (
        l10n.modelStarting(model.name),
        theme.colors.mutedForeground,
      ),
      ModelServerStopped() ||
      null => (l10n.modelStopped, theme.colors.mutedForeground),
    };

    return Material(
      color: theme.colors.background,
      child: Container(
        width: .infinity,
        padding: theme.edgeInsets.p4,
        child: Wrap(
          alignment: .spaceBetween,
          crossAxisAlignment: .center,
          spacing: theme.spacing.s3,
          runSpacing: theme.spacing.s2,
          children: [
            Semantics(
              liveRegion: true,
              child: Text(
                status,
                style: theme.textStyles.caption(color: statusColor),
              ),
            ),
            Wrap(
              crossAxisAlignment: .center,
              spacing: theme.spacing.s3,
              runSpacing: theme.spacing.s2,
              children: [
                if (models.length > 1)
                  DropdownButton<LocalModel>(
                    value: selectedModel,
                    hint: Text(l10n.modelSelect),
                    onChanged: (model) {
                      if (model != null) unawaited(runSelectModel(ref, model));
                    },
                    items: [
                      for (final model in models)
                        DropdownMenuItem(value: model, child: Text(model.name)),
                    ],
                  ),
                TextButton(
                  onPressed: isImporting
                      ? null
                      : () => unawaited(runImportModel(ref)),
                  child: Text(
                    isImporting ? l10n.modelImportProgress : l10n.modelAdd,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
