import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/inspector_panel.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/palette/brush_panel.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_view.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_view.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/zones/zone_list.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _sideWidth = 260.0;
const _inspectorWidth = 300.0;
const _viewMinWidth = 520.0;

// ignore: mindmine_lints/avoid_comments, a workaround
// The blocks and zones, the view and the inspector side by side when the
// page is wide. Else the view takes the width and the panels go under it.
class StructurePanes extends StatelessWidget {
  const StructurePanes({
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
    final textScaler = MediaQuery.textScalerOf(context);
    final sideWidth = textScaler.scale(_sideWidth);
    final inspectorWidth = textScaler.scale(_inspectorWidth);
    final side = Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s5,
      children: [
        BrushPanel(scene: scene, controller: controller),
        ZoneList(scene: scene, layout: layout, controller: controller),
      ],
    );
    final view = switch (controller.view) {
      .top => PlaneView(
        scene: scene,
        layout: layout,
        plane: .top,
        controller: controller,
      ),
      .front => PlaneView(
        scene: scene,
        layout: layout,
        plane: .front,
        controller: controller,
      ),
      .solid => SolidView(
        layout: layout,
        agentName: scene.agentName,
        controller: controller,
      ),
    };
    final inspector = InspectorPanel(
      scene: scene,
      layout: layout,
      controller: controller,
    );

    return LayoutBuilder(
      builder: (context, constraints) =>
          constraints.maxWidth >=
              sideWidth + inspectorWidth + _viewMinWidth + theme.spacing.s5 * 2
          ? Row(
              crossAxisAlignment: .start,
              spacing: theme.spacing.s5,
              children: [
                SizedBox(width: sideWidth, child: side),
                Expanded(child: view),
                SizedBox(width: inspectorWidth, child: inspector),
              ],
            )
          : Column(
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s5,
              children: [
                view,
                Wrap(
                  spacing: theme.spacing.s5,
                  runSpacing: theme.spacing.s5,
                  children: [
                    SizedBox(width: inspectorWidth, child: inspector),
                    SizedBox(width: sideWidth, child: side),
                  ],
                ),
              ],
            ),
    );
  }
}
