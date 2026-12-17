import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_summary.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/row_highlight.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _carriedWidth = 140.0;

class StepList extends StatelessWidget {
  const StepList({
    required this.steps,
    required this.problems,
    required this.selected,
    required this.onSelected,
    required this.onAdded,
    super.key,
  });

  final IList<StepDocument> steps;
  final IList<PatternProblem> problems;
  final int selected;
  final ValueChanged<int> onSelected;
  final VoidCallback? onAdded;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s1,
      children: [
        Text(l10n.patternStepsTitle, style: theme.textStyles.subtitle()),
        for (final (index, step) in steps.indexed)
          _StepTile(
            number: index + 1,
            step: step,
            hasProblems: problemsUnder(problems, stepPath(index)).isNotEmpty,
            isSelected: index == selected,
            onSelected: () => onSelected(index),
          ),
        Align(
          alignment: .centerLeft,
          child: TextButton.icon(
            onPressed: onAdded,
            icon: const Icon(Icons.add),
            label: Text(l10n.editorAddStep),
          ),
        ),
      ],
    );
  }
}

class _StepTile extends StatelessWidget {
  const _StepTile({
    required this.number,
    required this.step,
    required this.hasProblems,
    required this.isSelected,
    required this.onSelected,
  });

  final int number;
  final StepDocument step;
  final bool hasProblems;
  final bool isSelected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final carried = ifCarriedOf(step);

    return Semantics(
      selected: isSelected,
      child: AppTap(
        onTap: onSelected,
        child: DecoratedBox(
          decoration: rowHighlight(
            theme,
            isFilled: isSelected,
            isOutlined: false,
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: kMinInteractiveDimension,
            ),
            child: Padding(
              padding: .symmetric(
                horizontal: theme.spacing.s3,
                vertical: theme.spacing.s1,
              ),
              child: Row(
                spacing: theme.spacing.s3,
                children: [
                  Text('$number', style: theme.textStyles.label()),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: .start,
                      children: [
                        Text(
                          fieldText(step, stepTypeKey),
                          style: theme.textStyles.data(
                            color: theme.colors.primary,
                          ),
                        ),
                        Text(
                          stepSummary(step),
                          maxLines: 1,
                          overflow: .ellipsis,
                          style: theme.textStyles.hint(),
                        ),
                      ],
                    ),
                  ),
                  if (carried != null)
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: MediaQuery.textScalerOf(context)
                            .scale(_carriedWidth),
                      ),
                      child: Text(
                        carried,
                        maxLines: 1,
                        overflow: .ellipsis,
                        semanticsLabel: l10n.stepIfCarriedValue(carried),
                        style: theme.textStyles.caption(),
                      ),
                    ),
                  if (hasProblems)
                    Icon(
                      Icons.error_outline,
                      color: theme.colors.destructive,
                      semanticLabel: l10n.stepHasProblems,
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
