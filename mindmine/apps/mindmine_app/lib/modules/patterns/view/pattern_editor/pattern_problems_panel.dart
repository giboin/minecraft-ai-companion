import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/view/problems/pattern_problem_line.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternProblemsPanel extends StatelessWidget {
  const PatternProblemsPanel({required this.problems, super.key});

  final IList<PatternProblem> problems;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Semantics(
      liveRegion: true,
      child: GlassPanel(
        child: Column(
          crossAxisAlignment: .stretch,
          spacing: theme.spacing.s2,
          children: [
            Text(
              l10n.editorProblems(problems.length),
              style: theme.textStyles.label(color: theme.colors.destructive),
            ),
            for (final problem in problems)
              PatternProblemLine(problem: problem),
          ],
        ),
      ),
    );
  }
}
