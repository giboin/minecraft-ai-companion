import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/script_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/script/script_goal_card.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/script/script_lines_card.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ScriptDetail extends StatelessWidget {
  const ScriptDetail({
    required this.index,
    required this.step,
    required this.document,
    required this.problems,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final int index;
  final StepDocument step;
  final PatternDocument document;
  final IList<PatternProblem> problems;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final marks = markNamesOf(document).map(markReference).toIList();

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        ScriptGoalCard(
          goal: scriptGoalOf(step),
          marks: marks,
          agentName: agentName,
          onChanged: (goal) => onChanged(withScriptGoal(step, goal)),
        ),
        ScriptLinesCard(
          index: index,
          lines: scriptLinesOf(step),
          marks: marks,
          problems: problems,
          onChanged: (lines) => onChanged(withScriptLines(step, lines)),
        ),
      ],
    );
  }
}
