import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/l10n/gen/app_localizations.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_changes.dart';
import 'package:mindmine/modules/patterns/view/pattern_owner_label.dart';

extension PatternChangeText on AgentPatternChange {
  String? text(AppLocalizations l10n) => switch ((before, after)) {
    (null, null) => null,
    (_, final after?) when after == before => null,
    (_, null) => l10n.patternChangeLoses(agentName),
    (null, _) => l10n.patternChangeGains(agentName),
    (_, final after?) => l10n.patternChangeTakes(
      agentName,
      after.ownerLabel(l10n),
    ),
  };
}

IList<String> changeTexts(
  IList<AgentPatternChange> changes,
  AppLocalizations l10n,
) => changes.map((change) => change.text(l10n)).nonNulls.toIList();
