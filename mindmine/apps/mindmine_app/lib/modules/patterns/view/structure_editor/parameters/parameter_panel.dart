import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/parameters/parameter_row.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ParameterPanel extends StatelessWidget {
  const ParameterPanel({
    required this.scene,
    required this.args,
    required this.controller,
    required this.onArgsChanged,
    required this.onDefaultsKept,
    super.key,
  });

  final StructureScene scene;
  final IMap<String, String> args;
  final StructureEditorController controller;
  final ValueChanged<IMap<String, String>> onArgsChanged;
  final VoidCallback onDefaultsKept;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final parameters = scene.parameters;
    if (parameters.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(l10n.structureParameters, style: theme.textStyles.label()),
        Text(l10n.structureParametersHint, style: theme.textStyles.hint()),
        for (final MapEntry(key: name, value: parameter) in parameters.entries)
          ParameterRow(
            name: name,
            parameter: parameter,
            value: args[name] ?? parameterText(parameter, defaultKey),
            error: problemsAt(scene.previewProblems, argPath(name)).text(l10n),
            isHighlighted: controller.hoveredParameter == name,
            onChanged: (text) => onArgsChanged(args.add(name, text)),
            onHovered: (isHovered) => isHovered
                ? controller.hoverParameter(name)
                : controller.leaveParameter(name),
          ),
        if (args.isNotEmpty)
          Wrap(
            spacing: theme.spacing.s2,
            children: [
              TextButton(
                onPressed: scene.previewProblems.isEmpty
                    ? onDefaultsKept
                    : null,
                child: Text(l10n.structureKeepDefaults),
              ),
              TextButton(
                onPressed: () => onArgsChanged(const IMap.empty()),
                child: Text(l10n.structureBackToDefaults),
              ),
            ],
          ),
      ],
    );
  }
}
