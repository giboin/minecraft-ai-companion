import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternProblemLine extends StatelessWidget {
  const PatternProblemLine({required this.problem, super.key});

  final PatternProblem problem;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = theme.colors.destructive;

    return Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: problem.path,
            style: theme.textStyles.data(color: color),
          ),
          const TextSpan(text: ' '),
          TextSpan(text: problem.message),
        ],
      ),
      style: theme.textStyles.hint(color: color),
    );
  }
}
