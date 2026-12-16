import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/row_highlight.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ParameterChip extends StatelessWidget {
  const ParameterChip({required this.text, super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Container(
      padding: .symmetric(horizontal: theme.spacing.s2),
      decoration: rowHighlight(theme, isFilled: true, isOutlined: true),
      child: Text(
        text,
        style: theme.textStyles.data(),
        maxLines: 1,
        overflow: .ellipsis,
      ),
    );
  }
}
