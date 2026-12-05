import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _iconSize = 18.0;

class SidebarTileLabel extends StatelessWidget {
  const SidebarTileLabel({
    required this.icon,
    required this.label,
    required this.color,
    super.key,
  });

  final IconData icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: kMinInteractiveDimension),
      child: Padding(
        padding: .symmetric(horizontal: theme.spacing.s2_5),
        child: Row(
          spacing: theme.spacing.s2,
          children: [
            Icon(icon, size: _iconSize, color: color),
            Flexible(
              child: Text(label, style: theme.textStyles.body(color: color)),
            ),
          ],
        ),
      ),
    );
  }
}
