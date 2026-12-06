import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noteBackgroundAlpha = 0.1;
const _noteBorderAlpha = 0.3;

enum ModelNoteTone { warning, info }

class ModelNote extends StatelessWidget {
  const ModelNote({required this.text, required this.tone, super.key});

  final String text;
  final ModelNoteTone tone;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final (color, icon, label) = switch (tone) {
      .warning => (
        theme.colors.warning,
        Icons.warning_amber,
        l10n.modelNoteWarning,
      ),
      .info => (theme.colors.primary, Icons.info_outline, l10n.modelNoteInfo),
    };

    return DecoratedBox(
      decoration: BoxDecoration(
        color: color.withValues(alpha: _noteBackgroundAlpha),
        border: .all(color: color.withValues(alpha: _noteBorderAlpha)),
        borderRadius: const .all(.circular(ThemeSurfaces.controlRadius)),
      ),
      child: Padding(
        padding: theme.edgeInsets.p3,
        child: Row(
          crossAxisAlignment: .start,
          spacing: theme.spacing.s2,
          children: [
            Icon(
              icon,
              size: theme.spacing.s4,
              color: color,
              semanticLabel: label,
            ),
            Expanded(
              child: Text(
                text,
                style: theme.textStyles.hint(color: theme.colors.foreground),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
