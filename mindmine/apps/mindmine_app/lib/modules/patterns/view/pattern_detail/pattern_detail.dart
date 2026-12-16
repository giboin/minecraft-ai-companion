import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/view/delete_pattern_button.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_parameters_table.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_steps_list.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_versions_row.dart';
import 'package:mindmine/modules/patterns/view/pattern_problem_line.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternDetail extends StatelessWidget {
  const PatternDetail({
    required this.entry,
    required this.entries,
    required this.agentNames,
    required this.onBack,
    required this.onEdit,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final VoidCallback onBack;
  final VoidCallback onEdit;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final current = entries.firstWhereOrNull(
      (other) =>
          other.name == entry.name &&
          other.owner == entry.owner &&
          other.agentName == entry.agentName,
    );
    if (current == null) {
      return Align(
        alignment: .centerLeft,
        child: TextButton.icon(
          onPressed: onBack,
          icon: const Icon(Icons.arrow_back),
          label: Text(l10n.patternsTitle),
        ),
      );
    }

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s5,
      children: [
        Align(
          alignment: .centerLeft,
          child: TextButton.icon(
            onPressed: onBack,
            icon: const Icon(Icons.arrow_back),
            label: Text(l10n.patternsTitle),
          ),
        ),
        Wrap(
          spacing: theme.spacing.s4,
          runSpacing: theme.spacing.s3,
          alignment: .spaceBetween,
          crossAxisAlignment: .center,
          children: [
            Wrap(
              spacing: theme.spacing.s2_5,
              crossAxisAlignment: .center,
              children: [
                Text(current.name, style: theme.textStyles.headline()),
                PatternChip(
                  label: current.isBroken
                      ? l10n.patternBroken
                      : l10n.patternChecked,
                  foreground: current.isBroken
                      ? theme.colors.destructive
                      : theme.colors.success,
                  background: theme.colors.transparent,
                  border: current.isBroken
                      ? theme.colors.destructive
                      : theme.colors.success,
                ),
              ],
            ),
            Wrap(
              spacing: theme.spacing.s2_5,
              runSpacing: theme.spacing.s2,
              children: [
                OutlinedButton(
                  onPressed: onEdit,
                  child: Text(l10n.patternEdit),
                ),
                if (current.isPlayerOwned)
                  DeletePatternButton(
                    entry: current,
                    entries: entries,
                    agentNames: agentNames,
                    onDeleted: onBack,
                  ),
              ],
            ),
          ],
        ),
        Text(
          current.doc,
          style: theme.textStyles.body(color: theme.colors.mutedForeground),
        ),
        for (final problem in current.problems)
          PatternProblemLine(problem: problem),
        PatternVersionsRow(
          entry: current,
          entries: entries,
          agentNames: agentNames,
        ),
        Wrap(
          spacing: theme.spacing.s6,
          runSpacing: theme.spacing.s5,
          children: [
            if (current.parameters.isNotEmpty)
              PatternParametersTable(parameters: current.parameters),
            PatternStepsList(steps: current.steps),
          ],
        ),
      ],
    );
  }
}
