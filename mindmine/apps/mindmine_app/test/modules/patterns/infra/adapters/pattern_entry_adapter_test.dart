import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';

const _house = {'name': 'house', 'doc': 'A house.', 'owner': 'shared'};

Map<String, Object?> _houseWith(Map<String, Object?> fields) => {
  ..._house,
  ...fields,
};

void main() {
  group('adaptPatterns', () {
    test('reads the patterns and leaves out the wrong ones', () {
      expect(
        adaptPatterns(const {
          'patterns': [
            _house,
            {'name': 'pen'},
            'field',
          ],
        }).map((entry) => entry.name),
        equals(['house']),
      );
    });

    test('reads no pattern from an answer without a list', () {
      expect(adaptPatterns(const {'patterns': _house}), isEmpty);
      expect(adaptPatterns(null), isEmpty);
    });
  });

  group('adaptPatternEntry', () {
    test('reads each owner', () {
      expect(
        {
          for (final key in ['library', 'default', 'shared', 'bot'])
            key: adaptPatternEntry(_houseWith({'owner': key}))?.owner,
        },
        equals({
          'library': PatternOwner.library,
          'default': PatternOwner.defaults,
          'shared': PatternOwner.shared,
          'bot': PatternOwner.agent,
        }),
      );
    });

    test('reads a pattern under check, and one with no problem', () {
      expect(
        adaptPatternEntry(_houseWith({'problems': null}))?.isChecked,
        isFalse,
      );
      expect(
        adaptPatternEntry(_houseWith({'problems': <Object?>[]}))?.isChecked,
        isTrue,
      );
    });

    test('reads the agent, the example and the problems', () {
      final entry = adaptPatternEntry(
        _houseWith({
          'owner': 'bot',
          'bot': 'andy',
          'example': 'build a house',
          'problems': [
            {'path': '/steps/0', 'message': 'unknown step'},
            {'path': '/steps/1'},
            'wrong',
          ],
        }),
      );

      expect(entry?.agentName, equals('andy'));
      expect(entry?.example, equals('build a house'));
      expect(
        entry?.problems,
        equals([
          const PatternProblem(path: '/steps/0', message: 'unknown step'),
        ]),
      );
      expect(entry?.isBroken, isTrue);
    });

    test('reads no agent, example or problem when they are wrong', () {
      final entry = adaptPatternEntry(
        _houseWith({'bot': 4, 'example': false, 'problems': 'none'}),
      );

      expect(entry?.agentName, isNull);
      expect(entry?.example, isNull);
      expect(entry?.problems, isEmpty);
      expect(entry?.parameters, isEmpty);
      expect(entry?.steps, isEmpty);
    });

    test('reads nothing without a name, a doc or a known owner', () {
      expect(
        adaptPatternEntry(const {'name': 'house', 'owner': 'shared'}),
        isNull,
      );
      expect(adaptPatternEntry(const {'doc': '', 'owner': 'shared'}), isNull);
      expect(adaptPatternEntry(_houseWith({'owner': 'agent'})), isNull);
      expect(adaptPatternEntry(_houseWith({'name': 3})), isNull);
      expect(adaptPatternEntry(null), isNull);
    });
  });

  group('the parameters', () {
    test('reads a choice, a number and a flag', () {
      final entry = adaptPatternEntry(
        _houseWith({
          'params': {
            'wood': {
              'doc': 'The wood of the walls',
              'default': 'oak',
              'choices': ['oak', 4, 'birch'],
            },
            'width': {'default': 5, 'min': 3, 'max': 15},
            'door': {'default': true},
            'roof': 'flat',
          },
        }),
      );

      expect(
        entry?.parameters,
        equals([
          ChoiceParameter(
            name: 'wood',
            doc: 'The wood of the walls',
            defaultValue: 'oak',
            choices: ['oak', 'birch'].lock,
          ),
          const NumberParameter(
            name: 'width',
            doc: '',
            defaultValue: 5,
            minimum: 3,
            maximum: 15,
          ),
          const FlagParameter(name: 'door', doc: '', defaultValue: true),
        ]),
      );
    });

    test('reads no default when it has the wrong type', () {
      final entry = adaptPatternEntry(
        _houseWith({
          'params': {
            'wood': {
              'default': 3,
              'choices': ['oak'],
            },
            'width': {'default': '5', 'min': 3, 'max': 15},
            'door': {'default': 'yes', 'doc': 7},
          },
        }),
      );

      expect(
        entry?.parameters,
        equals([
          ChoiceParameter(
            name: 'wood',
            doc: '',
            defaultValue: null,
            choices: ['oak'].lock,
          ),
          const NumberParameter(
            name: 'width',
            doc: '',
            defaultValue: null,
            minimum: 3,
            maximum: 15,
          ),
          const FlagParameter(name: 'door', doc: '', defaultValue: null),
        ]),
      );
    });
  });

  group('the steps', () {
    test('reads the fields of a step as text, without the hidden keys', () {
      final entry = adaptPatternEntry(
        _houseWith({
          'steps': [
            {
              'type': 'obtain',
              'item': 'oak_log',
              'count': 4,
              'trees': 2,
              'near': null,
              'at': [1, 2, 3],
              'optional': true,
            },
            {'type': 'structure', 'name': 'house', 'optional': 'yes'},
            {'item': 'stone'},
            'obtain',
          ],
        }),
      );

      expect(
        entry?.steps,
        equals([
          PatternStep(
            type: 'obtain',
            fields: [
              const PatternStepField(name: 'item', value: 'oak_log'),
              const PatternStepField(name: 'count', value: '4'),
              const PatternStepField(name: 'at', value: '[1,2,3]'),
            ].lock,
            isOptional: true,
          ),
          PatternStep(
            type: 'structure',
            fields: [const PatternStepField(name: 'name', value: 'house')].lock,
            isOptional: false,
          ),
        ]),
      );
    });
  });
}
