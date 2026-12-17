import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';
import 'package:mindmine/modules/patterns/view/pattern_checking_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_label.dart';
import 'package:mindmine/modules/patterns/view/problems/pattern_problem_line.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternListTile extends StatelessWidget {
  const PatternListTile({
    required this.entry,
    required this.entries,
    required this.onOpened,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final VoidCallback onOpened;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final replaced = entry.isPlayerOwned
        ? replacedBy(entry, entries).firstOrNull
        : null;
    final firstProblem = entry.problems?.firstOrNull;
    final parameterCount = entry.parameters.length;

    return AppTap(
      onTap: onOpened,
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s4,
          vertical: theme.spacing.s3,
        ),
        child: Row(
          spacing: theme.spacing.s4,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: .start,
                spacing: theme.spacing.s1,
                children: [
                  Wrap(
                    spacing: theme.spacing.s2,
                    runSpacing: theme.spacing.s1,
                    crossAxisAlignment: .center,
                    children: [
                      Text(
                        entry.name,
                        style: theme.textStyles.data(
                          color: entry.isBroken
                              ? theme.colors.destructive
                              : null,
                        ),
                      ),
                      PatternOwnerChip(entry: entry),
                      if (!entry.isChecked)
                        const PatternCheckingChip()
                      else if (entry.isBroken)
                        PatternChip(
                          label: l10n.patternBroken,
                          foreground: theme.colors.destructive,
                          background: theme.colors.transparent,
                          border: theme.colors.destructive,
                        )
                      else if (replaced != null)
                        PatternChip(
                          label: l10n.patternReplaces(
                            replaced.ownerLabel(l10n),
                          ),
                          foreground: theme.colors.warning,
                          background: theme.colors.transparent,
                          border: theme.colors.warning,
                        ),
                    ],
                  ),
                  Text(
                    entry.doc,
                    style: theme.textStyles.hint(
                      color: theme.colors.mutedForeground,
                    ),
                  ),
                  if (firstProblem != null)
                    PatternProblemLine(problem: firstProblem),
                ],
              ),
            ),
            if (parameterCount > 0)
              Text(
                l10n.patternParameterCount(parameterCount),
                style: theme.textStyles.caption(
                  color: theme.colors.mutedForeground,
                ),
              ),
            Icon(Icons.chevron_right, color: theme.colors.mutedForeground),
          ],
        ),
      ),
    );
  }
}
