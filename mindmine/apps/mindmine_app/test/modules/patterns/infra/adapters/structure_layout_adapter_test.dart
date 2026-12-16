import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_layout_adapter.dart';

const _problemsJson = [
  {'path': '/structures/pen/boxes/0', 'message': 'too far'},
];
const _problems = [
  PatternProblem(path: '/structures/pen/boxes/0', message: 'too far'),
];

Map<String, Object?> _laidOutWith(Map<String, Object?> fields) => {
  'success': true,
  'cells': <Object?>[],
  'marks': <String, Object?>{},
  'args': <String, Object?>{},
  ...fields,
};

StructureLayout? _layoutOf(Map<String, Object?> response) =>
    switch (adaptStructureLayout(response)) {
      StructureLaidOut(:final layout) => layout,
      StructureNotLaidOut() => null,
    };

void main() {
  test('reads the cells, with their facing, state and box', () {
    final layout = _layoutOf(
      _laidOutWith({
        'cells': [
          {
            'x': 1,
            'y': -2,
            'z': 3,
            'block': 'oak_stairs',
            'facing': 'north',
            'state': {'half': 'top', 'waterlogged': false, 'shape': null},
            'box': 0,
          },
          {
            'x': 0,
            'y': 0,
            'z': 0,
            'block': 'stone',
            'facing': null,
            'state': null,
            'box': null,
          },
        ],
      }),
    );

    expect(
      layout?.cells,
      equals([
        StructureCell(
          position: (right: 1, up: -2, forward: 3),
          block: 'oak_stairs',
          facing: 'north',
          state: IMap(const {'half': 'top', 'waterlogged': 'false'}),
          box: 0,
        ),
        const StructureCell(
          position: (right: 0, up: 0, forward: 0),
          block: 'stone',
          facing: null,
          state: IMap.empty(),
          box: null,
        ),
      ]),
    );
  });

  test('leaves out a cell with a missing or wrong field', () {
    final layout = _layoutOf(
      _laidOutWith({
        'cells': [
          {'x': 0, 'y': 0, 'block': 'stone', 'box': null},
          {'x': 0.5, 'y': 0, 'z': 0, 'block': 'stone', 'box': null},
          {'x': 0, 'y': 0, 'z': 0, 'block': 4, 'box': null},
          {'x': 0, 'y': 0, 'z': 0, 'block': 'stone', 'box': '1'},
          'stone',
        ],
      }),
    );

    expect(layout?.cells, isEmpty);
  });

  test('reads the marks of three numbers only', () {
    final layout = _layoutOf(
      _laidOutWith({
        'marks': {
          'gate': [2, 1, 0],
          'door': [2, 1],
          'well': ['=x', 0, 0],
          'roof': 'top',
        },
      }),
    );

    expect(
      layout?.marks,
      equals(IMap(const {'gate': (right: 2, up: 1, forward: 0)})),
    );
  });

  test('reads the values of the arguments as texts', () {
    final layout = _layoutOf(
      _laidOutWith({
        'args': {'width': 5, 'wood': 'oak', 'gate': true, 'roof': null},
      }),
    );

    expect(
      layout?.args,
      equals(IMap(const {'width': '5', 'wood': 'oak', 'gate': 'true'})),
    );
  });

  test('reads the base and the problems, zero and none when missing', () {
    final layout = _layoutOf(
      _laidOutWith({'base': -3, 'problems': _problemsJson}),
    );

    expect(layout?.base, equals(-3));
    expect(layout?.problems, equals(_problems));
    expect(_layoutOf(_laidOutWith({'base': '2'}))?.base, equals(0));
    expect(_layoutOf(_laidOutWith({}))?.problems, isEmpty);
  });

  test('reads the error and the problems of a refusal', () {
    final answer = adaptStructureLayout(const {
      'success': false,
      'error': 'The structure has no box.',
      'problems': _problemsJson,
    });

    expect(
      answer,
      isA<StructureNotLaidOut>()
          .having(
            (refusal) => refusal.reason,
            'reason',
            'The structure has no box.',
          )
          .having((refusal) => refusal.problems, 'problems', _problems),
    );
  });

  test('reads a refusal with no reason from any other answer', () {
    final answers = [
      null,
      const {'success': true},
      _laidOutWith({'cells': 'none'}),
      _laidOutWith({'success': 'true'}),
      const {'error': 3},
    ];

    expect(
      answers.map(
        (answer) => switch (adaptStructureLayout(answer)) {
          StructureNotLaidOut(:final reason) => reason,
          StructureLaidOut() => null,
        },
      ),
      everyElement(isEmpty),
    );
  });
}
