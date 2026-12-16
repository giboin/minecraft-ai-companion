import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class NameKeepRow extends StatelessWidget {
  const NameKeepRow({
    required this.name,
    required this.isHighlighted,
    required this.onPicked,
    super.key,
  });

  final String name;
  final bool isHighlighted;
  final VoidCallback onPicked;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return InkWell(
      onTap: onPicked,
      child: ColoredBox(
        color: isHighlighted ? theme.colors.muted : theme.colors.transparent,
        child: Padding(
          padding: theme.edgeInsets.p3.horizontalOnly,
          child: Row(
            spacing: theme.spacing.s3,
            children: [
              Expanded(
                child: Text(
                  l10n.nameKeep(name),
                  maxLines: 1,
                  overflow: .ellipsis,
                ),
              ),
              Flexible(
                child: Text(
                  l10n.nameUnknown,
                  style: theme.textStyles.hint(color: theme.colors.warning),
                  maxLines: 1,
                  overflow: .ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
