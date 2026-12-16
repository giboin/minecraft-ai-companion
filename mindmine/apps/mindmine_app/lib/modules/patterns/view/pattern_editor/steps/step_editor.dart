import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_row.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class StepEditor extends StatelessWidget {
  const StepEditor({
    required this.steps,
    required this.shapes,
    required this.problems,
    required this.parameters,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final IList<StepDocument> steps;
  final IList<StepShape> shapes;
  final IList<PatternProblem> problems;
  final IList<ParameterNameOption> parameters;
  final String? agentName;
  final ValueChanged<IList<StepDocument>> onChanged;

  IList<StepDocument> _moved(int index, int offset) {
    final step = steps.getOrNull(index);

    return step == null
        ? steps
        : steps.removeAt(index).insert(index + offset, step);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final firstShape = shapes.firstOrNull;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.patternStepsTitle, style: theme.textStyles.subtitle()),
        for (final (index, step) in steps.indexed)
          StepRow(
            key: ValueKey(index),
            index: index,
            step: step,
            shapes: shapes,
            problems: problems,
            parameters: parameters,
            agentName: agentName,
            onChanged: (changed) => onChanged(steps.replace(index, changed)),
            onRemoved: () => onChanged(steps.removeAt(index)),
            onMovedUp: index == 0 ? null : () => onChanged(_moved(index, -1)),
            onMovedDown: index == steps.length - 1
                ? null
                : () => onChanged(_moved(index, 1)),
          ),
        if (firstShape != null)
          Align(
            alignment: .centerLeft,
            child: TextButton.icon(
              onPressed: () => onChanged(steps.add(newStep(firstShape))),
              icon: const Icon(Icons.add),
              label: Text(l10n.editorAddStep),
            ),
          ),
      ],
    );
  }
}
