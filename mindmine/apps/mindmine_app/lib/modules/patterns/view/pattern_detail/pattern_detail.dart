import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/entry_of.dart';
import 'package:mindmine/modules/patterns/view/delete_pattern_button.dart';
import 'package:mindmine/modules/patterns/view/pattern_checking_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_name_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_versions_row.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_editor.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternDetail extends StatelessWidget {
  const PatternDetail({
    required this.identity,
    required this.entries,
    required this.agentNames,
    required this.onClosed,
    required this.onStructureOpened,
    super.key,
  });

  final PatternIdentity identity;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final VoidCallback onClosed;
  final ValueChanged<String> onStructureOpened;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final current = entryOf(entries, identity);

    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s5,
        children: [
          Align(
            alignment: .centerLeft,
            child: TextButton.icon(
              onPressed: onClosed,
              icon: const Icon(Icons.arrow_back),
              label: Text(l10n.patternsTitle),
            ),
          ),
          if (current == null)
            const Center(child: CircularProgressIndicator())
          else ...[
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
                    PatternNameField(entry: current, entries: entries),
                    if (!current.isChecked)
                      const PatternCheckingChip()
                    else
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
                if (current.isPlayerOwned)
                  DeletePatternButton(
                    entry: current,
                    entries: entries,
                    agentNames: agentNames,
                    onDeleted: onClosed,
                  ),
              ],
            ),
            PatternVersionsRow(
              entry: current,
              entries: entries,
              agentNames: agentNames,
            ),
            PatternEditor(entry: current, onStructureOpened: onStructureOpened),
          ],
        ],
      ),
    );
  }
}
