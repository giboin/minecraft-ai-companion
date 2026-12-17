import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/axis_names.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _separator = '/';
const _none = '';
const _stateKey = 'state';

class BoxProblems extends StatelessWidget {
  const BoxProblems({required this.path, required this.problems, super.key});

  final String path;
  final IList<PatternProblem> problems;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final style = theme.textStyles.hint(color: theme.colors.destructive);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s1,
      children: [
        for (final problem in problems)
          Text(switch (_fieldOf(l10n, problem)) {
            final field? => l10n.editorFieldProblem(field, problem.text(l10n)),
            null => problem.text(l10n),
          }, style: style),
      ],
    );
  }

  String? _fieldOf(AppLocalizations l10n, PatternProblem problem) {
    final rest = problem.path.substring(
      path.length.clamp(0, problem.path.length),
    );

    final parts = rest.split(_separator).toIList();
    final axis = l10n.structureAxes.getOrNull(
      int.tryParse(parts.getOrNull(2) ?? _none) ?? -1,
    );

    return switch ((parts.getOrNull(1), axis)) {
      (== blockKey, _) => l10n.structureBlock,
      (== facingKey, _) => l10n.structureFacingTitle,
      (== _stateKey, _) => l10n.structureState,
      (== fromKey, final named?) => l10n.structureFrom(named),
      (== toKey, final named?) => l10n.structureTo(named),
      _ => null,
    };
  }
}
