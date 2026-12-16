import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_actions.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/tool_look.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';

class PlaneShortcuts extends StatelessWidget {
  const PlaneShortcuts({
    required this.controller,
    required this.actions,
    required this.child,
    super.key,
  });

  final StructureEditorController controller;
  final PlaneActions actions;
  final Widget child;

  @override
  Widget build(BuildContext context) => CallbackShortcuts(
    bindings: {
      for (final tool in StructureTool.values)
        SingleActivator(tool.key): () => controller.pickTool(tool),
      const SingleActivator(.keyR): actions.turnSelection,
      const SingleActivator(.delete): actions.removeSelection,
      const SingleActivator(.backspace): actions.removeSelection,
    },
    child: Focus(child: child),
  );
}
