import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ImportModelButton extends ConsumerWidget {
  const ImportModelButton({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final (isImporting, hasFailed) = switch (ref.watch(importModelMutation)) {
      MutationPending() => (true, false),
      MutationError() => (false, true),
      MutationIdle() || MutationSuccess() => (false, false),
    };

    return Column(
      crossAxisAlignment: .start,
      children: [
        TextButton.icon(
          onPressed: isImporting ? null : () => unawaited(runImportModel(ref)),
          icon: const Icon(Icons.add),
          label: Text(isImporting ? l10n.modelImportProgress : l10n.modelAdd),
        ),
        if (hasFailed)
          Semantics(
            liveRegion: true,
            child: Text(
              l10n.modelImportFailed,
              style: theme.textStyles.hint(color: theme.colors.destructive),
            ),
          ),
      ],
    );
  }
}
