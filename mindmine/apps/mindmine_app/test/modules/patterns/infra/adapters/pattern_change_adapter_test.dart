import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';

const _problemsJson = [
  {'path': '/steps/0', 'message': 'unknown step'},
];
const _problems = IListConst([
  PatternProblem(path: '/steps/0', message: 'unknown step'),
]);
const _patternJson = {'name': 'house', 'doc': 'A house.', 'owner': 'shared'};
const _noRefusal = PatternChangeRefused(error: null, problems: IList.empty());

void main() {
  group('adaptPatternChange', () {
    test('reads the agents that the change restarted', () {
      expect(
        adaptPatternChange(const {
          'success': true,
          'restarted': ['andy', 3, null, 'bob'],
        }),
        equals(PatternChangeDone(restartedAgentNames: ['andy', 'bob'].lock)),
      );
    });

    test('reads no restarted agent when the list is missing or wrong', () {
      expect(
        adaptPatternChange(const {'success': true}),
        equals(const PatternChangeDone(restartedAgentNames: IList.empty())),
      );
      expect(
        adaptPatternChange(const {'success': true, 'restarted': 'andy'}),
        equals(const PatternChangeDone(restartedAgentNames: IList.empty())),
      );
    });

    test('reads the error and the problems of a refusal', () {
      expect(
        adaptPatternChange(const {
          'success': false,
          'error': 'The pattern is broken.',
          'problems': _problemsJson,
        }),
        equals(
          const PatternChangeRefused(
            error: 'The pattern is broken.',
            problems: _problems,
          ),
        ),
      );
    });

    test('reads a refusal with no error from any other answer', () {
      expect(adaptPatternChange(null), equals(_noRefusal));
      expect(adaptPatternChange(const {'success': 'true'}), equals(_noRefusal));
      expect(adaptPatternChange(const {'error': 4}), equals(_noRefusal));
      expect(adaptPatternChange(const ['success']), equals(_noRefusal));
    });
  });

  group('adaptSchematicImport', () {
    test('reads the pattern and the counts of an import', () {
      final answer = adaptSchematicImport(const {
        'success': true,
        'pattern': _patternJson,
        'cells': 120,
        'parts': 3,
        'renamed': {'grass': 4, 'dirt': 'four'},
        'left_out': {'bedrock': 2},
        'states_dropped': {'waterlogged': 7},
        'restarted': ['andy'],
      });

      expect(answer.refusal, isNull);
      expect(answer.done?.pattern.name, equals('house'));
      expect(answer.done?.cellCount, equals(120));
      expect(answer.done?.partCount, equals(3));
      expect(answer.done?.renamedBlocks, equals(IMap(const {'grass': 4})));
      expect(answer.done?.leftOutBlocks, equals(IMap(const {'bedrock': 2})));
      expect(
        answer.done?.droppedStates,
        equals(IMap(const {'waterlogged': 7})),
      );
      expect(
        answer.done?.change,
        equals(PatternChangeDone(restartedAgentNames: ['andy'].lock)),
      );
    });

    test('reads zero and no names when the counts are missing', () {
      final done = adaptSchematicImport(const {
        'success': true,
        'pattern': _patternJson,
        'cells': '120',
        'renamed': ['grass'],
      }).done;

      expect(done?.cellCount, equals(0));
      expect(done?.partCount, equals(0));
      expect(done?.renamedBlocks, isEmpty);
      expect(done?.leftOutBlocks, isEmpty);
      expect(done?.droppedStates, isEmpty);
    });

    test('reads a refusal when the pattern is missing or wrong', () {
      expect(
        adaptSchematicImport(const {'success': true}),
        equals((done: null, refusal: _noRefusal)),
      );
      expect(
        adaptSchematicImport(const {
          'success': true,
          'pattern': {'name': 'house'},
        }),
        equals((done: null, refusal: _noRefusal)),
      );
    });

    test('reads the error and the problems of a refusal', () {
      expect(
        adaptSchematicImport(const {
          'success': false,
          'error': 'The file is not a schematic.',
          'problems': _problemsJson,
        }),
        equals((
          done: null,
          refusal: const PatternChangeRefused(
            error: 'The file is not a schematic.',
            problems: _problems,
          ),
        )),
      );
      expect(
        adaptSchematicImport(null),
        equals((done: null, refusal: _noRefusal)),
      );
    });
  });

  group('adaptPatternDocument', () {
    test('reads the pattern of a success', () {
      expect(
        adaptPatternDocument(const {'success': true, 'pattern': _patternJson}),
        equals(IMap<String, Object?>(_patternJson)),
      );
    });

    test('reads nothing from a refusal or a pattern that is not a map', () {
      expect(
        adaptPatternDocument(const {'success': false, 'pattern': _patternJson}),
        isNull,
      );
      expect(
        adaptPatternDocument(const {'success': true, 'pattern': 'house'}),
        isNull,
      );
      expect(adaptPatternDocument(const {'success': true}), isNull);
      expect(adaptPatternDocument(null), isNull);
    });
  });
}
