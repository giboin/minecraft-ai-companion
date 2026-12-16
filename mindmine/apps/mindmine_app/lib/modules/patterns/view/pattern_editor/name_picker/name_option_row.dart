import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const iconSize = 24.0;

class NameOptionRow extends StatelessWidget {
  const NameOptionRow({
    required this.option,
    required this.agentName,
    required this.isHighlighted,
    required this.isChosen,
    required this.onPicked,
    super.key,
  });

  final NameOption option;
  final String? agentName;
  final bool isHighlighted;
  final bool isChosen;
  final VoidCallback onPicked;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final note = switch (option) {
      ParameterNameOption(:final choices) => choices,
      ManyNameOption(:final items) => l10n.nameVariants(items.length),
      ItemNameOption() => null,
    };

    return Semantics(
      selected: isChosen,
      button: true,
      child: InkWell(
        onTap: onPicked,
        child: ColoredBox(
          color: isHighlighted ? theme.colors.muted : theme.colors.transparent,
          child: Padding(
            padding: theme.edgeInsets.p3.horizontalOnly,
            child: Row(
              spacing: theme.spacing.s3,
              children: [
                NameIcon(option: option, agentName: agentName, size: iconSize),
                Expanded(
                  child: Text(
                    option.name,
                    style: theme.textStyles.data(),
                    maxLines: 1,
                    overflow: .ellipsis,
                  ),
                ),
                if (note != null)
                  Flexible(
                    child: Text(
                      note,
                      style: theme.textStyles.hint(),
                      maxLines: 1,
                      overflow: .ellipsis,
                    ),
                  ),
                if (isChosen) Icon(Icons.check, color: theme.colors.primary),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
