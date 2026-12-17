import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternCheckingChip extends StatelessWidget {
  const PatternCheckingChip({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return PatternChip(
      label: l10n.patternChecking,
      foreground: theme.colors.mutedForeground,
      background: theme.colors.transparent,
      border: theme.colors.mutedForeground,
    );
  }
}
