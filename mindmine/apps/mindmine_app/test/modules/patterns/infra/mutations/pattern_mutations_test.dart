import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/infra/mutations/pattern_mutations.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/pattern_entry_fixtures.dart';
import '../../../../helpers/provider_container.dart';

const _house = {'name': 'house', 'doc': 'A house.', 'owner': 'shared'};
const _refusal = {
  'success': false,
  'error': 'The pattern is broken.',
  'problems': <Object?>[],
};
const _listEvent = ['list-patterns'];
const _noRefusal = PatternChangeRefused(error: null, problems: IList.empty());

FakeMindServerService _serverAnswering(String event, Object answer) =>
    FakeMindServerService(
      responses: IMap({
        event: answer,
        'list-patterns': const {
          'patterns': [_house],
        },
      }),
    );

Future<ProviderContainer> _listedContainerOf(
  FakeMindServerService server,
) async {
  final container = buildContainerOf(server);
  container.listen(patternsProvider, (previous$, next$) {});
  await container.read(patternsProvider.future);
  server.emittedEvents.clear();

  return container;
}

void main() {
  group('runSavePattern', () {
    test(
      'sends the document, the agent and the old name, then lists the patterns',
      () async {
        final server = _serverAnswering('save-pattern', const {
          'success': true,
          'restarted': ['andy'],
        });
        final container = await _listedContainerOf(server);

        final change = await runSavePattern(
          container,
          document: IMap(_house),
          agentName: 'andy',
          replaces: 'hut',
        );
        await container.read(patternsProvider.future);

        expect(
          change,
          equals(PatternChangeDone(restartedAgentNames: ['andy'].lock)),
        );
        expect(
          server.emittedEvents,
          equals([
            ['save-pattern', _house, 'andy', 'hut'],
            _listEvent,
          ]),
        );
      },
    );

    test('does not list the patterns again after a refusal', () async {
      final server = _serverAnswering('save-pattern', _refusal);
      final container = await _listedContainerOf(server);

      final change = await runSavePattern(
        container,
        document: IMap(_house),
        agentName: null,
        replaces: null,
      );
      await container.read(patternsProvider.future);

      expect(
        change,
        equals(
          const PatternChangeRefused(
            error: 'The pattern is broken.',
            problems: IList.empty(),
          ),
        ),
      );
      expect(
        server.emittedEvents,
        equals([
          ['save-pattern', _house, null, null],
        ]),
      );
    });

    test(
      'sends nothing and gives a refusal when the server is offline',
      () async {
        final server = FakeMindServerService(isConnected: false);

        final change = await runSavePattern(
          buildContainerOf(server),
          document: IMap(_house),
          agentName: 'andy',
          replaces: null,
        );

        expect(change, equals(_noRefusal));
        expect(server.emittedEvents, isEmpty);
      },
    );
  });

  group('runDeletePattern', () {
    test('sends the name and the agent, then lists the patterns', () async {
      final server = _serverAnswering('delete-pattern', const {
        'success': true,
      });
      final container = await _listedContainerOf(server);

      final change = await runDeletePattern(
        container,
        patternEntry('house', .agent, agentName: 'andy'),
      );
      await container.read(patternsProvider.future);

      expect(change, isA<PatternChangeDone>());
      expect(
        server.emittedEvents,
        equals([
          ['delete-pattern', 'house', 'andy'],
          _listEvent,
        ]),
      );
    });

    test('sends no agent for a shared pattern', () async {
      final server = _serverAnswering('delete-pattern', _refusal);

      final change = await runDeletePattern(
        buildContainerOf(server),
        patternEntry('house', .shared),
      );

      expect(change, isA<PatternChangeRefused>());
      expect(
        server.emittedEvents,
        equals([
          ['delete-pattern', 'house', null],
        ]),
      );
    });
  });

  group('runImportSchematic', () {
    const file = SchematicFile(
      fileName: 'house.schem',
      bytes: IListConst([1, 2, 3]),
    );

    test('sends the file in base 64, then lists the patterns', () async {
      final server = _serverAnswering('import-schematic', const {
        'success': true,
        'pattern': _house,
        'cells': 12,
      });
      final container = await _listedContainerOf(server);

      final answer = await runImportSchematic(
        container,
        file: file,
        name: 'house',
        doc: 'A house.',
        agentName: 'andy',
      );
      await container.read(patternsProvider.future);

      expect(answer.done?.cellCount, equals(12));
      expect(answer.refusal, isNull);
      expect(
        server.emittedEvents,
        equals([
          [
            'import-schematic',
            {
              'data': 'AQID',
              'file_name': 'house.schem',
              'name': 'house',
              'doc': 'A house.',
              'bot': 'andy',
            },
          ],
          _listEvent,
        ]),
      );
    });

    test('does not list the patterns again after a refusal', () async {
      final server = _serverAnswering('import-schematic', _refusal);
      final container = await _listedContainerOf(server);

      final answer = await runImportSchematic(
        container,
        file: file,
        name: 'house',
        doc: '',
        agentName: null,
      );
      await container.read(patternsProvider.future);

      expect(answer.done, isNull);
      expect(answer.refusal?.error, equals('The pattern is broken.'));
      expect(
        server.emittedEvents.map((event) => event.firstOrNull),
        equals(['import-schematic']),
      );
    });

    test('gives a refusal when the server is offline', () async {
      final server = FakeMindServerService(isConnected: false);

      final answer = await runImportSchematic(
        buildContainerOf(server),
        file: file,
        name: 'house',
        doc: '',
        agentName: null,
      );

      expect(answer, equals((done: null, refusal: _noRefusal)));
      expect(server.emittedEvents, isEmpty);
    });
  });
}
