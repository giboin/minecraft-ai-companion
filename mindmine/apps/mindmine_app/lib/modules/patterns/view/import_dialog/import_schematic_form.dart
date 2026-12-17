import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_changes.dart';
import 'package:mindmine/modules/patterns/view/pattern_change_text.dart';
import 'package:mindmine/modules/patterns/view/pattern_scope_field.dart';
import 'package:mindmine/modules/patterns/view/problems/pattern_problem_line.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ImportSchematicForm extends StatelessWidget {
  const ImportSchematicForm({
    required this.file,
    required this.nameController,
    required this.docController,
    required this.agentName,
    required this.agentNames,
    required this.entries,
    required this.refusal,
    required this.onPickFile,
    required this.onScopeChanged,
    super.key,
  });

  final SchematicFile? file;
  final TextEditingController nameController;
  final TextEditingController docController;
  final String? agentName;
  final IList<String> agentNames;
  final IList<PatternEntry> entries;
  final PatternChangeRefused? refusal;
  final VoidCallback onPickFile;
  final ValueChanged<String?> onScopeChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final file = this.file;
    final refusal = this.refusal;

    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s4,
        children: [
          Row(
            spacing: theme.spacing.s3,
            children: [
              Expanded(
                child: Text(
                  file?.fileName ?? l10n.importNoFile,
                  style: theme.textStyles.bodyStrong(),
                ),
              ),
              OutlinedButton(
                onPressed: onPickFile,
                child: Text(
                  file == null ? l10n.importChooseFile : l10n.importChangeFile,
                ),
              ),
            ],
          ),
          TextField(
            controller: nameController,
            decoration: InputDecoration(labelText: l10n.importName),
          ),
          TextField(
            controller: docController,
            minLines: 2,
            maxLines: 4,
            decoration: InputDecoration(
              labelText: l10n.patternDocLabel,
              helperText: l10n.patternDocHint,
              helperMaxLines: 2,
            ),
          ),
          PatternScopeField(
            agentName: agentName,
            agentNames: agentNames,
            onChanged: onScopeChanged,
          ),
          ListenableBuilder(
            listenable: nameController,
            builder: (context, _) => Column(
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s1,
              children: [
                for (final line in changeTexts(
                  changesOfSave(
                    draftPattern(nameController.text.trim(), agentName),
                    entries: entries,
                    agentNames: agentNames,
                  ),
                  l10n,
                ))
                  Text(
                    line,
                    style: theme.textStyles.hint(color: theme.colors.warning),
                  ),
              ],
            ),
          ),
          if (refusal != null) ...[
            Text(
              refusal.error ?? l10n.patternNoAnswer,
              style: theme.textStyles.body(color: theme.colors.destructive),
            ),
            for (final problem in refusal.problems)
              PatternProblemLine(problem: problem),
          ],
        ],
      ),
    );
  }
}
