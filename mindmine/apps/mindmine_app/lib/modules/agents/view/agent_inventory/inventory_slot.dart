import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _countInset = 3.0;
const _countShadowBlur = 2.0;

class InventorySlot extends StatelessWidget {
  const InventorySlot({
    required this.size,
    required this.label,
    required this.child,
    this.count,
    super.key,
  });

  final double size;
  final String? label;
  final Widget? child;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final label = this.label;
    final child = this.child;
    final count = this.count;
    final slot = SizedBox.square(
      dimension: size,
      child: DecoratedBox(
        decoration: theme.surfaces.well(),
        child: Stack(
          children: [
            if (child != null) Center(child: child),
            if (count != null && count > 1)
              Positioned(
                left: _countInset,
                right: _countInset,
                bottom: 0,
                child: FittedBox(
                  fit: .scaleDown,
                  alignment: .bottomRight,
                  child: Text(
                    '$count',
                    style: theme.textStyles
                        .caption(color: theme.colors.foreground)
                        .copyWith(
                          shadows: [
                            Shadow(
                              color: theme.colors.background,
                              blurRadius: _countShadowBlur,
                              offset: const Offset(0, 1),
                            ),
                          ],
                        ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );

    return label == null
        ? slot
        : Tooltip(
            message: label,
            excludeFromSemantics: true,
            child: Semantics(
              label: label,
              child: ExcludeSemantics(child: slot),
            ),
          );
  }
}
