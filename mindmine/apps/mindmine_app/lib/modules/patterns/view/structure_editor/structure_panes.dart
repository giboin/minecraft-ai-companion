import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/inspector_panel.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_view.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_view.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/tools/tool_bar.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/zones/zone_list.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _sideWidth = 260.0;
const _inspectorWidth = 340.0;
const _viewMinWidth = 520.0;

class StructurePanes extends StatelessWidget {
  const StructurePanes({
    required this.scene,
    required this.layout,
    required this.controller,
    required this.parameterPanel,
    super.key,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final StructureEditorController controller;
  final Widget parameterPanel;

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
        parameterPanel,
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

    final panes = LayoutBuilder(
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

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        if (controller.view != .solid)
          ToolBar(scene: scene, controller: controller),
        panes,
      ],
    );
  }
}
