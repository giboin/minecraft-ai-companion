import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';
import 'package:mindmine/modules/patterns/view/agent_patterns/agent_pattern_row_frame.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_label.dart';
import 'package:mindmine/modules/patterns/view/pattern_parameter_text.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentPatternRow extends StatelessWidget {
  const AgentPatternRow({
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
    final mutedStyle = theme.textStyles.hint(
      color: theme.colors.mutedForeground,
    );
    final replaced = replacedBy(
      entry,
      entries,
    ).map((other) => other.ownerLabel(l10n)).join(', ');
    final parameters = entry.parameters
        .map((parameter) => parameter.assignmentText)
        .join(' · ');

    return AppTap(
      onTap: onOpened,
      child: AgentPatternRowFrame(
        cells: [
          Text(entry.name, style: theme.textStyles.data()),
          Align(
            alignment: .centerLeft,
            child: PatternOwnerChip(entry: entry),
          ),
          Text(replaced.isEmpty ? noValueText : replaced, style: mutedStyle),
          Text(
            parameters.isEmpty ? noValueText : parameters,
            style: mutedStyle,
          ),
        ].lock,
      ),
    );
  }
}
