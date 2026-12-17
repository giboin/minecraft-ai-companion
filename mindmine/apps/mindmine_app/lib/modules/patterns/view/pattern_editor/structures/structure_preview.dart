import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structure_thumbnail.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// Width, height and depth of what the structure puts, as the default values
// of the parameters lay it out.
({int width, int height, int depth}) layoutSize(StructureLayout layout) {
  final positions = layout.cells.map((cell) => cell.position);
  int span(Iterable<int> values) =>
      switch ((values.minOrNull, values.maxOrNull)) {
        (final low?, final high?) => high - low + 1,
        _ => 0,
      };

  return (
    width: span(positions.map((position) => position.right)),
    height: span(positions.map((position) => position.up)),
    depth: span(positions.map((position) => position.forward)),
  );
}

class StructurePreview extends ConsumerWidget {
  const StructurePreview({
    required this.name,
    required this.documentText,
    required this.zones,
    required this.agentName,
    required this.problems,
    required this.onOpened,
    super.key,
  });

  final String name;
  final String documentText;
  final int zones;
  final String? agentName;
  final IList<PatternProblem> problems;
  final VoidCallback onOpened;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final answer$ = ref.watch(
      structureLayoutProvider(
        documentText: documentText,
        name: name,
        args: const IMap.empty(),
      ),
    );
    final layout = switch (answer$.value) {
      StructureLaidOut(layout: final laidOut) => laidOut,
      StructureNotLaidOut() || null => null,
    };
    final own = problemsUnder(problems, structurePath(name));
    final size = layout == null ? null : layoutSize(layout);

    return Row(
      spacing: theme.spacing.s4,
      children: [
        StructureThumbnail(name: name, layout: layout, agentName: agentName),
        Expanded(
          child: Column(
            crossAxisAlignment: .start,
            spacing: theme.spacing.s1,
            children: [
              Wrap(
                spacing: theme.spacing.s2,
                crossAxisAlignment: .center,
                children: [
                  Text(name, style: theme.textStyles.title()),
                  if (own.isNotEmpty)
                    Text(
                      l10n.structureProblems(own.length),
                      style: theme.textStyles.caption(
                        color: theme.colors.destructive,
                      ),
                    ),
                ],
              ),
              if (size != null && layout != null)
                Text(
                  l10n.structureCardSummary(
                    size.width,
                    size.height,
                    size.depth,
                    zones,
                    layout.marks.length,
                    layout.base,
                  ),
                  style: theme.textStyles.hint(),
                ),
              if (own.firstOrNull case final problem?)
                Text(
                  problem.text(l10n),
                  style: theme.textStyles.hint(color: theme.colors.destructive),
                ),
              TextButton.icon(
                iconAlignment: .end,
                onPressed: onOpened,
                icon: const Icon(Icons.arrow_forward),
                label: Text(
                  l10n.structureOpenEditor,
                  semanticsLabel: l10n.structureEditLabel(name),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
