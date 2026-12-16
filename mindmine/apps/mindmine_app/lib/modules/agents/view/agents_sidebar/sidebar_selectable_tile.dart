import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _tileRadius = 9.0;
const _selectedTopAlpha = 0.3;
const _selectedBottomAlpha = 0.18;

class SidebarSelectableTile extends StatelessWidget {
  const SidebarSelectableTile({
    required this.isSelected,
    required this.onSelected,
    required this.child,
    super.key,
  });

  final bool isSelected;
  final VoidCallback onSelected;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Semantics(
      selected: isSelected,
      child: AppTap(
        onTap: onSelected,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: isSelected
                ? LinearGradient(
                    begin: .topCenter,
                    end: .bottomCenter,
                    colors: [
                      theme.colors.primary.withValues(alpha: _selectedTopAlpha),
                      theme.colors.primary.withValues(
                        alpha: _selectedBottomAlpha,
                      ),
                    ],
                  )
                : null,
            borderRadius: const .all(.circular(_tileRadius)),
          ),
          child: child,
        ),
      ),
    );
  }
}
