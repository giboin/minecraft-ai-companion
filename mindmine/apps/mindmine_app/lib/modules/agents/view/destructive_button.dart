import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class DestructiveButton extends StatelessWidget {
  const DestructiveButton({
    required this.label,
    required this.onPressed,
    super.key,
  });

  final String label;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return FilledButton(
      style: FilledButton.styleFrom(
        backgroundColor: theme.colors.destructive,
        foregroundColor: theme.colors.destructiveForeground,
        backgroundBuilder: (_, _, child) => child ?? const SizedBox.shrink(),
      ),
      onPressed: onPressed,
      child: Text(label),
    );
  }
}
