import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/problem_adapter.dart';

const _successKey = 'success';
const _patternKey = 'pattern';

typedef PatternDocument = IMap<String, Object?>;

PatternChange adaptPatternChange(Object? response) => switch (response) {
  {'success': true} => PatternChangeDone(
    restartedAgentNames: _adaptNames(response['restarted']),
  ),
  _ => _adaptRefusal(response),
};

PatternChangeRefused _adaptRefusal(Object? response) => switch (response) {
  {'error': final String error} => PatternChangeRefused(
    error: error,
    problems: adaptProblems(response['problems']),
  ),
  _ => const PatternChangeRefused(error: null, problems: IList.empty()),
};

IList<String> _adaptNames(Object? json) => switch (json) {
  final List<Object?> names => names.whereType<String>().toIList(),
  _ => const IList.empty(),
};

({SchematicImport? done, PatternChangeRefused? refusal}) adaptSchematicImport(
  Object? response,
) {
  final pattern = switch (response) {
    {_successKey: true, _patternKey: final patternJson} => adaptPatternEntry(
      patternJson,
    ),
    _ => null,
  };
  if (pattern == null || response is! Map<String, Object?>) {
    return (done: null, refusal: _adaptRefusal(response));
  }

  return (
    done: SchematicImport(
      pattern: pattern,
      cellCount: _adaptCount(response['cells']),
      partCount: _adaptCount(response['parts']),
      renamedBlocks: _adaptCounts(response['renamed']),
      leftOutBlocks: _adaptCounts(response['left_out']),
      droppedStates: _adaptCounts(response['states_dropped']),
      change: PatternChangeDone(
        restartedAgentNames: _adaptNames(response['restarted']),
      ),
    ),
    refusal: null,
  );
}

int _adaptCount(Object? json) => switch (json) {
  final int count => count,
  _ => 0,
};

IMap<String, int> _adaptCounts(Object? json) => switch (json) {
  final Map<String, Object?> counts => {
    for (final MapEntry(:key, :value) in counts.entries)
      if (value case final int count) key: count,
  }.lock,
  _ => const IMap.empty(),
};

PatternDocument? adaptPatternDocument(Object? response) => switch (response) {
  {_successKey: true, _patternKey: final Map<String, Object?> pattern} =>
    pattern.lock,
  _ => null,
};
