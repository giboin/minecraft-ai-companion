import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/view/pattern_problem_line.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternProblemsPanel extends StatelessWidget {
  const PatternProblemsPanel({
    required this.problems,
    required this.isChecking,
    super.key,
  });

  final IList<PatternProblem> problems;
  final bool isChecking;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final title = switch ((isChecking, problems.length)) {
      (true, _) => l10n.editorChecking,
      (false, final count) => l10n.editorProblems(count),
    };

    return Semantics(
      liveRegion: true,
      child: GlassPanel(
        child: Column(
          crossAxisAlignment: .stretch,
          spacing: theme.spacing.s2,
          children: [
            Text(
              title,
              style: theme.textStyles.label(
                color: problems.isEmpty || isChecking
                    ? null
                    : theme.colors.destructive,
              ),
            ),
            for (final problem in problems)
              PatternProblemLine(problem: problem),
          ],
        ),
      ),
    );
  }
}
