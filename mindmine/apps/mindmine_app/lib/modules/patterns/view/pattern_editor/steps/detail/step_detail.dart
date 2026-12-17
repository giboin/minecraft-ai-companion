import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_arguments_card.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_card.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_conditions_card.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_field_row.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/script/script_detail.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _typeWidth = 180.0;

class StepDetail extends StatelessWidget {
  const StepDetail({
    required this.index,
    required this.step,
    required this.document,
    required this.shapes,
    required this.problems,
    required this.agentName,
    required this.onChanged,
    required this.onRemoved,
    required this.onMovedUp,
    required this.onMovedDown,
    required this.moveFocus,
    super.key,
  });

  final int index;
  final StepDocument step;
  final PatternDocument document;
  final IList<StepShape> shapes;
  final IList<PatternProblem> problems;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;
  final VoidCallback onRemoved;
  final VoidCallback? onMovedUp;
  final VoidCallback? onMovedDown;
  final ({FocusNode up, FocusNode down}) moveFocus;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final type = fieldText(step, stepTypeKey);
    final shape = shapes.firstWhereOrNull((option) => option.type == type);
    final number = index + 1;
    final fields = shownFieldsOf(
      step,
      shape?.fields ?? const IList<StepFieldShape>.empty(),
    );

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        Row(
          spacing: theme.spacing.s2,
          children: [
            Expanded(
              child: Align(
                alignment: .centerLeft,
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: MediaQuery.textScalerOf(context)
                        .scale(_typeWidth),
                  ),
                  child: DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: shape?.type,
                    decoration: const InputDecoration(labelText: stepTypeKey),
                    items: [
                      for (final option in shapes)
                        DropdownMenuItem(
                          value: option.type,
                          child: Text(
                            option.type,
                            style: theme.textStyles.data(),
                          ),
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
              ),
            ),
            IconButton(
              focusNode: moveFocus.up,
              tooltip: l10n.editorMoveStepUp(number),
              onPressed: onMovedUp,
              icon: const Icon(Icons.arrow_upward),
            ),
            IconButton(
              focusNode: moveFocus.down,
              tooltip: l10n.editorMoveStepDown(number),
              onPressed: onMovedDown,
              icon: const Icon(Icons.arrow_downward),
            ),
            IconButton(
              tooltip: l10n.editorRemoveStep(number),
              onPressed: onRemoved,
              icon: const Icon(Icons.delete_outline),
            ),
          ],
        ),
        for (final problem in problemsUnder(problems, stepPath(index)))
          Text(
            problem.text(l10n),
            style: theme.textStyles.hint(color: theme.colors.destructive),
          ),
        if (type == scriptStepType)
          ScriptDetail(
            index: index,
            step: step,
            document: document,
            problems: problems,
            agentName: agentName,
            onChanged: onChanged,
          )
        else if (fields.isNotEmpty)
          StepCard(
            title: l10n.stepFieldsTitle,
            children: [
              for (final field in fields)
                StepFieldRow(
                  field: field,
                  step: step,
                  document: document,
                  agentName: agentName,
                  onChanged: onChanged,
                ),
            ].lock,
          ),
        if (type == callStepType)
          StepArgumentsCard(
            step: step,
            document: document,
            agentName: agentName,
            onChanged: onChanged,
          ),
        StepConditionsCard(
          step: step,
          agentName: agentName,
          onChanged: onChanged,
        ),
      ],
    );
  }
}
