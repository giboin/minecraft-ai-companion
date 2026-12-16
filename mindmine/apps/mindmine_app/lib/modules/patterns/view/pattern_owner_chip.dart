import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_label.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _tintAlpha = 0.12;
const _outlineAlpha = 0.7;
const _defaultsAlpha = 0.22;
const _libraryAlpha = 0.08;

class PatternOwnerChip extends StatelessWidget {
  const PatternOwnerChip({required this.entry, super.key});

  final PatternEntry entry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final colors = theme.colors;
    final (foreground, background, border) = switch (entry.owner) {
      .shared => (colors.primaryForeground, colors.primary, colors.primary),
      .agent => (
        colors.primaryHighlight,
        colors.primary.withValues(alpha: _tintAlpha),
        colors.primary.withValues(alpha: _outlineAlpha),
      ),
      .defaults => (
        colors.foreground,
        colors.glowCool.withValues(alpha: _defaultsAlpha),
        colors.transparent,
      ),
      .library => (
        colors.mutedForeground,
        colors.foreground.withValues(alpha: _libraryAlpha),
        colors.transparent,
      ),
    };

    return PatternChip(
      label: entry.ownerLabel(l10n),
      foreground: foreground,
      background: background,
      border: border,
    );
  }
}
