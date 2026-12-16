import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/axis_names.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The two corners of a box, both in it, on the axes of the player: right,
// up and far. A corner can be written with a parameter (=width - 1).
class ZoneCorners extends StatelessWidget {
  const ZoneCorners({
    required this.box,
    required this.path,
    required this.problems,
    required this.span,
    required this.onChanged,
    super.key,
  });

  final BoxDocument box;
  final String path;
  final IList<PatternProblem> problems;
  final CellSpan? span;
  final ValueChanged<BoxDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final span = this.span;
    final axes = l10n.structureAxes;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(l10n.structureCorners, style: theme.textStyles.label()),
        for (final (corner, label) in [
          (fromKey, l10n.structureCornerFrom),
          (toKey, l10n.structureCornerTo),
        ])
          Row(
            spacing: theme.spacing.s2,
            children: [
              SizedBox(
                width: theme.spacing.s8,
                child: Text(label, style: theme.textStyles.caption()),
              ),
              for (final (axis, name) in axes.indexed)
                Expanded(
                  child: DocumentTextField(
                    value: cornerText(box, corner, axis),
                    label: name,
                    isWrong: problemsUnder(
                      problems,
                      below(below(path, corner), axis),
                    ).isNotEmpty,
                    onChanged: (text) =>
                        onChanged(withCorner(box, corner, axis, text)),
                  ),
                ),
            ],
          ),
        if (span != null)
          Text(
            l10n.structureZoneSize(
              span.to.right - span.from.right + 1,
              span.to.up - span.from.up + 1,
              span.to.forward - span.from.forward + 1,
            ),
            style: theme.textStyles.hint(),
          ),
      ],
    );
  }
}
