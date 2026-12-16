import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/parameter_reach.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/axis_names.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noText = '';

class CornerLinks extends StatelessWidget {
  const CornerLinks({
    required this.box,
    required this.linked,
    required this.sizes,
    required this.fixedValue,
    required this.onChanged,
    super.key,
  });

  final BoxDocument box;
  final CornerAxis linked;
  final IList<String> sizes;
  final int? fixedValue;
  final ValueChanged<BoxDocument> onChanged;

  void _write(String text) =>
      onChanged(withCorner(box, linked.corner, linked.axis, text));

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final written = cornerText(box, linked.corner, linked.axis);
    final fixedValue = this.fixedValue;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(
          l10n.structureLinkTitle(
            linked.corner == fromKey
                ? l10n.structureCornerFrom
                : l10n.structureCornerTo,
            l10n.structureAxes.elementAtOrNull(linked.axis) ?? _noText,
          ),
          style: theme.textStyles.label(),
        ),
        Wrap(
          spacing: theme.spacing.s1,
          runSpacing: theme.spacing.s1,
          children: [
            for (final size in sizes)
              for (final formula in cornerFormulas(size))
                ChoiceChip(
                  label: Text(formulaLabel(formula)),
                  selected: written == formula,
                  onSelected: (_) => _write(formula),
                ),
            if (fixedValue != null)
              ChoiceChip(
                label: Text(l10n.structureFixedValue(fixedValue)),
                selected: written == fixedValue.toString(),
                onSelected: (_) => _write(fixedValue.toString()),
              ),
          ],
        ),
      ],
    );
  }
}
