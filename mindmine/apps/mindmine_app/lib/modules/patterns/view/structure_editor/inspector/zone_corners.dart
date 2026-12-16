import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/parameter_reach.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/axis_names.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/corner_links.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _axisLabelWidth = 48.0;

class ZoneCorners extends StatefulWidget {
  const ZoneCorners({
    required this.box,
    required this.path,
    required this.problems,
    required this.span,
    required this.sizes,
    required this.onChanged,
    super.key,
  });

  final BoxDocument box;
  final String path;
  final IList<PatternProblem> problems;
  final CellSpan? span;
  final IList<String> sizes;
  final ValueChanged<BoxDocument> onChanged;

  @override
  State<ZoneCorners> createState() => _ZoneCornersState();
}

class _ZoneCornersState extends State<ZoneCorners> {
  CornerAxis? _linked;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final ZoneCorners(:box, :path, :problems, :span, :sizes, :onChanged) =
        widget;
    final axes = l10n.structureAxes;
    final textScaler = MediaQuery.textScalerOf(context);
    final linked = _linked;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(l10n.structureCorners, style: theme.textStyles.label()),
        for (final (axis, name) in axes.indexed)
          Row(
            spacing: theme.spacing.s2,
            children: [
              SizedBox(
                width: textScaler.scale(_axisLabelWidth),
                child: ExcludeSemantics(
                  child: Text(name, style: theme.textStyles.caption()),
                ),
              ),
              for (final (corner, label) in [
                (fromKey, l10n.structureCornerFrom),
                (toKey, l10n.structureCornerTo),
              ])
                Expanded(
                  child: Focus(
                    canRequestFocus: false,
                    skipTraversal: true,
                    onFocusChange: (hasFocus) {
                      if (hasFocus) {
                        setState(() => _linked = (corner: corner, axis: axis));
                      }
                    },
                    child: Semantics(
                      label: name,
                      child: DocumentTextField(
                        value: cornerText(box, corner, axis),
                        label: label,
                        isWrong: problemsUnder(
                          problems,
                          below(below(path, corner), axis),
                        ).isNotEmpty,
                        onChanged: (text) =>
                            onChanged(withCorner(box, corner, axis, text)),
                      ),
                    ),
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
        if (sizes.isNotEmpty)
          switch (linked) {
            null => Text(
              l10n.structureLinkHint,
              style: theme.textStyles.hint(),
            ),
            final picked => CornerLinks(
              box: box,
              linked: picked,
              sizes: sizes,
              fixedValue: switch (span) {
                final laidOut? => cornerValue(laidOut, picked),
                null => null,
              },
              onChanged: onChanged,
            ),
          },
      ],
    );
  }
}
