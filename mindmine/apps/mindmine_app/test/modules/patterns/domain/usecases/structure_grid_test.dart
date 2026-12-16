import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';

StructureCell _cell(
  CellPosition position, {
  String block = 'stone',
  int? box,
}) => StructureCell(
  position: position,
  block: block,
  facing: null,
  state: const IMap.empty(),
  box: box,
);

StructureLayout _layout(
  Iterable<StructureCell> cells, {
  Map<String, CellPosition> marks = const {},
}) => StructureLayout(
  cells: cells.toIList(),
  marks: marks.lock,
  args: const IMap.empty(),
  base: 0,
  problems: const IList.empty(),
);

final _house = _layout(
  [
    _cell((right: 0, up: 0, forward: 0), box: 0),
    _cell((right: 2, up: 0, forward: 1), box: 0),
    _cell((right: 1, up: 1, forward: -1), box: 0),
    _cell((right: 1, up: 1, forward: 0), block: 'air', box: 1),
    _cell((right: 5, up: 1, forward: 5)),
  ],
  marks: {'door': (right: 1, up: 3, forward: 0)},
);

void main() {
  group('structureLevels', () {
    test('gives one level above, then each level from the top down', () {
      expect(
        structureLevels(_house),
        equals([
          (up: 4, blocks: 0),
          (up: 3, blocks: 0),
          (up: 1, blocks: 2),
          (up: 0, blocks: 2),
        ]),
      );
    });

    test('gives the ground level for an empty structure', () {
      expect(structureLevels(_layout([])), equals([(up: 0, blocks: 0)]));
    });

    test('counts the levels under the ground', () {
      expect(
        structureLevels(_layout([_cell((right: 0, up: -2, forward: 0))])),
        equals([(up: -1, blocks: 0), (up: -2, blocks: 1)]),
      );
    });
  });

  test('cellAt finds the cell at the position', () {
    expect(
      cellAt(_house, (right: 2, up: 0, forward: 1)),
      equals(_cell((right: 2, up: 0, forward: 1), box: 0)),
    );
    expect(cellAt(_house, (right: 9, up: 9, forward: 9)), isNull);
  });

  test('markAt finds the name of the mark at the position', () {
    expect(markAt(_house, (right: 1, up: 3, forward: 0)), equals('door'));
    expect(markAt(_house, (right: 0, up: 0, forward: 0)), isNull);
  });

  test('isDug takes the air only', () {
    expect(isDug(_cell((right: 0, up: 0, forward: 0), block: 'air')), isTrue);
    expect(
      isDug(_cell((right: 0, up: 0, forward: 0), block: 'cave_air')),
      isFalse,
    );
  });

  test('spanBetween gives the low and the high corners in any order', () {
    expect(
      spanBetween(
        (right: 3, up: -1, forward: 0),
        (right: 1, up: 2, forward: -4),
      ),
      equals((
        from: (right: 1, up: -1, forward: -4),
        to: (right: 3, up: 2, forward: 0),
      )),
    );
  });

  group('spanHolds', () {
    const span = (
      from: (right: 0, up: 0, forward: 0),
      to: (right: 2, up: 1, forward: 3),
    );

    test('holds the cells inside and on the edges', () {
      expect(spanHolds(span, (right: 1, up: 1, forward: 2)), isTrue);
      expect(spanHolds(span, (right: 0, up: 0, forward: 0)), isTrue);
      expect(spanHolds(span, (right: 2, up: 1, forward: 3)), isTrue);
    });

    test('does not hold a cell out on one axis', () {
      expect(spanHolds(span, (right: 3, up: 0, forward: 0)), isFalse);
      expect(spanHolds(span, (right: 0, up: -1, forward: 0)), isFalse);
      expect(spanHolds(span, (right: 0, up: 0, forward: 4)), isFalse);
    });
  });

  group('zoneSpan', () {
    test('gives the span of the cells of a box', () {
      expect(
        zoneSpan(_house, 0),
        equals((
          from: (right: 0, up: 0, forward: -1),
          to: (right: 2, up: 1, forward: 1),
        )),
      );
    });

    test('gives the cell of a box of one cell', () {
      expect(
        zoneSpan(_house, 1),
        equals((
          from: (right: 1, up: 1, forward: 0),
          to: (right: 1, up: 1, forward: 0),
        )),
      );
    });

    test('gives nothing for a box that puts no cell', () {
      expect(zoneSpan(_house, 7), isNull);
      expect(zoneSpan(_house, -1), isNull);
    });
  });

  test('spanCells counts the cells of the span', () {
    expect(
      spanCells((
        from: (right: 0, up: 0, forward: 0),
        to: (right: 2, up: 1, forward: 3),
      )),
      equals(24),
    );
    expect(
      spanCells((
        from: (right: -1, up: -1, forward: -1),
        to: (right: -1, up: -1, forward: -1),
      )),
      equals(1),
    );
  });
}
