import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/axis_names.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class MarkInspector extends StatelessWidget {
  const MarkInspector({
    required this.scene,
    required this.name,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final String name;
  final StructureEditorController controller;

  void _rename(String text) {
    final renamed = text.trim();
    if (!isMarkName(scene.structure, renamed)) return;
    controller
      ..edit(scene.structure, withMarkRenamed(scene.structure, name, renamed))
      ..select(MarkSelected(renamed));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final axes = l10n.structureAxes;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.structureMark, style: theme.textStyles.subtitle()),
        Text(l10n.structureMarkHint, style: theme.textStyles.hint()),
        DocumentTextField(
          key: ValueKey(name),
          value: name,
          label: l10n.structureMarkName,
          helper: l10n.structureMarkNameRule,
          onChanged: _rename,
        ),
        Row(
          spacing: theme.spacing.s2,
          children: [
            for (final (axis, label) in axes.indexed)
              Expanded(
                child: DocumentTextField(
                  value: markText(scene.structure, name, axis),
                  label: label,
                  onChanged: (text) => controller.edit(
                    scene.structure,
                    withMarkAxis(scene.structure, name, axis, text),
                  ),
                ),
              ),
          ],
        ),
        Align(
          alignment: .centerLeft,
          child: OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              foregroundColor: theme.colors.destructive,
            ),
            onPressed: () {
              controller
                ..edit(scene.structure, withoutMark(scene.structure, name))
                ..select(const NothingSelected());
            },
            icon: const Icon(Icons.delete_outline),
            label: Text(l10n.structureRemoveMark(name)),
          ),
        ),
      ],
    );
  }
}
