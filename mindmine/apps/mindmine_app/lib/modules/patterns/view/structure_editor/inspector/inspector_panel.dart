import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/cell_inspector.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/mark_inspector.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/structure_inspector.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/zone_inspector.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class InspectorPanel extends StatelessWidget {
  const InspectorPanel({
    required this.scene,
    required this.layout,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final selection = controller.selection;

    return GlassPanel(
      padding: theme.edgeInsets.p4,
      child: switch (selection) {
        CellSelected(:final position) => CellInspector(
          key: ValueKey(position),
          scene: scene,
          layout: layout,
          position: position,
          controller: controller,
        ),
        ZoneSelected(:final box) => switch (boxesOf(scene.structure)
            .getOrNull(box)) {
          final written? => ZoneInspector(
            key: ValueKey(box),
            scene: scene,
            layout: layout,
            index: box,
            box: written,
            controller: controller,
          ),
          null => StructureInspector(scene: scene, controller: controller),
        },
        MarkSelected(:final name)
            when marksOf(scene.structure).containsKey(name) =>
          MarkInspector(scene: scene, name: name, controller: controller),
        MarkSelected() || NothingSelected() => StructureInspector(
          scene: scene,
          controller: controller,
        ),
      },
    );
  }
}
