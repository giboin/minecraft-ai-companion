import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _columnFlexes = IListConst([22, 24, 30, 24]);
const _otherFlex = 1;

class AgentPatternRowFrame extends StatelessWidget {
  const AgentPatternRowFrame({required this.cells, super.key});

  final IList<Widget> cells;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: theme.surfaces.hairline)),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: kMinInteractiveDimension),
        child: Padding(
          padding: .symmetric(
            horizontal: theme.spacing.s4,
            vertical: theme.spacing.s2_5,
          ),
          child: Row(
            spacing: theme.spacing.s3,
            children: [
              for (final (index, cell) in cells.indexed)
                Expanded(
                  flex: _columnFlexes.getOrNull(index) ?? _otherFlex,
                  child: cell,
                ),
            ],
          ),
        ),
      ),
    );
  }
}
