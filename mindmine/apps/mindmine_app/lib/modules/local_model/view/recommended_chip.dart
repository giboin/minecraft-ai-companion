import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class RecommendedChip extends StatelessWidget {
  const RecommendedChip({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: theme.colors.primary,
        borderRadius: .circular(theme.spacing.s4),
      ),
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s2,
          vertical: theme.spacing.s0_5,
        ),
        child: Text(
          l10n.modelRecommended,
          style: theme.textStyles.caption(
            color: theme.colors.primaryForeground,
          ),
        ),
      ),
    );
  }
}
