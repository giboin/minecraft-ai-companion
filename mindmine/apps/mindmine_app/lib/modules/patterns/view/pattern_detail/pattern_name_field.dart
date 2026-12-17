import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/called_patterns.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_draft_names.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _nameWidth = 320.0;
const _nameSeparator = ', ';

class PatternNameField extends ConsumerWidget {
  const PatternNameField({
    required this.entry,
    required this.entries,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final identity = entry.identity;
    final saved = ref.watch(patternDocumentProvider(entry)).value;
    if (saved == null) {
      return Text(entry.name, style: theme.textStyles.headline());
    }
    final draft = draftOrSaved(
      ref.watch(patternDraftsProvider.select((drafts) => drafts[identity])),
      entry,
      saved,
    );
    final name = draftName(draft, entry);
    final callers = callersOf(entries, name: entry.name);
    final note = switch ((name == entry.name, replacedName(draft, entry))) {
      (true, _) => null,
      (false, null) => l10n.patternRenameCopy(entry.name),
      (false, _) when callers.isEmpty => null,
      (false, _) => l10n.patternRenameCallers(callers.join(_nameSeparator)),
    };

    return SizedBox(
      width: MediaQuery.textScalerOf(context).scale(_nameWidth),
      child: DocumentTextField(
        value: patternNameOf(draft.document),
        label: l10n.patternNameLabel,
        helper: note,
        style: theme.textStyles.headline(),
        onChanged: (text) =>
            ref.read(patternDraftsProvider.notifier).keep(identity, (
              document: withPatternName(draft.document, text.trim()),
              agentName: draft.agentName,
            )),
      ),
    );
  }
}
