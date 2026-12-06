import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/domain/usecases/service_of.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog_tab.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noServiceName = '';

class ModelStatusBar extends ConsumerWidget {
  const ModelStatusBar({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final choice = ref.watch(savedBotsModelProvider).value?.choice;
    final server = ref.watch(modelServerProvider).value;
    final serviceName = switch (choice) {
      ServiceModelChoice(:final api) =>
        serviceOf(
              ref.watch(modelSourcesProvider).value?.services ??
                  const IList.empty(),
              api,
            )?.name ??
            api,
      AppModelChoice() || ServerModelChoice() || null => _noServiceName,
    };

    final (status, statusColor, textColor, canRestart) = switch ((
      choice,
      server,
    )) {
      (
        ServerModelChoice(:final modelName) ||
            ServiceModelChoice(:final modelName),
        _,
      ) =>
        (
          l10n.modelChosen(modelName.isEmpty ? serviceName : modelName),
          theme.colors.success,
          theme.colors.mutedForeground,
          false,
        ),
      (_, ModelServerReady(:final model)) => (
        l10n.modelReady(model.name),
        theme.colors.success,
        theme.colors.mutedForeground,
        false,
      ),
      (_, ModelServerFailed(:final model, :final reason)) => (
        l10n.modelFailed(model.name, reason),
        theme.colors.destructive,
        theme.colors.destructive,
        true,
      ),
      (_, ModelServerPortBusy(:final model)) => (
        l10n.modelPortBusy(model.name, '$modelServerPort'),
        theme.colors.destructive,
        theme.colors.destructive,
        true,
      ),
      (_, ModelServerStarting(:final model)) => (
        l10n.modelStarting(model.name),
        theme.colors.warning,
        theme.colors.foreground,
        false,
      ),
      (_, ModelServerStopped() || null) => (
        l10n.modelStopped,
        theme.colors.mutedForeground,
        theme.colors.foreground,
        false,
      ),
    };

    return Column(
      crossAxisAlignment: .stretch,
      children: [
        Semantics(
          liveRegion: true,
          child: Row(
            crossAxisAlignment: .start,
            spacing: theme.spacing.s2,
            children: [
              Padding(
                padding: .only(top: theme.spacing.s0_5),
                child: StatusDot(color: statusColor),
              ),
              Flexible(
                child: Column(
                  crossAxisAlignment: .start,
                  spacing: theme.spacing.s0_5,
                  children: [
                    Text(
                      status,
                      style: theme.textStyles.caption(color: textColor),
                    ),
                    Text(
                      _placeOf(l10n, choice, serviceName),
                      style: theme.textStyles.hint(
                        color: theme.colors.mutedForeground,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        Wrap(
          spacing: theme.spacing.s1,
          children: [
            if (canRestart)
              TextButton(
                onPressed: () => unawaited(runRestartModelServer(ref)),
                child: Text(l10n.modelRestart),
              ),
            TextButton(
              onPressed: () =>
                  unawaited(showModelDialog(context, _tabOf(choice))),
              child: Text(l10n.modelChange),
            ),
          ],
        ),
      ],
    );
  }
}

String _placeOf(
  AppLocalizations l10n,
  ModelChoice? choice,
  String serviceName,
) => switch (choice) {
  ServerModelChoice(:final address) => l10n.modelOnServer(address),
  ServiceModelChoice() => l10n.modelOnService(serviceName),
  AppModelChoice() || null => l10n.modelOnComputer,
};

ModelDialogTab _tabOf(ModelChoice? choice) => switch (choice) {
  ServerModelChoice() => .server,
  ServiceModelChoice() => .service,
  AppModelChoice() || null => .local,
};
