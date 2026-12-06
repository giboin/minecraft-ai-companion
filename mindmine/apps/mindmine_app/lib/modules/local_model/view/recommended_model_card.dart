import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/usecases/gigabytes_of.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/recommended_chip.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class RecommendedModelCard extends ConsumerWidget {
  const RecommendedModelCard({required this.isBusy, super.key});

  final bool isBusy;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return GlassPanel(
      isTinted: true,
      padding: theme.edgeInsets.p4,
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s3,
        children: [
          Wrap(
            spacing: theme.spacing.s2,
            crossAxisAlignment: .center,
            children: [
              Text(recommendedModelLabel, style: theme.textStyles.title()),
              const RecommendedChip(),
            ],
          ),
          Text(l10n.modelRecommendedHint, style: theme.textStyles.body()),
          Wrap(
            spacing: theme.spacing.s3,
            runSpacing: theme.spacing.s2,
            crossAxisAlignment: .center,
            children: [
              FilledButton(
                onPressed: isBusy
                    ? null
                    : () => unawaited(runDownloadRecommendedModel(ref)),
                child: Text(
                  l10n.modelDownloadRecommended(
                    recommendedModelLabel,
                    gigabytesOf(recommendedModelBytes),
                  ),
                ),
              ),
              Text(
                l10n.modelDownloadOnce,
                style: theme.textStyles.caption(
                  color: theme.colors.mutedForeground,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
