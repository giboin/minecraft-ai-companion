import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_label.dart';
import 'package:mindmine/modules/patterns/view/pattern_parameter_text.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class SchematicImportSummary extends StatelessWidget {
  const SchematicImportSummary({required this.result, super.key});

  final SchematicImport result;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final pattern = result.pattern;
    final restarted = result.change.restartedAgentNames;
    final lines = [
      (l10n.importCells, '${result.cellCount}'),
      (l10n.importParts, '${result.partCount}'),
      (
        l10n.patternParametersTitle,
        pattern.parameters
            .map((parameter) => parameter.assignmentText)
            .join(' · '),
      ),
      (l10n.importLeftOut, _countsText(result.leftOutBlocks)),
      (l10n.importRenamed, _countsText(result.renamedBlocks)),
      (l10n.importDroppedStates, _countsText(result.droppedStates)),
    ].where((line) => line.$2.isNotEmpty);

    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s3,
        children: [
          Text(
            l10n.importDone(pattern.name, pattern.ownerLabel(l10n)),
            style: theme.textStyles.title(),
          ),
          for (final (label, value) in lines)
            Text.rich(
              TextSpan(
                children: [
                  TextSpan(
                    text: '$label  ',
                    style: TextStyle(color: theme.colors.mutedForeground),
                  ),
                  TextSpan(text: value),
                ],
              ),
              style: theme.textStyles.body(),
            ),
          if (restarted.isNotEmpty)
            Text(
              l10n.patternRestarted(restarted.join(', ')),
              style: theme.textStyles.hint(color: theme.colors.mutedForeground),
            ),
        ],
      ),
    );
  }
}

String _countsText(IMap<String, int> counts) =>
    counts.entries.map((count) => '${count.key} × ${count.value}').join(', ');
