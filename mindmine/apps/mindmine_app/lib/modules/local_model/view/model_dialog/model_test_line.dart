import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_test.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ModelTestLine extends StatelessWidget {
  const ModelTestLine({
    required this.test,
    required this.isRunning,
    required this.onTest,
    super.key,
  });

  final ModelTest? test;
  final bool isRunning;
  final VoidCallback? onTest;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final (message, color) = switch ((isRunning, test)) {
      (true, _) => (l10n.modelTestRunning, theme.colors.mutedForeground),
      (_, null) => (l10n.modelTestIdle, theme.colors.mutedForeground),
      (_, ModelTest(result: .complete)) => (
        l10n.modelTestComplete,
        theme.colors.success,
      ),
      (_, ModelTest(result: .partial)) => (
        l10n.modelTestPartial,
        theme.colors.warning,
      ),
      (_, ModelTest(failure: .format)) => (
        l10n.modelTestFormat,
        theme.colors.destructive,
      ),
      (_, ModelTest()) => (l10n.modelTestUnreachable, theme.colors.destructive),
    };

    return Row(
      spacing: theme.spacing.s3,
      children: [
        OutlinedButton(
          onPressed: isRunning ? null : onTest,
          child: Text(l10n.modelTest),
        ),
        Expanded(
          child: Semantics(
            liveRegion: true,
            child: Text(message, style: theme.textStyles.hint(color: color)),
          ),
        ),
      ],
    );
  }
}
