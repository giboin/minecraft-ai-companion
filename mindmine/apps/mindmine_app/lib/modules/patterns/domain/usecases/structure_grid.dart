import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';

typedef StructureLevel = ({int up, int blocks});

const _dug = 'air';

// ignore: mindmine_lints/avoid_comments, a workaround
// One level more than what is built, on top: the structure grows upward.
IList<StructureLevel> structureLevels(StructureLayout layout) {
  final heights = {
    ...layout.cells.map((cell) => cell.position.up),
    ...layout.marks.values.map((mark) => mark.up),
  };
  final above = (heights.maxOrNull ?? -1) + 1;

  return [above, ...heights.sorted((low, high) => high.compareTo(low))]
      .map(
        (up) => (
          up: up,
          blocks: layout.cells
              .where((cell) => cell.position.up == up && !isDug(cell))
              .length,
        ),
      )
      .toIList();
}

StructureCell? cellAt(StructureLayout layout, CellPosition position) =>
    layout.cells.firstWhereOrNull((cell) => cell.position == position);

String? markAt(StructureLayout layout, CellPosition position) => layout
    .marks
    .entries
    .firstWhereOrNull((mark) => mark.value == position)
    ?.key;

bool isDug(StructureCell cell) => cell.block == _dug;

typedef CellSpan = ({CellPosition from, CellPosition to});

CellSpan spanBetween(CellPosition start, CellPosition end) => (
  from: (
    right: start.right < end.right ? start.right : end.right,
    up: start.up < end.up ? start.up : end.up,
    forward: start.forward < end.forward ? start.forward : end.forward,
  ),
  to: (
    right: start.right > end.right ? start.right : end.right,
    up: start.up > end.up ? start.up : end.up,
    forward: start.forward > end.forward ? start.forward : end.forward,
  ),
);

bool spanHolds(CellSpan span, CellPosition position) =>
    position.right >= span.from.right &&
    position.right <= span.to.right &&
    position.up >= span.from.up &&
    position.up <= span.to.up &&
    position.forward >= span.from.forward &&
    position.forward <= span.to.forward;

// ignore: mindmine_lints/avoid_comments, a workaround
// The cells that a box put, as one span; null when it puts none.
CellSpan? zoneSpan(StructureLayout layout, int box) => layout.cells
    .where((cell) => cell.box == box)
    .map((cell) => cell.position)
    .fold<CellSpan?>(
      null,
      (span, position) => switch (span) {
        null => (from: position, to: position),
        final known => spanBetween(
          spanBetween(known.from, position).from,
          spanBetween(known.to, position).to,
        ),
      },
    );

int spanCells(CellSpan span) =>
    (span.to.right - span.from.right + 1) *
    (span.to.up - span.from.up + 1) *
    (span.to.forward - span.from.forward + 1);
