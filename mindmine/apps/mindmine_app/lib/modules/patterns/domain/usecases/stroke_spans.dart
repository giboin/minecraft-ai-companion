import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';

typedef _Line = ({int up, int forward});

// ignore: mindmine_lints/avoid_comments, a workaround
// A stroke of the brush as few boxes: one for each straight run of cells
// along the right, so that a wall drawn in one stroke is one box.
IList<CellSpan> strokeSpans(Iterable<CellPosition> stroke) => stroke
    .toSet()
    .groupListsBy<_Line>(
      (position) => (up: position.up, forward: position.forward),
    )
    .entries
    .sortedBy<num>((line) => line.key.up * 1e6 + line.key.forward)
    .expand(
      (line) =>
          _runs(
            line.value.map((position) => position.right).sorted(_ascending),
          ).map(
            (run) => (
              from: (
                right: run.first,
                up: line.key.up,
                forward: line.key.forward,
              ),
              to: (right: run.last, up: line.key.up, forward: line.key.forward),
            ),
          ),
    )
    .toIList();

int _ascending(int low, int high) => low.compareTo(high);

typedef _Run = ({int first, int last});

IList<_Run> _runs(Iterable<int> sortedRights) => sortedRights.fold<IList<_Run>>(
  const IListConst([]),
  (runs, right) => switch (runs.lastOrNull) {
    final run? when right == run.last + 1 => runs.replace(runs.length - 1, (
      first: run.first,
      last: right,
    )),
    final run? when right == run.last => runs,
    _ => runs.add((first: right, last: right)),
  },
);
