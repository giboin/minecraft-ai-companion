import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_groups.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class NameGroupTitle extends StatelessWidget {
  const NameGroupTitle({required this.kind, super.key});

  final NameGroupKind? kind;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final title = switch (kind) {
      .parameters => l10n.nameGroupParameters,
      .many => l10n.nameGroupMany,
      .items => l10n.nameGroupItems,
      null => l10n.nameGroupOther,
    };

    return Align(
      alignment: .bottomLeft,
      child: Padding(
        padding: theme.edgeInsets.p3.horizontalOnly,
        child: Semantics(
          header: true,
          child: Text(title, style: theme.textStyles.caption()),
        ),
      ),
    );
  }
}
