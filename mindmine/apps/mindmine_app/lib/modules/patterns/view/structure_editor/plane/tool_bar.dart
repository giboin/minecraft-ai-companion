import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/tool_look.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ToolBar extends StatelessWidget {
  const ToolBar({required this.controller, super.key});

  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final tool = controller.tool;
    final needsBrush =
        controller.brush.isEmpty && (tool == .paint || tool == .rectangle);

    return Column(
      spacing: theme.spacing.s2,
      children: [
        Wrap(
          alignment: .center,
          spacing: theme.spacing.s1,
          runSpacing: theme.spacing.s1,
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
          ],
        ),
        Text(
          needsBrush ? l10n.structureNeedsBrush : tool.hint(l10n),
          textAlign: .center,
          style: theme.textStyles.hint(
            color: needsBrush ? theme.colors.warning : null,
          ),
        ),
      ],
    );
  }
}
