import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_form.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_field_input.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _typeWidth = 180.0;
const _fieldWidth = 200.0;

class StepRow extends StatelessWidget {
  const StepRow({
    required this.index,
    required this.step,
    required this.shapes,
    required this.problems,
    required this.parameters,
    required this.agentName,
    required this.onChanged,
    required this.onRemoved,
    required this.onMovedUp,
    required this.onMovedDown,
    super.key,
  });

  final int index;
  final StepDocument step;
  final IList<StepShape> shapes;
  final IList<PatternProblem> problems;
  final IList<ParameterNameOption> parameters;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;
  final VoidCallback onRemoved;
  final VoidCallback? onMovedUp;
  final VoidCallback? onMovedDown;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final textScaler = MediaQuery.textScalerOf(context);
    final type = fieldText(step, stepTypeKey);
    final shape = shapes.firstWhereOrNull((option) => option.type == type);
    final number = index + 1;

    return GlassPanel(
      padding: theme.edgeInsets.p3,
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s2,
        children: [
          Wrap(
            spacing: theme.spacing.s2,
            runSpacing: theme.spacing.s2,
            crossAxisAlignment: .center,
            children: [
              Text('$number', style: theme.textStyles.label()),
              SizedBox(
                width: textScaler.scale(_typeWidth),
                child: DropdownButtonFormField<String>(
                  initialValue: shape?.type,
                  decoration: const InputDecoration(labelText: stepTypeKey),
                  items: [
                    for (final option in shapes)
                      DropdownMenuItem(
                        value: option.type,
                        child: Text(option.type),
                      ),
                  ],
                  onChanged: (picked) {
                    final pickedShape = shapes.firstWhereOrNull(
                      (option) => option.type == picked,
                    );
                    if (pickedShape != null) onChanged(newStep(pickedShape));
                  },
                ),
              ),
              for (final field
                  in shape?.fields ?? const IList<StepFieldShape>.empty())
                SizedBox(
                  width: textScaler.scale(_fieldWidth),
                  child: StepFieldInput(
                    field: field,
                    step: step,
                    parameters: parameters,
                    agentName: agentName,
                    onChanged: onChanged,
                  ),
                ),
              Row(
                mainAxisSize: .min,
                children: [
                  Checkbox(
                    value: isOptionalStep(step),
                    semanticLabel: l10n.patternStepOptional,
                    onChanged: (isOptional) => onChanged(
                      withOptional(step, isOptional: isOptional ?? false),
                    ),
                  ),
                  Text(
                    l10n.patternStepOptional,
                    style: theme.textStyles.hint(),
                  ),
                ],
              ),
              IconButton(
                tooltip: l10n.editorMoveStepUp(number),
                onPressed: onMovedUp,
                icon: const Icon(Icons.arrow_upward),
              ),
              IconButton(
                tooltip: l10n.editorMoveStepDown(number),
                onPressed: onMovedDown,
                icon: const Icon(Icons.arrow_downward),
              ),
              IconButton(
                tooltip: l10n.editorRemoveStep(number),
                onPressed: onRemoved,
                icon: const Icon(Icons.close),
              ),
            ],
          ),
          if (problemText(problems, '/steps/$index') case final problem?)
            Text(
              problem,
              style: theme.textStyles.hint(color: theme.colors.destructive),
            ),
        ],
      ),
    );
  }
}
