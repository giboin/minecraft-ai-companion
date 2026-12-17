import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// What the inspector shows with nothing selected: the structure itself.
class StructureInspector extends StatelessWidget {
  const StructureInspector({
    required this.scene,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final marks = marksOf(scene.structure);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.structureSummary, style: theme.textStyles.subtitle()),
        Text(
          l10n.structureCounts(boxesOf(scene.structure).length, marks.length),
          style: theme.textStyles.hint(),
        ),
        DocumentTextField(
          value: baseText(scene.structure),
          label: l10n.structureBase,
          helper: l10n.structureBaseHint,
          error: problemsUnder(scene.problems, basePath(scene.name)).text(l10n),
          onChanged: (text) =>
              controller.edit(scene.structure, withBase(scene.structure, text)),
        ),
        for (final name in marks.keys)
          Align(
            alignment: .centerLeft,
            child: TextButton.icon(
              onPressed: () => controller.select(MarkSelected(name)),
              icon: const Icon(Icons.place),
              label: Text(name),
            ),
          ),
        Text(l10n.structureInspectorHint, style: theme.textStyles.hint()),
      ],
    );
  }
}
