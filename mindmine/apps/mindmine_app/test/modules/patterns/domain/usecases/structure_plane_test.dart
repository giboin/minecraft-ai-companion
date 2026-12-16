import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_plane.dart';

StructureCell _cell(CellPosition position, {String block = 'stone'}) =>
    StructureCell(
      position: position,
      block: block,
      facing: null,
      state: const IMap.empty(),
      box: null,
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

final _empty = _layout([]);

final _wall = _layout(
  [
    _cell((right: 0, up: 0, forward: 2)),
    _cell((right: 3, up: 2, forward: 2)),
    _cell((right: 1, up: 0, forward: 2), block: 'air'),
  ],
  marks: {'door': (right: -1, up: 0, forward: 4)},
);

void main() {
  test('positionOn and planeCellOf go back and forth on each plane', () {
    const position = (right: 1, up: 2, forward: 3);

    for (final plane in StructurePlane.values) {
      expect(
        positionOn(
          plane,
          depthOf(plane, position),
          planeCellOf(plane, position),
        ),
        equals(position),
      );
    }
  });

  test('the top plane cuts levels and the front plane cuts depths', () {
    const position = (right: 1, up: 2, forward: 3);

    expect(planeCellOf(.top, position), equals((column: 1, row: 3)));
    expect(depthOf(.top, position), equals(2));
    expect(planeCellOf(.front, position), equals((column: 1, row: 2)));
    expect(depthOf(.front, position), equals(3));
  });

  test('depthBehind looks down from the top and away from the front', () {
    expect(depthBehind(.top, 0), equals(-1));
    expect(depthBehind(.front, 0), equals(1));
  });

  group('planeBounds', () {
    test('keeps a free row around the cells and the marks from the top', () {
      expect(
        planeBounds(_wall, .top),
        equals((leftmost: -2, rightmost: 4, lowRow: 1, highRow: 5)),
      );
    });

    test('keeps no free row under the ground from the front', () {
      expect(
        planeBounds(_wall, .front),
        equals((leftmost: -2, rightmost: 4, lowRow: 0, highRow: 3)),
      );
    });

    test('gives a small square for an empty structure', () {
      expect(
        planeBounds(_empty, .top),
        equals((leftmost: 0, rightmost: 4, lowRow: 0, highRow: 4)),
      );
    });
  });

  test('rowsDown goes from the high row to the low row', () {
    expect(
      rowsDown((leftmost: 0, rightmost: 0, lowRow: -1, highRow: 2)),
      equals([2, 1, 0, -1]),
    );
    expect(
      rowsDown((leftmost: 0, rightmost: 0, lowRow: 3, highRow: 2)),
      isEmpty,
    );
  });

  test('columnsAcross goes from the leftmost column to the rightmost', () {
    expect(
      columnsAcross((leftmost: -1, rightmost: 1, lowRow: 0, highRow: 0)),
      equals([-1, 0, 1]),
    );
    expect(
      columnsAcross((leftmost: 2, rightmost: 1, lowRow: 0, highRow: 0)),
      isEmpty,
    );
  });

  group('frontDepths', () {
    test('gives one depth more on each side of the cells and marks', () {
      expect(frontDepths(_wall), equals([1, 2, 3, 4, 5]));
    });

    test('gives the depth zero for an empty structure', () {
      expect(frontDepths(_empty), equals([0]));
    });
  });

  test('blocksAtDepth counts the blocks that are not dug', () {
    expect(blocksAtDepth(_wall, .front, 2), equals(2));
    expect(blocksAtDepth(_wall, .top, 0), equals(1));
    expect(blocksAtDepth(_wall, .top, 5), equals(0));
    expect(blocksAtDepth(_empty, .front, 0), equals(0));
  });
}
