import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';
import 'package:mindmine/modules/patterns/view/agent_patterns/agent_pattern_row.dart';
import 'package:mindmine/modules/patterns/view/agent_patterns/agent_pattern_row_frame.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/import_schematic_button.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _tableMinimumWidth = 760.0;

class AgentPatternTable extends StatelessWidget {
  const AgentPatternTable({
    required this.agentName,
    required this.agentNames,
    required this.entries,
    required this.onOpened,
    super.key,
  });

  final String agentName;
  final IList<String> agentNames;
  final IList<PatternEntry> entries;
  final ValueChanged<PatternEntry> onOpened;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final inUse = patternsInUseBy(entries, agentName);
    final headerStyle = theme.textStyles.caption(
      color: theme.colors.mutedForeground,
    );

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        Align(
          alignment: .centerRight,
          child: ImportSchematicButton(
            agentName: agentName,
            agentNames: agentNames,
            entries: entries,
          ),
        ),
        GlassPanel(
          padding: .zero,
          child: LayoutBuilder(
            builder: (context, constraints) => SingleChildScrollView(
              scrollDirection: .horizontal,
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  minWidth: constraints.maxWidth,
                  maxWidth: constraints.maxWidth < _tableMinimumWidth
                      ? _tableMinimumWidth
                      : constraints.maxWidth,
                ),
                child: Column(
                  children: [
                    AgentPatternRowFrame(
                      cells: [
                        Text(l10n.patternColumnName, style: headerStyle),
                        Text(l10n.patternColumnInUse, style: headerStyle),
                        Text(l10n.patternColumnReplaces, style: headerStyle),
                        Text(l10n.patternColumnParameters, style: headerStyle),
                      ].lock,
                    ),
                    for (final entry in inUse)
                      AgentPatternRow(
                        entry: entry,
                        entries: entries,
                        onOpened: () => onOpened(entry),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
