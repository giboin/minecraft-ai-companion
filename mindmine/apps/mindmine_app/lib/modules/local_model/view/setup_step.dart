import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _badgeSize = 28.0;
const _idleBadgeAlpha = 0.1;

class SetupStep extends StatelessWidget {
  const SetupStep({
    required this.number,
    required this.title,
    required this.hint,
    required this.isCurrent,
    this.child,
    super.key,
  });

  final int number;
  final String title;
  final String hint;
  final bool isCurrent;
  final Widget? child;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final child = this.child;
    final titleColor = isCurrent
        ? theme.colors.foreground
        : theme.colors.mutedForeground;
    final badgeSize = MediaQuery.textScalerOf(context).scale(_badgeSize);

    return GlassPanel(
      isTinted: isCurrent,
      padding: theme.edgeInsets.p5,
      child: Row(
        crossAxisAlignment: .start,
        spacing: theme.spacing.s3,
        children: [
          SizedBox.square(
            dimension: badgeSize,
            child: DecoratedBox(
              decoration: isCurrent
                  ? theme.surfaces
                        .primaryControl(isEnabled: true)
                        .copyWith(borderRadius: .all(.circular(badgeSize)))
                  : BoxDecoration(
                      color: theme.colors.foreground.withValues(
                        alpha: _idleBadgeAlpha,
                      ),
                      shape: .circle,
                    ),
              child: Center(
                child: ExcludeSemantics(
                  child: Text(
                    '$number',
                    style: theme.textStyles.bodyStrong(
                      color: isCurrent
                          ? theme.colors.primaryForeground
                          : theme.colors.mutedForeground,
                    ),
                  ),
                ),
              ),
            ),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: .stretch,
              children: [
                Text(
                  title,
                  style: theme.textStyles.subtitle(color: titleColor),
                ),
                const AppGap.g1_5(),
                Text(
                  hint,
                  style: theme.textStyles.hint(
                    color: theme.colors.mutedForeground,
                  ),
                ),
                if (child != null) ...[const AppGap.g4(), child],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
