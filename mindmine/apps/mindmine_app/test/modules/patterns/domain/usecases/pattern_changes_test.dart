import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_changes.dart';

import '../../../../helpers/pattern_entry_fixtures.dart';

void main() {
  final library = patternEntry('pen', .library);
  final shared = patternEntry('pen', .shared);
  final andy = patternEntry('pen', .agent, agentName: 'andy');
  final agentNames = ['andy', 'bob'].lock;

  group('changesOfDeletion', () {
    test('gives the version each agent uses before and after', () {
      expect(
        changesOfDeletion(
          andy,
          entries: [library, shared, andy].lock,
          agentNames: agentNames,
        ),
        equals([
          AgentPatternChange(agentName: 'andy', before: andy, after: shared),
          AgentPatternChange(agentName: 'bob', before: shared, after: shared),
        ]),
      );
    });

    test('gives no version after the last one is deleted', () {
      expect(
        changesOfDeletion(
          shared,
          entries: [shared].lock,
          agentNames: agentNames,
        ),
        equals([
          AgentPatternChange(agentName: 'andy', before: shared, after: null),
          AgentPatternChange(agentName: 'bob', before: shared, after: null),
        ]),
      );
    });

    test('gives no change without an agent', () {
      expect(
        changesOfDeletion(
          shared,
          entries: [shared].lock,
          agentNames: const IList.empty(),
        ),
        isEmpty,
      );
    });
  });

  group('changesOfSave', () {
    test('gives the new version to the agents that will use it', () {
      expect(
        changesOfSave(shared, entries: [library].lock, agentNames: agentNames),
        equals([
          AgentPatternChange(agentName: 'andy', before: library, after: shared),
          AgentPatternChange(agentName: 'bob', before: library, after: shared),
        ]),
      );
    });

    test('puts the saved version in place of the one it changes', () {
      final changed = patternEntry('pen', .shared, doc: 'A bigger pen.');

      expect(
        changesOfSave(
          changed,
          entries: [library, shared].lock,
          agentNames: ['bob'].lock,
        ),
        equals([
          AgentPatternChange(agentName: 'bob', before: shared, after: changed),
        ]),
      );
    });

    test('gives a new version that nothing used before', () {
      final house = patternEntry('house', .agent, agentName: 'andy');

      expect(
        changesOfSave(house, entries: [shared].lock, agentNames: agentNames),
        equals([
          AgentPatternChange(agentName: 'andy', before: null, after: house),
          const AgentPatternChange(agentName: 'bob', before: null, after: null),
        ]),
      );
    });
  });

  group('draftPattern', () {
    test('gives an empty shared pattern without an agent', () {
      final draft = draftPattern('house', null);

      expect(
        draft.identity,
        equals((name: 'house', owner: PatternOwner.shared, agentName: null)),
      );
      expect(draft.doc, isEmpty);
      expect(draft.steps, isEmpty);
      expect(draft.isBroken, isFalse);
    });

    test('gives a pattern of the agent with an agent', () {
      expect(
        draftPattern('house', 'andy').identity,
        equals((name: 'house', owner: PatternOwner.agent, agentName: 'andy')),
      );
    });
  });
}
