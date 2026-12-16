import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_plane.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/depth_elevator.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_actions.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_grid.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_shortcuts.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/tool_bar.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/problems_menu.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/mini_solid.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _elevatorWidth = 190.0;

// ignore: mindmine_lints/avoid_comments, a workaround
// The level or slice shown: the one picked when it still exists, else the
// lowest level, or the nearest slice that holds a block.
int shownDepth(
  StructureLayout layout,
  StructurePlane plane,
  StructureEditorController controller,
) => switch (plane) {
  .top => switch (structureLevels(layout).map((level) => level.up)) {
    final ups when ups.contains(controller.level) => controller.level ?? 0,
    final ups => ups.lastOrNull ?? 0,
  },
  .front => switch (frontDepths(layout)) {
    final depths when depths.contains(controller.slice) =>
      controller.slice ?? 0,
    _ => layout.cells.map((cell) => cell.position.forward).minOrNull ?? 0,
  },
};

class PlaneView extends StatelessWidget {
  const PlaneView({
    required this.scene,
    required this.layout,
    required this.plane,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final StructurePlane plane;
  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final textScaler = MediaQuery.textScalerOf(context);
    final depth = shownDepth(layout, plane, controller);
    final written = baseText(scene.structure);
    final isBaseNumber = written.isEmpty || int.tryParse(written) != null;
    final caption = theme.textStyles.caption();
    final actions = PlaneActions(
      scene: scene,
      layout: layout,
      controller: controller,
    );

    return Column(
      spacing: theme.spacing.s4,
      children: [
        ToolBar(controller: controller),
        Row(
          crossAxisAlignment: .start,
          spacing: theme.spacing.s4,
          children: [
            Expanded(
              child: Column(
                spacing: theme.spacing.s2,
                children: [
                  Text(switch (plane) {
                    .top => l10n.structureFarSide,
                    .front => l10n.structureUpSide,
                  }, style: caption),
                  SingleChildScrollView(
                    scrollDirection: .horizontal,
                    child: Row(
                      mainAxisSize: .min,
                      spacing: theme.spacing.s2,
                      children: [
                        RotatedBox(
                          quarterTurns: 3,
                          child: Text(l10n.structureLeftSide, style: caption),
                        ),
                        PlaneShortcuts(
                          controller: controller,
                          actions: actions,
                          child: PlaneGrid(
                            plane: plane,
                            depth: depth,
                            layout: layout,
                            actions: actions,
                            wrongBoxes: structureProblems(scene)
                                .map(problemBox)
                                .nonNulls
                                .toISet(),
                            agentName: scene.agentName,
                            controller: controller,
                          ),
                        ),
                        RotatedBox(
                          quarterTurns: 1,
                          child: Text(l10n.structureRightSide, style: caption),
                        ),
                      ],
                    ),
                  ),
                  Row(
                    mainAxisSize: .min,
                    spacing: theme.spacing.s2,
                    children: [
                      Icon(
                        Icons.smart_toy_outlined,
                        color: theme.colors.primary,
                      ),
                      Flexible(
                        child: Text(switch (plane) {
                          .top => l10n.structureBotStands,
                          .front => l10n.structureBotLooks,
                        }, style: theme.textStyles.label()),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            SizedBox(
              width: textScaler.scale(_elevatorWidth),
              child: Column(
                crossAxisAlignment: .stretch,
                spacing: theme.spacing.s4,
                children: [
                  DepthElevator(
                    plane: plane,
                    layout: layout,
                    depth: depth,
                    onPicked: switch (plane) {
                      .top => controller.pickLevel,
                      .front => controller.pickSlice,
                    },
                    onGroundMoved: !isBaseNumber
                        ? null
                        : (moved) => controller.edit(
                            scene.structure,
                            withBase(scene.structure, '$moved'),
                          ),
                  ),
                  if (plane == .top)
                    MiniSolid(
                      name: scene.name,
                      layout: layout,
                      cut: depth,
                      agentName: scene.agentName,
                      onOpened: () => controller.show(.solid),
                    ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}
