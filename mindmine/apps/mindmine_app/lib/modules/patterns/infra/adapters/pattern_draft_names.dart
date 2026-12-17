import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';

String draftName(PatternDraft draft, PatternEntry entry) =>
    switch (patternNameOf(draft.document)) {
      final name when name.isNotEmpty => name,
      _ => entry.name,
    };

String? replacedName(PatternDraft draft, PatternEntry entry) =>
    draftName(draft, entry) != entry.name &&
        entry.isPlayerOwned &&
        draft.agentName == entry.agentName
    ? entry.name
    : null;

PatternDraft draftOrSaved(
  PatternDraft? draft,
  PatternEntry entry,
  PatternDocument saved,
) => draft ?? (document: saved, agentName: entry.agentName);
