import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_picker.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _statusDotSize = 8.0;

class ModelStatusBar extends ConsumerWidget {
  const ModelStatusBar({required this.models, super.key});

  final IList<LocalModel> models;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final server = ref.watch(modelServerProvider).value;
    final import = ref.watch(importModelMutation);

    final (status, statusColor, textColor, canRestart) = switch (server) {
      ModelServerReady(:final model) => (
        l10n.modelReady(model.name),
        theme.colors.success,
        theme.colors.foreground,
        false,
      ),
      ModelServerFailed(:final model, :final reason) => (
        l10n.modelFailed(model.name, reason),
        theme.colors.destructive,
        theme.colors.destructive,
        true,
      ),
      ModelServerPortBusy(:final model) => (
        l10n.modelPortBusy(model.name, '$modelServerPort'),
        theme.colors.destructive,
        theme.colors.destructive,
        true,
      ),
      ModelServerStarting(:final model) => (
        l10n.modelStarting(model.name),
        theme.colors.warning,
        theme.colors.foreground,
        false,
      ),
      ModelServerStopped() || null => (
        l10n.modelStopped,
        theme.colors.mutedForeground,
        theme.colors.foreground,
        false,
      ),
    };
    final (isImporting, hasImportFailed) = switch (import) {
      MutationPending() => (true, false),
      MutationError() => (false, true),
      MutationIdle() || MutationSuccess() => (false, false),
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
              child: Text.rich(
                TextSpan(
                  children: [
                    WidgetSpan(
                      alignment: .middle,
                      child: Padding(
                        padding: .only(right: theme.spacing.s2),
                        child: Icon(
                          Icons.circle,
                          size: _statusDotSize,
                          color: statusColor,
                        ),
                      ),
                    ),
                    TextSpan(text: status),
                    if (hasImportFailed)
                      TextSpan(text: ' ${l10n.modelImportFailed}'),
                  ],
                ),
                style: theme.textStyles.caption(
                  color: hasImportFailed ? theme.colors.destructive : textColor,
                ),
              ),
            ),
            Wrap(
              crossAxisAlignment: .center,
              spacing: theme.spacing.s3,
              runSpacing: theme.spacing.s2,
              children: [
                if (models.length > 1) ModelPicker(models: models),
                if (canRestart)
                  TextButton(
                    onPressed: () => unawaited(runRestartModelServer(ref)),
                    child: Text(l10n.modelRestart),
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
