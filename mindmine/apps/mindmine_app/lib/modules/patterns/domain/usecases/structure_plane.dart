import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// A slice of the structure drawn flat: from above, one level at a time
// (columns go right, rows go forward), or from the bot, one depth at a time
// (columns go right, rows go up).
enum StructurePlane { top, front }

typedef PlaneBounds = ({int leftmost, int rightmost, int lowRow, int highRow});

typedef PlaneSpot = ({int column, int row});

const _margin = 1;
const _emptyHigh = 4;

CellPosition positionOn(StructurePlane plane, int depth, PlaneSpot cell) =>
    switch (plane) {
      .top => (right: cell.column, up: depth, forward: cell.row),
      .front => (right: cell.column, up: cell.row, forward: depth),
    };

PlaneSpot planeCellOf(StructurePlane plane, CellPosition position) =>
    switch (plane) {
      .top => (column: position.right, row: position.forward),
      .front => (column: position.right, row: position.up),
    };

int depthOf(StructurePlane plane, CellPosition position) => switch (plane) {
  .top => position.up,
  .front => position.forward,
};

// ignore: mindmine_lints/avoid_comments, a workaround
// What shows through an empty cell: the level under it, or what stands
// behind it.
int depthBehind(StructurePlane plane, int depth) => switch (plane) {
  .top => depth - 1,
  .front => depth + 1,
};

IList<CellPosition> _positions(StructureLayout layout) =>
    [...layout.cells.map((cell) => cell.position), ...layout.marks.values].lock;

// ignore: mindmine_lints/avoid_comments, a workaround
// A free row around what is built: a click puts a block beside it.
PlaneBounds planeBounds(StructureLayout layout, StructurePlane plane) {
  final cells = _positions(layout)
      .map((position) => planeCellOf(plane, position));
  final columns = cells.map((cell) => cell.column);
  final rows = cells.map((cell) => cell.row);

  return switch ((
    columns.minOrNull,
    columns.maxOrNull,
    rows.minOrNull,
    rows.maxOrNull,
  )) {
    (final leftmost?, final rightmost?, final low?, final high?) => (
      leftmost: leftmost - _margin,
      rightmost: rightmost + _margin,
      lowRow: switch (plane) {
        .top => low - _margin,
        .front => low,
      },
      highRow: high + _margin,
    ),
    _ => (leftmost: 0, rightmost: _emptyHigh, lowRow: 0, highRow: _emptyHigh),
  };
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The rows from the top of the screen down: the far side, or the highest.
IList<int> rowsDown(PlaneBounds bounds) =>
    [for (var row = bounds.highRow; row >= bounds.lowRow; row--) row].lock;

IList<int> columnsAcross(PlaneBounds bounds) => [
  for (var column = bounds.leftmost; column <= bounds.rightmost; column++)
    column,
].lock;

// ignore: mindmine_lints/avoid_comments, a workaround
// The depths a slice can be taken at, from near to far: one more than what
// is built on each side, to draw beside it.
IList<int> frontDepths(StructureLayout layout) {
  final forwards = _positions(layout).map((position) => position.forward);

  return switch ((forwards.minOrNull, forwards.maxOrNull)) {
    (final near?, final far?) => [
      for (var depth = near - _margin; depth <= far + _margin; depth++) depth,
    ].lock,
    _ => const IListConst([0]),
  };
}

int blocksAtDepth(StructureLayout layout, StructurePlane plane, int depth) =>
    layout.cells
        .where((cell) => depthOf(plane, cell.position) == depth && !isDug(cell))
        .length;
