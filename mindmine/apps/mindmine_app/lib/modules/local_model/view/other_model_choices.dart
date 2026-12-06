import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class OtherModelChoices extends ConsumerWidget {
  const OtherModelChoices({required this.isBusy, super.key});

  final bool isBusy;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final captionStyle = theme.textStyles.caption(
      color: theme.colors.mutedForeground,
    );

    return ExpansionTile(
      title: Text(l10n.modelOtherChoices),
      tilePadding: .zero,
      shape: const Border(),
      collapsedShape: const Border(),
      children: [
        ListTile(
          title: Text(l10n.modelFileOption),
          subtitle: Text(l10n.modelFileOptionHint, style: captionStyle),
          trailing: OutlinedButton(
            onPressed: isBusy ? null : () => unawaited(runImportModel(ref)),
            child: Text(l10n.modelPickFile),
          ),
        ),
        MergeSemantics(
          child: ListTile(
            title: Text(l10n.modelServerOption),
            subtitle: Text(l10n.modelServerOptionHint, style: captionStyle),
            trailing: OutlinedButton(
              onPressed: () => unawaited(showModelDialog(context, .server)),
              child: Text(l10n.modelConnect),
            ),
          ),
        ),
        MergeSemantics(
          child: ListTile(
            title: Text(l10n.modelServiceOption),
            subtitle: Text(
              [
                l10n.modelServiceOptionHint,
                l10n.modelServiceOptionWarning,
              ].join('\n'),
              style: captionStyle,
            ),
            isThreeLine: true,
            trailing: OutlinedButton(
              onPressed: () => unawaited(showModelDialog(context, .service)),
              child: Text(l10n.modelConnect),
            ),
          ),
        ),
      ],
    );
  }
}
