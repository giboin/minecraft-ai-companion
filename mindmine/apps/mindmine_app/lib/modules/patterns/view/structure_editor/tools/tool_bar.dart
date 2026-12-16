import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/tools/brush_options.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/tools/tool_look.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _dividerHeight = 32.0;

class ToolBar extends StatelessWidget {
  const ToolBar({required this.scene, required this.controller, super.key});

  final StructureScene scene;
  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final tool = controller.tool;
    final usesBrush = tool == .paint || tool == .rectangle;
    final needsBrush = usesBrush && controller.brush.isEmpty;

    return GlassPanel(
      child: Padding(
        padding: theme.edgeInsets.p2,
        child: Wrap(
          spacing: theme.spacing.s1,
          runSpacing: theme.spacing.s2,
          crossAxisAlignment: .center,
          children: [
            for (final option in StructureTool.values)
              Tooltip(
                message: '${option.label(l10n)} (${option.key.keyLabel})',
                child: option == tool
                    ? FilledButton.icon(
                        onPressed: () => controller.pickTool(option),
                        icon: Icon(option.icon),
                        label: Text(option.label(l10n)),
                      )
                    : TextButton.icon(
                        onPressed: () => controller.pickTool(option),
                        icon: Icon(option.icon),
                        label: Text(option.label(l10n)),
                      ),
              ),
            SizedBox(
              height: _dividerHeight,
              child: VerticalDivider(color: theme.colors.border),
            ),
            if (usesBrush) BrushOptions(scene: scene, controller: controller),
            Text(
              needsBrush ? l10n.structureNeedsBrush : tool.hint(l10n),
              style: theme.textStyles.hint(
                color: needsBrush ? theme.colors.warning : theme.colors.primary,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
