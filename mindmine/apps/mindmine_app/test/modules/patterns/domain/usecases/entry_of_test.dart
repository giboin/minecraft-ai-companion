import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/domain/usecases/entry_of.dart';

import '../../../../helpers/pattern_entry_fixtures.dart';

void main() {
  final shared = patternEntry('house', .shared);
  final andy = patternEntry('house', .agent, agentName: 'andy');
  final bob = patternEntry('house', .agent, agentName: 'bob');
  final entries = [shared, andy, bob].lock;

  group('entryOf', () {
    test('finds the version of the identity among others of its name', () {
      expect(entryOf(entries, andy.identity), equals(andy));
      expect(entryOf(entries, shared.identity), equals(shared));
    });

    test('gives nothing for an identity that is not listed', () {
      expect(
        entryOf(entries, (
          name: 'house',
          owner: PatternOwner.agent,
          agentName: 'carl',
        )),
        isNull,
      );
      expect(entryOf(const IList.empty(), shared.identity), isNull);
    });
  });

  group('savedIdentity', () {
    test('gives a shared identity without an agent', () {
      expect(
        savedIdentity('house', null),
        equals((name: 'house', owner: PatternOwner.shared, agentName: null)),
      );
    });

    test('gives the identity of the agent with an agent', () {
      expect(savedIdentity('house', 'andy'), equals(andy.identity));
    });
  });
}
