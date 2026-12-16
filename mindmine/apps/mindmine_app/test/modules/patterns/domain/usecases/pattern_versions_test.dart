import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';

import '../../../../helpers/pattern_entry_fixtures.dart';

void main() {
  final library = patternEntry('pen', .library);
  final defaults = patternEntry('pen', .defaults);
  final shared = patternEntry('pen', .shared);
  final andy = patternEntry('pen', .agent, agentName: 'andy');
  final brokenBob = patternEntry(
    'pen',
    .agent,
    agentName: 'bob',
    problems: brokenProblems,
  );
  final field = patternEntry('field', .library);
  final entries = [library, defaults, shared, andy, brokenBob, field].lock;

  group('isReadBy', () {
    test('lets every agent read a pattern that no agent owns', () {
      expect(isReadBy(library, 'andy'), isTrue);
      expect(isReadBy(shared, 'bob'), isTrue);
    });

    test('lets only its agent read the pattern of an agent', () {
      expect(isReadBy(andy, 'andy'), isTrue);
      expect(isReadBy(andy, 'bob'), isFalse);
    });
  });

  test('versionsOf keeps the versions of the name', () {
    expect(versionsOf(entries, 'field'), equals([field]));
    expect(versionsOf(entries, 'house'), isEmpty);
  });

  group('patternInUse', () {
    test('gives the version of the agent first', () {
      expect(
        patternInUse(entries, name: 'pen', agentName: 'andy'),
        equals(andy),
      );
    });

    test('skips a broken version for the one under it', () {
      expect(
        patternInUse(entries, name: 'pen', agentName: 'bob'),
        equals(shared),
      );
    });

    test('gives the library version when it is the only one', () {
      expect(
        patternInUse(entries, name: 'field', agentName: 'andy'),
        equals(field),
      );
    });

    test('gives nothing when no version can be read', () {
      expect(patternInUse(entries, name: 'house', agentName: 'andy'), isNull);
      expect(
        patternInUse([brokenBob].lock, name: 'pen', agentName: 'bob'),
        isNull,
      );
      expect(patternInUse([andy].lock, name: 'pen', agentName: 'bob'), isNull);
    });
  });

  test('usersOf gives the agents that use this version', () {
    final agentNames = ['andy', 'bob', 'carl'].lock;

    expect(
      usersOf(shared, entries: entries, agentNames: agentNames),
      equals(['bob', 'carl']),
    );
    expect(
      usersOf(andy, entries: entries, agentNames: agentNames),
      equals(['andy']),
    );
    expect(usersOf(library, entries: entries, agentNames: agentNames), isEmpty);
    expect(
      usersOf(shared, entries: entries, agentNames: const IList.empty()),
      isEmpty,
    );
  });

  group('replacedBy', () {
    test('gives the sound versions under it, the nearest first', () {
      expect(replacedBy(andy, entries), equals([shared, defaults, library]));
      expect(replacedBy(defaults, entries), equals([library]));
    });

    test('gives nothing for the lowest version', () {
      expect(replacedBy(library, entries), isEmpty);
    });

    test('gives nothing for a broken version', () {
      expect(replacedBy(brokenBob, entries), isEmpty);
    });

    test('leaves out a broken version under it', () {
      final brokenShared = patternEntry(
        'pen',
        .shared,
        problems: brokenProblems,
      );

      expect(
        replacedBy(andy, [library, brokenShared, andy].lock),
        equals([library]),
      );
    });
  });

  test('patternsInUseBy gives one version a name, the highest owner first', () {
    expect(patternsInUseBy(entries, 'andy'), equals([andy, field]));
    expect(patternsInUseBy(entries, 'bob'), equals([shared, field]));
    expect(patternsInUseBy(const IList.empty(), 'andy'), isEmpty);
  });

  test('playerPatterns keeps the patterns of the player, shared first', () {
    expect(
      playerPatterns([andy, library, brokenBob, shared].lock),
      equals([shared, andy, brokenBob]),
    );
  });

  test('patternsOwnedBy keeps the patterns of the owner', () {
    expect(patternsOwnedBy(entries, .library), equals([library, field]));
    expect(patternsOwnedBy(entries, .agent), equals([andy, brokenBob]));
    expect(patternsOwnedBy(const IList.empty(), .shared), isEmpty);
  });
}
