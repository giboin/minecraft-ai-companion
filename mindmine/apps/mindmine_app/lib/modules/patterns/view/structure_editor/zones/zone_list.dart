import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/parameter_reach.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/problems_menu.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/zones/zone_row.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ZoneList extends StatelessWidget {
  const ZoneList({
    required this.scene,
    required this.layout,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final StructureEditorController controller;

  void _move(int from, int to) {
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The list gives the place before the move: one lower when going down.
    final place = to > from ? to - 1 : to;
    controller.edit(
      scene.structure,
      withBoxes(
        scene.structure,
        withBoxMoved(boxesOf(scene.structure), from, place),
      ),
    );
    controller.select(ZoneSelected(place));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final boxes = boxesOf(scene.structure);
    final wrongBoxes = structureProblems(scene)
        .map(problemBox)
        .nonNulls
        .toSet();
    final selection = controller.selection;
    final reached = switch (controller.hoveredParameter) {
      final parameter? => structureReach(
        scene.structure,
        parameter,
      ).boxes.map((reach) => reach.box).toSet(),
      null => const <int>{},
    };

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(
          l10n.structureZones(boxes.length),
          style: theme.textStyles.label(),
        ),
        Text(l10n.structureZonesHint, style: theme.textStyles.hint()),
        ReorderableListView.builder(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          buildDefaultDragHandles: false,
          itemCount: boxes.length,
          onReorder: _move,
          itemBuilder: (context, index) => ZoneRow(
            key: ValueKey(index),
            index: index,
            box: boxes[index],
            span: zoneSpan(layout, index),
            args: scene.args,
            agentName: scene.agentName,
            isSelected: selection is ZoneSelected && selection.box == index,
            isReached: reached.contains(index),
            isWrong: wrongBoxes.contains(index),
            onSelected: () => controller.select(ZoneSelected(index)),
            onHovered: controller.hoverZone,
          ),
        ),
        if (hasLayers(scene.structure))
          Text(l10n.structureLayersNote, style: theme.textStyles.hint()),
      ],
    );
  }
}
