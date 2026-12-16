import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The four ways a block can face, laid out as seen from above: forward is
// up, away from the bot. The middle takes the facing away.
class FacingCompass extends StatelessWidget {
  const FacingCompass({
    required this.facing,
    required this.onChanged,
    super.key,
  });

  final String? facing;
  final ValueChanged<String?>? onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Column(
      crossAxisAlignment: .start,
      spacing: theme.spacing.s1,
      children: [
        Text(l10n.structureFacingTitle, style: theme.textStyles.label()),
        Row(
          children: [
            const SizedBox.square(dimension: kMinInteractiveDimension),
            _FacingButton(
              facing: 'forward',
              icon: Icons.arrow_upward,
              picked: facing,
              onChanged: onChanged,
            ),
          ],
        ),
        Row(
          children: [
            _FacingButton(
              facing: 'left',
              icon: Icons.arrow_back,
              picked: facing,
              onChanged: onChanged,
            ),
            _FacingButton(
              facing: null,
              icon: Icons.block,
              picked: facing,
              onChanged: onChanged,
            ),
            _FacingButton(
              facing: 'right',
              icon: Icons.arrow_forward,
              picked: facing,
              onChanged: onChanged,
            ),
          ],
        ),
        Row(
          children: [
            const SizedBox.square(dimension: kMinInteractiveDimension),
            _FacingButton(
              facing: 'back',
              icon: Icons.arrow_downward,
              picked: facing,
              onChanged: onChanged,
            ),
          ],
        ),
        Text(l10n.structureFacingHint, style: theme.textStyles.hint()),
      ],
    );
  }
}

class _FacingButton extends StatelessWidget {
  const _FacingButton({
    required this.facing,
    required this.icon,
    required this.picked,
    required this.onChanged,
  });

  final String? facing;
  final IconData icon;
  final String? picked;
  final ValueChanged<String?>? onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final onChanged = this.onChanged;
    final tooltip = switch (facing) {
      final named? => l10n.structureFacingValue(named),
      null => l10n.editorNone,
    };
    final onPressed = onChanged == null ? null : () => onChanged(facing);

    return facing == picked
        ? IconButton.filled(
            tooltip: tooltip,
            onPressed: onPressed,
            icon: Icon(icon),
          )
        : IconButton(tooltip: tooltip, onPressed: onPressed, icon: Icon(icon));
  }
}
