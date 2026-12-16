import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _chipRadius = 10.0;

class PatternChip extends StatelessWidget {
  const PatternChip({
    required this.label,
    required this.foreground,
    required this.background,
    required this.border,
    super.key,
  });

  final String label;
  final Color foreground;
  final Color background;
  final Color border;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return DecoratedBox(
      decoration: BoxDecoration(
        color: background,
        border: .all(color: border),
        borderRadius: const .all(.circular(_chipRadius)),
      ),
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s2,
          vertical: theme.spacing.s0_5,
        ),
        child: Text(label, style: theme.textStyles.caption(color: foreground)),
      ),
    );
  }
}
