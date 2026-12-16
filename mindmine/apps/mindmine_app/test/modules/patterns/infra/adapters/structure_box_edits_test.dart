import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';

const _origin = (right: 0, up: 0, forward: 0);
const _beside = (right: 1, up: 0, forward: 0);

final _wall = IMap<String, Object?>(const {
  'block': 'stone',
  'from': [0, 0, 0],
  'to': [4, 2, 0],
});
final _stone = cellBox('stone', _origin, facing: null);

StructureDocument _structureOf(Iterable<BoxDocument> boxes) =>
    withBoxes(const IMap.empty(), boxes.toIList());

List<Object?> _boxesJson(StructureDocument structure) =>
    boxesOf(structure).map((box) => box.unlock).toList();

int? _putByNothing(CellPosition position) => null;

StructureCell _cell({required String block, required int? box}) =>
    StructureCell(
      position: _origin,
      block: block,
      facing: null,
      state: const IMap.empty(),
      box: box,
    );

void main() {
  test('spanBox gives a box from the low corner to the high corner', () {
    expect(
      spanBox('stone', (
        from: _origin,
        to: (right: 3, up: 1, forward: 2),
      ), facing: 'north').unlock,
      equals({
        'block': 'stone',
        'from': [0, 0, 0],
        'to': [3, 1, 2],
        'facing': 'north',
      }),
    );
  });

  group('withPut', () {
    test('adds a box of one cell on a new cell', () {
      final structure = withPut(
        _structureOf([_wall]),
        position: _beside,
        block: 'oak_log',
        facing: 'east',
        putBy: _putByNothing,
      );

      expect(
        _boxesJson(structure),
        equals([
          _wall.unlock,
          cellBox('oak_log', _beside, facing: 'east').unlock,
        ]),
      );
    });

    test('writes over the box of one cell that put the cell', () {
      final structure = withPut(
        _structureOf([_wall, _stone]),
        position: _origin,
        block: 'oak_log',
        facing: null,
        putBy: (position) => 1,
      );

      expect(
        _boxesJson(structure),
        equals([
          _wall.unlock,
          cellBox('oak_log', _origin, facing: null).unlock,
        ]),
      );
    });

    test('adds a box on a cell that a larger box put', () {
      final structure = withPut(
        _structureOf([_wall]),
        position: _origin,
        block: 'air',
        facing: null,
        putBy: (position) => 0,
      );

      expect(boxesOf(structure), hasLength(2));
    });

    test('adds a box when the box that put the cell is not there', () {
      expect(
        boxesOf(
          withPut(
            _structureOf([_stone]),
            position: _origin,
            block: 'dirt',
            facing: null,
            putBy: (position) => 5,
          ),
        ),
        hasLength(2),
      );
      expect(
        boxesOf(
          withPut(
            _structureOf([_stone]),
            position: _origin,
            block: 'dirt',
            facing: null,
            putBy: (position) => -1,
          ),
        ),
        hasLength(2),
      );
    });

    test(
      'adds a box when the box that put the cell has a corner of a wrong type',
      () {
        final structure = withPut(
          _structureOf([
            IMap(const {'block': 'stone', 'from': '0 0 0', 'to': '0 0 0'}),
          ]),
          position: _origin,
          block: 'dirt',
          facing: null,
          putBy: (position) => 0,
        );

        expect(boxesOf(structure), hasLength(2));
      },
    );
  });

  group('withSpans', () {
    test('adds one box a span, and puts a cell like a click', () {
      final structure = withSpans(
        _structureOf([_stone]),
        spans: [
          (from: _origin, to: _origin),
          (from: _beside, to: (right: 3, up: 0, forward: 0)),
        ].lock,
        block: 'oak_planks',
        putBy: (position) => 0,
      );

      expect(
        _boxesJson(structure),
        equals([
          cellBox('oak_planks', _origin, facing: null).unlock,
          {
            'block': 'oak_planks',
            'from': [1, 0, 0],
            'to': [3, 0, 0],
          },
        ]),
      );
    });

    test('keeps the boxes with no span', () {
      expect(
        _boxesJson(
          withSpans(
            _structureOf([_stone]),
            spans: const IList.empty(),
            block: 'oak_planks',
            putBy: _putByNothing,
          ),
        ),
        equals([_stone.unlock]),
      );
    });
  });

  group('boxState', () {
    test('reads the state as texts, without the null values', () {
      expect(
        boxState(
          IMap(const {
            'state': {'half': 'top', 'lit': true, 'age': 3, 'axis': null},
          }),
        ),
        equals(IMap(const {'half': 'top', 'lit': 'true', 'age': '3'})),
      );
    });

    test('reads no state when it is missing or wrong', () {
      expect(boxState(_wall), isEmpty);
      expect(boxState(IMap(const {'state': 'lit'})), isEmpty);
    });
  });

  group('withoutStateKey', () {
    test('removes the key and keeps the rest of the state', () {
      final box = IMap<String, Object?>(const {
        'block': 'oak_stairs',
        'state': {'half': 'top', 'shape': 'straight'},
      });

      expect(
        withoutStateKey(box, 'half')['state'],
        equals({'shape': 'straight'}),
      );
    });

    test('removes the state with its last key', () {
      final box = IMap<String, Object?>(const {
        'block': 'oak_stairs',
        'state': {'half': 'top'},
      });

      expect(
        withoutStateKey(box, 'half'),
        equals(IMap(const {'block': 'oak_stairs'})),
      );
      expect(withoutStateKey(_wall, 'half'), equals(_wall));
    });
  });

  group('withBoxCopied', () {
    test('puts the copy just after the box', () {
      expect(
        withBoxCopied([_wall, _stone].lock, 0),
        equals([_wall, _wall, _stone]),
      );
    });

    test('keeps the boxes for an index out of the list', () {
      final boxes = [_wall].lock;

      expect(withBoxCopied(boxes, 1), equals(boxes));
      expect(withBoxCopied(boxes, -1), equals(boxes));
      expect(withBoxCopied(const IList.empty(), 0), isEmpty);
    });
  });

  group('withBoxMoved', () {
    final dirt = cellBox('dirt', _origin, facing: null);
    final boxes = [_wall, _stone, dirt].lock;

    test('moves a box to its new place', () {
      expect(withBoxMoved(boxes, 0, 2), equals([_stone, dirt, _wall]));
      expect(withBoxMoved(boxes, 2, 0), equals([dirt, _wall, _stone]));
      expect(withBoxMoved(boxes, 1, 1), equals(boxes));
    });

    test('moves a box to the end or the start past the list', () {
      expect(withBoxMoved(boxes, 0, 9), equals([_stone, dirt, _wall]));
      expect(withBoxMoved(boxes, 2, -4), equals([dirt, _wall, _stone]));
    });

    test('keeps the boxes for a box out of the list', () {
      expect(withBoxMoved(boxes, 3, 0), equals(boxes));
      expect(withBoxMoved(boxes, -1, 0), equals(boxes));
      expect(withBoxMoved(const IList.empty(), 0, 0), isEmpty);
    });
  });

  group('writtenBlock', () {
    final structure = _structureOf([
      IMap(const {
        'block': '{wood}_planks',
        'from': [0, 0, 0],
        'to': [0, 0, 0],
      }),
    ]);

    test('reads the block as the box writes it', () {
      expect(
        writtenBlock(structure, _cell(block: 'oak_planks', box: 0)),
        equals('{wood}_planks'),
      );
    });

    test('reads the block of the cell without its box', () {
      expect(
        writtenBlock(structure, _cell(block: 'oak_planks', box: null)),
        equals('oak_planks'),
      );
      expect(
        writtenBlock(structure, _cell(block: 'oak_planks', box: 4)),
        equals('oak_planks'),
      );
    });
  });
}
