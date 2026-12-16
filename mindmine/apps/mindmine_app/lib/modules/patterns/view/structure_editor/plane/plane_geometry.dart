import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';

import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/parameter_reach.dart';

import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_plane.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_cell.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_overlay_painter.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/zones/zone_colors.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The cell under a point of the grid: columns go right from the leftmost,
// rows go down from the highest. Null outside the grid.
PlaneSpot? planeCellAt(Offset point, PlaneBounds bounds, double cellSize) {
  if (cellSize <= 0 || point.dx < 0 || point.dy < 0) return null;
  final column = bounds.leftmost + point.dx ~/ cellSize;
  final row = bounds.highRow - point.dy ~/ cellSize;

  return column > bounds.rightmost || row < bounds.lowRow
      ? null
      : (column: column, row: row);
}

// ignore: mindmine_lints/avoid_comments, a workaround
// Where a span shows on the grid, when the slice shown cuts through it.
Rect? spanArea(
  CellSpan span,
  StructurePlane plane,
  int depth,
  PlaneBounds bounds,
  double cellSize,
) {
  final near = depthOf(plane, span.from);
  final far = depthOf(plane, span.to);
  if (depth < near || depth > far) return null;
  final low = planeCellOf(plane, span.from);
  final high = planeCellOf(plane, span.to);

  return Rect.fromLTRB(
    (low.column - bounds.leftmost) * cellSize,
    (bounds.highRow - high.row) * cellSize,
    (high.column - bounds.leftmost + 1) * cellSize,
    (bounds.highRow - low.row + 1) * cellSize,
  );
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The ground seen from the front: under the level that stands on it, which
// is the level -base. Null when that line is out of the grid.
double? groundLine(int base, PlaneBounds bounds, double cellSize) {
  final lineY = (bounds.highRow + base + 1) * cellSize;

  return lineY <= 0 || lineY >= (bounds.highRow - bounds.lowRow + 1) * cellSize
      ? null
      : lineY;
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The outline of a zone on the slice shown, in the colour of the zone.
PlaneOutline? zoneOutline(
  StructureLayout layout,
  int? zone,
  StructurePlane plane,
  int depth,
  PlaneBounds bounds,
) => switch ((zone, zone == null ? null : zoneSpan(layout, zone))) {
  (final box?, final span?) => switch (spanArea(
    span,
    plane,
    depth,
    bounds,
    planeCellSize,
  )) {
    final area? => (area: area, color: zoneColor(box)),
    null => null,
  },
  _ => null,
};

typedef PlaneReach = ({IList<Rect> areas, IList<(Offset, Offset)> edges});

const noReach = (
  areas: IListConst<Rect>([]),
  edges: IListConst<(Offset, Offset)>([]),
);

(Offset, Offset)? _edgeOf(Rect area, StructurePlane plane, CornerAxis corner) =>
    switch ((plane, corner.axis, corner.corner == fromKey)) {
      (_, 0, true) => (area.topLeft, area.bottomLeft),
      (_, 0, false) => (area.topRight, area.bottomRight),
      (.front, 1, true) ||
      (.top, 2, true) => (area.bottomLeft, area.bottomRight),
      (.front, 1, false) || (.top, 2, false) => (area.topLeft, area.topRight),
      _ => null,
    };

PlaneReach planeReach(
  StructureLayout layout,
  StructureReach reach,
  StructurePlane plane,
  int depth,
  PlaneBounds bounds,
) {
  final zones = [
    for (final box in reach.boxes)
      if (zoneSpan(layout, box.box) case final span?)
        if (spanArea(span, plane, depth, bounds, planeCellSize)
            case final area?)
          (area: area, corners: box.corners),
  ];
  final marks = [
    for (final name in reach.marks)
      if (layout.marks[name] case final position?)
        ?spanArea(
          (from: position, to: position),
          plane,
          depth,
          bounds,
          planeCellSize,
        ),
  ];

  return (
    areas: [...zones.map((zone) => zone.area), ...marks].lock,
    edges: [
      for (final zone in zones)
        for (final corner in zone.corners) ?_edgeOf(zone.area, plane, corner),
    ].lock,
  );
}
