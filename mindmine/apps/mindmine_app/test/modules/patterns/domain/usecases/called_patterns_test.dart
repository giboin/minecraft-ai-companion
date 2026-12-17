import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';
import 'package:mindmine/modules/patterns/domain/usecases/called_patterns.dart';

import '../../../../helpers/pattern_entry_fixtures.dart';

final _farm = patternEntry(
  'farm',
  .shared,
  steps: const IListConst([
    PatternStep(
      type: 'do',
      fields: IListConst([PatternStepField(name: 'pattern', value: 'field')]),
      isOptional: false,
    ),
  ]),
);

void main() {
  final entries = [
    patternEntry('field', .library),
    patternEntry('pen', .library),
    patternEntry('pen', .shared),
    patternEntry('base', .agent, agentName: 'bob'),
    _farm,
  ].lock;

  test('lists each pattern that a step may call once, by name', () {
    expect(
      callablePatterns(entries, agentName: 'andy', caller: 'farm'),
      equals(['field', 'pen']),
    );
    expect(
      callablePatterns(entries, agentName: 'bob', caller: 'pen'),
      equals(['base', 'farm', 'field']),
    );
  });

  test('finds the patterns that call a pattern', () {
    expect(callersOf(entries, name: 'field'), equals(['farm']));
    expect(callersOf(entries, name: 'pen'), isEmpty);
  });
}
