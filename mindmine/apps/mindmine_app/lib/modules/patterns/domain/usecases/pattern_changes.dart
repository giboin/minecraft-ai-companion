import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';

const _noDoc = '';

class AgentPatternChange with EquatableMixin {
  const AgentPatternChange({
    required this.agentName,
    required this.before,
    required this.after,
  });

  final String agentName;
  final PatternEntry? before;
  final PatternEntry? after;

  @override
  List<Object?> get props => [agentName, before, after];
}

IList<AgentPatternChange> changesOfDeletion(
  PatternEntry entry, {
  required IList<PatternEntry> entries,
  required IList<String> agentNames,
}) {
  final rest = entries.remove(entry);

  return _changes(
    name: entry.name,
    before: entries,
    after: rest,
    agentNames: agentNames,
  );
}

IList<AgentPatternChange> changesOfSave(
  PatternEntry entry, {
  required IList<PatternEntry> entries,
  required IList<String> agentNames,
}) {
  final rest = entries.removeWhere(
    (other) =>
        other.name == entry.name &&
        other.owner == entry.owner &&
        other.agentName == entry.agentName,
  );

  return _changes(
    name: entry.name,
    before: entries,
    after: rest.add(entry),
    agentNames: agentNames,
  );
}

IList<AgentPatternChange> _changes({
  required String name,
  required IList<PatternEntry> before,
  required IList<PatternEntry> after,
  required IList<String> agentNames,
}) => agentNames
    .map(
      (agentName) => AgentPatternChange(
        agentName: agentName,
        before: patternInUse(before, name: name, agentName: agentName),
        after: patternInUse(after, name: name, agentName: agentName),
      ),
    )
    .toIList();

PatternEntry draftPattern(String name, String? agentName) => PatternEntry(
  name: name,
  doc: _noDoc,
  owner: agentName == null ? .shared : .agent,
  agentName: agentName,
  parameters: const IList.empty(),
  example: null,
  steps: const IList.empty(),
  problems: const IList.empty(),
);
