import 'package:mindmine/l10n/gen/app_localizations.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';

extension PatternOwnerLabel on PatternEntry {
  String ownerLabel(AppLocalizations l10n) => switch ((owner, agentName)) {
    (.library, _) => l10n.patternOwnerLibrary,
    (.defaults, _) => l10n.patternOwnerDefaults,
    (.shared, _) || (.agent, null) => l10n.patternOwnerShared,
    (.agent, final agentName?) => l10n.patternOwnerAgent(agentName),
  };
}
