import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_draft_names.dart';

import '../../../../helpers/pattern_entry_fixtures.dart';

void main() {
  final shared = patternEntry('farm', .shared);
  final library = patternEntry('field', .library);

  test('takes the name of the draft, else the name of the pattern', () {
    expect(
      draftName((
        document: IMap(const {'name': 'ranch'}),
        agentName: null,
      ), shared),
      equals('ranch'),
    );
    expect(
      draftName((document: IMap(const {'name': ''}), agentName: null), shared),
      equals('farm'),
    );
  });

  test('replaces only a pattern of the player kept for the same bots', () {
    final renamed = IMap<String, Object?>(const {'name': 'ranch'});

    expect(
      replacedName((document: renamed, agentName: null), shared),
      equals('farm'),
    );
    expect(
      replacedName((document: renamed, agentName: 'andy'), shared),
      isNull,
    );
    expect(replacedName((document: renamed, agentName: null), library), isNull);
    expect(
      replacedName((
        document: IMap(const {'name': 'farm'}),
        agentName: null,
      ), shared),
      isNull,
    );
  });
}
