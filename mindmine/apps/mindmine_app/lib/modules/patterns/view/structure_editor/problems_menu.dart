import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The problems of this structure and of its preview; a wrong value of the
// preview is said under its own field.
IList<PatternProblem> structureProblems(StructureScene scene) => [
  ...problemsUnder(scene.problems, structurePath(scene.name)),
  ...scene.previewProblems.where((problem) => !isUnder(problem, argsPath)),
].lock;

class ProblemsMenu extends StatelessWidget {
  const ProblemsMenu({
    required this.scene,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final problems = structureProblems(scene);
    if (problems.isEmpty) {
      return Text(
        l10n.structureNoProblem,
        style: theme.textStyles.label(color: theme.colors.success),
      );
    }

    return MenuAnchor(
      menuChildren: [
        for (final problem in problems)
          MenuItemButton(
            onPressed: switch (problemBox(problem)) {
              final box? => () => controller.select(ZoneSelected(box)),
              null => null,
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Text(switch (problemBox(problem)) {
                final box? => l10n.structureZoneProblem(
                  box + 1,
                  problem.text(l10n),
                ),
                null => problem.text(l10n),
              }, style: theme.textStyles.body()),
            ),
          ),
      ],
      builder: (context, menu, _) => OutlinedButton.icon(
        style: OutlinedButton.styleFrom(
          foregroundColor: theme.colors.destructive,
          side: BorderSide(color: theme.colors.destructive),
        ),
        onPressed: () => menu.isOpen ? menu.close() : menu.open(),
        icon: const Icon(Icons.warning_amber_rounded),
        label: Text(l10n.structureProblems(problems.length)),
      ),
    );
  }
}
