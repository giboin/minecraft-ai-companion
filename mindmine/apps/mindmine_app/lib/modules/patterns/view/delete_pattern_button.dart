import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_changes.dart';
import 'package:mindmine/modules/patterns/infra/mutations/pattern_mutations.dart';
import 'package:mindmine/modules/patterns/view/pattern_change_text.dart';
import 'package:mindmine/shared/view/confirm_dialog.dart';
import 'package:mindmine/shared/view/destructive_button.dart';

class DeletePatternButton extends ConsumerWidget {
  const DeletePatternButton({
    required this.entry,
    required this.entries,
    required this.agentNames,
    required this.onDeleted,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final VoidCallback onDeleted;

  Future<void> _delete(BuildContext context, WidgetRef ref) async {
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.maybeOf(context);
    final agentName = entry.agentName;
    final isConfirmed = await showConfirmDialog(
      context,
      title: agentName == null
          ? l10n.patternDeleteSharedTitle(entry.name)
          : l10n.patternDeleteAgentTitle(entry.name, agentName),
      message: changeTexts(
        changesOfDeletion(entry, entries: entries, agentNames: agentNames),
        l10n,
      ).join('\n'),
      confirmLabel: l10n.patternDeleteConfirm,
    );
    if (!isConfirmed) return;
    final change = await runDeletePattern(ref, entry);
    switch (change) {
      case PatternChangeDone():
        onDeleted();
      case PatternChangeRefused(:final error):
        messenger?.showSnackBar(
          SnackBar(content: Text(error ?? l10n.patternNoAnswer)),
        );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final isDeleting = ref.watch(deletePatternMutation) is MutationPending;

    return DestructiveButton(
      label: l10n.patternDelete,
      onPressed: isDeleting ? null : () => unawaited(_delete(context, ref)),
    );
  }
}
