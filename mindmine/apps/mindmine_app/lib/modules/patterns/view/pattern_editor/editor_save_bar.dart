import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_changes.dart';
import 'package:mindmine/modules/patterns/infra/mutations/pattern_mutations.dart';
import 'package:mindmine/modules/patterns/view/pattern_change_text.dart';
import 'package:mindmine/modules/patterns/view/pattern_scope_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _scopeWidth = 260.0;

class EditorSaveBar extends ConsumerWidget {
  const EditorSaveBar({
    required this.entry,
    required this.entries,
    required this.agentNames,
    required this.agentName,
    required this.canSave,
    required this.onScopeChanged,
    required this.onCancelled,
    required this.onSaved,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final String? agentName;
  final bool canSave;
  final ValueChanged<String?> onScopeChanged;
  final VoidCallback onCancelled;
  final VoidCallback onSaved;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isSaving = ref.watch(savePatternMutation) is MutationPending;
    final changes = changeTexts(
      changesOfSave(
        draftPattern(entry.name, agentName),
        entries: entries,
        agentNames: agentNames,
      ),
      l10n,
    );

    return GlassPanel(
      child: Wrap(
        spacing: theme.spacing.s4,
        runSpacing: theme.spacing.s3,
        crossAxisAlignment: .center,
        alignment: .spaceBetween,
        children: [
          SizedBox(
            width: MediaQuery.textScalerOf(context).scale(_scopeWidth),
            child: PatternScopeField(
              agentName: agentName,
              agentNames: agentNames,
              onChanged: onScopeChanged,
            ),
          ),
          if (changes.isNotEmpty)
            Text(
              changes.join('\n'),
              style: theme.textStyles.hint(color: theme.colors.mutedForeground),
            ),
          Wrap(
            spacing: theme.spacing.s2,
            children: [
              OutlinedButton(onPressed: onCancelled, child: Text(l10n.cancel)),
              FilledButton(
                onPressed: canSave && !isSaving ? onSaved : null,
                child: Text(l10n.editorSave),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
