import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/problems_menu.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class StructureHeader extends StatelessWidget {
  const StructureHeader({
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

    return Wrap(
      spacing: theme.spacing.s3,
      runSpacing: theme.spacing.s2,
      crossAxisAlignment: .center,
      children: [
        Text(
          l10n.structureTitle(scene.name),
          style: theme.textStyles.headline(),
        ),
        SegmentedButton<StructureView>(
          segments: [
            ButtonSegment(
              value: .top,
              icon: const Icon(Icons.grid_on),
              label: Text(l10n.structureViewTop),
            ),
            ButtonSegment(
              value: .front,
              icon: const Icon(Icons.view_column),
              label: Text(l10n.structureViewFront),
            ),
            ButtonSegment(
              value: .solid,
              icon: const Icon(Icons.view_in_ar),
              label: Text(l10n.structureViewSolid),
            ),
          ],
          selected: {controller.view},
          showSelectedIcon: false,
          onSelectionChanged: (views) =>
              controller.show(views.firstOrNull ?? controller.view),
        ),
        IconButton(
          tooltip: l10n.structureUndo,
          onPressed: controller.canUndo
              ? () => controller.undo(scene.structure)
              : null,
          icon: const Icon(Icons.undo),
        ),
        IconButton(
          tooltip: l10n.structureRedo,
          onPressed: controller.canRedo
              ? () => controller.redo(scene.structure)
              : null,
          icon: const Icon(Icons.redo),
        ),
        ProblemsMenu(scene: scene, controller: controller),
      ],
    );
  }
}
