import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';

bool isReadBy(PatternEntry entry, String? agentName) =>
    entry.owner != .agent || entry.agentName == agentName;

IList<PatternEntry> versionsOf(IList<PatternEntry> entries, String name) =>
    entries.where((entry) => entry.name == name).toIList();

PatternEntry? patternInUse(
  IList<PatternEntry> entries, {
  required String name,
  required String? agentName,
}) => versionsOf(entries, name)
    .where((entry) => isReadBy(entry, agentName) && !entry.isBroken)
    .sortedBy<num>((entry) => entry.owner.index)
    .lastOrNull;

IList<String> usersOf(
  PatternEntry entry, {
  required IList<PatternEntry> entries,
  required IList<String> agentNames,
}) => agentNames
    .where(
      (agentName) =>
          patternInUse(entries, name: entry.name, agentName: agentName) ==
          entry,
    )
    .toIList();

IList<PatternEntry> replacedBy(
  PatternEntry entry,
  IList<PatternEntry> entries,
) => entry.isBroken
    ? const IList.empty()
    : versionsOf(entries, entry.name)
          .where(
            (other) => other.owner.index < entry.owner.index && !other.isBroken,
          )
          .sortedBy<num>((other) => -other.owner.index)
          .toIList();

IList<PatternEntry> patternsInUseBy(
  IList<PatternEntry> entries,
  String agentName,
) => entries
    .map((entry) => entry.name)
    .toISet()
    .map((name) => patternInUse(entries, name: name, agentName: agentName))
    .nonNulls
    .sortedBy<num>((entry) => -entry.owner.index)
    .toIList();

IList<PatternEntry> playerPatterns(IList<PatternEntry> entries) => entries
    .where((entry) => entry.isPlayerOwned)
    .sortedBy<num>((entry) => entry.owner.index)
    .toIList();

IList<PatternEntry> patternsOwnedBy(
  IList<PatternEntry> entries,
  PatternOwner owner,
) => entries.where((entry) => entry.owner == owner).toIList();
